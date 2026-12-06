import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyApiCors } from '../_lib/cors';
import { checkRateLimit } from '../_lib/rateLimit';
import { dispatchEmail, DEFAULT_APP_ORIGIN } from '../_lib/sender';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';
import { dispatchWebPushToUser } from '../_lib/webPush';
import {
  isValidEmailAddress,
  normalizeEmailAddress,
  resolveEffectiveAccountRole,
} from '../_lib/userEmail';

export interface AdminPublicContact {
  name: string;
  email: string;
  phone: string;
}

export type SupportTicketStatus = 'open' | 'replied' | 'resolved';

export interface SupportInquiryRecord {
  id: string;
  ticketId: string;
  referenceCode: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  farmName: string;
  category: string;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  adminReply: string | null;
  repliedAt: string | null;
  repliedByEmail: string | null;
  farmUserId: string | null;
  createdAt: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : (typeof fwd === 'string' ? fwd.split(',')[0] : '');
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

function resolveAppOrigin(): string {
  const raw = (
    process.env.APP_URL
    || process.env.VITE_APP_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')
    || DEFAULT_APP_ORIGIN
  ).trim().replace(/\/+$/, '');
  return raw || DEFAULT_APP_ORIGIN;
}

function defaultAdminEmail(): string {
  const configured = (
    process.env.ADMIN_EMAIL
    || process.env.VITE_ADMIN_EMAIL
    || process.env.SUPER_ADMIN_EMAILS
    || ''
  )
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)[0];
  return configured || 'admin@alpasfarm.com';
}

export async function resolveLiveAdminContact(
  adminClient: SupabaseClient | null,
): Promise<{ contact: AdminPublicContact; adminRecipients: Array<{ id: string; email: string }> }> {
  const fallbackEmail = defaultAdminEmail();
  const fallbackPhone = (process.env.VITE_ADMIN_PHONE || process.env.ADMIN_PHONE || '').trim();
  const fallbackContact: AdminPublicContact = {
    name: 'ALPASFARM Administrator',
    email: fallbackEmail,
    phone: fallbackPhone,
  };

  if (!adminClient) {
    return { contact: fallbackContact, adminRecipients: [{ id: '', email: fallbackEmail }] };
  }

  try {
    const { data: adminProfiles } = await adminClient
      .from('profiles')
      .select('id, email, full_name, phone, role, is_active')
      .in('role', ['super_admin', 'system_admin'])
      .neq('is_active', false)
      .limit(20);

    const rows = Array.isArray(adminProfiles) ? adminProfiles : [];
    const sorted = [...rows].sort((a: any, b: any) => {
      const aPrimary = a.role === 'super_admin' ? 0 : 1;
      const bPrimary = b.role === 'super_admin' ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      const aDefault = normalizeEmailAddress(a.email) === fallbackEmail ? 0 : 1;
      const bDefault = normalizeEmailAddress(b.email) === fallbackEmail ? 0 : 1;
      return aDefault - bDefault;
    });

    const recipients: Array<{ id: string; email: string }> = [];
    let primaryContact: AdminPublicContact = { ...fallbackContact };

    for (let i = 0; i < sorted.length; i += 1) {
      const row = sorted[i] as Record<string, any>;
      let email = normalizeEmailAddress(row.email);
      let phone = typeof row.phone === 'string' ? row.phone.trim() : '';
      let name = typeof row.full_name === 'string' ? row.full_name.trim() : '';

      if (row.id) {
        try {
          const { data: authUserRes } = await adminClient.auth.admin.getUserById(String(row.id));
          const u = authUserRes?.user;
          if (u?.email) email = normalizeEmailAddress(u.email);
          if (!phone && typeof u?.user_metadata?.phone === 'string') {
            phone = u.user_metadata.phone.trim();
          }
          if (!name && typeof u?.user_metadata?.full_name === 'string') {
            name = u.user_metadata.full_name.trim();
          }
        } catch {
          // Keep profile row values
        }
      }

      if (email && isValidEmailAddress(email)) {
        if (!recipients.some((r) => r.email === email)) {
          recipients.push({ id: String(row.id || ''), email });
        }
      }

      if (i === 0) {
        primaryContact = {
          name: name || fallbackContact.name,
          email: (email && isValidEmailAddress(email) ? email : fallbackEmail),
          phone: phone || fallbackPhone,
        };
      }
    }

    if (recipients.length === 0) {
      recipients.push({ id: '', email: primaryContact.email });
    }

    return { contact: primaryContact, adminRecipients: recipients };
  } catch {
    return { contact: fallbackContact, adminRecipients: [{ id: '', email: fallbackEmail }] };
  }
}

export function foldSupportActivityLogs(rows: any[]): SupportInquiryRecord[] {
  const byTicket = new Map<string, SupportInquiryRecord>();
  const ordered = [...(rows || [])].sort(
    (a, b) => Date.parse(String(a?.created_at || 0)) - Date.parse(String(b?.created_at || 0)),
  );

  for (const row of ordered) {
    if (!row || row.module !== 'Support') continue;
    const details = (row.details && typeof row.details === 'object') ? row.details : {};
    const ticketId = String(details.ticketId || row.entity_id || row.id || '').trim();
    if (!ticketId) continue;

    if (row.action === 'farmer_inquiry') {
      const senderEmail = normalizeEmailAddress(details.senderEmail);
      const senderName = String(details.senderName || row.actor_name || 'Magsasaka').trim();
      const category = String(details.category || 'Suporta').trim();
      const subject = String(details.subject || row.entity_name || category || 'Suporta sa Account').trim();
      const message = String(details.message || '').trim();
      const statusRaw = String(details.supportStatus || 'open');
      const status: SupportTicketStatus =
        statusRaw === 'resolved' || statusRaw === 'replied' ? statusRaw : 'open';

      byTicket.set(ticketId, {
        id: String(row.id),
        ticketId,
        referenceCode: ticketId.slice(0, 8).toUpperCase(),
        senderName,
        senderEmail,
        senderPhone: String(details.senderPhone || '').trim(),
        farmName: String(details.farmName || '').trim(),
        category,
        subject,
        message,
        status,
        adminReply: typeof details.adminReply === 'string' ? details.adminReply : null,
        repliedAt: typeof details.repliedAt === 'string' ? details.repliedAt : null,
        repliedByEmail: typeof details.repliedByEmail === 'string' ? details.repliedByEmail : null,
        farmUserId: row.farm_user_id ? String(row.farm_user_id) : null,
        createdAt: String(row.created_at || new Date().toISOString()),
      });
    } else if (row.action === 'admin_reply' || row.action === 'support_status') {
      const existing = byTicket.get(ticketId);
      if (!existing) continue;
      const nextStatus = String(details.supportStatus || (row.action === 'admin_reply' ? 'replied' : existing.status));
      if (nextStatus === 'open' || nextStatus === 'replied' || nextStatus === 'resolved') {
        existing.status = nextStatus;
      }
      if (typeof details.adminReply === 'string' && details.adminReply.trim()) {
        existing.adminReply = details.adminReply.trim();
        existing.repliedAt = String(row.created_at || new Date().toISOString());
        existing.repliedByEmail = typeof details.repliedByEmail === 'string' ? details.repliedByEmail : existing.repliedByEmail;
      }
    }
  }

  return Array.from(byTicket.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

async function authenticateAdmin(
  adminClient: SupabaseClient,
  authorization: string | string[] | undefined,
): Promise<{ ok: true; userId: string; email: string } | { ok: false; status: 401 | 403 | 500 | 503; error: string }> {
  const auth = await authenticateSupabaseRequest(authorization);
  if (!auth.ok) return auth;

  const { data: profile, error: profErr } = await adminClient
    .from('profiles')
    .select('role, is_active, email')
    .eq('id', auth.user.id)
    .maybeSingle();

  if (profErr) {
    return { ok: false, status: 500, error: 'Hindi ma-verify ang administrator profile.' };
  }

  const emailLower = normalizeEmailAddress(auth.user.email || profile?.email || '');
  const effectiveRole = resolveEffectiveAccountRole(emailLower, profile?.role);
  if (profile?.is_active === false || !['system_admin', 'super_admin'].includes(effectiveRole)) {
    return { ok: false, status: 403, error: 'Admin lamang ang maaaring gumamit ng endpoint na ito.' };
  }

  return { ok: true, userId: auth.user.id, email: emailLower };
}

function buildSupportInquiryEmailHtml(params: {
  referenceCode: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  farmName: string;
  category: string;
  subject: string;
  message: string;
  adminConsoleUrl: string;
}): { html: string; text: string } {
  const safeRef = escapeHtml(params.referenceCode);
  const safeName = escapeHtml(params.senderName);
  const safeEmail = escapeHtml(params.senderEmail);
  const safePhone = escapeHtml(params.senderPhone || 'Hindi nilagay');
  const safeFarm = escapeHtml(params.farmName || 'Hindi nilagay');
  const safeCategory = escapeHtml(params.category);
  const safeSubject = escapeHtml(params.subject);
  const safeMsg = escapeHtml(params.message).replace(/\n/g, '<br/>');
  const safeUrl = escapeHtml(params.adminConsoleUrl);

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#F4F8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#123B26;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #D9EDE0;border-radius:18px;overflow:hidden;box-shadow:0 10px 28px rgba(18,59,38,0.08);">
    <div style="background:linear-gradient(135deg,#176B35,#20B86A);padding:20px 24px;color:#FFFFFF;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">ALPASFARM SUPPORT INBOX · #${safeRef}</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.25;">May Bagong Mensahe mula sa Farmer</h1>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#3E5B4B;">
        Nagpadala ng mensahe si <strong>${safeName}</strong> sa pamamagitan ng ALPASFARM Support.
      </p>
      <table style="width:100%;border-collapse:collapse;background:#F6FBF7;border:1px solid #D9EDE0;border-radius:12px;font-size:13px;margin-bottom:16px;">
        <tr><td style="padding:8px 12px;color:#527060;width:130px;font-weight:700;">Kategorya</td><td style="padding:8px 12px;font-weight:700;">${safeCategory}</td></tr>
        <tr><td style="padding:8px 12px;color:#527060;font-weight:700;">Paksa</td><td style="padding:8px 12px;font-weight:700;">${safeSubject}</td></tr>
        <tr><td style="padding:8px 12px;color:#527060;font-weight:700;">Email</td><td style="padding:8px 12px;"><a href="mailto:${safeEmail}" style="color:#176B35;font-weight:700;">${safeEmail}</a></td></tr>
        <tr><td style="padding:8px 12px;color:#527060;font-weight:700;">Telepono</td><td style="padding:8px 12px;">${safePhone}</td></tr>
        <tr><td style="padding:8px 12px;color:#527060;font-weight:700;">Bukid</td><td style="padding:8px 12px;">${safeFarm}</td></tr>
      </table>
      <div style="padding:14px 16px;background:#FFFFFF;border:1px solid #D9EDE0;border-left:4px solid #20B86A;border-radius:10px;font-size:13.5px;line-height:1.6;color:#123B26;margin-bottom:18px;">
        ${safeMsg}
      </div>
      <a href="${safeUrl}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#20B86A;color:#FFFFFF;font-weight:800;font-size:13px;text-decoration:none;">
        Buksan sa Admin Console
      </a>
    </div>
  </div>
</body>
</html>`;

  const text = [
    `ALPASFARM SUPPORT INBOX (#${params.referenceCode})`,
    `Mula kay: ${params.senderName} (${params.senderEmail})`,
    `Telepono: ${params.senderPhone || 'Hindi nilagay'}`,
    `Bukid: ${params.farmName || 'Hindi nilagay'}`,
    `Kategorya: ${params.category}`,
    `Paksa: ${params.subject}`,
    '',
    params.message,
    '',
    `Buksan sa Admin Console: ${params.adminConsoleUrl}`,
  ].join('\n');

  return { html, text };
}

function buildAdminReplyEmailHtml(params: {
  referenceCode: string;
  farmerName: string;
  subject: string;
  replyMessage: string;
  adminEmail: string;
  appOrigin: string;
}): { html: string; text: string } {
  const safeRef = escapeHtml(params.referenceCode);
  const safeName = escapeHtml(params.farmerName || 'Magsasaka');
  const safeSubject = escapeHtml(params.subject);
  const safeReply = escapeHtml(params.replyMessage).replace(/\n/g, '<br/>');
  const safeAdmin = escapeHtml(params.adminEmail);
  const safeOrigin = escapeHtml(params.appOrigin);

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#F4F8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#123B26;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #D9EDE0;border-radius:18px;overflow:hidden;box-shadow:0 10px 28px rgba(18,59,38,0.08);">
    <div style="background:linear-gradient(135deg,#176B35,#20B86A);padding:20px 24px;color:#FFFFFF;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">SAGOT MULA SA ALPASFARM ADMIN · #${safeRef}</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.25;">Re: ${safeSubject}</h1>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#3E5B4B;">
        Magandang araw <strong>${safeName}</strong>, narito ang tugon ng ALPASFARM Administrator sa iyong mensahe:
      </p>
      <div style="padding:14px 16px;background:#F6FBF7;border:1px solid #D9EDE0;border-left:4px solid #20B86A;border-radius:10px;font-size:13.5px;line-height:1.6;color:#123B26;margin-bottom:18px;">
        ${safeReply}
      </div>
      <p style="margin:0 0 16px;font-size:12.5px;color:#527060;">
        Kung may karagdagang katanungan, maaari kang sumagot direkta sa <a href="mailto:${safeAdmin}" style="color:#176B35;font-weight:700;">${safeAdmin}</a>.
      </p>
      <a href="${safeOrigin}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#20B86A;color:#FFFFFF;font-weight:800;font-size:13px;text-decoration:none;">
        Buksan ang ALPASFARM
      </a>
    </div>
  </div>
</body>
</html>`;

  const text = [
    `Magandang araw ${params.farmerName || 'Magsasaka'},`,
    '',
    `Narito ang tugon ng ALPASFARM Admin para sa iyong mensahe (#${params.referenceCode} - ${params.subject}):`,
    '',
    params.replyMessage,
    '',
    `Admin Contact: ${params.adminEmail}`,
    params.appOrigin,
  ].join('\n');

  return { html, text };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const adminClient = getSupabaseServiceRole();

  // ── GET: Public Admin Contact Info OR Admin Support Inbox ──────────────────
  if (req.method === 'GET') {
    const { contact } = await resolveLiveAdminContact(adminClient);
    const wantsInbox = req.query?.inbox === '1' || req.query?.scope === 'inbox';

    if (!wantsInbox) {
      res.status(200).json({ ok: true, contact });
      return;
    }

    if (!adminClient) {
      res.status(503).json({ error: 'Hindi available ang support inbox service sa server.' });
      return;
    }

    const adminAuth = await authenticateAdmin(adminClient, req.headers.authorization);
    if (!adminAuth.ok) {
      res.status(adminAuth.status).json({ error: adminAuth.error });
      return;
    }

    const { data: logs, error } = await adminClient
      .from('activity_logs')
      .select('id, actor_id, actor_name, farm_user_id, module, action, entity_id, entity_name, status, details, created_at')
      .eq('module', 'Support')
      .order('created_at', { ascending: false })
      .limit(300);

    if (error) {
      res.status(500).json({ error: 'Hindi ma-load ang mga mensahe ng magsasaka.' });
      return;
    }

    const inquiries = foldSupportActivityLogs(logs || []);
    const openCount = inquiries.filter((i) => i.status === 'open').length;

    res.status(200).json({
      ok: true,
      contact,
      inquiries,
      openCount,
    });
    return;
  }

  // ── POST: Farmer or Guest sends a message directly to Admin ────────────────
  if (req.method === 'POST') {
    const clientIp = getClientIp(req);
    const rl = checkRateLimit(`support:submit:${clientIp}`, 8, 15 * 60_000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: 'Masyadong maraming naipadalang mensahe. Maghintay ng ilang minuto bago subukan muli.',
      });
      return;
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};

    let senderName = typeof body.name === 'string' ? body.name.trim() : '';
    let senderEmail = normalizeEmailAddress(body.email);
    let senderPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    let farmName = typeof body.farmName === 'string' ? body.farmName.trim() : '';
    const category = typeof body.category === 'string' && body.category.trim()
      ? body.category.trim().slice(0, 60)
      : 'Account / Suporta';
    const rawSubject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    let authenticatedUserId: string | null = null;
    if (req.headers.authorization && adminClient) {
      const auth = await authenticateSupabaseRequest(req.headers.authorization);
      if (auth.ok) {
        authenticatedUserId = auth.user.id;
        if (!senderEmail && auth.user.email) {
          senderEmail = normalizeEmailAddress(auth.user.email);
        }
        if (!senderName && typeof auth.user.user_metadata?.full_name === 'string') {
          senderName = auth.user.user_metadata.full_name.trim();
        }
        if (!senderPhone && typeof auth.user.user_metadata?.phone === 'string') {
          senderPhone = auth.user.user_metadata.phone.trim();
        }
        if (!farmName) {
          const { data: settingsRow } = await adminClient
            .from('settings')
            .select('farm_name')
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (typeof settingsRow?.farm_name === 'string') {
            farmName = settingsRow.farm_name.trim();
          }
        }
      }
    }

    if (!senderName || senderName.length < 2) {
      res.status(400).json({ error: 'Pakilagay ang iyong pangalan.' });
      return;
    }
    if (!isValidEmailAddress(senderEmail)) {
      res.status(400).json({ error: 'Pakilagay ang wastong Email o Gmail address para masagot ka ng Admin.' });
      return;
    }
    if (message.length < 5 || message.length > 2000) {
      res.status(400).json({ error: 'Ang mensahe ay dapat may 5 hanggang 2,000 karakter.' });
      return;
    }

    const subject = (rawSubject || `${category} — Mula kay ${senderName}`).slice(0, 140);
    const ticketId = randomUUID();
    const referenceCode = ticketId.slice(0, 8).toUpperCase();
    const { contact, adminRecipients } = await resolveLiveAdminContact(adminClient);

    if (adminClient) {
      const { error: insertErr } = await adminClient.from('activity_logs').insert({
        actor_id: authenticatedUserId,
        actor_name: senderName,
        farm_user_id: authenticatedUserId,
        module: 'Support',
        action: 'farmer_inquiry',
        entity_id: ticketId,
        entity_name: subject,
        status: 'success',
        details: {
          ticketId,
          senderName,
          senderEmail,
          senderPhone,
          farmName,
          category,
          subject,
          message,
          supportStatus: 'open',
        },
      });
      if (insertErr) {
        console.error('[support] Failed to store inquiry:', insertErr.message);
      }
    }

    const appOrigin = resolveAppOrigin();
    const { html, text } = buildSupportInquiryEmailHtml({
      referenceCode,
      senderName,
      senderEmail,
      senderPhone,
      farmName,
      category,
      subject,
      message,
      adminConsoleUrl: `${appOrigin}/admin/support`,
    });

    const recipientEmail = contact.email || adminRecipients[0]?.email || defaultAdminEmail();
    const emailRes = await dispatchEmail(
      recipientEmail,
      `ALPASFARM Support [#${referenceCode}]: ${subject}`,
      html,
      text,
    );

    if (adminClient && adminRecipients.length > 0) {
      await Promise.allSettled(
        adminRecipients
          .filter((r) => r.id)
          .map((r) =>
            dispatchWebPushToUser(adminClient, r.id, {
              title: `Bagong Mensahe mula kay ${senderName}`,
              body: `${category}: ${message.slice(0, 140)}`,
              url: '/admin/support',
              tag: `support-${ticketId}`,
              priority: 'High',
            }),
          ),
      );
    }

    res.status(200).json({
      ok: true,
      ticketId,
      referenceCode,
      adminEmail: recipientEmail,
      emailSent: emailRes.success,
    });
    return;
  }

  // ── PATCH: Admin replies to inquiry or updates status ──────────────────────
  if (req.method === 'PATCH') {
    if (!adminClient) {
      res.status(503).json({ error: 'Hindi available ang support service sa server.' });
      return;
    }

    const adminAuth = await authenticateAdmin(adminClient, req.headers.authorization);
    if (!adminAuth.ok) {
      res.status(adminAuth.status).json({ error: adminAuth.error });
      return;
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
    const action = String(body.action || '').trim().toLowerCase();
    const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim() : '';
    if (!ticketId) {
      res.status(400).json({ error: 'Kailangan ang ticket ID.' });
      return;
    }

    const { data: logs } = await adminClient
      .from('activity_logs')
      .select('id, actor_id, actor_name, farm_user_id, module, action, entity_id, entity_name, status, details, created_at')
      .eq('module', 'Support')
      .eq('entity_id', ticketId)
      .order('created_at', { ascending: true });

    const tickets = foldSupportActivityLogs(logs || []);
    const ticket = tickets[0];
    if (!ticket) {
      res.status(404).json({ error: 'Hindi makita ang mensahe ng magsasaka.' });
      return;
    }

    if (action === 'reply') {
      const replyMessage = typeof body.replyMessage === 'string' ? body.replyMessage.trim() : '';
      if (replyMessage.length < 2 || replyMessage.length > 3000) {
        res.status(400).json({ error: 'Maglagay ng malinaw na sagot para sa magsasaka.' });
        return;
      }

      const appOrigin = resolveAppOrigin();
      const { html, text } = buildAdminReplyEmailHtml({
        referenceCode: ticket.referenceCode,
        farmerName: ticket.senderName,
        subject: ticket.subject,
        replyMessage,
        adminEmail: adminAuth.email,
        appOrigin,
      });

      const emailRes = await dispatchEmail(
        ticket.senderEmail,
        `Re: ${ticket.subject} [ALPASFARM #${ticket.referenceCode}]`,
        html,
        text,
      );

      await adminClient.from('activity_logs').insert({
        actor_id: adminAuth.userId,
        actor_name: adminAuth.email,
        farm_user_id: ticket.farmUserId,
        module: 'Support',
        action: 'admin_reply',
        entity_id: ticketId,
        entity_name: ticket.subject,
        status: 'success',
        details: {
          ticketId,
          supportStatus: 'replied',
          adminReply: replyMessage,
          repliedAt: new Date().toISOString(),
          repliedByEmail: adminAuth.email,
          emailSent: emailRes.success,
        },
      });

      if (ticket.farmUserId) {
        await dispatchWebPushToUser(adminClient, ticket.farmUserId, {
          title: `Tugon mula sa ALPASFARM Admin (#${ticket.referenceCode})`,
          body: replyMessage.slice(0, 160),
          url: '/daily-alerts',
          tag: `support-reply-${ticketId}`,
          priority: 'High',
        });
      }

      res.status(200).json({
        ok: true,
        status: 'replied',
        emailSent: emailRes.success,
        emailError: emailRes.success ? undefined : emailRes.error,
      });
      return;
    }

    if (action === 'status') {
      const nextStatus = String(body.status || '').trim().toLowerCase();
      if (nextStatus !== 'open' && nextStatus !== 'replied' && nextStatus !== 'resolved') {
        res.status(400).json({ error: 'Hindi wastong support status.' });
        return;
      }

      await adminClient.from('activity_logs').insert({
        actor_id: adminAuth.userId,
        actor_name: adminAuth.email,
        farm_user_id: ticket.farmUserId,
        module: 'Support',
        action: 'support_status',
        entity_id: ticketId,
        entity_name: ticket.subject,
        status: 'success',
        details: {
          ticketId,
          supportStatus: nextStatus,
        },
      });

      res.status(200).json({ ok: true, status: nextStatus });
      return;
    }

    res.status(400).json({ error: 'Hindi sinusuportahang support action.' });
    return;
  }

  res.status(405).json({ error: 'Method not allowed.' });
}

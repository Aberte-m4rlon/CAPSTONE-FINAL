import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import { checkRateLimit } from '../../_lib/rateLimit';
import { getSupabaseServiceRole } from '../../_lib/supabaseServer';
import { buildAuthEmailTemplate, DEFAULT_APP_ORIGIN, dispatchEmail } from '../../_lib/sender';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : (typeof fwd === 'string' ? fwd.split(',')[0] : '');
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

function resolveBaseOrigin(): string {
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const vercelPreview = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '';
  const raw = (process.env.APP_URL || process.env.VITE_APP_URL || vercelProd || vercelPreview || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.hostname.endsWith('supabase.co')) {
      return DEFAULT_APP_ORIGIN;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_APP_ORIGIN;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
  const action = String(req.query.action || body.action || '').trim().toLowerCase();
  const clientIp = getClientIp(req);
  const admin = getSupabaseServiceRole();

  if (!admin) {
    res.status(503).json({
      success: false,
      error: 'Hindi available ang server authentication service sa ngayon.',
    });
    return;
  }

  const appOrigin = resolveBaseOrigin();

  // ── 1. Password Reset via AlpasFarm Emailer (NO Supabase emailer) ──────────
  if (action === 'reset-password') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_RE.test(email) || email.length > 320) {
      res.status(400).json({ success: false, error: 'Pakilagay ang wastong email address.' });
      return;
    }

    const ipRl = checkRateLimit(`auth-email:reset:ip:${clientIp}`, 10, 10 * 60_000);
    const emailRl = checkRateLimit(`auth-email:reset:email:${email}`, 5, 10 * 60_000);
    if (!ipRl.allowed || !emailRl.allowed) {
      res.status(429).json({
        success: false,
        error: 'Masyadong maraming password reset requests. Maghintay muna bago subukan muli.',
      });
      return;
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo: `${appOrigin}/login` },
    });

    // Prevent account enumeration when user doesn't exist
    if (linkErr || !linkData?.properties?.hashed_token) {
      const msg = String(linkErr?.message || '').toLowerCase();
      if (msg.includes('not found') || msg.includes('user') || !linkErr) {
        res.status(200).json({
          success: true,
          message: 'Kung nakarehistro ang email na ito, naipadala na ang password reset link.',
        });
        return;
      }
      res.status(500).json({
        success: false,
        error: 'Hindi makagawa ng password reset link sa ngayon.',
      });
      return;
    }

    const tokenHash = linkData.properties.hashed_token;
    const resetUrl = `${appOrigin}/login?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;
    const appHost = (() => { try { return new URL(appOrigin).hostname; } catch { return 'alpasfarm.online'; } })();
    const tpl = buildAuthEmailTemplate({
      badge: 'PASSWORD RESET',
      title: 'I-reset ang Iyong Password',
      intro:
        `May humiling ng pag-reset ng password para sa iyong AlpasFarm account. I-click ang button sa ibaba upang magtakda ng bagong password sa ${appHost}.`,
      accountEmail: email,
      actionUrl: resetUrl,
      actionLabel: 'I-reset ang Password',
    });

    const sendRes = await dispatchEmail(
      email,
      'ALPASFARM - Pag-reset ng Password',
      tpl.html,
      tpl.text,
    );

    if (!sendRes.success) {
      res.status(sendRes.provider === 'None' ? 503 : 502).json({
        success: false,
        provider: sendRes.provider,
        error: sendRes.error || 'Hindi naipadala ang password reset email.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      provider: sendRes.provider,
      message: `Naipadala na ang password reset link sa ${email}.`,
    });
    return;
  }

  // ── 2. Email Sign-Up Verification via AlpasFarm Emailer ────────────────────
  if (action === 'signup') {
    const ipRl = checkRateLimit(`auth-email:signup:ip:${clientIp}`, 6, 15 * 60_000);
    if (!ipRl.allowed) {
      res.status(429).json({
        success: false,
        error: 'Masyadong maraming signup requests. Subukan muli mamaya.',
      });
      return;
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const farmName = typeof body.farmName === 'string' && body.farmName.trim()
      ? body.farmName.trim()
      : (fullName ? `${fullName}'s Farm` : 'My Farm');

    if (!email || !EMAIL_RE.test(email) || email.length > 320) {
      res.status(400).json({ success: false, error: 'Pakilagay ang wastong email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ success: false, error: 'Ang password ay dapat hindi bababa sa 8 karakter.' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ success: false, error: 'Pakilagay ang iyong buong pangalan.' });
      return;
    }

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: false,
      user_metadata: { full_name: fullName },
    });

    if (createErr) {
      const msg = createErr.message?.toLowerCase() || '';
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        res.status(409).json({
          success: false,
          error: 'May gumagamit na ng email na ito. Mangyaring mag-sign in.',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: createErr.message || 'Hindi makagawa ng account sa ngayon.',
      });
      return;
    }

    const userId = created.user?.id;
    if (userId) {
      try {
        await admin.from('profiles').upsert({
          id: userId,
          role: 'farm_manager',
          full_name: fullName,
          is_active: true,
          email,
        }, { onConflict: 'id' });

        await admin.from('settings').upsert({
          user_id: userId,
          farm_name: farmName,
          target_weight_kg: 40,
          gestation_days: 150,
          expiry_warning_days: 15,
          vaccine_due_days: 30,
          breeding_min_age_months: 8,
          breeding_min_weight_kg: 25,
        }, { onConflict: 'user_id' });
      } catch {
        // Non-fatal profile/settings initialization
      }
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'signup',
      email,
      password,
      options: { redirectTo: `${appOrigin}/login` },
    });

    const tokenHash = linkData?.properties?.hashed_token;
    if (linkErr || !tokenHash) {
      res.status(500).json({
        success: false,
        userId,
        error: 'Nagawa ang account ngunit hindi nakabuo ng verification link.',
      });
      return;
    }

    const verifyUrl = `${appOrigin}/login?token_hash=${encodeURIComponent(tokenHash)}&type=signup`;
    const appHost = (() => { try { return new URL(appOrigin).hostname; } catch { return 'alpasfarm.online'; } })();
    const tpl = buildAuthEmailTemplate({
      badge: 'EMAIL VERIFICATION',
      title: 'Kumpirmahin ang Iyong Account',
      greeting: `Maligayang pagdating sa AlpasFarm, ${fullName}!`,
      intro:
        `I-click ang button sa ibaba upang kumpirmahin ang iyong email address at makapag-sign in sa ${appHost}.`,
      accountEmail: email,
      actionUrl: verifyUrl,
      actionLabel: 'Kumpirmahin ang Email',
      securityNote: 'Pagkatapos mag-kumpirma, maaari ka nang mag-sign in gamit ang iyong email at password.',
    });

    const sendRes = await dispatchEmail(
      email,
      'ALPASFARM - Kumpirmahin ang Iyong Email Address',
      tpl.html,
      tpl.text,
    );

    if (!sendRes.success) {
      res.status(sendRes.provider === 'None' ? 503 : 502).json({
        success: false,
        userId,
        provider: sendRes.provider,
        error: sendRes.error || 'Hindi naipadala ang verification email.',
      });
      return;
    }

    res.status(201).json({
      success: true,
      userId,
      provider: sendRes.provider,
      message: `Naipadala na ang verification link sa ${email}.`,
    });
    return;
  }

  // ── 3. Resend Verification Link via AlpasFarm Emailer ──────────────────────
  if (action === 'resend-verification') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_RE.test(email) || email.length > 320) {
      res.status(400).json({ success: false, error: 'Pakilagay ang wastong email address.' });
      return;
    }

    const ipRl = checkRateLimit(`auth-email:resend:ip:${clientIp}`, 8, 10 * 60_000);
    const emailRl = checkRateLimit(`auth-email:resend:email:${email}`, 4, 10 * 60_000);
    if (!ipRl.allowed || !emailRl.allowed) {
      res.status(429).json({
        success: false,
        error: 'Masyadong maraming verification requests. Maghintay muna bago subukan muli.',
      });
      return;
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: { redirectTo: `${appOrigin}/login` },
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      res.status(200).json({
        success: true,
        message: `Kung nakarehistro ang ${email}, naipadala na ang verification link.`,
      });
      return;
    }

    const verifyUrl = `${appOrigin}/login?token_hash=${encodeURIComponent(linkData.properties.hashed_token)}&type=magiclink`;
    const appHost = (() => { try { return new URL(appOrigin).hostname; } catch { return 'alpasfarm.online'; } })();
    const tpl = buildAuthEmailTemplate({
      badge: 'EMAIL VERIFICATION',
      title: 'Kumpirmahin ang Iyong Email',
      intro:
        `I-click ang button sa ibaba upang kumpirmahin ang iyong email address at makapasok sa iyong AlpasFarm account sa ${appHost}.`,
      accountEmail: email,
      actionUrl: verifyUrl,
      actionLabel: 'Kumpirmahin at Mag-sign In',
    });

    const sendRes = await dispatchEmail(
      email,
      'ALPASFARM - Verification Link',
      tpl.html,
      tpl.text,
    );

    if (!sendRes.success) {
      res.status(sendRes.provider === 'None' ? 503 : 502).json({
        success: false,
        provider: sendRes.provider,
        error: sendRes.error || 'Hindi naipadala ang verification email.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      provider: sendRes.provider,
      message: `Muling ipinadala ang verification link sa ${email}.`,
    });
    return;
  }

  res.status(400).json({ success: false, error: 'Unsupported email auth action.' });
}

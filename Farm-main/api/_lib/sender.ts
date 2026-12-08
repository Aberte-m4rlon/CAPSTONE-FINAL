/**
 * AlpasFarm Server-Side Notification Dispatcher
 * Handles real SMS delivery (Twilio / Semaphore) and Email delivery (SMTP / Resend / SendGrid).
 * All credentials remain securely on the server.
 */

import * as https from 'https';

// ── Phone Number Normalization ──────────────────────────────────────────────
export interface PhoneNormalizationResult {
  e164: string;
  national: string;
  valid: boolean;
}

export function normalizePhoneNumber(rawPhone: string): PhoneNormalizationResult {
  const cleaned = rawPhone.replace(/[^0-9+]/g, '');

  // Philippine format: 09XXXXXXXXX (11 digits)
  if (cleaned.startsWith('09') && cleaned.length === 11) {
    return { e164: '+63' + cleaned.slice(1), national: cleaned, valid: true };
  }
  // Philippine format: 639XXXXXXXXX (12 digits)
  if (cleaned.startsWith('639') && cleaned.length === 12) {
    return { e164: '+' + cleaned, national: '0' + cleaned.slice(2), valid: true };
  }
  // Philippine format: +639XXXXXXXXX (13 digits)
  if (cleaned.startsWith('+639') && cleaned.length === 13) {
    return { e164: cleaned, national: '0' + cleaned.slice(3), valid: true };
  }
  // Philippine format: 9XXXXXXXXX (10 digits)
  if (cleaned.startsWith('9') && cleaned.length === 10) {
    return { e164: '+63' + cleaned, national: '0' + cleaned, valid: true };
  }

  // Generic international format
  if (cleaned.startsWith('+') && cleaned.length >= 10 && cleaned.length <= 16) {
    return { e164: cleaned, national: cleaned.slice(1), valid: true };
  }

  return { e164: cleaned, national: cleaned, valid: false };
}

// ── SMS Sender Result ───────────────────────────────────────────────────────
export interface DispatchResult {
  success: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

// ── Helper: POST Request ────────────────────────────────────────────────────
function postRequest(
  urlStr: string,
  headers: Record<string, string | number>,
  body: string
): Promise<{ status: number; data: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method: 'POST',
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => {
          data += chunk.toString();
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data }));
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    req.setTimeout(10_000, () => {
      req.destroy();
      reject(new Error('Gateway request timed out'));
    });
    req.write(body);
    req.end();
  });
}

// ── Twilio SMS Dispatcher (Pure REST API) ───────────────────────────────────
export async function sendTwilioSms(
  to: string,
  message: string,
  retryCount: number = 1
): Promise<DispatchResult> {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const fromNumber = (process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER || '').trim();

  if (!accountSid || !authToken || !fromNumber) {
    return {
      success: false,
      provider: 'Twilio',
      error: 'Twilio credentials not configured (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_PHONE_NUMBER missing).',
    };
  }

  const authHeader = 'Basic ' + Buffer.from(accountSid + ':' + authToken).toString('base64');
  const postData = new URLSearchParams({
    To: to,
    From: fromNumber,
    Body: message,
  }).toString();

  let lastError = '';
  for (let attempt = 1; attempt <= retryCount + 1; attempt++) {
    try {
      const res = await postRequest(
        'https://api.twilio.com/2010-04-01/Accounts/' + accountSid + '/Messages.json',
        {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
        postData
      );

      let parsed: any = {};
      try {
        parsed = JSON.parse(res.data);
      } catch {
        parsed = { raw: res.data };
      }

      if (res.status >= 200 && res.status < 300 && parsed.sid) {
        return {
          success: true,
          provider: 'Twilio',
          messageId: parsed.sid,
        };
      }

      lastError = parsed.message || parsed.detail || `Twilio HTTP ${res.status}`;
      console.warn(`[Twilio SMS] Attempt ${attempt} failed:`, lastError);
    } catch (err: any) {
      lastError = err?.message || String(err);
      console.warn(`[Twilio SMS] Attempt ${attempt} error:`, lastError);
    }

    if (attempt <= retryCount) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  return {
    success: false,
    provider: 'Twilio',
    error: lastError || 'Twilio send failed',
  };
}

// ── Semaphore SMS Dispatcher (Philippine Direct Gateway) ────────────────────
export async function sendSemaphoreSms(
  to: string,
  message: string
): Promise<DispatchResult> {
  const apiKey = (process.env.SEMAPHORE_API_KEY || '').trim();
  const senderName = (process.env.SEMAPHORE_SENDER_NAME || '').trim();

  if (!apiKey) {
    return {
      success: false,
      provider: 'Semaphore',
      error: 'Semaphore API key not configured.',
    };
  }

  const cleanNumber = to.replace(/[^0-9]/g, '');
  const phNumber = cleanNumber.startsWith('63') ? '0' + cleanNumber.slice(2) : cleanNumber;

  const payloadObj: Record<string, string> = {
    apikey: apiKey,
    number: phNumber,
    message,
  };
  if (senderName) payloadObj.sendername = senderName;

  const payload = JSON.stringify(payloadObj);

  try {
    const res = await postRequest(
      'https://api.semaphore.co/api/v4/messages',
      {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
      payload
    );

    let parsed: any = null;
    try {
      parsed = JSON.parse(res.data);
    } catch {
      parsed = null;
    }

    if (res.status >= 200 && res.status < 300) {
      const first = Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : parsed;
      return {
        success: true,
        provider: 'Semaphore',
        messageId: first?.message_id ? String(first.message_id) : 'SEMAPHORE_SENT',
      };
    }

    const errDetail = parsed?.message || parsed?.error || res.data;
    return {
      success: false,
      provider: 'Semaphore',
      error: `Semaphore error HTTP ${res.status}: ${errDetail}`,
    };
  } catch (err: any) {
    return {
      success: false,
      provider: 'Semaphore',
      error: err?.message || 'Semaphore network failure',
    };
  }
}

// ── Unified SMS Dispatcher ─────────────────────────────────────────────────
export async function dispatchSms(to: string, message: string): Promise<DispatchResult> {
  const norm = normalizePhoneNumber(to);
  if (!norm.valid) {
    return {
      success: false,
      provider: 'None',
      error: `Invalid Philippine or international phone number format: "${to}". Expected 09XXXXXXXXX or +639XXXXXXXXX.`,
    };
  }

  // 1. Try Twilio first if configured
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    const twilioResult = await sendTwilioSms(norm.e164, message);
    if (twilioResult.success) return twilioResult;
    console.warn('[dispatchSms] Twilio failed, checking fallback...', twilioResult.error);
  }

  // 2. Try Semaphore fallback if configured
  if (process.env.SEMAPHORE_API_KEY) {
    const semResult = await sendSemaphoreSms(norm.e164, message);
    if (semResult.success) return semResult;
    console.warn('[dispatchSms] Semaphore failed:', semResult.error);
  }

  // 3. No active provider configured
  return {
    success: false,
    provider: 'None',
    error: 'No SMS provider configured. Set TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_PHONE_NUMBER or SEMAPHORE_API_KEY in environment.',
  };
}

export const DEFAULT_APP_ORIGIN = 'https://alpasfarm.tech';
export const DEFAULT_MAIL_FROM_ADDRESS = 'notifications@alpasfarm.tech';
export const DEFAULT_MAIL_FROM_NAME = 'AlpasFarm Notifications';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeActionUrl(raw?: string | null): string {
  const vercelOrigin = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  const baseOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || vercelOrigin || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return `${baseOrigin}/daily-alerts`;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return `${baseOrigin}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    const baseHost = new URL(baseOrigin).hostname;
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:')
      && (
        parsed.hostname === baseHost
        || parsed.hostname === 'alpasfarm.online'
        || parsed.hostname === 'www.alpasfarm.online'
        || parsed.hostname === 'alpasfarm.tech'
        || parsed.hostname === 'www.alpasfarm.tech'
        || parsed.hostname.endsWith('.vercel.app')
        || parsed.hostname === 'localhost'
      )
    ) {
      return parsed.toString();
    }
  } catch {
    // Fall back safely
  }
  return `${baseOrigin}/daily-alerts`;
}

// ── Email HTML Template Builder ─────────────────────────────────────────────
export interface EmailTemplateOptions {
  title: string;
  message: string;
  relatedType?: string;
  category?: string;
  actionUrl?: string;
  actionLabel?: string;
  severity?: string;
  animalId?: string | null;
  animalTag?: string | null;
  animalName?: string | null;
  species?: string | null;
  condition?: string | null;
  recommendedAction?: string | null;
  recordedAt?: string | null;
  locationLabel?: string | null;
  mapsUrl?: string | null;
}

function sanitizeMapsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const resolved = sanitizeActionUrl(trimmed);
  try {
    const parsed = new URL(resolved);
    if (parsed.pathname === '/qr-location' && parsed.searchParams.has('lat') && parsed.searchParams.has('lng')) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function buildEmailTemplate(opts: EmailTemplateOptions): { html: string; text: string } {
  const {
    title,
    message,
    category,
    relatedType,
    actionUrl,
    actionLabel = 'View Details',
    severity = 'normal',
    animalId,
    animalTag,
    animalName,
    species,
    condition,
    recommendedAction,
    recordedAt,
    locationLabel,
    mapsUrl,
  } = opts;

  const baseOrigin = sanitizeActionUrl('/');
  const normalizedSev = String(severity || 'normal').toLowerCase();
  const severityStyle = normalizedSev === 'critical'
    ? { color: '#DC2626', bg: '#FEF2F2', border: '#FECACA', badge: 'CRITICAL ALERT' }
    : normalizedSev === 'warning' || normalizedSev === 'high'
      ? { color: '#D97706', bg: '#FFFBEB', border: '#FDE68A', badge: 'WARNING' }
      : normalizedSev === 'info'
        ? { color: '#0284C7', bg: '#F0F9FF', border: '#BAE6FD', badge: 'INFO' }
        : { color: '#16A34A', bg: '#F0FDF4', border: '#BBF7D0', badge: 'NORMAL' };

  const timestampLabel = recordedAt || new Date().toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }) + ' (PHT)';

  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safeCategory = escapeHtml(category || relatedType || 'AlpasFarm Alert');
  const resolvedActionUrl = sanitizeActionUrl(actionUrl);
  const cleanMapsUrl = sanitizeMapsUrl(mapsUrl);
  const secondaryActionUrl = cleanMapsUrl && resolvedActionUrl === cleanMapsUrl && animalId
    ? sanitizeActionUrl(`/animals/${animalId}`)
    : resolvedActionUrl;
  const secondaryActionLabel = cleanMapsUrl && resolvedActionUrl === cleanMapsUrl && animalId
    ? 'Profile ng Hayop'
    : actionLabel;
  const showSecondaryButton = !cleanMapsUrl || secondaryActionUrl !== cleanMapsUrl;

  const safeActionUrl = escapeHtml(secondaryActionUrl);
  const safeSettingsUrl = escapeHtml(sanitizeActionUrl('/settings?tab=notifications'));
  const safeLogoUrl = escapeHtml(`${baseOrigin.replace(/\/+$/, '')}/icons/apple-touch-icon.png`);
  const safeAnimalLabel = escapeHtml(
    [animalName, animalTag || animalId].filter(Boolean).join(' • '),
  );
  const safeSpecies = escapeHtml(species || '');
  const safeCondition = escapeHtml(condition || '');
  const safeRecAction = escapeHtml(recommendedAction || '');
  const safeLocationLabel = escapeHtml(locationLabel || '');
  const safeMapsUrl = cleanMapsUrl ? escapeHtml(cleanMapsUrl) : '';
  const safeTime = escapeHtml(timestampLabel);
  const safeActionLabel = escapeHtml(secondaryActionLabel);

  const detailRows: Array<[string, string]> = [
    ['Category', safeCategory],
    ['Severity', severityStyle.badge],
    ['Date & Time', safeTime],
  ];
  if (safeAnimalLabel) detailRows.push(['Animal ID / Name', safeAnimalLabel]);
  if (safeSpecies) detailRows.push(['Species', safeSpecies]);
  if (safeCondition) detailRows.push(['Condition', safeCondition]);
  if (safeLocationLabel) detailRows.push(['Phone Location', safeLocationLabel]);

  const detailRowsHtml = detailRows
    .map(
      ([label, val]) => `
        <tr>
          <td style="padding: 7px 12px; font-size: 12px; color: #64748B; font-weight: 600; border-bottom: 1px solid #E2E8F0; width: 135px; vertical-align: top;">${label}</td>
          <td style="padding: 7px 12px; font-size: 13px; color: #0F172A; font-weight: 600; border-bottom: 1px solid #E2E8F0; vertical-align: top;">${val}</td>
        </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EEF2F6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1E293B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #EEF2F6; padding: 24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #FFFFFF; border-radius: 16px; overflow: hidden; box-shadow: 0 6px 24px rgba(15,23,42,0.08); border: 1px solid #E2E8F0;">
          <tr>
            <td style="background: linear-gradient(135deg, #14532D 0%, #1F7A3E 100%); padding: 20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align: middle;">
                    <table role="presentation" cellspacing="0" cellpadding="0">
                      <tr>
                        <td style="padding-right: 12px; vertical-align: middle;">
                          <img src="${safeLogoUrl}" alt="AlpasFarm" width="40" height="40" style="display: block; border-radius: 10px; border: 1px solid rgba(255,255,255,0.28); background-color: #FFFFFF;">
                        </td>
                        <td style="vertical-align: middle;">
                          <div style="color: #FFFFFF; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2;">ALPASFARM</div>
                          <div style="color: rgba(255,255,255,0.86); font-size: 11.5px; margin-top: 2px;">Smart Livestock Management Notifications</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="vertical-align: middle;">
                    <span style="display: inline-block; background-color: ${severityStyle.color}; color: #FFFFFF; padding: 5px 11px; border-radius: 999px; font-size: 11px; font-weight: 800; letter-spacing: 0.04em; white-space: nowrap;">
                      ${severityStyle.badge}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding: 26px 24px 20px;">
              <h2 style="margin: 0 0 14px; font-size: 18px; font-weight: 800; color: #0F172A; line-height: 1.35;">
                ${safeTitle}
              </h2>

              <div style="border-left: 4px solid ${severityStyle.color}; background-color: ${severityStyle.bg}; border-top: 1px solid ${severityStyle.border}; border-right: 1px solid ${severityStyle.border}; border-bottom: 1px solid ${severityStyle.border}; padding: 14px 16px; border-radius: 0 10px 10px 0; margin-bottom: 18px;">
                <p style="margin: 0; font-size: 14px; line-height: 1.65; color: #1E293B; white-space: pre-line;">${safeMessage}</p>
              </div>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border: 1px solid #E2E8F0; border-radius: 10px; border-collapse: separate; overflow: hidden; margin-bottom: 18px; background-color: #F8FAFC;">
                ${detailRowsHtml}
              </table>

              ${
                safeRecAction
                  ? `<div style="background-color: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 10px; padding: 13px 15px; margin-bottom: 20px;">
                      <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #166534; margin-bottom: 4px;">Recommended Action</div>
                      <div style="font-size: 13.5px; line-height: 1.55; color: #14532D;">${safeRecAction}</div>
                    </div>`
                  : ''
              }

              <div style="text-align: center; margin-top: 22px; margin-bottom: 6px;">
                ${
                  safeMapsUrl
                    ? `<a href="${safeMapsUrl}" style="background-color: #0F766E; color: #FFFFFF; text-decoration: none; padding: 12px 22px; border-radius: 10px; font-weight: 700; font-size: 14px; display: inline-block; margin: 4px 6px; box-shadow: 0 2px 6px rgba(15,118,110,0.28);">
                        Buksan sa ALPASFARM Map &rarr;
                      </a>`
                    : ''
                }
                ${
                  showSecondaryButton
                    ? `<a href="${safeActionUrl}" style="background-color: #1F7A3E; color: #FFFFFF; text-decoration: none; padding: 12px 26px; border-radius: 10px; font-weight: 700; font-size: 14px; display: inline-block; margin: 4px 6px; box-shadow: 0 2px 6px rgba(31,122,62,0.25);">
                        ${safeActionLabel} &rarr;
                      </a>`
                    : ''
                }
              </div>
            </td>
          </tr>

          <tr>
            <td style="background-color: #F8FAFC; padding: 16px 24px; border-top: 1px solid #E2E8F0; font-size: 11.5px; color: #64748B; text-align: center; line-height: 1.6;">
              Sent automatically by <strong>AlpasFarm Notifications</strong> (${escapeHtml(baseOrigin)}).<br>
              Manage your alert categories, severity filters, or email frequency anytime in
              <a href="${safeSettingsUrl}" style="color: #1F7A3E; font-weight: 700; text-decoration: none;">Notification Settings</a>.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const textLines = [
    `ALPASFARM - ${title}`,
    `Severity: ${severityStyle.badge} | Category: ${category || relatedType || 'Alert'}`,
    `Time: ${timestampLabel}`,
    animalTag || animalName || animalId ? `Animal: ${[animalName, animalTag || animalId].filter(Boolean).join(' • ')}` : '',
    species ? `Species: ${species}` : '',
    condition ? `Condition: ${condition}` : '',
    locationLabel ? `Phone Location: ${locationLabel}` : '',
    '',
    message,
    recommendedAction ? `\nRecommended Action: ${recommendedAction}` : '',
    '',
    cleanMapsUrl ? `ALPASFARM Map: ${cleanMapsUrl}` : '',
    showSecondaryButton ? `${secondaryActionLabel}: ${secondaryActionUrl}` : '',
    `Notification Settings: ${sanitizeActionUrl('/settings?tab=notifications')}`,
    '---',
    'AlpasFarm Automated Notification System',
  ].filter(Boolean);

  return { html, text: textLines.join('\n') };
}

export interface AuthEmailTemplateOptions {
  badge: string;
  title: string;
  greeting?: string;
  intro: string;
  accountEmail: string;
  actionUrl: string;
  actionLabel: string;
  securityNote?: string;
}

export function buildAuthEmailTemplate(opts: AuthEmailTemplateOptions): { html: string; text: string } {
  const baseOrigin = sanitizeActionUrl('/').replace(/\/+$/, '');
  const safeLogoUrl = escapeHtml(`${baseOrigin}/icons/apple-touch-icon.png`);
  const safeBadge = escapeHtml(opts.badge);
  const safeTitle = escapeHtml(opts.title);
  const safeGreeting = escapeHtml(opts.greeting || 'Magandang araw!');
  const safeIntro = escapeHtml(opts.intro);
  const safeEmail = escapeHtml(opts.accountEmail);
  const safeActionUrl = escapeHtml(sanitizeActionUrl(opts.actionUrl));
  const safeActionLabel = escapeHtml(opts.actionLabel);
  const safeNote = escapeHtml(
    opts.securityNote || 'Kung hindi ikaw ang humiling nito, huwag pindutin ang link at panatilihing ligtas ang iyong account.'
  );
  const safeFromAddress = escapeHtml((process.env.MAIL_FROM_ADDRESS || DEFAULT_MAIL_FROM_ADDRESS).trim());
  const timestampLabel = escapeHtml(
    new Date().toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }) + ' (PHT)'
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #F1F5F9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #F1F5F9; padding: 28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 560px; background-color: #FFFFFF; border-radius: 18px; overflow: hidden; box-shadow: 0 10px 30px rgba(15,23,42,0.08); border: 1px solid #E2E8F0;">
          <tr>
            <td style="background: linear-gradient(135deg, #14532D 0%, #1F7A3E 100%); padding: 22px 26px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align: middle;">
                    <table role="presentation" cellspacing="0" cellpadding="0">
                      <tr>
                        <td style="padding-right: 12px; vertical-align: middle;">
                          <img src="${safeLogoUrl}" alt="AlpasFarm" width="42" height="42" style="display: block; border-radius: 10px; border: 1px solid rgba(255,255,255,0.3); background-color: #FFFFFF;">
                        </td>
                        <td style="vertical-align: middle;">
                          <div style="color: #FFFFFF; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2;">ALPASFARM</div>
                          <div style="color: rgba(255,255,255,0.88); font-size: 12px; margin-top: 2px;">Smart Livestock Management</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="vertical-align: middle;">
                    <span style="display: inline-block; background-color: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.32); color: #FFFFFF; padding: 5px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; white-space: nowrap;">
                      ${safeBadge}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding: 28px 26px 24px;">
              <h1 style="margin: 0 0 10px; font-size: 21px; font-weight: 800; color: #0F172A; line-height: 1.3;">
                ${safeTitle}
              </h1>
              <p style="margin: 0 0 8px; font-size: 14.5px; font-weight: 600; color: #334155;">
                ${safeGreeting}
              </p>
              <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.65; color: #475569; white-space: pre-line;">
                ${safeIntro}
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 12px; margin-bottom: 22px;">
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #E2E8F0; font-size: 12px; color: #64748B; font-weight: 600; width: 110px;">Account</td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #E2E8F0; font-size: 13.5px; color: #0F172A; font-weight: 700;">${safeEmail}</td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; font-size: 12px; color: #64748B; font-weight: 600;">Oras</td>
                  <td style="padding: 12px 16px; font-size: 13px; color: #334155; font-weight: 600;">${timestampLabel}</td>
                </tr>
              </table>

              <div style="text-align: center; margin: 24px 0;">
                <a href="${safeActionUrl}" style="background-color: #1F7A3E; color: #FFFFFF; text-decoration: none; padding: 14px 30px; border-radius: 12px; font-weight: 700; font-size: 15px; display: inline-block; box-shadow: 0 4px 12px rgba(31,122,62,0.28);">
                  ${safeActionLabel} &rarr;
                </a>
              </div>

              <div style="background-color: #FFFBEB; border: 1px solid #FDE68A; border-radius: 10px; padding: 12px 14px; margin-bottom: 18px;">
                <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #B45309; margin-bottom: 4px;">Paalala sa Seguridad</div>
                <div style="font-size: 13px; line-height: 1.5; color: #78350F;">${safeNote}</div>
              </div>

              <div style="font-size: 11.5px; color: #64748B; line-height: 1.5; word-break: break-all;">
                Kung hindi gumagana ang button sa itaas, kopyahin at buksan ang link na ito sa browser:<br>
                <a href="${safeActionUrl}" style="color: #1F7A3E; text-decoration: underline;">${safeActionUrl}</a>
              </div>
            </td>
          </tr>

          <tr>
            <td style="background-color: #F8FAFC; padding: 16px 26px; border-top: 1px solid #E2E8F0; font-size: 11.5px; color: #64748B; text-align: center; line-height: 1.6;">
              Ipinadala ng <strong>AlpasFarm Security</strong> mula sa <strong>${safeFromAddress}</strong><br>
              <a href="${escapeHtml(baseOrigin)}" style="color: #1F7A3E; font-weight: 700; text-decoration: none;">${escapeHtml(baseOrigin)}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const text = [
    `ALPASFARM - ${opts.title}`,
    `Account: ${opts.accountEmail}`,
    '',
    opts.intro,
    '',
    `${opts.actionLabel}: ${sanitizeActionUrl(opts.actionUrl)}`,
    '',
    opts.securityNote || 'Kung hindi ikaw ang humiling nito, huwag pindutin ang link.',
    '---',
    `AlpasFarm Security (${baseOrigin})`,
  ].join('\n');

  return { html, text };
}

// ── Email Dispatcher ────────────────────────────────────────────────────────
export async function dispatchEmail(
  to: string,
  subject: string,
  htmlContent: string,
  textContent: string,
  options?: { idempotencyKey?: string; postFn?: typeof postRequest }
): Promise<DispatchResult & { retryable?: boolean; statusCode?: number }> {
  const mailFrom = (process.env.MAIL_FROM_ADDRESS || DEFAULT_MAIL_FROM_ADDRESS).trim();
  const mailFromName = (process.env.MAIL_FROM_NAME || DEFAULT_MAIL_FROM_NAME).trim();
  const doPost = options?.postFn ?? postRequest;

  // 1. Try Resend if configured
  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendApiKey) {
    try {
      const payload = JSON.stringify({
        from: `${mailFromName} <${mailFrom}>`,
        to: [to],
        subject,
        html: htmlContent,
        text: textContent,
      });

      const headers: Record<string, string | number> = {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      };
      if (options?.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey.slice(0, 255);
      }

      const res = await doPost('https://api.resend.com/emails', headers, payload);

      let parsed: any = {};
      try {
        parsed = JSON.parse(res.data || '{}');
      } catch {
        parsed = { message: res.data };
      }

      if (res.status >= 200 && res.status < 300 && parsed.id) {
        return {
          success: true,
          provider: 'Resend',
          messageId: String(parsed.id),
          statusCode: res.status,
          retryable: false,
        };
      }
      const isRetryable = res.status === 429 || res.status >= 500 || res.status === 0;
      return {
        success: false,
        provider: 'Resend',
        error: parsed.message || `Resend HTTP ${res.status}: ${res.data}`,
        statusCode: res.status,
        retryable: isRetryable,
      };
    } catch (err: any) {
      return {
        success: false,
        provider: 'Resend',
        error: err?.message || 'Resend network error',
        statusCode: 0,
        retryable: true,
      };
    }
  }

  // 2. Try SendGrid if configured
  const sendgridApiKey = (process.env.SENDGRID_API_KEY || '').trim();
  if (sendgridApiKey) {
    try {
      const payload = JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: mailFrom, name: mailFromName },
        subject,
        content: [
          { type: 'text/plain', value: textContent },
          { type: 'text/html', value: htmlContent },
        ],
      });

      const res = await doPost(
        'https://api.sendgrid.com/v3/mail/send',
        {
          Authorization: `Bearer ${sendgridApiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        payload
      );

      if (res.status >= 200 && res.status < 300) {
        return {
          success: true,
          provider: 'SendGrid',
          messageId: 'SENDGRID_SENT',
          statusCode: res.status,
          retryable: false,
        };
      }
      const isRetryable = res.status === 429 || res.status >= 500 || res.status === 0;
      return {
        success: false,
        provider: 'SendGrid',
        error: `SendGrid HTTP ${res.status}: ${res.data}`,
        statusCode: res.status,
        retryable: isRetryable,
      };
    } catch (err: any) {
      return {
        success: false,
        provider: 'SendGrid',
        error: err?.message || 'SendGrid network error',
        statusCode: 0,
        retryable: true,
      };
    }
  }

  return {
    success: false,
    provider: 'None',
    error: 'No email provider configured. Set RESEND_API_KEY (recommended) or SENDGRID_API_KEY on the backend server.',
    statusCode: 0,
    retryable: false,
  };
}

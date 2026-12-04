import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { dbQuery, dbExecute } from '../../_lib/mysqlPool';
import {
  hashPassword,
  verifyPassword,
  generateJwtToken,
  verifyJwtToken,
  generateCaptchaChallenge,
  verifyCaptchaChallenge,
  generateCaptchaProof,
  verifyCaptchaProof,
  verifyTurnstileToken,
} from '../../_lib/mysqlAuth';

async function verifyAuthCaptcha(body: Record<string, unknown> | undefined, clientIp: string): Promise<boolean> {
  if (!body) return false;
  if (verifyCaptchaProof(body.captchaProof)) return true;

  const hasTurnstileSecret = Boolean((process.env.TURNSTILE_SECRET_KEY || '').trim());
  if (hasTurnstileSecret && typeof body.turnstileToken === 'string' && body.turnstileToken.trim()) {
    return verifyTurnstileToken(body.turnstileToken, clientIp);
  }
  if (typeof body.captchaAnswer === 'string' && body.captchaAnswer.trim() && body.captchaAnswer !== '__turnstile__') {
    return verifyCaptchaChallenge(body.captchaToken, body.captchaAnswer);
  }
  if (hasTurnstileSecret) {
    return verifyTurnstileToken(body.turnstileToken ?? body.captchaToken, clientIp);
  }
  return verifyCaptchaChallenge(body.captchaToken, body.captchaAnswer);
}
import { applyApiCors } from '../../_lib/cors';
import { checkRateLimit } from '../../_lib/rateLimit';

function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : (typeof fwd === 'string' ? fwd.split(',')[0] : '');
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

function isStrongPassword(password: string): boolean {
  return password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);
}

async function logAuthEvent(userId: string | null, action: string, details: Record<string, unknown>) {
  try {
    await dbExecute(
      `INSERT INTO activity_logs (id, user_id, action, entity_type, entity_id, details)
       VALUES (?, ?, ?, 'users', ?, ?)`,
      [randomUUID(), userId || 'system', action, userId, JSON.stringify(details)],
    );
  } catch {
    // Non-blocking audit log fallback
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const action = (req.query.action as string || req.body?.action || '').toLowerCase();
  const clientIp = getClientIp(req);

  try {
    switch (action) {
      case 'captcha': {
        const capRl = checkRateLimit(`auth:captcha:ip:${clientIp}`, 40, 60_000);
        if (!capRl.allowed) {
          res.setHeader('Retry-After', String(capRl.retryAfterSeconds));
          return res.status(429).json({ error: 'Masyadong maraming CAPTCHA requests.' });
        }
        const challenge = generateCaptchaChallenge();
        return res.status(200).json(challenge);
      }

      case 'verify-captcha': {
        const ok = await verifyAuthCaptcha(req.body as Record<string, unknown>, clientIp);
        if (!ok) {
          return res.status(400).json({ error: 'Hindi na-verify ang Cloudflare Turnstile / CAPTCHA. Pakisubukan muli.' });
        }
        return res.status(200).json({ verified: true, captchaProof: generateCaptchaProof() });
      }

      case 'login': {
        const { email, password } = req.body || {};
        if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
          return res.status(400).json({ error: 'Email and password are required.' });
        }

        const cleanEmail = email.trim().toLowerCase();
        const ipRl = checkRateLimit(`auth:login:ip:${clientIp}`, 15, 5 * 60_000);
        const emailRl = checkRateLimit(`auth:login:email:${cleanEmail}`, 10, 5 * 60_000);
        if (!ipRl.allowed || !emailRl.allowed) {
          const retry = Math.max(ipRl.retryAfterSeconds, emailRl.retryAfterSeconds);
          res.setHeader('Retry-After', String(retry));
          return res.status(429).json({ error: 'Masyadong maraming pagsubok mag-login. Maghintay muna bago subukan muli.' });
        }

        if (!(await verifyAuthCaptcha(req.body as Record<string, unknown>, clientIp))) {
          return res.status(400).json({ error: 'Mali o nag-expire ang CAPTCHA. Pakisubukan muli.' });
        }

        const users = await dbQuery(
          `SELECT id, email, password_hash, role, full_name, is_active FROM users WHERE email = ?`,
          [cleanEmail],
        );

        if (!users.length) {
          await logAuthEvent(null, 'auth_login_failed', { email: cleanEmail, ip: clientIp, reason: 'not_found' });
          return res.status(401).json({ error: 'Maling email o password.' });
        }

        const user = users[0];
        if (!user.is_active) {
          await logAuthEvent(user.id, 'auth_login_failed', { ip: clientIp, reason: 'inactive' });
          return res.status(403).json({ error: 'Ang account na ito ay hindi aktibo.' });
        }

        const valid = verifyPassword(password, user.password_hash);
        if (!valid) {
          await logAuthEvent(user.id, 'auth_login_failed', { ip: clientIp, reason: 'bad_password' });
          return res.status(401).json({ error: 'Maling email o password.' });
        }

        const token = generateJwtToken(user);
        await logAuthEvent(user.id, 'auth_login_success', { ip: clientIp, role: user.role });
        return res.status(200).json({
          access_token: token,
          token_type: 'bearer',
          expires_in: 7 * 24 * 60 * 60,
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            user_metadata: {
              full_name: user.full_name,
            },
          },
        });
      }

      case 'signup': {
        const signupRl = checkRateLimit(`auth:signup:ip:${clientIp}`, 5, 15 * 60_000);
        if (!signupRl.allowed) {
          res.setHeader('Retry-After', String(signupRl.retryAfterSeconds));
          return res.status(429).json({ error: 'Masyadong maraming signup requests. Subukan muli mamaya.' });
        }

        const { email, password, fullName, phone } = req.body || {};
        if (!(await verifyAuthCaptcha(req.body as Record<string, unknown>, clientIp))) {
          return res.status(400).json({ error: 'Mali o nag-expire ang CAPTCHA. Pakisubukan muli.' });
        }
        if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
          return res.status(400).json({ error: 'Email at password ay kailangan.' });
        }
        if (!isStrongPassword(password)) {
          return res.status(400).json({ error: 'Ang password ay dapat hindi bababa sa 8 karakter at may letra at numero.' });
        }

        const cleanEmail = email.trim().toLowerCase();
        const existing = await dbQuery(`SELECT id FROM users WHERE email = ?`, [cleanEmail]);
        if (existing.length) {
          return res.status(400).json({ error: 'May account na para sa email na ito.' });
        }

        const userId = randomUUID();
        const hashedPassword = hashPassword(password);
        // Never trust client-supplied role on public signup; always start as farm_manager.
        const userRole = 'farm_manager';

        await dbExecute(
          `INSERT INTO users (id, email, password_hash, role, full_name, phone, is_active)
           VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
          [userId, cleanEmail, hashedPassword, userRole, fullName || null, phone || null],
        );

        await dbExecute(
          `INSERT INTO profiles (id, role, full_name, email, phone, is_active)
           VALUES (?, ?, ?, ?, ?, TRUE)
           ON DUPLICATE KEY UPDATE full_name = VALUES(full_name)`,
          [userId, userRole, fullName || null, cleanEmail, phone || null],
        );

        const newUser = { id: userId, email: cleanEmail, role: userRole, full_name: fullName };
        const token = generateJwtToken(newUser as any);

        return res.status(201).json({
          access_token: token,
          token_type: 'bearer',
          expires_in: 7 * 24 * 60 * 60,
          user: {
            id: userId,
            email: cleanEmail,
            role: userRole,
            user_metadata: {
              full_name: fullName,
            },
          },
        });
      }

      case 'me':
      case 'user': {
        const authHeader = req.headers.authorization;
        if (!authHeader) return res.status(401).json({ error: 'No authorization header' });
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (!match) return res.status(401).json({ error: 'Invalid token format' });

        const payload = verifyJwtToken(match[1]);
        if (!payload) return res.status(401).json({ error: 'Invalid or expired token' });

        const users = await dbQuery(
          `SELECT id, email, role, full_name, phone, is_active FROM users WHERE id = ?`,
          [payload.sub],
        );

        if (!users.length) return res.status(404).json({ error: 'User not found' });
        const user = users[0];

        return res.status(200).json({
          id: user.id,
          email: user.email,
          role: user.role,
          user_metadata: {
            full_name: user.full_name,
            phone: user.phone,
          },
        });
      }

      case 'logout':
      case 'signout': {
        return res.status(200).json({ message: 'Signed out successfully.' });
      }

      default:
        return res.status(400).json({ error: `Unknown action: ${action}` });
    }
  } catch (error: any) {
    console.error('[api/auth] Error:', error);
    return res.status(500).json({ error: error.message || 'Authentication error' });
  }
}

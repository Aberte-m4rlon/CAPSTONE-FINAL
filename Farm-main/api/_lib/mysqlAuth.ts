import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

export interface UserSessionPayload {
  sub: string; // user id
  email: string;
  role: 'farm_manager' | 'system_admin' | 'super_admin';
  full_name: string | null;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

const EPHEMERAL_DEV_SECRET = randomBytes(32).toString('hex');
function getJwtSecret(): string {
  const configured = (process.env.JWT_SECRET || process.env.MYSQL_JWT_SECRET || '').trim();
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured with at least 32 characters in production.');
  }
  return configured || EPHEMERAL_DEV_SECRET;
}
const JWT_ISSUER = 'alpasfarm';
const JWT_AUDIENCE = 'alpasfarm-api';

/**
 * Hash a plain password using salt + scrypt (zero native dependencies)
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

/**
 * Verify a plain password against the stored salt:hash string
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (!storedHash || !storedHash.includes(':')) return false;
    const [salt, key] = storedHash.split(':');
    const keyBuffer = Buffer.from(key, 'hex');
    const derivedKeyBuffer = scryptSync(password, salt, keyBuffer.length);
    return timingSafeEqual(keyBuffer, derivedKeyBuffer);
  } catch {
    return false;
  }
}

/**
 * Generate a JWT token using HMAC-SHA256
 */
export function generateJwtToken(
  user: { id: string; email: string; role: 'farm_manager' | 'system_admin' | 'super_admin'; full_name?: string | null },
  expiresInSeconds = 7 * 24 * 60 * 60, // 7 days
): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload: UserSessionPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    full_name: user.full_name ?? null,
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: now,
    exp: now + expiresInSeconds,
  };

  const b64Header = Buffer.from(JSON.stringify(header)).toString('base64url');
  const b64Payload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', getJwtSecret())
    .update(`${b64Header}.${b64Payload}`)
    .digest('base64url');

  return `${b64Header}.${b64Payload}.${signature}`;
}

/**
 * Verify and decode a JWT token
 */
export function verifyJwtToken(token: string): UserSessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [b64Header, b64Payload, signature] = parts;
    const parsedHeader = JSON.parse(Buffer.from(b64Header, 'base64url').toString('utf8')) as { alg?: string; typ?: string };
    if (parsedHeader?.alg !== 'HS256') return null;

    const expectedSig = createHmac('sha256', getJwtSecret())
      .update(`${b64Header}.${b64Payload}`)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8')) as UserSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.exp || payload.exp < now) {
      return null;
    }
    if (payload.iss && payload.iss !== JWT_ISSUER) return null;
    if (payload.aud && payload.aud !== JWT_AUDIENCE) return null;

    return payload;
  } catch {
    return null;
  }
}

const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const USED_CAPTCHA_NONCES = new Map<string, number>();

function pruneUsedCaptchas(nowSec: number): void {
  if (USED_CAPTCHA_NONCES.size < 2000) return;
  for (const [nonce, exp] of USED_CAPTCHA_NONCES) {
    if (exp < nowSec) USED_CAPTCHA_NONCES.delete(nonce);
  }
}

/**
 * Generate a stateless HMAC-signed SVG CAPTCHA challenge (5-minute TTL).
 */
export function generateCaptchaChallenge(): { captchaToken: string; svg: string } {
  const code = Array.from({ length: 5 }, () => CAPTCHA_ALPHABET[randomInt(0, CAPTCHA_ALPHABET.length)]).join('');
  const nonce = randomBytes(12).toString('hex');
  const exp = Math.floor(Date.now() / 1000) + 5 * 60;
  const answerHash = createHash('sha256').update(`${nonce}:${code}`).digest('hex');

  const payload = Buffer.from(JSON.stringify({ nonce, hash: answerHash, exp })).toString('base64url');
  const sig = createHmac('sha256', getJwtSecret()).update(payload).digest('base64url');
  const captchaToken = `${payload}.${sig}`;

  const charsSvg = code
    .split('')
    .map((ch, i) => {
      const x = 18 + i * 28 + randomInt(-2, 3);
      const y = 32 + randomInt(-4, 5);
      const rot = randomInt(-16, 17);
      return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="Inter, Arial, sans-serif" font-size="24" font-weight="800" fill="#08783F">${ch}</text>`;
    })
    .join('');

  const linesSvg = Array.from({ length: 4 }, () => {
    const x1 = randomInt(4, 30);
    const y1 = randomInt(6, 42);
    const x2 = randomInt(120, 158);
    const y2 = randomInt(6, 42);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(8,120,63,0.28)" stroke-width="1.5" />`;
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="46" viewBox="0 0 164 46"><rect width="164" height="46" rx="12" fill="#F0FDF4"/>${linesSvg}${charsSvg}</svg>`;
  return { captchaToken, svg };
}

/**
 * Verify and consume a signed CAPTCHA token against the user's answer.
 */
export function verifyCaptchaChallenge(captchaToken: unknown, userAnswer: unknown): boolean {
  try {
    if (typeof captchaToken !== 'string' || typeof userAnswer !== 'string') return false;
    const parts = captchaToken.split('.');
    if (parts.length !== 2) return false;
    const [payloadB64, sig] = parts;

    const expectedSig = createHmac('sha256', getJwtSecret()).update(payloadB64).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return false;

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      nonce?: string;
      hash?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.nonce || !parsed.hash || !parsed.exp || parsed.exp < nowSec) return false;

    pruneUsedCaptchas(nowSec);
    if (USED_CAPTCHA_NONCES.has(parsed.nonce)) return false;

    const normalized = userAnswer.trim().toUpperCase().replace(/\s+/g, '');
    if (!normalized) return false;
    const actualHash = createHash('sha256').update(`${parsed.nonce}:${normalized}`).digest('hex');
    const aBuf = Buffer.from(actualHash, 'hex');
    const bBuf = Buffer.from(parsed.hash, 'hex');
    if (aBuf.length !== bBuf.length || !timingSafeEqual(aBuf, bBuf)) return false;

    USED_CAPTCHA_NONCES.set(parsed.nonce, parsed.exp);
    return true;
  } catch {
    return false;
  }
}

/**
 * Issue a short-lived single-use proof token after CAPTCHA verification succeeds.
 */
export function generateCaptchaProof(): string {
  const nonce = randomBytes(12).toString('hex');
  const exp = Math.floor(Date.now() / 1000) + 2 * 60;
  const payload = Buffer.from(JSON.stringify({ nonce, exp, type: 'captcha_proof' })).toString('base64url');
  const sig = createHmac('sha256', getJwtSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/**
 * Verify and consume a single-use CAPTCHA proof token.
 */
export function verifyCaptchaProof(proof: unknown): boolean {
  try {
    if (typeof proof !== 'string') return false;
    const parts = proof.split('.');
    if (parts.length !== 2) return false;
    const [payloadB64, sig] = parts;

    const expectedSig = createHmac('sha256', getJwtSecret()).update(payloadB64).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return false;

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      nonce?: string;
      exp?: number;
      type?: string;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.type !== 'captcha_proof' || !parsed.nonce || !parsed.exp || parsed.exp < nowSec) return false;

    pruneUsedCaptchas(nowSec);
    if (USED_CAPTCHA_NONCES.has(parsed.nonce)) return false;
    USED_CAPTCHA_NONCES.set(parsed.nonce, parsed.exp);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verify a Cloudflare Turnstile token against siteverify API.
 */
export async function verifyTurnstileToken(token: unknown, remoteIp?: string): Promise<boolean> {
  const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret || typeof token !== 'string' || !token.trim()) return false;

  try {
    const form = new URLSearchParams({
      secret,
      response: token.trim(),
    });
    if (remoteIp && remoteIp !== 'unknown') {
      form.set('remoteip', remoteIp);
    }

    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!resp.ok) return false;
    const data = (await resp.json()) as { success?: boolean };
    return Boolean(data?.success);
  } catch {
    return false;
  }
}

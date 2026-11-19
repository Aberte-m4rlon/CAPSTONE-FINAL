import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const EPHEMERAL_DEV_SECRET = randomBytes(32).toString('hex');
function getJwtSecret() {
  const configured = (process.env.JWT_SECRET || process.env.MYSQL_JWT_SECRET || '').trim();
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured with at least 32 characters in production.');
  }
  return configured || EPHEMERAL_DEV_SECRET;
}
const JWT_ISSUER = 'alpasfarm';
const JWT_AUDIENCE = 'alpasfarm-api';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

export function verifyPassword(password, storedHash) {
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

export function generateJwtToken(user, expiresInSeconds = 7 * 24 * 60 * 60) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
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

export function verifyJwtToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [b64Header, b64Payload, signature] = parts;
    const parsedHeader = JSON.parse(Buffer.from(b64Header, 'base64url').toString('utf8'));
    if (parsedHeader?.alg !== 'HS256') return null;

    const expectedSig = createHmac('sha256', getJwtSecret())
      .update(`${b64Header}.${b64Payload}`)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8'));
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

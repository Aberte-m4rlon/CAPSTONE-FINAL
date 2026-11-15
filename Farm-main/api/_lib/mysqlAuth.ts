import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export interface UserSessionPayload {
  sub: string; // user id
  email: string;
  role: 'farm_manager' | 'system_admin' | 'super_admin';
  full_name: string | null;
  iat: number;
  exp: number;
}

const JWT_SECRET = process.env.JWT_SECRET || process.env.MYSQL_JWT_SECRET || 'alpasfarm_mysql_super_secret_jwt_key_2026';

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
    iat: now,
    exp: now + expiresInSeconds,
  };

  const b64Header = Buffer.from(JSON.stringify(header)).toString('base64url');
  const b64Payload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', JWT_SECRET)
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

    const expectedSig = createHmac('sha256', JWT_SECRET)
      .update(`${b64Header}.${b64Payload}`)
      .digest('base64url');

    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8')) as UserSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return null; // Expired
    }

    return payload;
  } catch {
    return null;
  }
}

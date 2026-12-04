import type { VercelRequest, VercelResponse } from '@vercel/node';

const DEFAULT_ORIGINS = [
  'https://alpasfarm.online',
  'https://www.alpasfarm.online',
  'https://alpasfarm.tech',
  'https://www.alpasfarm.tech',
  'https://alpasfarm.site',
  'https://www.alpasfarm.site',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function normalizeHostOrigin(host?: string): string | null {
  const trimmed = typeof host === 'string' ? host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '') : '';
  return trimmed ? `https://${trimmed}` : null;
}

export function applyApiCors(req: VercelRequest, res: VercelResponse): void {
  const configured = process.env.ALLOWED_FRONTEND_ORIGINS;
  const dynamicDefaults = [
    process.env.APP_URL,
    process.env.VITE_APP_URL,
    normalizeHostOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL),
    normalizeHostOrigin(process.env.VERCEL_URL),
  ].filter((origin): origin is string => Boolean(origin));
  const allowedOrigins = new Set(
    (configured ? configured.split(',') : [...DEFAULT_ORIGINS, ...dynamicDefaults])
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter((origin) => origin && origin !== '*'),
  );
  const requestOrigin = req.headers.origin;
  const normalizedRequestOrigin = typeof requestOrigin === 'string' ? requestOrigin.trim().replace(/\/+$/, '') : '';
  let isVercelPreviewOrigin = false;
  if (!configured && process.env.VERCEL === '1' && normalizedRequestOrigin) {
    try {
      const parsed = new URL(normalizedRequestOrigin);
      isVercelPreviewOrigin = parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app');
    } catch {
      isVercelPreviewOrigin = false;
    }
  }
  if (typeof requestOrigin === 'string' && normalizedRequestOrigin && (allowedOrigins.has(normalizedRequestOrigin) || isVercelPreviewOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
  }
  res.setHeader('Vary', 'Origin');
}

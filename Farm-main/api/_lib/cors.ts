import type { VercelRequest, VercelResponse } from '@vercel/node';

const DEFAULT_ORIGINS = [
  'https://alpasfarm.tech',
  'https://www.alpasfarm.tech',
  'https://alpasfarm.site',
  'https://www.alpasfarm.site',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function applyApiCors(req: VercelRequest, res: VercelResponse): void {
  const configured = process.env.ALLOWED_FRONTEND_ORIGINS;
  const allowedOrigins = new Set(
    (configured ? configured.split(',') : DEFAULT_ORIGINS)
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter((origin) => origin && origin !== '*'),
  );
  const requestOrigin = req.headers.origin;
  if (typeof requestOrigin === 'string' && allowedOrigins.has(requestOrigin.replace(/\/+$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
  }
  res.setHeader('Vary', 'Origin');
}

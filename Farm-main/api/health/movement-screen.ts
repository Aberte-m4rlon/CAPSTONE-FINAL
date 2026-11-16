import type { VercelRequest, VercelResponse } from '@vercel/node';
import screenHandler from './screen';

export const config = { api: { bodyParser: { sizeLimit: '12mb' } }, maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method === 'POST') {
    const parsed = typeof req.body === 'string'
      ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })()
      : (req.body && typeof req.body === 'object' ? req.body : {});
    req.body = { ...parsed, stage: 'movement_screening', scanMethod: 'live_camera' };
  }
  await screenHandler(req, res);
}

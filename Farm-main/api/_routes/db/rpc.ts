import type { VercelRequest, VercelResponse } from '@vercel/node';
import { executeMysqlRpc } from '../../_lib/mysqlRpc';
import { verifyJwtToken } from '../../_lib/mysqlAuth';
import { applyApiCors } from '../../_lib/cors';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const authHeader = req.headers.authorization;
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const payload = match ? verifyJwtToken(match[1]) : null;
  if (!payload) {
    return res.status(401).json({ error: 'Unauthorized. Mag-sign in muli upang magpatuloy.' });
  }

  const fnName = (req.query.fn as string || req.body?.fn || '').trim();
  if (!fnName) {
    return res.status(400).json({ error: 'Missing RPC function name (fn).' });
  }

  try {
    const params = req.body?.args || req.body?.params || req.body || {};
    const result = await executeMysqlRpc(fnName, params, { userId: payload.sub, role: payload.role });
    return res.status(200).json(result);
  } catch (error: any) {
    console.error(`[api/db/rpc] Error executing RPC ${fnName}:`, error);
    return res.status(500).json({ error: 'Error executing RPC function.' });
  }
}

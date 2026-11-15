import type { VercelRequest, VercelResponse } from '@vercel/node';
import { executeMysqlRpc } from '../_lib/mysqlRpc';
import { verifyJwtToken } from '../_lib/mysqlAuth';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const fnName = (req.query.fn as string || req.body?.fn || '').trim();
  if (!fnName) {
    return res.status(400).json({ error: 'Missing RPC function name (fn).' });
  }

  let userId = '11111111-1111-1111-1111-111111111111';
  let role = 'farm_manager';

  const authHeader = req.headers.authorization;
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      const payload = verifyJwtToken(match[1]);
      if (payload) {
        userId = payload.sub;
        role = payload.role;
      }
    }
  }

  try {
    const params = req.body?.args || req.body?.params || req.body || {};
    const result = await executeMysqlRpc(fnName, params, { userId, role });
    return res.status(200).json(result);
  } catch (error: any) {
    console.error(`[api/db/rpc] Error executing RPC ${fnName}:`, error);
    return res.status(500).json({ error: error.message || 'Error executing RPC function' });
  }
}

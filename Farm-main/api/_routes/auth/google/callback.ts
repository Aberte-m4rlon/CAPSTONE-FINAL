import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleGoogleOAuthRequest } from '../../../auth/google';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  return handleGoogleOAuthRequest(req, res, 'callback');
}

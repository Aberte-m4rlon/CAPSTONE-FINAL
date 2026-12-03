import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  ANIMAL_PHOTO_BUCKET,
  authorizeAnimalReidRequest,
  parseAnimalImage,
} from '../_lib/animalReid';
import { applyApiCors } from '../_lib/cors';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';

/** Store an animal profile photo in private-by-default Supabase Storage. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed.' }); return; }

  const animalId = typeof req.body?.animalId === 'string' ? req.body.animalId.trim() : '';
  const image = parseAnimalImage(req.body?.imageDataUrl);
  if (!animalId || !image) {
    res.status(422).json({ error: 'Hindi wastong larawan o alaga.' });
    return;
  }

  const context = await authorizeAnimalReidRequest(req, res, animalId);
  if (!context) return;

  const client = getSupabaseServiceRole();
  if (!client) {
    res.status(503).json({ error: 'Photo storage is not configured.' });
    return;
  }

  const ownerId = String(context.animal?.user_id || context.userId).replace(/[^A-Za-z0-9_-]/g, '_');
  const storagePath = `${ownerId}/${animalId}/${Date.now()}-${randomUUID()}.${image.extension}`;
  const { error: uploadError } = await client.storage
    .from(ANIMAL_PHOTO_BUCKET)
    .upload(storagePath, image.buffer, { contentType: image.contentType, upsert: false });
  if (uploadError) {
    console.error('[animal-photo] Upload failed:', uploadError.message);
    if (/mime|content.?type|not allowed/i.test(uploadError.message || '')) {
      res.status(422).json({ error: 'JPEG na larawan lamang ang tinatanggap para sa profile photo.' });
      return;
    }
    res.status(503).json({ error: 'Hindi nai-upload ang profile photo.' });
    return;
  }

  const { data: publicData } = client.storage.from(ANIMAL_PHOTO_BUCKET).getPublicUrl(storagePath);
  if (!publicData?.publicUrl) {
    await client.storage.from(ANIMAL_PHOTO_BUCKET).remove([storagePath]);
    res.status(503).json({ error: 'Hindi mabuo ang public photo URL.' });
    return;
  }

  res.status(200).json({ path: storagePath, publicUrl: publicData.publicUrl });
}

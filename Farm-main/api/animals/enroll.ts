import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  authorizeAnimalReidRequest,
  callReidApi,
  parseAnimalImage,
} from '../_lib/animalReid';
import { applyApiCors } from '../_lib/cors';

/** Enroll a verified animal photo into the owner's private visual Re-ID gallery. */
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
    res.status(422).json({ error: 'Kailangan ang larawan para sa AI recognition.' });
    return;
  }

  const context = await authorizeAnimalReidRequest(req, res, animalId);
  if (!context?.animal) return;

  const animal = context.animal;
  const source = req.body?.source === 'confirmed_scan' ? 'confirmed_scan' : 'profile_photo';
  const species = String(animal.species || '').trim().toLowerCase();
  const result = await callReidApi('enroll', {
    owner_id: String(animal.user_id || context.userId),
    animal_id: animalId,
    image: image.dataUrl,
    species: species === 'goat' || species === 'sheep' ? species : undefined,
    source,
    photo_tag: animal.tag_id
      || (typeof animal.eartag_number === 'number' ? String(animal.eartag_number) : null),
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  const enrolled = result.data.enrolled === true;
  res.status(200).json({
    enrolled,
    sampleCount: typeof result.data.sample_count === 'number' ? result.data.sample_count : undefined,
    message: enrolled
      ? 'Naidagdag ang larawan sa AI recognition gallery.'
      : 'Hindi na-enroll ang larawan.',
  });
}

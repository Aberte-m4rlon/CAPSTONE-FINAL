import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  authorizeAnimalReidRequest,
  callReidApi,
  parseAnimalImage,
} from '../_lib/animalReid';
import { applyApiCors } from '../_lib/cors';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';

interface AnimalRecord {
  id: string;
  name: string | null;
  tag_id: string | null;
  eartag_number: number | null;
  species: string | null;
  breed: string | null;
  photo_url: string | null;
}

function normalizeSpecies(value: unknown): 'Goat' | 'Sheep' {
  const species = String(value || '').toLowerCase();
  return species === 'sheep' || species === 'tupa' ? 'Sheep' : 'Goat';
}

function toClientAnimal(record: AnimalRecord | undefined) {
  if (!record) return null;
  return {
    id: String(record.id),
    name: record.name || 'Alaga',
    tag_id: record.tag_id == null ? '' : String(record.tag_id),
    eartag_number: typeof record.eartag_number === 'number' ? record.eartag_number : null,
    species: normalizeSpecies(record.species),
    breed: record.breed || null,
    photo_url: record.photo_url || null,
  };
}

/** Identify an animal from a frame using only the signed-in farmer's own gallery. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed.' }); return; }

  const image = parseAnimalImage(req.body?.imageDataUrl);
  if (!image) {
    res.status(422).json({ error: 'Hindi wastong larawan para sa AI identification.' });
    return;
  }
  const requestedSpecies = typeof req.body?.expectedSpecies === 'string'
    ? req.body.expectedSpecies.trim().toLowerCase()
    : '';
  const expectedSpecies = ['goat', 'sheep'].includes(requestedSpecies) ? requestedSpecies : undefined;

  const context = await authorizeAnimalReidRequest(req, res);
  if (!context) return;

  const result = await callReidApi('identify', {
    owner_id: context.userId,
    image: image.dataUrl,
    expected_species: expectedSpecies,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  const client = getSupabaseServiceRole();
  if (!client) {
    res.status(503).json({ error: 'AI recognition service is not configured.' });
    return;
  }
  const { data: rows, error } = await client
    .from('animals')
    .select('id, name, tag_id, eartag_number, species, breed, photo_url')
    .eq('user_id', context.userId)
    .eq('archived', false);
  if (error) {
    console.error('[animal-reid] Identification animal lookup failed:', error.message);
    res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang mga alaga.' });
    return;
  }

  const animals = new Map<string, AnimalRecord>(
    (rows || []).map((row) => [String(row.id), row as AnimalRecord]),
  );
  const topId = typeof result.data.animal_id === 'string' ? result.data.animal_id : '';
  const topAnimal = animals.get(topId);
  const identified = result.data.identified === true && Boolean(topAnimal);

  const eartagsDetected = Array.isArray(result.data.eartag_numbers)
    ? result.data.eartag_numbers.map((tag) => String(tag))
    : [];
  const qrCodes = Array.isArray(result.data.qr_codes)
    ? result.data.qr_codes.map((code) => String(code))
    : [];
  const detectedSpeciesRaw = String(result.data.detected_species || '').toLowerCase();
  const detectedSpecies = detectedSpeciesRaw === 'goat' || detectedSpeciesRaw === 'sheep'
    ? detectedSpeciesRaw
    : 'unknown';

  const candidates = Array.isArray(result.data.candidates)
    ? result.data.candidates.flatMap((entry: any) => {
      const candidateId = typeof entry?.animal_id === 'string' ? entry.animal_id : '';
      if (!candidateId) return [];
      const record = animals.get(candidateId);
      return [{
        animalId: candidateId,
        name: record?.name || 'Alaga',
        tagId: record?.tag_id == null ? '' : String(record.tag_id),
        eartagNumber: typeof record?.eartag_number === 'number' ? record.eartag_number : null,
        species: normalizeSpecies(record?.species ?? entry?.species),
        breed: record?.breed || null,
        photoUrl: record?.photo_url || null,
        score: typeof entry?.score === 'number' ? entry.score : 0,
        method: 'visual_profile_model',
      }];
    })
    : [];

  res.status(200).json({
    identified,
    confidence: typeof result.data.confidence === 'number' ? result.data.confidence : 0,
    method: identified
      ? (eartagsDetected.length || qrCodes.length ? 'eartag_or_qr' : 'visual_profile_model')
      : 'none',
    reason: identified
      ? undefined
      : (animals.size === 0
        ? 'Walang naka-enroll na larawan ng alaga.'
        : 'Hindi tiyak ang pagkakakilanlan ng hayop sa larawan.'),
    animal: identified ? toClientAnimal(topAnimal) : null,
    candidates,
    detectedSpecies,
    eartagsDetected,
    enrolledCount: typeof result.data.enrolled_candidates === 'number'
      ? result.data.enrolled_candidates
      : 0,
  });
}

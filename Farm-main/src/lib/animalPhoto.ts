import type { Species } from '../types';

export interface AnimalIdentifyCandidate {
  animalId: string;
  name: string;
  tagId: string;
  eartagNumber: number | null;
  species: Species;
  breed: string | null;
  photoUrl: string | null;
  score: number;
  method: string;
}

export interface AnimalIdentifyResponse {
  identified: boolean;
  confidence: number;
  method: 'eartag_or_qr' | 'visual_profile_model' | 'vision_verification' | 'none';
  reason?: string;
  animal: {
    id: string;
    name: string;
    tag_id: string;
    eartag_number: number | null;
    species: Species;
    breed: string | null;
    photo_url: string | null;
  } | null;
  candidates: AnimalIdentifyCandidate[];
  detectedSpecies?: 'goat' | 'sheep' | 'unsupported' | 'unknown';
  eartagsDetected?: string[];
  enrolledCount?: number;
}

async function ensureJpegDataUrl(dataUrl: string): Promise<string> {
  if (/^data:image\/jpe?g;base64,/i.test(dataUrl) || typeof document === 'undefined') {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 640;
        canvas.height = img.naturalHeight || img.height || 640;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(dataUrl); return; }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function uploadAnimalProfilePhoto(
  animalId: string,
  accessToken: string,
  imageDataUrl: string,
): Promise<{ path?: string; publicUrl: string }> {
  const normalizedDataUrl = await ensureJpegDataUrl(imageDataUrl);
  const resp = await fetch('/api/animals/upload-photo', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ animalId, imageDataUrl: normalizedDataUrl }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.publicUrl) {
    throw new Error(json?.error || 'Hindi nai-upload ang profile photo.');
  }
  return {
    path: typeof json.path === 'string' ? json.path : undefined,
    publicUrl: String(json.publicUrl),
  };
}

export async function enrollAnimalForRecognition(
  animalId: string,
  accessToken: string,
  options?: {
    imageDataUrl?: string;
    source?: 'profile_photo' | 'confirmed_scan';
  },
): Promise<{ enrolled: boolean; sampleCount?: number; message?: string }> {
  try {
    const resp = await fetch('/api/animals/enroll', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        animalId,
        imageDataUrl: options?.imageDataUrl,
        source: options?.source || 'profile_photo',
      }),
    });
    const json = await resp.json().catch(() => ({}));
    return {
      enrolled: Boolean(resp.ok && json?.enrolled),
      sampleCount: typeof json?.sampleCount === 'number' ? json.sampleCount : undefined,
      message: typeof json?.message === 'string' ? json.message : undefined,
    };
  } catch {
    return { enrolled: false };
  }
}

export async function identifyAnimalFromImage(
  accessToken: string,
  imageDataUrl: string,
  expectedSpecies?: 'goat' | 'sheep' | null,
  signal?: AbortSignal,
): Promise<AnimalIdentifyResponse> {
  const resp = await fetch('/api/animals/identify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
    body: JSON.stringify({
      imageDataUrl,
      expectedSpecies: expectedSpecies || undefined,
    }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json?.error || 'Hindi makilala ang hayop sa larawan.');
  }
  return {
    identified: Boolean(json?.identified && json?.animal),
    confidence: typeof json?.confidence === 'number' ? json.confidence : 0,
    method: json?.method || 'none',
    reason: typeof json?.reason === 'string' ? json.reason : undefined,
    animal: json?.animal || null,
    candidates: Array.isArray(json?.candidates) ? json.candidates : [],
    detectedSpecies: json?.detectedSpecies,
    eartagsDetected: Array.isArray(json?.eartagsDetected) ? json.eartagsDetected : undefined,
    enrolledCount: typeof json?.enrolledCount === 'number' ? json.enrolledCount : undefined,
  };
}

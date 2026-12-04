import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { applyApiCors } from '../../_lib/cors';
import { verifyJwtToken } from '../../_lib/mysqlAuth';
import { dbQuery } from '../../_lib/mysqlPool';
import { getSupabaseServiceRole } from '../../_lib/supabaseServer';
import { recordAndSendAutomatedNotification, reportSystemServiceState } from '../../_lib/emailNotifications';

export const config = { api: { bodyParser: { sizeLimit: '12mb' } }, maxDuration: 60 };

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
interface VisionImage { mimeType: string; base64: string }
type VisibleStatus = 'healthy' | 'watch' | 'attention';
type VetRiskLevel = 'NORMAL' | 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK' | 'EMERGENCY';
type VetAssessmentStatus =
  | 'NORMAL OBSERVATIONS'
  | 'POSSIBLE CONDITION'
  | 'ADDITIONAL PHOTO REQUIRED'
  | 'ADDITIONAL VIDEO REQUIRED'
  | 'MORE EVIDENCE NEEDED'
  | 'ADDITIONAL EVIDENCE NEEDED'
  | 'FINDINGS CONSISTENT WITH'
  | 'NOT SUPPORTED BY CURRENT EVIDENCE'
  | 'URGENT VETERINARY ATTENTION';
type VisionProvider = 'groq' | 'gemini';
type MovementEvidenceType = 'eye' | 'nose' | 'mouth' | 'skin_body' | 'breathing' | 'walking' | 'behavior';

interface GuidedEvidenceItem {
  id: string;
  evidenceType: MovementEvidenceType;
  captureFormat: 'photo' | 'video';
  title: string;
  initialFinding: string;
  aiInstruction: string;
  targetBodyPart: string;
  instructions: string[];
  recommendedDurationSec?: number;
  priority: 'high' | 'medium';
  reasonFromMovement: string;
}

const EVIDENCE_BLUEPRINTS: Record<
  MovementEvidenceType,
  {
    captureFormat: 'photo' | 'video';
    title: string;
    targetBodyPart: string;
    aiInstruction: string;
    defaultFinding: string;
    instructions: string[];
    recommendedDurationSec?: number;
  }
> = {
  eye: {
    captureFormat: 'photo',
    title: 'Mata (Close-Up Eye Photo)',
    targetBodyPart: 'Mga Mata (Both Eyes & Surrounding Area)',
    aiInstruction: 'Please capture a clear close-up photo of both eyes.',
    defaultFinding: 'Posibleng abnormalidad sa mata (muta, pamumula, pamamaga, o pagkalabo).',
    instructions: [
      'Ilapit ang camera sa parehong mata sa maliwanag na ilaw.',
      'Kunan ng malinaw na larawan upang makita kung may muta, pamumula, o pamamaga.',
    ],
  },
  nose: {
    captureFormat: 'photo',
    title: 'Ilong at Nguso (Close-Up Nose Photo)',
    targetBodyPart: 'Mga Butas ng Ilong at Nguso',
    aiInstruction: 'Please capture a clear close-up photo of the nostrils and muzzle.',
    defaultFinding: 'Posibleng sipon (nasal discharge), pamamaga, o sugat sa ilong.',
    instructions: [
      'I-focus ang dalawang butas ng ilong at nguso.',
      'Kunan ng malinaw na larawan kung may sipon, sugat, o pamamaga.',
    ],
  },
  mouth: {
    captureFormat: 'photo',
    title: 'Bibig at Labi (Close-Up Mouth Photo)',
    targetBodyPart: 'Bibig, Labi, at Nguso',
    aiInstruction: 'Please capture a clear close-up photo of the mouth and lips.',
    defaultFinding: 'Posibleng sugat sa bibig, pamamaga, o labis na paglalaway.',
    instructions: [
      'I-focus nang malinaw ang bibig at labi ng hayop.',
      'Kunan ng larawan kung may singaw, sugat (lesions), o labis na laway.',
    ],
  },
  skin_body: {
    captureFormat: 'photo',
    title: 'Balat at Katawan (Close-Up Skin/Wound Photo)',
    targetBodyPart: 'Apektadong Bahagi ng Balat, Balahibo, o Katawan',
    aiInstruction: 'Please capture a clear close-up photo of the affected skin, coat, wound, or swelling.',
    defaultFinding: 'Posibleng sugat, galis (lesions), paglalagas ng balahibo, o pamamaga.',
    instructions: [
      'Ilapit ang camera sa apektadong bahagi ng balat, sugat, o pamamaga.',
      'Tiyaking maliwanag at malinaw ang focus sa balat o balahibo.',
    ],
  },
  breathing: {
    captureFormat: 'video',
    title: 'Paghinga (15–30s Breathing Video)',
    targetBodyPart: 'Dibdib at Tiyan (Chest & Abdominal Flank)',
    aiInstruction: "Please record the animal's chest and abdominal movement for 15–30 seconds.",
    defaultFinding: 'Posibleng mabilis, mabigat, o kakaibang paghinga sa dibdib at tiyan.',
    instructions: [
      'I-record ang galaw ng dibdib at tiyan mula sa gilid nang 15–30 segundo.',
      'Obserbahan kung may hirap sa paghinga o pagbuka ng bibig habang humihinga.',
    ],
    recommendedDurationSec: 20,
  },
  walking: {
    captureFormat: 'video',
    title: 'Paglakad at Binti (15–30s Walking Video)',
    targetBodyPart: 'Apat na Binti at Paglakad (Legs & Gait)',
    aiInstruction: 'Please record the animal walking and standing for 15–30 seconds.',
    defaultFinding: 'Posibleng pilay, hindi pantay na hakbang, o hirap sa paglakad/pagtayo.',
    instructions: [
      'I-record ang hayop habang nakatayo at naglalakad nang 15–30 segundo.',
      'Ipakita ang apat na binti at hakbang mula sa gilid at harap.',
    ],
    recommendedDurationSec: 20,
  },
  behavior: {
    captureFormat: 'video',
    title: 'Kilos at Tindig (15–30s Behavior Video)',
    targetBodyPart: 'Buong Katawan, Tindig, at Pag-uugali',
    aiInstruction: "Please record the animal's posture and behavior for 15–30 seconds.",
    defaultFinding: 'Posibleng panghihina, kakaibang tindig, o paulit-ulit na abnormal na kilos.',
    instructions: [
      'I-record ang buong katawan at pag-uugali nang 15–30 segundo.',
      'Ipakita kung nakakatayo nang maayos o may paulit-ulit na kakaibang kilos.',
    ],
    recommendedDurationSec: 20,
  },
};

function mapKeywordToEvidenceType(rawText: string, category?: string): MovementEvidenceType | null {
  const txt = `${rawText} ${category || ''}`.toLowerCase();
  if (/eye|mata|squint|cloud|ocular|muta/.test(txt)) return 'eye';
  if (/nose|nostril|nasal|muzzle|ilong|sipon|snot/.test(txt)) return 'nose';
  if (/mouth|lip|oral|jaw|saliv|drool|orf|bibig|laway|singaw/.test(txt)) return 'mouth';
  if (/breath|respir|chest|flank|lung|hinga|dibdib|cough|ubo|open-mouth/.test(txt)) return 'breathing';
  if (/walk|limp|gait|leg|hoof|foot|lakad|pilay|paa|binti|stiff|balance/.test(txt)) return 'walking';
  if (/behav|letharg|weak|tremor|stagger|isolat|hina|pagod|tindig|posture|stand/.test(txt)) return 'behavior';
  if (/skin|coat|wound|lesion|scab|hair|wool|parasite|tick|mite|lump|swell|sugat|galis|balat|bukol|pamamaga/.test(txt)) return 'skin_body';
  if (category === 'skin_coat') return 'skin_body';
  if (category === 'behavioral') return 'behavior';
  if (category === 'body_posture') return 'walking';
  if (category === 'nose_mouth') return 'nose';
  return null;
}

function buildGuidedEvidenceRequests(
  rawRequests: unknown,
  observedSymptoms: Array<{ category: string; symptom: string; tagalog: string; evidenceNotes?: string }>,
  riskLevel: VetRiskLevel,
  isFinalStage: boolean,
): GuidedEvidenceItem[] {
  if (isFinalStage || riskLevel === 'EMERGENCY') return [];

  const byType = new Map<MovementEvidenceType, GuidedEvidenceItem>();
  const addType = (
    type: MovementEvidenceType,
    initialFinding?: string,
    aiInstruction?: string,
    priority: 'high' | 'medium' = 'high',
  ) => {
    if (byType.has(type)) return;
    const bp = EVIDENCE_BLUEPRINTS[type];
    const findingText = (initialFinding || '').trim() || bp.defaultFinding;
    const instructionText = (aiInstruction || '').trim() || bp.aiInstruction;
    byType.set(type, {
      id: `ev-${type}`,
      evidenceType: type,
      captureFormat: bp.captureFormat,
      title: bp.title,
      initialFinding: findingText,
      aiInstruction: instructionText,
      targetBodyPart: bp.targetBodyPart,
      instructions: [instructionText, ...bp.instructions.filter((line) => line !== instructionText)].slice(0, 3),
      ...(bp.captureFormat === 'video' ? { recommendedDurationSec: bp.recommendedDurationSec || 20 } : {}),
      priority,
      reasonFromMovement: findingText,
    });
  };

  if (Array.isArray(rawRequests)) {
    for (const item of rawRequests) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const rawType = String(row.evidence_type || row.evidenceType || row.type || '').toLowerCase().trim();
      let resolved: MovementEvidenceType | null = (Object.keys(EVIDENCE_BLUEPRINTS) as MovementEvidenceType[]).includes(rawType as MovementEvidenceType)
        ? (rawType as MovementEvidenceType)
        : mapKeywordToEvidenceType(`${rawType} ${String(row.initial_finding || row.initialFinding || row.ai_instruction || row.reason || '')}`);
      if (!resolved) continue;
      const pri = String(row.priority || '').toLowerCase() === 'medium' ? 'medium' : 'high';
      addType(
        resolved,
        typeof row.initial_finding === 'string' ? row.initial_finding : typeof row.initialFinding === 'string' ? row.initialFinding : undefined,
        typeof row.ai_instruction === 'string' ? row.ai_instruction : typeof row.aiInstruction === 'string' ? row.aiInstruction : undefined,
        pri,
      );
    }
  }

  for (const sym of observedSymptoms) {
    const inferred = mapKeywordToEvidenceType(`${sym.symptom} ${sym.tagalog} ${sym.evidenceNotes || ''}`, sym.category);
    if (inferred) {
      addType(inferred, sym.tagalog || sym.symptom, undefined, 'high');
    }
  }

  return Array.from(byType.values()).slice(0, 4);
}

const ALLOWED_VET_STATUSES: VetAssessmentStatus[] = [
  'NORMAL OBSERVATIONS',
  'POSSIBLE CONDITION',
  'ADDITIONAL PHOTO REQUIRED',
  'ADDITIONAL VIDEO REQUIRED',
  'MORE EVIDENCE NEEDED',
  'ADDITIONAL EVIDENCE NEEDED',
  'FINDINGS CONSISTENT WITH',
  'NOT SUPPORTED BY CURRENT EVIDENCE',
  'URGENT VETERINARY ATTENTION',
];

function normalizeAssessmentStatus(
  raw: unknown,
  fallbackRisk: VetRiskLevel,
  isReassessment: boolean,
  hasSymptoms: boolean,
  isInsufficient: boolean,
  requiredEvidence: GuidedEvidenceItem[] = [],
): VetAssessmentStatus {
  if (fallbackRisk === 'EMERGENCY') return 'URGENT VETERINARY ATTENTION';
  if (isInsufficient) return 'MORE EVIDENCE NEEDED';

  if (!isReassessment && requiredEvidence.length > 0) {
    const hasPhoto = requiredEvidence.some((e) => e.captureFormat === 'photo');
    const hasVideo = requiredEvidence.some((e) => e.captureFormat === 'video');
    if (hasPhoto && hasVideo) return 'MORE EVIDENCE NEEDED';
    if (hasPhoto) return 'ADDITIONAL PHOTO REQUIRED';
    if (hasVideo) return 'ADDITIONAL VIDEO REQUIRED';
  }

  const upper = String(raw || '').trim().toUpperCase();
  if ((ALLOWED_VET_STATUSES as string[]).includes(upper)) {
    return upper as VetAssessmentStatus;
  }
  if (upper === 'CONFIRMED') return 'FINDINGS CONSISTENT WITH';
  if (upper === 'POSSIBLE') return 'POSSIBLE CONDITION';
  if (upper === 'VETERINARY EXAMINATION REQUIRED') {
    return 'POSSIBLE CONDITION';
  }
  if (isReassessment) {
    return hasSymptoms ? 'FINDINGS CONSISTENT WITH' : 'NOT SUPPORTED BY CURRENT EVIDENCE';
  }
  return hasSymptoms ? 'POSSIBLE CONDITION' : 'NORMAL OBSERVATIONS';
}

// In-memory cache to avoid redundant token consumption on similar frames & provide instant fallback on rate limits
const FRAME_RESULT_CACHE = new Map<string, { timestamp: number; base64Sample: string; payload: Record<string, unknown> }>();
const LAST_USER_ASSESSMENT = new Map<string, { timestamp: number; payload: Record<string, unknown> }>();
const VIDEO_SUBMISSION_CACHE = new Map<string, { timestamp: number; payload: Record<string, unknown> }>();

class VisionApiError extends Error {
  constructor(readonly status: number, readonly retryAfterSeconds: number | null, readonly details?: string) {
    super(`Vision API returned HTTP ${status}${details ? `: ${details}` : ''}.`);
    this.name = 'VisionApiError';
  }
}

function parseDurationSeconds(value: string | null): number | null {
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return Math.ceil(numeric);
  const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/gi)];
  if (!parts.length) return null;
  const seconds = parts.reduce((total, part) => {
    const amount = Number(part[1]);
    const unit = part[2].toLowerCase();
    return total + amount * (unit === 'h' ? 3600 : unit === 'm' ? 60 : unit === 'ms' ? 0.001 : 1);
  }, 0);
  return seconds > 0 ? Math.ceil(seconds) : null;
}

function visionRetryAfter(response: Response): number | null {
  const retryAfter = response.headers.get('retry-after');
  const parsedRetryAfter = parseDurationSeconds(retryAfter);
  if (parsedRetryAfter) return parsedRetryAfter;
  if (retryAfter) {
    const retryDate = Date.parse(retryAfter);
    if (Number.isFinite(retryDate)) return Math.max(1, Math.ceil((retryDate - Date.now()) / 1000));
  }
  return parseDurationSeconds(response.headers.get('x-ratelimit-reset-requests'))
    ?? parseDurationSeconds(response.headers.get('x-ratelimit-reset-tokens'));
}

function parseVisionDataUrl(raw: unknown): { mimeType: string; base64: string } | null {
  if (typeof raw !== 'string') return null;
  const match = raw.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length <= 0 || buf.length > MAX_IMAGE_BYTES) return null;
  return { mimeType: match[1].toLowerCase(), base64: match[2] };
}

function respondError(res: VercelResponse, status: number, message: string, code?: string): void {
  res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

function requiredText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[<>\u0000-\u001f]/g, '').trim();
  return clean ? clean.slice(0, maximum) : null;
}

function estimateBase64Difference(a: string, b: string): number {
  if (a === b) return 0;
  const len = Math.min(a.length, b.length, 1200);
  if (len < 100) return 1;
  let diff = 0;
  let samples = 0;
  const offsetA = Math.floor(a.length * 0.25);
  const offsetB = Math.floor(b.length * 0.25);
  for (let i = 0; i < len; i += 12) {
    samples += 1;
    if (a.charCodeAt(offsetA + i) !== b.charCodeAt(offsetB + i)) diff += 1;
  }
  return samples > 0 ? diff / samples : 1;
}

function extractCleanJsonString(raw: string): string {
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

interface LocalMlBoxResult {
  animalVisible: boolean;
  species: 'goat' | 'sheep' | 'unsupported' | 'unknown';
  confidence: number;
  bbox: {
    species: 'goat' | 'sheep';
    label: string;
    riskLevel: 'NORMAL';
    confidence: number;
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  } | null;
}

async function analyzeMovementViaMlServer(
  frames: Array<{ mimeType: string; base64: string; timestampSec: number }>,
  expectedSpecies?: 'goat' | 'sheep' | null,
): Promise<Record<string, any> | null> {
  const mlUrl = (process.env.ML_BACKEND_URL || '').trim().replace(/\/$/, '');
  const mlSecret = (process.env.ML_API_SECRET || '').trim();
  if (!mlUrl || !mlSecret || frames.length < 2) return null;
  try {
    const resp = await fetch(`${mlUrl}/api/v1/vet/analyze-movement`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': mlSecret,
      },
      body: JSON.stringify({
        expected_species: expectedSpecies || null,
        frames: frames.map((f) => ({
          image: `data:${f.mimeType};base64,${f.base64}`,
          timestampSec: f.timestampSec,
        })),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!resp.ok) return null;
    const data = await resp.json() as Record<string, any>;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

async function detectViaLocalMlServer(
  image: VisionImage,
  expectedSpecies?: 'goat' | 'sheep' | null,
): Promise<LocalMlBoxResult | null> {
  const mlUrl = (process.env.ML_BACKEND_URL || '').trim().replace(/\/$/, '');
  const mlSecret = (process.env.ML_API_SECRET || '').trim();
  if (!mlUrl || !mlSecret) return null;
  try {
    const imgBuf = Buffer.from(image.base64, 'base64');
    const boundary = `AlpasVet${Math.random().toString(16).slice(2)}`;
    const multipart = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="scan.jpg"\r\nContent-Type: ${image.mimeType}\r\n\r\n`),
      imgBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const resp = await fetch(`${mlUrl}/api/v1/detect-closeup?expected_species=${expectedSpecies || 'goat'}`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(multipart.length),
        'X-API-Key': mlSecret,
      },
      body: multipart as any,
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return null;
    const data = await resp.json() as {
      animal_visible?: boolean;
      species?: string;
      confidence?: number;
      head_bbox?: { x?: number; y?: number; w?: number; h?: number } | null;
    };
    if (String(data.species || '').toLowerCase() === 'unsupported') {
      return { animalVisible: false, species: 'unsupported', confidence: Number(data.confidence ?? 0.9), bbox: null };
    }
    const isVisible = data.animal_visible === true && Boolean(data.head_bbox);
    const sp: 'goat' | 'sheep' | 'unknown' =
      data.species === 'sheep' ? 'sheep' : data.species === 'goat' ? 'goat' : 'unknown';
    if (!isVisible || sp === 'unknown' || !data.head_bbox) {
      return { animalVisible: false, species: 'unknown', confidence: 0, bbox: null };
    }
    const xPct = Math.max(0, Math.min(97, Number(data.head_bbox.x ?? 0)));
    const yPct = Math.max(0, Math.min(97, Number(data.head_bbox.y ?? 0)));
    const wPct = Math.max(4, Math.min(100 - xPct, Number(data.head_bbox.w ?? 20)));
    const hPct = Math.max(4, Math.min(100 - yPct, Number(data.head_bbox.h ?? 20)));
    return {
      animalVisible: true,
      species: sp,
      confidence: Number(data.confidence ?? 0.85),
      bbox: {
        species: sp,
        label: sp === 'sheep' ? 'Tupa (Sheep)' : 'Kambing (Goat)',
        riskLevel: 'NORMAL',
        confidence: Number(data.confidence ?? 0.85),
        xPct,
        yPct,
        wPct,
        hPct,
      },
    };
  } catch {
    return null;
  }
}

async function requestVisionJson(args: {
  provider: VisionProvider;
  apiKey: string;
  model: string;
  images: VisionImage[];
  instruction: string;
  prompt: string;
  signal: AbortSignal;
  maxTokens: number;
  allowRetry?: boolean;
}): Promise<Record<string, unknown>> {
  const isGemini = args.provider === 'gemini';
  const body = JSON.stringify(isGemini
    ? {
      systemInstruction: { parts: [{ text: args.instruction }] },
      contents: [{
        role: 'user',
        parts: [
          { text: args.prompt },
          ...args.images.map((image) => ({ inlineData: { mimeType: image.mimeType, data: image.base64 } })),
        ],
      }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: args.maxTokens,
        responseMimeType: 'application/json',
      },
    }
    : {
      model: args.model,
      temperature: 0.1,
      max_tokens: args.maxTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: args.instruction },
        {
          role: 'user',
          content: [
            { type: 'text', text: args.prompt },
            ...args.images.map((image) => ({
              type: 'image_url',
              image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
            })),
          ],
        },
      ],
    });

  const url = isGemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:generateContent`
    : 'https://api.groq.com/openai/v1/chat/completions';

  const headers: Record<string, string> = isGemini
    ? { 'x-goog-api-key': args.apiKey, 'Content-Type': 'application/json' }
    : {
      Authorization: `Bearer ${args.apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'AlpasFarm-Veterinary-Scanner/2.0',
    };

  const canRetry = args.allowRetry !== false;
  let response: Response;
  for (let attempt = 0; ; attempt += 1) {
    response = await fetch(url, { method: 'POST', headers, signal: args.signal, body });
    if (response.ok) break;
    if (!canRetry) break;
    if (response.status === 429 && attempt < 1) {
      const waitSec = Math.min(visionRetryAfter(response) ?? 2, 3);
      await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
      continue;
    }
    if (attempt >= 1 || ![500, 502, 503, 504].includes(response.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 600));
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new VisionApiError(response.status, visionRetryAfter(response), errText.slice(0, 200));
  }

  const payload = await response.json() as {
    choices?: Array<{ message?: { content?: unknown } }>;
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  };

  const content = isGemini
    ? payload.candidates?.[0]?.content?.parts?.map((part) => (typeof part.text === 'string' ? part.text : '')).join('').trim()
    : payload.choices?.[0]?.message?.content;

  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Vision API returned empty content.');
  }

  const cleanJson = extractCleanJsonString(content);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJson);
  } catch {
    throw new Error('Vision API returned malformed JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Vision API returned an invalid JSON root.');
  }
  return parsed as Record<string, unknown>;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { respondError(res, 405, 'Hindi suportado ang request na ito.'); return; }

  const token = typeof req.headers.authorization === 'string'
    ? req.headers.authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1]
    : null;
  if (!token) { respondError(res, 401, 'Mag-sign in para magamit ang AI Health Scanner.'); return; }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://hhhagfydxhetspmudyrl.supabase.co';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  let userId: string | null = null;
  const jwtPayload = verifyJwtToken(token);
  if (jwtPayload?.sub) {
    userId = jwtPayload.sub;
  } else if (supabaseUrl && (anonKey || serviceRoleKey)) {
    try {
      const supabaseAuth = createClient(supabaseUrl, anonKey || serviceRoleKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: authData } = await supabaseAuth.auth.getUser(token);
      if (authData?.user) userId = authData.user.id;
    } catch {}
  }

  if (!userId) {
    respondError(res, 401, 'Nag-expire ang session o hindi valid ang token. Mag-sign in muli.');
    return;
  }

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      animalId?: unknown;
      image?: unknown;
      initialPhoto?: unknown;
      additionalPhotos?: Array<{
        id?: unknown;
        evidenceType?: unknown;
        title?: unknown;
        image?: unknown;
      }>;
      frames?: Array<{ image?: unknown; timestampSec?: unknown; sharpnessScore?: unknown }>;
      confidenceThreshold?: unknown;
      scanMethod?: unknown;
      stage?: unknown;
      videoDurationSec?: unknown;
      submissionSignature?: unknown;
      movementScreening?: {
        observations?: string[];
        initialAssessment?: string;
        reasoning?: string;
        domains?: Record<string, string>;
        requiredEvidence?: Array<{ evidenceType?: string; title?: string; targetBodyPart?: string }>;
      } | null;
      evidenceCollected?: Array<{
        evidenceType?: string;
        captureFormat?: string;
        title?: string;
        durationSec?: number;
        frameCount?: number;
      }>;
      initialAssessment?: {
        riskLevel?: string;
        concern?: string;
        initialObservations?: string[];
        observedSymptoms?: Array<{ category?: string; symptom?: string; tagalog?: string; severity?: string }>;
        possibleConditions?: Array<{ condition?: string; category?: string }>;
      };
    };

    const animalId = requiredText(body?.animalId, 64);
    const stage =
      body?.stage === 'species_confirmation'
        ? 'species_confirmation'
        : body?.stage === 'initial_photo_assessment'
          ? 'initial_photo_assessment'
          : body?.stage === 'final_evidence_assessment'
            ? 'final_evidence_assessment'
            : body?.stage === 'movement_screening'
              ? 'movement_screening'
              : body?.stage === 'video_assessment'
                ? 'video_assessment'
                : undefined;
    const confidenceThresholdRaw =
      typeof body?.confidenceThreshold === 'number' && Number.isFinite(body.confidenceThreshold)
        ? body.confidenceThreshold
        : 0.55;
    const confidenceThreshold = Math.max(0.35, Math.min(0.9, confidenceThresholdRaw));
    const scanMethod = body?.scanMethod === 'video_scan' ? 'video_scan'
      : body?.scanMethod === 'photo_upload' ? 'photo_upload'
      : 'live_camera';
    const videoDurationSec = typeof body?.videoDurationSec === 'number' && Number.isFinite(body.videoDurationSec)
      ? Math.max(0, Math.round(body.videoDurationSec))
      : undefined;
    const submissionSignature = requiredText(body?.submissionSignature, 128);
    const initialAssessment = body?.initialAssessment && typeof body.initialAssessment === 'object'
      ? body.initialAssessment
      : null;
    const movementScreeningInput = body?.movementScreening && typeof body.movementScreening === 'object'
      ? body.movementScreening
      : null;
    const evidenceCollected = Array.isArray(body?.evidenceCollected)
      ? body.evidenceCollected.map((e) => ({
        evidenceType: String(e?.evidenceType || 'walking'),
        captureFormat: e?.captureFormat === 'photo' ? 'photo' : e?.captureFormat === 'video' ? 'video' : undefined,
        title: String(e?.title || 'Guided Evidence'),
        ...(typeof e?.durationSec === 'number' ? { durationSec: Math.max(0, Math.round(e.durationSec)) } : {}),
        ...(typeof e?.frameCount === 'number' ? { frameCount: Math.max(1, Math.round(e.frameCount)) } : {}),
      }))
      : [];

    // Prevent duplicate final/video submissions within 45 seconds
    if ((scanMethod === 'video_scan' || stage === 'video_assessment' || stage === 'final_evidence_assessment') && submissionSignature) {
      const dupKey = `${userId}:${submissionSignature}`;
      const prevSub = VIDEO_SUBMISSION_CACHE.get(dupKey);
      if (prevSub && Date.now() - prevSub.timestamp < 45_000) {
        res.status(200).json(prevSub.payload);
        return;
      }
    }

    const rawFrames: Array<{ mimeType: string; base64: string; timestampSec: number }> = [];

    if (Array.isArray(body?.frames) && body.frames.length > 0) {
      for (const item of body.frames) {
        const parsed = parseVisionDataUrl(item?.image);
        if (parsed) {
          const ts = typeof item.timestampSec === 'number' && Number.isFinite(item.timestampSec) ? item.timestampSec : 0;
          rawFrames.push({ ...parsed, timestampSec: ts });
        }
      }
    } else if (body?.image) {
      const parsed = parseVisionDataUrl(body.image);
      if (parsed) {
        rawFrames.push({ ...parsed, timestampSec: 0 });
      }
    }

    const initialPhotoImg = parseVisionDataUrl(body?.initialPhoto);
    const additionalPhotoImgs: VisionImage[] = [];
    if (Array.isArray(body?.additionalPhotos)) {
      for (const item of body.additionalPhotos) {
        const parsed = parseVisionDataUrl(item?.image);
        if (parsed) additionalPhotoImgs.push(parsed);
      }
    }

    if (!rawFrames.length && !initialPhotoImg && additionalPhotoImgs.length === 0) {
      respondError(res, 400, 'Kailangan ng isang malinaw na larawan o video frames ng hayop.');
      return;
    }

    const maxFrames = stage === 'movement_screening'
      ? 8
      : stage === 'video_assessment' || stage === 'final_evidence_assessment' || scanMethod === 'video_scan'
        ? 10
        : 3;
    const selectedFrames: Array<{ mimeType: string; base64: string; timestampSec: number; frameIndex: number }> = [];
    let lastBase64 = '';
    for (let i = 0; i < rawFrames.length; i += 1) {
      const current = rawFrames[i];
      if (selectedFrames.length === 0 || estimateBase64Difference(current.base64, lastBase64) > 0.06 || i === rawFrames.length - 1) {
        selectedFrames.push({ ...current, frameIndex: i });
        lastBase64 = current.base64;
        if (selectedFrames.length >= maxFrames) break;
      }
    }

    const images: VisionImage[] =
      stage === 'final_evidence_assessment'
        ? [
          ...(initialPhotoImg ? [initialPhotoImg] : []),
          ...additionalPhotoImgs,
          ...selectedFrames.map((f) => ({ mimeType: f.mimeType, base64: f.base64 })),
        ].slice(0, 10)
        : selectedFrames.map((f) => ({ mimeType: f.mimeType, base64: f.base64 }));

    if (images.length === 0) {
      respondError(res, 400, 'Walang valid na larawan o video frames na nasuri.');
      return;
    }

    // Check recent similarity cache (only for legacy single-shot polls; skip for staged workflow)
    const cacheKey = `${userId}:${stage || scanMethod}:${images.length}:${images[0].base64.length}`;
    const shouldCheckSimilarityCache =
      stage !== 'species_confirmation' &&
      stage !== 'initial_photo_assessment' &&
      stage !== 'final_evidence_assessment' &&
      stage !== 'video_assessment';
    const cachedEntry = shouldCheckSimilarityCache ? FRAME_RESULT_CACHE.get(cacheKey) : undefined;
    if (
      cachedEntry &&
      Date.now() - cachedEntry.timestamp < 20_000 &&
      estimateBase64Difference(images[0].base64, cachedEntry.base64Sample) < 0.06
    ) {
      res.status(200).json({
        ...cachedEntry.payload,
        scan_method: scanMethod,
      });
      return;
    }

    let animal: any = null;
    const rawExpected = String((body as { expectedSpecies?: unknown })?.expectedSpecies || '').toLowerCase();
    let expectedSpecies: 'goat' | 'sheep' | null = rawExpected === 'sheep'
      ? 'sheep'
      : rawExpected === 'goat'
        ? 'goat'
        : null;
    let previousHistoryText = '';

    const supabaseClient = (supabaseUrl && (serviceRoleKey || anonKey))
      ? createClient(supabaseUrl, serviceRoleKey || anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      : null;

    if (animalId) {
      let animalRows: any[] = [];
      if (supabaseClient) {
        try {
          const { data } = await supabaseClient
            .from('animals')
            .select('id, name, species, archived, tag_id, eartag_number, user_id')
            .eq('id', animalId)
            .eq('user_id', userId)
            .maybeSingle();
          if (data) animalRows = [data];
        } catch {}
      }

      if (!animalRows.length) {
        try {
          animalRows = await dbQuery(
            'SELECT id, name, species, archived, tag_id, eartag_number FROM animals WHERE id = ?',
            [animalId],
          );
        } catch {}
      }

      if (animalRows.length > 0 && !animalRows[0].archived) {
        animal = animalRows[0];
        expectedSpecies = String(animal.species).toLowerCase().includes('sheep')
          ? 'sheep'
          : String(animal.species).toLowerCase().includes('goat')
            ? 'goat'
            : null;

        if (supabaseClient && stage !== 'species_confirmation') {
          try {
            const { data: hist } = await supabaseClient
              .from('camera_health_screenings')
              .select('risk_level, observed_concern, created_at')
              .eq('animal_id', animal.id)
              .order('created_at', { ascending: false })
              .limit(2);
            if (hist && hist.length > 0) {
              previousHistoryText = ` PrevHistory: ${hist.map((h: any) => `${String(h.created_at).split('T')[0]}:${h.risk_level}`).join(',')}.`;
            }
          } catch {}
        }
      }
    }

    if (body && (body as { bboxOnly?: unknown }).bboxOnly === true && images.length > 0) {
      const mlBox = await detectViaLocalMlServer(images[0], expectedSpecies);
      if (mlBox && mlBox.animalVisible && mlBox.bbox) {
        res.status(200).json({
          animal_visible: true,
          species: mlBox.species,
          detected_species: mlBox.species,
          goat_detected: mlBox.species === 'goat',
          bounding_boxes: [mlBox.bbox],
          risk_level: 'NORMAL',
          scan_method: scanMethod,
          analysis_model: 'alpasfarm-local-yolo',
        });
        return;
      }
      res.status(200).json({
        animal_visible: false,
        species: 'unknown',
        detected_species: 'unknown',
        goat_detected: false,
        bounding_boxes: [],
        risk_level: 'NORMAL',
        scan_method: scanMethod,
        analysis_model: 'alpasfarm-local-yolo',
      });
      return;
    }

    const groqApiKey = process.env.GROQ_API_KEY?.trim();
    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    const visionProviders: Array<{ provider: VisionProvider; apiKey: string; model: string }> = [];
    const groqProvider = groqApiKey
      ? {
          provider: 'groq' as const,
          apiKey: groqApiKey,
          model: process.env.GROQ_VISION_MODEL?.trim() || 'qwen/qwen3.8-27b',
        }
      : null;

    if (geminiApiKey) {
      const normalizeVisionModel = (value: string) => value.trim().replace(/^models\//, '');
      const rawGeminiModel = normalizeVisionModel(process.env.GEMINI_VISION_MODEL || '');
      const candidateModels: string[] = [];
      if (rawGeminiModel && !rawGeminiModel.includes('2.5')) {
        candidateModels.push(rawGeminiModel);
      }
      for (const fallback of [
        'gemini-3.1-flash-lite',
        'gemini-flash-lite-latest',
        'gemini-3-flash-preview',
        'gemini-3.5-flash-lite',
      ]) {
        if (!candidateModels.includes(fallback)) {
          candidateModels.push(fallback);
        }
      }
      // Try primary Gemini first, then immediately fall back to fast Groq Vision
      // before trying slower/overloaded secondary Gemini models.
      const [primaryGemini, ...secondaryGemini] = candidateModels;
      if (primaryGemini) {
        visionProviders.push({
          provider: 'gemini',
          apiKey: geminiApiKey,
          model: primaryGemini,
        });
      }
      if (groqProvider) {
        visionProviders.push(groqProvider);
      }
      for (const model of secondaryGemini) {
        visionProviders.push({
          provider: 'gemini',
          apiKey: geminiApiKey,
          model,
        });
      }
    } else if (groqProvider) {
      visionProviders.push(groqProvider);
    }

    // ── STAGE 0/1: LIGHTWEIGHT MULTI-FRAME SPECIES CONFIRMATION ─────────────
    if (stage === 'species_confirmation') {
      const checkFrames = images.slice(0, 3);
      const requiredConsistent = checkFrames.length >= 2 ? 2 : 1;
      const singleFrameMinConf = checkFrames.length === 1 ? Math.max(confidenceThreshold, 0.7) : confidenceThreshold;

      let goatHits = 0;
      let sheepHits = 0;
      let unsupportedHits = 0;
      let bestGoatConf = 0;
      let bestSheepConf = 0;
      let bestUnsupportedConf = 0;

      // Prefer Google Gemini Vision API directly instead of local ML server when configured
      if (!geminiApiKey) {
        const [perFrameMl, mlSeq] = await Promise.all([
          Promise.all(checkFrames.map((img) => detectViaLocalMlServer(img, null))),
          selectedFrames.length >= 2 ? analyzeMovementViaMlServer(selectedFrames.slice(0, 3), null) : Promise.resolve(null),
        ]);

        for (const boxRes of perFrameMl) {
          if (!boxRes) continue;
          if (boxRes.species === 'unsupported') {
            unsupportedHits += 1;
            bestUnsupportedConf = Math.max(bestUnsupportedConf, boxRes.confidence || 0.88);
          } else if (boxRes.animalVisible && boxRes.species === 'goat' && boxRes.confidence >= confidenceThreshold) {
            goatHits += 1;
            bestGoatConf = Math.max(bestGoatConf, boxRes.confidence);
          } else if (boxRes.animalVisible && boxRes.species === 'sheep' && boxRes.confidence >= confidenceThreshold) {
            sheepHits += 1;
            bestSheepConf = Math.max(bestSheepConf, boxRes.confidence);
          }
        }

        const seqSpecies = String(mlSeq?.species || '').toLowerCase();
        if (seqSpecies === 'unsupported') {
          unsupportedHits += 1;
          bestUnsupportedConf = Math.max(bestUnsupportedConf, 0.9);
        } else if (mlSeq?.animal_detected !== false && seqSpecies === 'goat') {
          goatHits += 1;
          bestGoatConf = Math.max(bestGoatConf, 0.72);
        } else if (mlSeq?.animal_detected !== false && seqSpecies === 'sheep') {
          sheepHits += 1;
          bestSheepConf = Math.max(bestSheepConf, 0.72);
        }

        if (unsupportedHits > 0 && unsupportedHits >= goatHits + sheepHits) {
          res.status(200).json({
            stage: 'species_confirmation',
            confirmed: false,
            species: 'unsupported',
            confidence: Number(Math.max(0.85, bestUnsupportedConf).toFixed(3)),
            consistentFrames: unsupportedHits,
            totalFrames: checkFrames.length,
            source: 'yolo_person_guard',
            message: 'Hindi kambing o tupa ang nakikita sa camera. Kambing at Tupa lamang ang sinusuportahan.',
          });
          return;
        }

        if (goatHits >= requiredConsistent && goatHits > sheepHits && bestGoatConf >= singleFrameMinConf) {
          if (expectedSpecies && expectedSpecies !== 'goat') {
            res.status(200).json({
              stage: 'species_confirmation',
              confirmed: false,
              speciesMismatch: true,
              species: 'goat',
              detectedSpecies: 'goat',
              expectedSpecies,
              confidence: Number(bestGoatConf.toFixed(3)),
              consistentFrames: 0,
              totalFrames: checkFrames.length,
              source: 'yolo',
              message: `Hindi tugma ang hayop: Tupa ang napiling alaga${animal?.name ? ` (${animal.name})` : ''}, ngunit Kambing ang nakikita. Paki-scan lamang ang tamang Tupa.`,
            });
            return;
          }
          res.status(200).json({
            stage: 'species_confirmation',
            confirmed: true,
            species: 'goat',
            speciesLabel: 'KAMBING',
            confidence: Number(bestGoatConf.toFixed(3)),
            consistentFrames: goatHits,
            totalFrames: checkFrames.length,
            source: 'yolo',
            message: 'ANIMAL CONFIRMED: KAMBING',
          });
          return;
        }
        if (sheepHits >= requiredConsistent && sheepHits > goatHits && bestSheepConf >= singleFrameMinConf) {
          if (expectedSpecies && expectedSpecies !== 'sheep') {
            res.status(200).json({
              stage: 'species_confirmation',
              confirmed: false,
              speciesMismatch: true,
              species: 'sheep',
              detectedSpecies: 'sheep',
              expectedSpecies,
              confidence: Number(bestSheepConf.toFixed(3)),
              consistentFrames: 0,
              totalFrames: checkFrames.length,
              source: 'yolo',
              message: `Hindi tugma ang hayop: Kambing ang napiling alaga${animal?.name ? ` (${animal.name})` : ''}, ngunit Tupa ang nakikita. Paki-scan lamang ang tamang Kambing.`,
            });
            return;
          }
          res.status(200).json({
            stage: 'species_confirmation',
            confirmed: true,
            species: 'sheep',
            speciesLabel: 'TUPA',
            confidence: Number(bestSheepConf.toFixed(3)),
            consistentFrames: sheepHits,
            totalFrames: checkFrames.length,
            source: 'yolo',
            message: 'ANIMAL CONFIRMED: TUPA',
          });
          return;
        }
      }

      // Lightweight Vision confirmation (uses fastest model first: ~0.7s)
      if (visionProviders.length > 0) {
        const speciesProviders = visionProviders;
        const speciesDeadline = Date.now() + 9_000;
        for (const provider of speciesProviders) {
          const remainingMs = speciesDeadline - Date.now();
          if (remainingMs < 1_500) break;
          try {
            const spRes = await requestVisionJson({
              ...provider,
              images: checkFrames.slice(0, 1),
              signal: AbortSignal.timeout(Math.min(5_500, remainingMs)),
              maxTokens: 220,
              allowRetry: false,
              instruction: `Identify whether a domestic GOAT ("goat") or SHEEP ("sheep") is clearly and consistently visible across all frames.
Rules:
- Humans/faces/hands/clothing or dogs/cats/cars/empty walls MUST return {"animal_visible":false,"human_detected":true_or_false,"species":"unsupported","confidence":0.95,"image_clear":true}.
- Only confirm "goat" or "sheep" if the animal's visual features are genuinely clear across frames.
Return ONLY valid JSON: {"animal_visible":bool,"human_detected":bool,"species":"goat"|"sheep"|"unsupported"|"unknown","confidence":0.0-1.0,"image_clear":bool,"reason":"Tagalog short reason"}`,
              prompt: `Check ${checkFrames.slice(0, 2).length} frame(s) strictly for Goat vs Sheep vs Unsupported.`,
            });
            const vSp = String(spRes.species || '').toLowerCase();
            const vConf = typeof spRes.confidence === 'number' && Number.isFinite(spRes.confidence)
              ? Math.max(0, Math.min(1, spRes.confidence))
              : 0.8;
            if (spRes.human_detected === true || vSp === 'unsupported') {
              res.status(200).json({
                stage: 'species_confirmation',
                confirmed: false,
                species: 'unsupported',
                confidence: Number(vConf.toFixed(3)),
                consistentFrames: checkFrames.length,
                totalFrames: checkFrames.length,
                source: `vision:${provider.provider}`,
                message: 'Hindi kambing o tupa ang nakikita sa camera. Kambing at Tupa lamang ang sinusuportahan.',
              });
              return;
            }
            if (spRes.image_clear === false) {
              res.status(200).json({
                stage: 'species_confirmation',
                confirmed: false,
                species: 'unknown',
                blurryOrDark: true,
                confidence: 0,
                consistentFrames: 0,
                totalFrames: checkFrames.length,
                source: `vision:${provider.provider}`,
                message: String(spRes.reason || 'Malabo o madilim ang kuha. Iharap nang mas malinaw ang hayop.'),
              });
              return;
            }
            if (spRes.animal_visible === true && (vSp === 'goat' || vSp === 'sheep') && vConf >= singleFrameMinConf) {
              if (expectedSpecies && vSp !== expectedSpecies) {
                const expLabel = expectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
                const detLabel = vSp === 'sheep' ? 'Tupa' : 'Kambing';
                res.status(200).json({
                  stage: 'species_confirmation',
                  confirmed: false,
                  speciesMismatch: true,
                  species: vSp,
                  detectedSpecies: vSp,
                  expectedSpecies,
                  confidence: Number(vConf.toFixed(3)),
                  consistentFrames: 0,
                  totalFrames: checkFrames.length,
                  source: `vision:${provider.provider}`,
                  message: `Hindi tugma ang hayop: ${expLabel} ang napiling alaga${animal?.name ? ` (${animal.name})` : ''}, ngunit ${detLabel} ang nakikita. Paki-scan lamang ang tamang ${expLabel}.`,
                });
                return;
              }
              res.status(200).json({
                stage: 'species_confirmation',
                confirmed: true,
                species: vSp,
                speciesLabel: vSp === 'sheep' ? 'TUPA' : 'KAMBING',
                confidence: Number(vConf.toFixed(3)),
                consistentFrames: checkFrames.length,
                totalFrames: checkFrames.length,
                source: `vision:${provider.provider}`,
                message: vSp === 'sheep' ? 'ANIMAL CONFIRMED: TUPA' : 'ANIMAL CONFIRMED: KAMBING',
              });
              return;
            }
            break;
          } catch {
            // Try next Vision provider if available
          }
        }
      }

      res.status(200).json({
        stage: 'species_confirmation',
        confirmed: false,
        species: 'unknown',
        confidence: Number(Math.max(bestGoatConf, bestSheepConf).toFixed(3)),
        consistentFrames: Math.max(goatHits, sheepHits),
        totalFrames: checkFrames.length,
        source: 'yolo',
        message: 'Naghihintay ng malinaw at consistent na kuha ng Kambing o Tupa bago kumuha ng larawan…',
      });
      return;
    }

    // ── STAGE 1: MOVEMENT-FIRST MULTI-FRAME SCREENING ───────────────────────
    if (stage === 'movement_screening') {
      const mlMovement = await analyzeMovementViaMlServer(selectedFrames, expectedSpecies);
      let verifiedSpecies = (mlMovement?.species || 'unknown') as
        | 'goat'
        | 'sheep'
        | 'unsupported'
        | 'unknown';
      let finalStatus: 'normal_monitoring' | 'requires_additional_assessment' | 'urgent_emergency' | 'insufficient_evidence' =
        mlMovement?.status || 'insufficient_evidence';
      const baseObservations: string[] = Array.isArray(mlMovement?.observations) ? mlMovement.observations.map(String) : [];
      let initialAssessmentText = String(mlMovement?.initialAssessment || 'Patuloy ang obserbasyon sa kilos at galaw.');
      let reasoningText = String(mlMovement?.reasoning || '');
      let domains = mlMovement?.domains || {
        walkingAndMovement: 'Sinusuri ang lakad.',
        bodyPosture: 'Sinusuri ang tindig.',
        activityAndBehavior: 'Sinusuri ang aktibidad.',
        respiratoryBehavior: 'Sinusuri ang paghinga.',
      };
      const requiredEvidence = Array.isArray(mlMovement?.requiredEvidence) ? mlMovement.requiredEvidence : [];
      let movementModel = mlMovement ? 'alpasfarm-opencv-flow' : 'movement-unavailable';
      let visionErrorNote: string | null = null;

      // Refine with Vision AI on sampled keyframes whenever frames are clear enough (even if YOLO missed a close-up angle)
      const qualityOkForVision = (mlMovement?.noiseFilterSummary?.qualityScore ?? 60) >= 20;
      if (images.length >= 1 && qualityOkForVision && visionProviders.length > 0) {
        try {
          const mvFrames = images.length <= 4
            ? images
            : [images[0], images[Math.floor(images.length / 2)], images[images.length - 1]];
          const mvInstruction = `You are ALPASFARM Movement Screening AI Vet Specialist. Observe animal species, movement, posture, activity & breathing across sequential frames BEFORE diagnosing.
OpenCV Optical-Flow Telemetry: ${JSON.stringify(mlMovement?.metrics || {})}, NoiseFilter: ${JSON.stringify(mlMovement?.noiseFilterSummary || {})}.
Rules:
- CRITICAL: If a human/person (face, hand, body, clothing) or any non-goat/non-sheep object is the subject in front of the camera, you MUST set "animal_visible":false, "species":"unsupported", and "human_detected":true. Never classify a human as a goat or sheep.
- First check if a goat or sheep is visible ("animal_visible":true/false, "species":"goat"|"sheep"|"unsupported"|"unknown"). Do NOT classify non-animals or humans/dogs/cats as goat/sheep.
- Distinguish actual animal movement/posture from camera movement, shadows, and lighting changes.
- NEVER declare or confirm a disease during movement screening.
- If ANY suspicious walking/limping, abnormal posture, reduced movement/weakness, head/mouth/eye abnormality, or abnormal breathing is seen, set "suspicious_movement":true, list "observations" (Tagalog bullets), "initial_assessment" (plain Tagalog explanation without naming a confirmed disease), "reasoning" (why suspicious movement/appearance was flagged), and select ONLY relevant "requested_evidence_types" from ["eye","nose","mouth","breathing","walking","skin_body"].
- Emergency: if severe respiratory distress, open-mouth breathing with distress, inability to stand, or severe weakness is clearly seen, set "urgent_emergency":true.
Return ONLY valid JSON:
{"animal_visible":bool,"human_detected":bool,"species":"goat"|"sheep"|"unsupported"|"unknown","urgent_emergency":bool,"suspicious_movement":bool,"observations":["Tagalog"],"initial_assessment":"Tagalog","reasoning":"Tagalog","walking_and_movement":"Tagalog","body_posture":"Tagalog","activity_and_behavior":"Tagalog","respiratory_behavior":"Tagalog","requested_evidence_types":["walking"|"breathing"|"eye"|"nose"|"mouth"|"skin_body"]}`;
          let mvResult: Record<string, unknown> | null = null;
          let activeMvProvider: { provider: VisionProvider; model: string } | null = null;
          let lastMvErr: unknown = null;
          const mvDeadline = Date.now() + 24_000;
          for (const candidate of visionProviders) {
            const remainingMs = mvDeadline - Date.now();
            if (remainingMs < 3_000) break;
            try {
              mvResult = await requestVisionJson({
                ...candidate,
                images: mvFrames,
                signal: AbortSignal.timeout(Math.min(11_000, remainingMs)),
                maxTokens: 750,
                allowRetry: false,
                instruction: mvInstruction,
                prompt: `Observe ${mvFrames.length} sequential frame(s) for movement/posture/activity/breathing and verify goat vs sheep.`,
              });
              activeMvProvider = candidate;
              break;
            } catch (err) {
              lastMvErr = err;
              console.warn(`[health-screen] movement ${candidate.provider}:${candidate.model} failed:`, err instanceof Error ? err.message : err);
            }
          }
          if (!mvResult || !activeMvProvider) {
            throw lastMvErr instanceof Error ? lastMvErr : new Error('Vision API unavailable');
          }
          movementModel = `hybrid:opencv+${activeMvProvider.provider}`;
          const mvSp = String(mvResult.species || '').toLowerCase();
          const isUnsupportedOrHuman = mvSp === 'unsupported' || mvResult.human_detected === true;
          if (isUnsupportedOrHuman || mvResult.animal_visible === false) {
            verifiedSpecies = isUnsupportedOrHuman ? 'unsupported' : 'unknown';
            finalStatus = verifiedSpecies === 'unsupported' ? 'normal_monitoring' : 'insufficient_evidence';
            requiredEvidence.length = 0;
            baseObservations.length = 0;
            baseObservations.push(
              verifiedSpecies === 'unsupported'
                ? 'Hindi kambing o tupa ang nakikita sa camera (hal. tao o ibang bagay). Mangyaring itutok ang camera sa aktwal na Kambing o Tupa.'
                : 'Walang malinaw na kambing o tupa na nakikita sa camera.'
            );
          } else if (mvSp === 'goat' || mvSp === 'sheep') {
            verifiedSpecies = mvSp;
            if (finalStatus === 'insufficient_evidence') {
              finalStatus = 'normal_monitoring';
            }
          }

          const isTargetLivestock = verifiedSpecies === 'goat' || verifiedSpecies === 'sheep';
          if (mvResult.urgent_emergency === true && isTargetLivestock) {
            finalStatus = 'urgent_emergency';
          } else if (mvResult.suspicious_movement === true && isTargetLivestock) {
            finalStatus = 'requires_additional_assessment';
          }
          if (isTargetLivestock && Array.isArray(mvResult.observations) && mvResult.observations.length > 0) {
            // Replace generic "No animal detected" if Vision AI confirmed animal
            for (let i = baseObservations.length - 1; i >= 0; i -= 1) {
              if (/no animal|walang natukoy/i.test(baseObservations[i])) {
                baseObservations.splice(i, 1);
              }
            }
            for (const obs of mvResult.observations) {
              const s = String(obs).trim();
              if (s && !baseObservations.includes(s)) baseObservations.push(s);
            }
          }
          if (!isTargetLivestock) {
            initialAssessmentText = verifiedSpecies === 'unsupported'
              ? 'Kambing at tupa lamang ang sinusuportahan ng ALPASFARM AI Health Scanner.'
              : 'Itutok nang malinaw ang camera sa kambing o tupa upang masimulan ang movement screening.';
            reasoningText = typeof mvResult.reasoning === 'string' && mvResult.reasoning.trim()
              ? mvResult.reasoning.trim()
              : (verifiedSpecies === 'unsupported'
                ? 'Tao o hindi suportadong subject ang nakikita sa camera.'
                : 'Walang na-verify na kambing o tupa sa frame.');
            const fallbackDomainMsg = verifiedSpecies === 'unsupported'
              ? 'Unsupported subject sa frame.'
              : 'Walang target na hayop sa frame.';
            domains = {
              walkingAndMovement: fallbackDomainMsg,
              bodyPosture: fallbackDomainMsg,
              activityAndBehavior: fallbackDomainMsg,
              respiratoryBehavior: fallbackDomainMsg,
            };
          } else {
            if (typeof mvResult.initial_assessment === 'string' && mvResult.initial_assessment.trim()) {
              initialAssessmentText = mvResult.initial_assessment.trim();
            }
            if (typeof mvResult.reasoning === 'string' && mvResult.reasoning.trim()) {
              reasoningText = mvResult.reasoning.trim();
            }
            domains = {
              walkingAndMovement: String(mvResult.walking_and_movement || domains.walkingAndMovement),
              bodyPosture: String(mvResult.body_posture || domains.bodyPosture),
              activityAndBehavior: String(mvResult.activity_and_behavior || domains.activityAndBehavior),
              respiratoryBehavior: String(mvResult.respiratory_behavior || domains.respiratoryBehavior),
            };
          }
          const EVIDENCE_DEFAULTS: Record<string, { title: string; targetBodyPart: string; instructions: string[]; recommendedDurationSec: number }> = {
            eye: {
              title: 'A. Eye Examination (Pagsusuri sa Mata)',
              targetBodyPart: 'Mga Mata (Both Eyes & Surrounding Area)',
              instructions: ['I-focus nang malapit ang parehong mata.', 'Ipakita ang paligid ng mga mata para sa pamumula, muta, pamamaga, o pagkalabo.'],
              recommendedDurationSec: 15,
            },
            nose: {
              title: 'B. Nose Examination (Pagsusuri sa Ilong)',
              targetBodyPart: 'Mga Butas ng Ilong at Nguso',
              instructions: ['Ipakita ang dalawang butas ng ilong at nguso.', 'Tingnan kung may sipon o dumi sa paligid ng ilong.'],
              recommendedDurationSec: 15,
            },
            mouth: {
              title: 'C. Mouth Examination (Pagsusuri sa Bibig)',
              targetBodyPart: 'Bibig at Nguso',
              instructions: ['Kunin nang malinaw ang bibig at labi.', 'Tingnan kung may sugat, pamamaga, o labis na paglalaway.'],
              recommendedDurationSec: 15,
            },
            breathing: {
              title: 'D. Breathing Assessment (Pagsusuri sa Paghinga)',
              targetBodyPart: 'Dibdib at Tiyan (Chest & Abdomen)',
              instructions: ['I-record ang galaw ng dibdib at tiyan nang 15–30 segundo.', 'Obserbahan ang bilis o bigat ng paghinga.'],
              recommendedDurationSec: 20,
            },
            walking: {
              title: 'E. Leg and Walking Assessment (Paglakad at mga Binti)',
              targetBodyPart: 'Apat na Binti at Paglakad',
              instructions: ['I-record ang paglakad mula sa gilid at harap/likod nang 15–30 segundo.', 'Obserbahan kung may pilay o hirap sa pagtayo.'],
              recommendedDurationSec: 20,
            },
            skin_body: {
              title: 'F. Skin and Body Assessment (Balat at Katawan)',
              targetBodyPart: 'Apektadong Bahagi ng Balat/Katawan',
              instructions: ['Ilapit ang camera sa apektadong balat o binti.', 'Ipakita ang anumang sugat, galis, paglalagas ng balahibo, o pamamaga.'],
              recommendedDurationSec: 15,
            },
          };
          if (Array.isArray(mvResult.requested_evidence_types) && (verifiedSpecies === 'goat' || verifiedSpecies === 'sheep')) {
            const existingTypes = new Set(requiredEvidence.map((e: any) => e.evidenceType));
            for (const rawType of mvResult.requested_evidence_types) {
              const t = String(rawType);
              if (EVIDENCE_DEFAULTS[t] && !existingTypes.has(t)) {
                existingTypes.add(t);
                requiredEvidence.push({
                  id: `ev-${t}`,
                  evidenceType: t,
                  ...EVIDENCE_DEFAULTS[t],
                  priority: 'high',
                  reasonFromMovement: initialAssessmentText,
                });
              }
            }
          }
          if (requiredEvidence.length > 0 && finalStatus === 'normal_monitoring' && (verifiedSpecies === 'goat' || verifiedSpecies === 'sheep')) {
            finalStatus = 'requires_additional_assessment';
          }
        } catch (err) {
          visionErrorNote = err instanceof Error ? err.message.slice(0, 160) : 'Vision API unavailable';
        }
      }

      res.status(200).json({
        stage: 'movement_screening',
        movement_screening: {
          status: finalStatus,
          species: verifiedSpecies,
          animalCount: verifiedSpecies === 'goat' || verifiedSpecies === 'sheep'
            ? Math.max(mlMovement?.animalCount ?? 0, 1)
            : 0,
          observations: baseObservations,
          initialAssessment: initialAssessmentText,
          reasoning: reasoningText,
          domains,
          noiseFilterSummary: mlMovement?.noiseFilterSummary || {
            cameraMotionDetected: false,
            lightingChangeFiltered: false,
            backgroundNoiseSuppressed: true,
            occlusionHandled: false,
            qualityScore: 65,
          },
          requiredEvidence,
          metrics: mlMovement?.metrics || {
            framesAnalyzed: selectedFrames.length,
            spanSeconds: Number(((selectedFrames[selectedFrames.length - 1]?.timestampSec || 0) - (selectedFrames[0]?.timestampSec || 0)).toFixed(2)),
            animalMotionEnergy: 0,
            gaitAsymmetryScore: 0,
            postureInstabilityScore: 0,
            inactivityRatio: 0,
            respiratoryOscillationScore: 0,
          },
          scanTimestamp: new Date().toISOString(),
          analysisModel: movementModel,
        },
        diagnostics: {
          framesReceived: rawFrames.length,
          framesAnalyzed: selectedFrames.length,
          mlDetectionSource: mlMovement?.detectionSource || (mlMovement ? 'yolo' : 'ml_unreachable'),
          visionProviderNote: visionErrorNote || 'ok',
        },
      });
      return;
    }

    const hasVideoEvidence =
      stage === 'video_assessment' ||
      scanMethod === 'video_scan' ||
      selectedFrames.length > 1 ||
      evidenceCollected.some((e) => e.captureFormat === 'video');
    const isFinalStage = stage === 'final_evidence_assessment' || stage === 'video_assessment';
    const isReassessment =
      isFinalStage ||
      (scanMethod === 'video_scan' && (Boolean(initialAssessment) || Boolean(movementScreeningInput)));
    const isInitialPhotoStage = stage === 'initial_photo_assessment' || !isReassessment;

    // Compact, high-precision veterinary instruction
    const stageRules = isReassessment
      ? `Rules for FINAL EVIDENCE ASSESSMENT (comparing Initial Photo + Collected Close-Up Photos / Video Frames):
- MANDATORY FIRST CHECK: Inspect the pixels of the uploaded images/video frames directly. Ignore any animal name/profile metadata if the pixels do NOT clearly show a living goat or sheep!
- If the video frames or photos show a HUMAN (face, selfie, hand, torso, person), dog, cat, chicken, car, room, empty floor, or blurry object instead of a goat/sheep, you MUST immediately return "animal_visible":false, "human_detected":true, "species":"unsupported", "evidence_quality":"insufficient", "is_final_assessment":false, "risk_level":"NORMAL", "assessment_status":"MORE EVIDENCE NEEDED", and "observed_symptoms":[]. NEVER output a final assessment or healthy status for a human or non-livestock video!
- Only if a GOAT or SHEEP is clearly visible: compare initial assessment observations with the newly submitted photos/videos, verify which suspected signs are visually SUPPORTED across the evidence ("FINDINGS CONSISTENT WITH") vs NOT SUPPORTED ("NOT SUPPORTED BY CURRENT EVIDENCE"), remove duplicates, set "is_final_assessment":true and "required_evidence":[].`
      : `Rules for INITIAL PHOTO-BASED SYMPTOM ASSESSMENT:
- MANDATORY FIRST CHECK: Confirm a living GOAT or SHEEP is clearly visible in the pixels (ignore profile context if contradicted). If a human, dog, cat, or non-goat/sheep object is shown, immediately set "animal_visible":false, "species":"unsupported", "human_detected":true, "evidence_quality":"insufficient".
- Carefully inspect eyes, nose/nostrils, mouth/muzzle, skin/coat, visible wounds, swelling, lesions, discharge, and visible posture.
- CRITICAL CLINICAL RULE: NEVER claim that a single photo can establish internal disease, fever, pneumonia, internal parasites, or respiratory illness.
- If ANY suspicious symptom or possible condition is detected, you MUST select ONLY the necessary evidence items in "required_evidence":
  - Use "eye" (PHOTO) for eye discharge, redness, swelling, cloudiness.
  - Use "nose" (PHOTO) for nasal discharge, nostril lesions, muzzle swelling.
  - Use "mouth" (PHOTO) for oral lesions, swelling, salivation.
  - Use "skin_body" (PHOTO) for wounds, skin lesions, hair loss, scabs, parasites, localized swelling.
  - Use "breathing" (VIDEO 15-30s) ONLY for possible abnormal breathing, chest/abdominal movement, open-mouth breathing.
  - Use "walking" (VIDEO 15-30s) ONLY for limping, uneven gait, difficulty standing/walking, abnormal leg movement.
  - Use "behavior" (VIDEO 15-30s) ONLY for repeated abnormal movement, posture changes, difficulty getting up.
- Do NOT request video when a clear close-up photo is sufficient! Do NOT request unnecessary evidence when no abnormality is observed (return "required_evidence":[] and "assessment_status":"NORMAL OBSERVATIONS").`;

    const instruction = `You are ALPASFARM AI Vet Specialist for Philippine goats & sheep. Inspect visible signs across 5 categories:
1."eye": discharge,redness,swelling,cloudiness,squinting
2."nose_mouth": nasal discharge,drooling,orf/mouth lesions,jaw swelling,open-mouth breathing,coughing
3."skin_coat": wounds,lesions,hair/wool loss,scabs,parasites,lumps
4."body_posture": limping,arched back,unable to stand,head tilt,emaciation,labored/rapid breathing posture
5."behavioral": lethargy,isolation,abnormal movements,severe weakness
General Rules:
${stageRules}
- Even a single mild or moderate visible abnormality MUST be listed in "observed_symptoms" with "risk_level" set to at least "LOW RISK" or "MODERATE RISK".
- STRICT NON-LIVESTOCK / HUMAN GUARD: If a human/person (face, selfie, hands, body) or any non-goat/non-sheep animal/object is the main subject in frame, you MUST set "animal_visible":false, "species":"unsupported", "human_detected":true, "evidence_quality":"insufficient", "observed_symptoms":[], and Tagalog "concern" stating Kambing at Tupa lamang ang sinusuportahan.
- If NO goat/sheep is clear/visible, set "animal_visible":false, "species":"unknown", "evidence_quality":"insufficient", "risk_level":"NORMAL", "assessment_status":"MORE EVIDENCE NEEDED", "observed_symptoms":[], and Tagalog "concern" asking for clearer capture.
- Never claim a condition is CONFIRMED solely from AI visual inspection.
- Allowed "assessment_status" values ONLY: "NORMAL OBSERVATIONS" | "POSSIBLE CONDITION" | "ADDITIONAL PHOTO REQUIRED" | "ADDITIONAL VIDEO REQUIRED" | "MORE EVIDENCE NEEDED" | "FINDINGS CONSISTENT WITH" | "NOT SUPPORTED BY CURRENT EVIDENCE" | "URGENT VETERINARY ATTENTION".
- Emergency: if severe breathing difficulty, open-mouth breathing with distress, inability to stand, or severe weakness is clearly seen, immediately set "risk_level":"EMERGENCY", "vet_examination_recommended":"urgent", "assessment_status":"URGENT VETERINARY ATTENTION", and "required_evidence":[].
Return ONLY valid JSON:
{"animal_visible":bool,"human_detected":bool,"species":"goat"|"sheep"|"unsupported"|"unknown","image_clear":bool,"status":"healthy"|"watch"|"attention","risk_level":"NORMAL"|"LOW RISK"|"MODERATE RISK"|"HIGH RISK"|"EMERGENCY","assessment_status":"NORMAL OBSERVATIONS"|"POSSIBLE CONDITION"|"ADDITIONAL PHOTO REQUIRED"|"ADDITIONAL VIDEO REQUIRED"|"MORE EVIDENCE NEEDED"|"FINDINGS CONSISTENT WITH"|"NOT SUPPORTED BY CURRENT EVIDENCE"|"URGENT VETERINARY ATTENTION","ai_confidence":0-100,"evidence_quality":"high"|"moderate"|"limited"|"insufficient","affected_area":"Tagalog string","concern":"Tagalog summary","initial_observations":["Tagalog bullet"],"explanation":"Tagalog clinical explanation","video_analysis_findings":["Tagalog key finding from video sequence if video was analyzed"],"possible_condition":"Tagalog label","recommendation":"Tagalog vet advice","observed_symptoms":[{"category":"eye"|"nose_mouth"|"skin_coat"|"body_posture"|"behavioral","symptom":"English","tagalog":"Tagalog","severity":"mild"|"moderate"|"severe","confidence":0.9,"evidence_notes":"Tagalog visual note"}],"possible_conditions_detailed":[{"condition":"Name","category":"Category","status":"POSSIBLE CONDITION"|"ADDITIONAL PHOTO REQUIRED"|"ADDITIONAL VIDEO REQUIRED"|"MORE EVIDENCE NEEDED"|"FINDINGS CONSISTENT WITH"|"NOT SUPPORTED BY CURRENT EVIDENCE"|"URGENT VETERINARY ATTENTION","supporting_signs":["Tagalog"],"missing_evidence":["Tagalog"],"additional_assessment_required":["English or Tagalog specific check"],"confidence_level":"possible"|"likely"|"unconfirmed"}],"required_evidence":[{"evidence_type":"eye"|"nose"|"mouth"|"skin_body"|"breathing"|"walking"|"behavior","initial_finding":"Tagalog or English finding from photo","ai_instruction":"Clear actionable farmer instruction","priority":"high"|"medium"}],"temporal_consistency":"Tagalog","vet_examination_recommended":"urgent"|"yes"|"monitoring_only"|"no","recommended_next_actions":["Tagalog step"],"follow_up_instructions":"Tagalog","follow_up_days":3}`;

    const animalContext = animal
      ? `Animal:${animal.name || 'Alaga'}(${expectedSpecies || animal.species},Tag:${animal.tag_id || animal.eartag_number || 'N/A'}).${previousHistoryText}`
      : 'General Scan.';

    const movementContext = movementScreeningInput
      ? ` MOVEMENT SCREENING INITIAL FINDINGS: Observations=${(movementScreeningInput.observations || []).join('; ') || 'none'}. Initial Assessment=${movementScreeningInput.initialAssessment || ''}. Collected Guided Evidence=${evidenceCollected.map((e) => `${e.title} (${e.captureFormat || 'media'})`).join(', ') || 'media sequence'}. Compare initial findings with collected evidence and avoid duplicate signs.`
      : '';

    const initialContext = !movementContext && isReassessment
      ? ` FINAL EVIDENCE REASSESSMENT (${images.length} total evidence image(s): initial photo=${initialPhotoImg ? 'yes' : 'no'}, close-up photos=${additionalPhotoImgs.length}, video keyframes=${selectedFrames.length}${videoDurationSec ? `, ${videoDurationSec}s clip` : ''}). Collected items=${evidenceCollected.map((e) => `${e.title} [${e.captureFormat || 'video'}]`).join(', ') || 'additional evidence'}. Initial screening suspected: ${
        (initialAssessment?.possibleConditions || []).map((c) => c.condition).filter(Boolean).join(', ') || initialAssessment?.concern || 'initial photo signs'
      }. Initial observations: ${
        (initialAssessment?.initialObservations || []).join(', ') ||
        (initialAssessment?.observedSymptoms || []).map((s) => s.tagalog || s.symptom).filter(Boolean).join(', ') ||
        'none'
      }. First verify every frame shows a real goat or sheep (reject if human/unsupported). Compare the initial photo findings against all collected photos/video frames, identify supported vs unsupported symptoms, deduplicate repeated observations, and produce the final assessment.`
      : '';

    const prompt = isReassessment
      ? `First check if a goat or sheep is actually visible (reject humans/non-livestock as unsupported). Evaluate ${images.length} evidence image(s) (initial + additional photos/video frames). ${animalContext}${movementContext}${initialContext} Return Tagalog veterinary JSON.`
      : `First check if a goat or sheep is actually visible (reject humans/non-livestock as unsupported). Evaluate initial photo for ${animalContext} Return Tagalog veterinary JSON with required_evidence (PHOTO for static visible signs, VIDEO for time-dependent signs, empty [] if normal).`;

    let result: Record<string, unknown> | null = null;
    let activeVision: { provider: VisionProvider; model: string } | null = null;
    let lastVisionError: unknown;

    const totalVisionDeadline = Date.now() + 36_000;
    for (let index = 0; index < visionProviders.length; index += 1) {
      const remainingMs = totalVisionDeadline - Date.now();
      if (remainingMs < 3_000) break;
      const candidate = visionProviders[index];
      const perProviderTimeoutMs = candidate.provider === 'groq'
        ? 14_000
        : (hasVideoEvidence ? 16_000 : 12_000);
      try {
        result = await requestVisionJson({
          ...candidate,
          images,
          signal: AbortSignal.timeout(Math.min(perProviderTimeoutMs, remainingMs)),
          maxTokens: 1650,
          allowRetry: index === visionProviders.length - 1,
          instruction,
          prompt,
        });
        activeVision = { provider: candidate.provider, model: candidate.model };
        break;
      } catch (error) {
        lastVisionError = error;
        console.warn(`[health-screen] ${candidate.provider}:${candidate.model} failed:`, error instanceof Error ? error.message : error);
      }
    }

    // If external vision API is temporarily rate-limited (429), combine OpenCV multi-frame analysis + local YOLO honestly
    if (!result || !activeVision) {
      const mlMovement = hasVideoEvidence && selectedFrames.length >= 2
        ? await analyzeMovementViaMlServer(selectedFrames, expectedSpecies)
        : null;
      const mlResult = await detectViaLocalMlServer(images[0], expectedSpecies);

      if (mlMovement && (mlMovement.species === 'goat' || mlMovement.species === 'sheep') && mlMovement.status !== 'insufficient_evidence') {
        const sp = mlMovement.species as 'goat' | 'sheep';
        const mvObs: string[] = Array.isArray(mlMovement.observations) ? mlMovement.observations.map(String) : [];
        const hasAbnormalMovement = mlMovement.status === 'requires_additional_assessment' || mlMovement.status === 'urgent_emergency';
        const fallbackRisk: VetRiskLevel = mlMovement.status === 'urgent_emergency'
          ? 'EMERGENCY'
          : hasAbnormalMovement
            ? 'MODERATE RISK'
            : 'NORMAL';
        const fallbackStatus: VetAssessmentStatus = mlMovement.status === 'urgent_emergency'
          ? 'URGENT VETERINARY ATTENTION'
          : 'ADDITIONAL EVIDENCE NEEDED';

        const videoFindings = [
          mlMovement.domains?.walkingAndMovement,
          mlMovement.domains?.bodyPosture,
          mlMovement.domains?.respiratoryBehavior,
        ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

        res.status(200).json({
          animal_visible: true,
          species: sp,
          detected_species: sp,
          goat_detected: sp === 'goat',
          status: fallbackRisk === 'EMERGENCY' ? 'attention' : 'watch',
          risk_level: fallbackRisk,
          assessment_status: fallbackStatus,
          ai_confidence: hasAbnormalMovement ? 58 : 52,
          evidence_quality: 'limited',
          concern: hasAbnormalMovement
            ? `Naobserbahan sa video motion analysis ang: ${mvObs.join('; ')}. Kailangan ng karagdagang visual inspection dahil puno ang external Vision API quota.`
            : 'Nasuri ng OpenCV motion engine ang video sequence, ngunit limitado ang visual inspection ng mata/ilong/balat dahil puno pansamantala ang Vision API quota.',
          explanation: `${mlMovement.reasoning || ''} Paalala: Hindi kumpleto ang detailed visual inspection ng mata, ilong, at balat habang rate-limited ang Vision LLM.`,
          insufficient_evidence_message: 'Nasuri ang galaw ng video sa local OpenCV engine, ngunit limitado ang microscopic symptom scan dahil puno pansamantala ang Vision API quota (429).',
          possible_condition: hasAbnormalMovement ? 'Posibleng Problema sa Kilos o Paghinga (Kailangan ng Pagsusuri)' : 'Kailangan ng Karagdagang Visual Inspection',
          possible_conditions: hasAbnormalMovement ? mvObs : [],
          possible_conditions_detailed: hasAbnormalMovement
            ? [{
              condition: 'Observable Movement / Posture / Breathing Concern',
              category: 'Movement & Behavior',
              status: fallbackStatus,
              supportingSigns: mvObs,
              missingEvidence: ['Close-up visual confirmation at klinikal na eksaminasyon ng beterinaryo'],
              additionalAssessmentRequired: ['Ulitin ang malinaw na video capture o kumonsulta sa beterinaryo'],
              confidenceLevel: 'unconfirmed',
            }]
            : [],
          affected_area: hasAbnormalMovement ? 'Kilos, tindig, o paghinga' : null,
          recommendation: mlMovement.status === 'urgent_emergency'
            ? 'Tumawag o dalhin agad sa lisensyadong beterinaryo ang alaga.'
            : 'Panatilihing nakahiwalay kung may panghihina at ipasuri sa beterinaryo kung magpatuloy ang senyales.',
          observed_symptoms: [],
          initial_movement_observations: Array.isArray(movementScreeningInput?.observations)
            ? movementScreeningInput.observations
            : mvObs,
          evidence_collected: evidenceCollected,
          video_analysis_findings: videoFindings,
          video_confirmed_findings: [],
          initial_observed_symptoms: [],
          is_video_reassessment: isReassessment,
          video_duration_sec: videoDurationSec,
          frame_observations: selectedFrames.map((f, i) => ({
            frameIndex: i,
            timestampSec: Math.round(f.timestampSec * 10) / 10,
            timestampLabel: `00:${String(Math.floor(f.timestampSec)).padStart(2, '0')}`,
            symptoms: [],
            confidence: 0.6,
            sharpnessScore: 75,
          })),
          temporal_consistency: `Nasuri ang ${selectedFrames.length} frames gamit ang local OpenCV optical-flow engine.`,
          vet_examination_recommended: mlMovement.status === 'urgent_emergency' ? 'urgent' : hasAbnormalMovement ? 'yes' : 'monitoring_only',
          recommended_next_actions: [
            'Suriin nang personal ang mata, ilong, bibig, at hininga ng alaga.',
            'Subukan muli ang pag-submit o kumonsulta sa beterinaryo kung nagpapatuloy ang nakitang kilos.',
          ],
          follow_up_instructions: 'Subaybayan ang kilos sa susunod na 24 oras o magpasuri sa beterinaryo.',
          follow_up_date: new Date(Date.now() + 86400000).toISOString().split('T')[0],
          scan_method: scanMethod,
          analysis_model: 'alpasfarm-opencv-flow',
        });
        return;
      }

      const fallbackUnsupported = mlResult?.species === 'unsupported' || mlMovement?.species === 'unsupported';
      if (mlResult && mlResult.animalVisible && (mlResult.species === 'goat' || mlResult.species === 'sheep')) {
        const msg = 'Natukoy ang hayop sa camera, ngunit puno pansamantala ang AI Vision quota kaya hindi pa nasuri ang mga sintomas.';
        res.status(200).json({
          animal_visible: true,
          species: mlResult.species,
          detected_species: mlResult.species,
          goat_detected: mlResult.species === 'goat',
          status: 'watch',
          risk_level: 'NORMAL',
          assessment_status: 'ADDITIONAL EVIDENCE NEEDED',
          ai_confidence: 35,
          evidence_quality: 'insufficient',
          concern: msg,
          explanation: 'Kailangan ng aktibong Vision AI pass o sapat na multi-frame video sequence upang makapagbigay ng kumpletong visual evaluation.',
          insufficient_evidence_message: 'Puno pansamantala ang AI Vision capacity (429). Subukan muli makalipas ang ilang sandali.',
          possible_condition: 'Kailangan ng karagdagang AI clinical scan',
          possible_conditions: [],
          possible_conditions_detailed: [],
          affected_area: null,
          recommendation: 'Suriin nang personal ang mata, ilong, bibig, balat, at paghinga ng alaga habang naghihintay ng susunod na AI scan.',
          observed_symptoms: [],
          initial_observations: [],
          initial_movement_observations: movementScreeningInput?.observations || [],
          required_evidence: [],
          is_final_assessment: false,
          evidence_collected: evidenceCollected,
          video_analysis_findings: [],
          frame_observations: [],
          temporal_consistency: 'Naka-standby ang internal tracking.',
          vet_examination_recommended: 'monitoring_only',
          recommended_next_actions: [
            'Tingnan kung may muta, sipon, sugat, o hirap sa paghinga.',
            'Subukan muli ang guided scan makalipas ang ilang sandali.',
          ],
          follow_up_instructions: 'Ulitin ang scan kung may nakikitang kakaiba.',
          follow_up_date: new Date(Date.now() + 86400000).toISOString().split('T')[0],
          scan_method: scanMethod,
          analysis_model: 'alpasfarm-local-yolo',
        });
        return;
      }

      const fallbackMsg = fallbackUnsupported
        ? 'Hindi kambing o tupa ang nakikita sa camera (hal. tao o ibang bagay). Kambing at Tupa lamang ang sinusuportahan.'
        : 'Walang sapat o malinaw na ebidensya ng Kambing o Tupa sa nakolektang larawan o video.';
      res.status(200).json({
        animal_visible: false,
        species: fallbackUnsupported ? 'unsupported' : 'unknown',
        detected_species: fallbackUnsupported ? 'unsupported' : 'unknown',
        goat_detected: false,
        status: 'watch',
        risk_level: 'NORMAL',
        assessment_status: 'MORE EVIDENCE NEEDED',
        evidence_quality: 'insufficient',
        concern: fallbackMsg,
        explanation: fallbackMsg,
        insufficient_evidence_message: fallbackUnsupported
          ? 'Itutok ang camera sa aktwal na Kambing o Tupa.'
          : 'Itutok nang mas malinaw at steady ang camera sa Kambing o Tupa sa maliwanag na lugar.',
        possible_condition: fallbackUnsupported ? 'Hindi suportadong subject sa camera' : 'Kailangan ng mas malinaw na ebidensya',
        possible_conditions: [],
        possible_conditions_detailed: [],
        affected_area: null,
        recommendation: fallbackUnsupported
          ? 'Kambing at Tupa lamang ang sinusuportahan ng AI Health Scanner.'
          : 'Kumuha ng malinaw na larawan o mag-record muli habang nakaharap nang maayos ang hayop.',
        observed_symptoms: [],
        initial_observations: [],
        initial_movement_observations: movementScreeningInput?.observations || [],
        required_evidence: [],
        is_final_assessment: false,
        evidence_collected: evidenceCollected,
        video_analysis_findings: [],
        frame_observations: [],
        temporal_consistency: 'Walang sapat na frame continuity.',
        vet_examination_recommended: 'monitoring_only',
        recommended_next_actions: [
          fallbackUnsupported ? 'Itutok ang camera sa Kambing o Tupa.' : 'Kunan muli ng 15–30 segundong video sa maliwanag na lugar.',
        ],
        follow_up_instructions: 'Ulitin ang video capture kapag handa na.',
        follow_up_date: new Date(Date.now() + 86400000).toISOString().split('T')[0],
        scan_method: scanMethod,
        analysis_model: 'alpasfarm-vision-hybrid',
      });
      return;
    }

    const rawSpecies = String(result.species || '').toLowerCase();
    const isHumanFlag = result.human_detected === true;
    const animalVisible = result.animal_visible === true && !(isHumanFlag && rawSpecies !== 'goat' && rawSpecies !== 'sheep');
    const detectedSpecies: 'goat' | 'sheep' | 'unsupported' | 'unknown' =
      rawSpecies === 'unsupported' || (isHumanFlag && rawSpecies !== 'goat' && rawSpecies !== 'sheep')
        ? 'unsupported'
        : rawSpecies === 'goat'
          ? 'goat'
          : rawSpecies === 'sheep'
            ? 'sheep'
            : animalVisible && expectedSpecies
              ? expectedSpecies
              : 'unknown';

    if (expectedSpecies && (detectedSpecies === 'goat' || detectedSpecies === 'sheep') && detectedSpecies !== expectedSpecies) {
      const expLabel = expectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
      const detLabel = detectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
      const mismatchMsg = `Hindi tugma ang uri ng hayop: ${expLabel} ang napiling alaga${animal?.name ? ` (${animal.name})` : ''}, ngunit ${detLabel} ang nakita. Paki-scan lamang ang tamang ${expLabel}.`;
      res.status(200).json({
        animal_visible: false,
        species_mismatch: true,
        expected_species: expectedSpecies,
        species: detectedSpecies,
        detected_species: detectedSpecies,
        goat_detected: detectedSpecies === 'goat',
        status: 'watch',
        risk_level: 'NORMAL',
        evidence_quality: 'insufficient',
        assessment_status: 'MORE EVIDENCE NEEDED',
        concern: mismatchMsg,
        explanation: mismatchMsg,
        insufficient_evidence_message: mismatchMsg,
        possible_condition: `Hindi tugma: ${expLabel} ang napiling alaga`,
        possible_conditions: [],
        possible_conditions_detailed: [],
        affected_area: null,
        recommendation: `Iharap ang tamang ${expLabel}${animal?.name ? ` (${animal.name})` : ''} sa camera o mag-upload ng larawan ng ${expLabel}.`,
        observed_symptoms: [],
        frame_observations: [],
        temporal_consistency: null,
        vet_examination_recommended: 'no',
        recommended_next_actions: [`Siguraduhing ${expLabel} ang nakikita sa kuha.`],
        follow_up_instructions: mismatchMsg,
        follow_up_date: null,
        requires_video_confirmation: false,
        required_checks: [],
        required_evidence: [],
        is_final_assessment: false,
        scan_method: scanMethod,
        analysis_model: 'alpasfarm-species-guard',
      });
      return;
    }

    if (!animalVisible || detectedSpecies === 'unknown' || detectedSpecies === 'unsupported') {
      const isUnsupported = detectedSpecies === 'unsupported' || isHumanFlag;
      const guidanceMsg = requiredText(result.concern, 300)
        || (isUnsupported
          ? 'Hindi kambing o tupa ang nakikita sa camera (hal. tao o ibang bagay). Pakitutok nang diretso ang camera sa aktwal na Kambing o Tupa.'
          : 'Walang malinaw na Kambing o Tupa na nakikita sa camera. Pakitutok nang diretso at malinaw ang camera sa hayop.');
      const noAnimalPayload = {
        animal_visible: false,
        species: isUnsupported ? 'unsupported' : 'unknown',
        detected_species: isUnsupported ? 'unsupported' : 'unknown',
        goat_detected: false,
        status: 'watch',
        risk_level: 'NORMAL',
        assessment_status: 'MORE EVIDENCE NEEDED',
        evidence_quality: 'insufficient',
        concern: guidanceMsg,
        explanation: guidanceMsg,
        insufficient_evidence_message: guidanceMsg,
        possible_condition: isUnsupported ? 'Hindi suportadong subject sa camera' : 'Naghihintay ng malinaw na kuha ng Kambing o Tupa',
        possible_conditions: [],
        possible_conditions_detailed: [],
        affected_area: null,
        recommendation: 'Itutok ang camera sa ulo, mata, katawan, at paa ng Kambing o Tupa sa maliwanag na lugar.',
        observed_symptoms: [],
        frame_observations: [],
        temporal_consistency: null,
        vet_examination_recommended: 'no',
        recommended_next_actions: [
          'Iharap ang camera nang diretso sa Kambing o Tupa (1 hanggang 2 metro ang layo).',
          'Siguraduhing maliwanag ang paligid at hindi natatakpan ang mukha o katawan ng hayop.',
        ],
        follow_up_instructions: 'Kumuha o mag-upload ng malinaw na larawan o video ng aktwal na Kambing o Tupa.',
        follow_up_date: null,
        required_evidence: [],
        is_final_assessment: false,
        scan_method: scanMethod,
        analysis_model: `${activeVision.provider}:${activeVision.model}`,
      };
      FRAME_RESULT_CACHE.set(cacheKey, { timestamp: Date.now(), base64Sample: images[0].base64, payload: noAnimalPayload });
      res.status(200).json(noAnimalPayload);
      return;
    }

    const observedSymptoms = Array.isArray(result.observed_symptoms)
      ? result.observed_symptoms.map((item, idx) => {
        const row = item as Record<string, unknown>;
        return {
          id: `sym-${idx}-${Date.now()}`,
          category: ['eye', 'nose_mouth', 'skin_coat', 'body_posture', 'behavioral'].includes(String(row.category))
            ? String(row.category)
            : 'body_posture',
          symptom: String(row.symptom || 'Observable clinical sign'),
          tagalog: String(row.tagalog || row.symptom || 'Napansing senyales'),
          severity: ['mild', 'moderate', 'severe'].includes(String(row.severity)) ? String(row.severity) : 'mild',
          confidence: typeof row.confidence === 'number' ? row.confidence : 0.88,
          evidenceNotes: String(row.evidence_notes || ''),
        };
      })
      : [];

    let riskLevel: VetRiskLevel = (
      ['NORMAL', 'LOW RISK', 'MODERATE RISK', 'HIGH RISK', 'EMERGENCY'].includes(String(result.risk_level))
        ? String(result.risk_level)
        : observedSymptoms.some((s) => s.severity === 'severe')
          ? 'HIGH RISK'
          : observedSymptoms.some((s) => s.severity === 'moderate')
            ? 'MODERATE RISK'
            : observedSymptoms.length > 0
              ? 'LOW RISK'
              : 'NORMAL'
    ) as VetRiskLevel;

    if (observedSymptoms.length > 0 && riskLevel === 'NORMAL') {
      riskLevel = observedSymptoms.some((s) => s.severity === 'severe')
        ? 'HIGH RISK'
        : observedSymptoms.some((s) => s.severity === 'moderate')
          ? 'MODERATE RISK'
          : 'LOW RISK';
    }

    const status: VisibleStatus =
      riskLevel === 'EMERGENCY' || riskLevel === 'HIGH RISK'
        ? 'attention'
        : riskLevel === 'MODERATE RISK' || riskLevel === 'LOW RISK'
          ? 'watch'
          : 'healthy';

    const concern = requiredText(result.concern, 300)
      || (observedSymptoms.length > 0
        ? observedSymptoms.map((s) => s.tagalog).join(', ')
        : 'Walang nakitang abnormal na sintomas; malinis at aktibo ang anyo ng hayop.');

    const affectedArea = observedSymptoms.length > 0
      ? requiredText(result.affected_area, 120) || observedSymptoms.map((s) => s.category).join(', ')
      : null;

    const possibleCondition = requiredText(result.possible_condition, 240)
      || (riskLevel === 'NORMAL' ? 'Malusog at Normal ang Nakikitang Anyo' : 'Kondisyong Kailangang Subaybayan');

    const recommendation = requiredText(result.recommendation, 500)
      || 'Ipagpatuloy ang regular na pagmamasid at tamang nutrisyon.';

    const evidenceQuality = ['high', 'moderate', 'limited', 'insufficient'].includes(String(result.evidence_quality))
      ? String(result.evidence_quality)
      : (result.image_clear === false ? 'limited' : 'high');

    const requiredEvidence = isInitialPhotoStage && evidenceQuality !== 'insufficient'
      ? buildGuidedEvidenceRequests(result.required_evidence, observedSymptoms, riskLevel, isFinalStage)
      : [];

    const assessmentStatus: VetAssessmentStatus = normalizeAssessmentStatus(
      result.assessment_status,
      riskLevel,
      isReassessment,
      observedSymptoms.length > 0,
      evidenceQuality === 'insufficient',
      requiredEvidence,
    );

    const possibleConditionsDetailed = Array.isArray(result.possible_conditions_detailed)
      ? result.possible_conditions_detailed.map((item) => {
        const row = item as Record<string, unknown>;
        const condStatus: VetAssessmentStatus = normalizeAssessmentStatus(
          row.status,
          riskLevel,
          isReassessment,
          observedSymptoms.length > 0,
          evidenceQuality === 'insufficient',
          requiredEvidence,
        );
        const additionalReqs = Array.isArray(row.additional_assessment_required) && row.additional_assessment_required.length > 0
          ? row.additional_assessment_required.map(String)
          : requiredEvidence.length > 0
            ? requiredEvidence.map((ev) => ev.aiInstruction)
            : [
              'Suriin nang malapitan ang mata, ilong, bibig, at balat.',
              'Kung may problema sa paghinga o paglakad, mag-record ng 15–30 segundong video.',
            ];
        return {
          condition: String(row.condition || 'Posibleng kondisyon'),
          category: String(row.category || 'Veterinary Consideration'),
          status: condStatus,
          supportingSigns: Array.isArray(row.supporting_signs) ? row.supporting_signs.map(String) : [],
          missingEvidence: Array.isArray(row.missing_evidence) && row.missing_evidence.length > 0
            ? row.missing_evidence.map(String)
            : ['Kumpirmasyon ng lisensyadong beterinaryo at pagkuha ng temperatura'],
          additionalAssessmentRequired: additionalReqs,
          confidenceLevel: ['possible', 'likely', 'unconfirmed'].includes(String(row.confidence_level))
            ? String(row.confidence_level)
            : 'possible',
        };
      })
      : [];

    const aiConfidence = typeof result.ai_confidence === 'number' && Number.isFinite(result.ai_confidence)
      ? Math.max(10, Math.min(99, Math.round(result.ai_confidence)))
      : (observedSymptoms.length > 0 ? 84 : 91);

    const explanation = requiredText(result.explanation, 600)
      || (isReassessment
        ? `Nasuri ang ${images.length} nakolektang larawan/frames at inihambing sa paunang pagsusuri. ${concern}`
        : concern);

    const initialObservations = Array.isArray(result.initial_observations) && result.initial_observations.length > 0
      ? result.initial_observations.map(String)
      : isReassessment && Array.isArray(initialAssessment?.initialObservations) && initialAssessment.initialObservations.length > 0
        ? initialAssessment.initialObservations.map(String)
        : observedSymptoms.length > 0
          ? observedSymptoms.map((s) => `${s.tagalog}${s.evidenceNotes ? ` — ${s.evidenceNotes}` : ''}`)
          : [concern];

    const videoAnalysisFindings = hasVideoEvidence
      ? (Array.isArray(result.video_analysis_findings) && result.video_analysis_findings.length > 0
        ? result.video_analysis_findings.map(String)
        : observedSymptoms.map((s) => `${s.tagalog}${s.evidenceNotes ? ` — ${s.evidenceNotes}` : ''}`))
      : [];

    const frameObservations = selectedFrames.map((frame, index) => {
      const sec = Math.round(frame.timestampSec * 10) / 10;
      const mins = Math.floor(sec / 60);
      const remSecs = Math.floor(sec % 60);
      const label = hasVideoEvidence
        ? `${String(mins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`
        : new Date().toLocaleTimeString('fil-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return {
        frameIndex: index,
        timestampSec: sec,
        timestampLabel: label,
        symptoms: observedSymptoms.map((s) => s.tagalog),
        confidence: 0.92,
        sharpnessScore: 88,
      };
    });

    const vetExaminationRecommended = ['urgent', 'yes', 'monitoring_only', 'no'].includes(String(result.vet_examination_recommended))
      ? String(result.vet_examination_recommended)
      : (riskLevel === 'EMERGENCY' ? 'urgent' : riskLevel === 'HIGH RISK' || riskLevel === 'MODERATE RISK' ? 'yes' : 'monitoring_only');

    const recommendedNextActions = Array.isArray(result.recommended_next_actions) && result.recommended_next_actions.length > 0
      ? result.recommended_next_actions.map(String)
      : [recommendation];

    const followUpDays = typeof result.follow_up_days === 'number' && result.follow_up_days >= 0
      ? result.follow_up_days
      : (riskLevel === 'NORMAL' ? 7 : 2);
    const followUpDateObj = new Date();
    followUpDateObj.setDate(followUpDateObj.getDate() + followUpDays);
    const followUpDateStr = followUpDateObj.toISOString().split('T')[0];

    const followUpInstructions = requiredText(result.follow_up_instructions, 350)
      || `Muling suriin ang alaga pagkaraan ng ${followUpDays} araw o agad kapag may pagbabago sa kilos at gana sa pagkain.`;

    if ((riskLevel === 'HIGH RISK' || riskLevel === 'EMERGENCY') && animal && supabaseClient) {
      try {
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: existingAlert } = await supabaseClient
          .from('health_alerts')
          .select('id')
          .eq('user_id', userId)
          .eq('animal_id', animal.id)
          .eq('is_resolved', false)
          .gte('created_at', oneDayAgo)
          .limit(1);

        if (!existingAlert || existingAlert.length === 0) {
          const alertMessage = `${riskLevel}: May nakitang senyales kay ${animal.name} (${concern}). ${recommendation}`;
          await supabaseClient.from('health_alerts').insert({
            user_id: userId,
            animal_id: animal.id,
            alert_type: riskLevel === 'EMERGENCY' ? 'emergency_health_concern' : 'high_risk_health_screening',
            severity: riskLevel === 'EMERGENCY' ? 'critical' : 'warning',
            message: alertMessage,
            is_read: false,
            is_resolved: false,
          });
        }
      } catch {}
    }

    const adminClient = getSupabaseServiceRole();
    if (adminClient && (riskLevel === 'MODERATE RISK' || riskLevel === 'HIGH RISK' || riskLevel === 'EMERGENCY')) {
      const speciesLabel = detectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
      const isCrit = riskLevel === 'EMERGENCY';
      const animalLabel = animal?.name ? `${animal.name} (${animal.tag_id || animal.id})` : `${speciesLabel} Scan`;
      void recordAndSendAutomatedNotification(adminClient, {
        userId,
        type: 'Health',
        title: `AI Health Scanner (${riskLevel}): ${animalLabel}`,
        message: `Resulta ng pagsusuri para sa ${speciesLabel}: ${concern}. ${recommendation}`,
        priority: isCrit ? 'Critical' : 'Warning',
        severity: isCrit ? 'critical' : 'warning',
        link: animal?.id ? `/animals/${animal.id}` : '/health-screening',
        animalId: animal?.id || null,
        relatedType: 'health',
        eventKey: submissionSignature ? `ai-screen:${userId}:${submissionSignature}:${riskLevel}` : null,
        metadata: {
          animalTag: animal?.tag_id || null,
          animalName: animal?.name || null,
          species: speciesLabel,
          condition: possibleCondition || concern,
          recommendedAction: recommendation,
        },
      }).catch(() => {});
    }

    const finalPayload: Record<string, unknown> = {
      animal_visible: true,
      species: detectedSpecies,
      detected_species: detectedSpecies,
      goat_detected: detectedSpecies === 'goat',
      bounding_boxes: [],
      status,
      risk_level: riskLevel,
      assessment_status: assessmentStatus,
      ai_confidence: aiConfidence,
      evidence_quality: evidenceQuality,
      concern,
      explanation,
      possible_condition: possibleCondition,
      possible_conditions: observedSymptoms.map((s) => s.tagalog),
      possible_conditions_detailed: possibleConditionsDetailed,
      affected_area: affectedArea,
      recommendation,
      observed_symptoms: observedSymptoms,
      initial_observations: initialObservations,
      initial_movement_observations: Array.isArray(movementScreeningInput?.observations)
        ? movementScreeningInput.observations
        : [],
      required_evidence: requiredEvidence,
      is_final_assessment: isFinalStage,
      evidence_collected: evidenceCollected,
      video_analysis_findings: videoAnalysisFindings,
      video_confirmed_findings: isReassessment ? observedSymptoms : [],
      initial_observed_symptoms: isReassessment && Array.isArray(initialAssessment?.observedSymptoms)
        ? initialAssessment.observedSymptoms
        : undefined,
      is_video_reassessment: isReassessment,
      video_duration_sec: videoDurationSec,
      frame_observations: frameObservations,
      temporal_consistency: result.temporal_consistency || (hasVideoEvidence ? 'Na-obserbahan ang mga sintomas sa sunod-sunod na video frames.' : 'Malinaw na nasuri ang larawan ng hayop.'),
      vet_examination_recommended: vetExaminationRecommended,
      recommended_next_actions: recommendedNextActions,
      follow_up_instructions: followUpInstructions,
      follow_up_date: followUpDateStr,
      scan_method: scanMethod,
      analysis_model: `${activeVision.provider}:${activeVision.model}`,
    };

    if (shouldCheckSimilarityCache) {
      FRAME_RESULT_CACHE.set(cacheKey, { timestamp: Date.now(), base64Sample: images[0].base64, payload: finalPayload });
    }
    LAST_USER_ASSESSMENT.set(userId, { timestamp: Date.now(), payload: finalPayload });
    if ((scanMethod === 'video_scan' || isFinalStage) && submissionSignature) {
      VIDEO_SUBMISSION_CACHE.set(`${userId}:${submissionSignature}`, { timestamp: Date.now(), payload: finalPayload });
    }

    void reportSystemServiceState({
      serviceKey: 'ai_health_scanner_api',
      healthy: true,
      offlineTitle: 'Hindi Available ang AI Health Scanner API',
      offlineMessage: 'Pansamantalang hindi makasagot ang AI Health Scanner.',
      recoveryTitle: 'Bumalik na Online ang AI Health Scanner API',
      recoveryMessage: 'Handa nang gumana muli ang AI Health Scanner para sa kawan.',
      link: '/health-screening',
    }).catch(() => {});

    res.status(200).json(finalPayload);
  } catch (error) {
    console.error('[health-screen] Request failed:', error instanceof Error ? error.message : 'unknown error');
    void reportSystemServiceState({
      serviceKey: 'ai_health_scanner_api',
      healthy: false,
      errorDetail: error instanceof Error ? error.message : 'AI Health Scanner API failure',
      offlineTitle: 'Hindi Available ang AI Health Scanner API',
      offlineMessage: 'Nakaranas ng kritikal na error ang AI Health Scanner API habang nagsusuri.',
      recoveryTitle: 'Bumalik na Online ang AI Health Scanner API',
      recoveryMessage: 'Handa nang gumana muli ang AI Health Scanner para sa kawan.',
      link: '/health-screening',
    }).catch(() => {});
    if (error instanceof SyntaxError) { respondError(res, 400, 'Hindi mabasa ang request.'); return; }
    respondError(res, 503, 'Hindi available ang scan sa ngayon. Awtomatikong susubok muli.');
  }
}

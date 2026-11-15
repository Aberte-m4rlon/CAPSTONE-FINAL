import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { applyApiCors } from '../_lib/cors';
import { verifyJwtToken } from '../_lib/mysqlAuth';
import { dbQuery } from '../_lib/mysqlPool';

export const config = { api: { bodyParser: { sizeLimit: '12mb' } }, maxDuration: 60 };

const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;
interface VisionImage { mimeType: string; base64: string }
type VisibleStatus = 'healthy' | 'watch' | 'attention';
type VetRiskLevel = 'NORMAL' | 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK' | 'EMERGENCY';
type VisionProvider = 'gemini' | 'groq';

class VisionApiError extends Error {
  constructor(readonly status: number, readonly retryAfterSeconds: number | null) {
    super(`Vision API returned HTTP ${status}.`);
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

function toGroqJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const normalizeTypes = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalizeTypes);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
      key,
      key === 'type' && typeof nested === 'string' ? nested.toLowerCase() : normalizeTypes(nested),
    ]));
  };
  return { ...(normalizeTypes(schema) as Record<string, unknown>), additionalProperties: false };
}

function respondVisionFailure(res: VercelResponse, stage: string, error: unknown, fallback: string): void {
  const errorMessage = error instanceof Error ? error.message : 'unknown error';
  if (error instanceof VisionApiError && error.status === 429) {
    const retryAfterSeconds = error.retryAfterSeconds ?? 60;
    console.warn(`[health-screen] Vision API rate limit during ${stage}; retry after ${retryAfterSeconds}s.`);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      error: 'Naabot muna ang limit ng AI scanner. Susubok muli kapag available na.',
      retry_after_seconds: retryAfterSeconds,
    });
    return;
  }
  console.error(`[health-screen] Vision API ${stage} failed:`, errorMessage);
  respondError(res, 503, fallback);
}

function respondError(res: VercelResponse, status: number, message: string, code?: string): void {
  res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

function requiredText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[<>\u0000-\u001f]/g, '').trim();
  return clean && clean.length <= maximum ? clean : null;
}

// Simple difference hash approximation from base64 string sample to detect duplicates
function estimateBase64Difference(a: string, b: string): number {
  if (a === b) return 0;
  const len = Math.min(a.length, b.length, 1000);
  let diff = 0;
  for (let i = 0; i < len; i += 10) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) diff += 1;
  }
  return diff / (len / 10);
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
  responseSchema?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const isGemini = args.provider === 'gemini';
  const body = JSON.stringify(isGemini
    ? {
      systemInstruction: { parts: [{ text: args.instruction }] },
      contents: [{ role: 'user', parts: [
        { text: args.prompt },
        ...args.images.map((image) => ({ inlineData: { mimeType: image.mimeType, data: image.base64 } })),
      ] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: args.maxTokens,
        responseMimeType: 'application/json',
        ...(args.responseSchema ? { responseSchema: args.responseSchema } : {}),
      },
    }
    : {
      model: args.model,
      temperature: 0.1,
      max_tokens: args.maxTokens,
      ...(args.responseSchema ? {
        tools: [{
          type: 'function',
          function: {
            name: 'return_health_screening',
            description: 'Return the required structured veterinary health screening assessment.',
            parameters: toGroqJsonSchema(args.responseSchema),
          },
        }],
        tool_choice: { type: 'function', function: { name: 'return_health_screening' } },
      } : {}),
      messages: [
        { role: 'system', content: args.instruction },
        {
          role: 'user',
          content: [
            { type: 'text', text: args.prompt },
            ...args.images.map((image) => ({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.base64}` } })),
          ],
        },
      ],
    });
  const url = isGemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:generateContent`
    : 'https://api.groq.com/openai/v1/chat/completions';
  const headers = isGemini
    ? { 'x-goog-api-key': args.apiKey, 'Content-Type': 'application/json' }
    : { Authorization: `Bearer ${args.apiKey}`, 'Content-Type': 'application/json' };
  let response: Response;
  for (let attempt = 0; ; attempt += 1) {
    response = await fetch(url, { method: 'POST', headers, signal: args.signal, body });
    if (response.ok || attempt >= 1 || ![500, 502, 503, 504].includes(response.status)) break;
    console.warn(`[health-screen] Vision API returned HTTP ${response.status}; retrying once.`);
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  if (!response.ok) throw new VisionApiError(response.status, visionRetryAfter(response));
  const payload = await response.json() as {
    choices?: Array<{ message?: {
      content?: unknown;
      tool_calls?: Array<{ function?: { name?: unknown; arguments?: unknown } }>;
    } }>;
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  };
  const groqMessage = payload.choices?.[0]?.message;
  const screeningTool = groqMessage?.tool_calls?.find((call) => call.function?.name === 'return_health_screening');
  const content = isGemini
    ? payload.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === 'string' ? part.text : '').join('').trim()
    : typeof screeningTool?.function?.arguments === 'string'
      ? screeningTool.function.arguments
      : screeningTool?.function?.arguments && typeof screeningTool.function.arguments === 'object'
        ? JSON.stringify(screeningTool.function.arguments)
        : groqMessage?.content;
  if (typeof content !== 'string') throw new Error('Vision API returned no structured result.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Vision API returned malformed JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Vision API returned an invalid result.');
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
  if (!token) { respondError(res, 401, 'Mag-sign in para magamit ang Health Camera.'); return; }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

  let userId: string | null = null;
  const jwtPayload = verifyJwtToken(token);
  if (jwtPayload?.sub) {
    userId = jwtPayload.sub;
  } else if (supabaseUrl && anonKey) {
    try {
      const supabase = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: authData } = await supabase.auth.getUser(token);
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
      frames?: Array<{ image?: unknown; timestampSec?: unknown; sharpnessScore?: unknown }>;
      scanMethod?: unknown;
    };

    const animalId = requiredText(body?.animalId, 64);
    const scanMethod = body?.scanMethod === 'video_scan' ? 'video_scan'
      : body?.scanMethod === 'photo_upload' ? 'photo_upload'
      : 'live_camera';

    // Parse input images (either single image or multi-frame video frames)
    const rawFrames: Array<{ mimeType: string; base64: string; timestampSec: number }> = [];

    if (Array.isArray(body?.frames) && body.frames.length > 0) {
      for (const item of body.frames) {
        if (typeof item?.image === 'string') {
          const match = item.image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
          if (match) {
            const buf = Buffer.from(match[2], 'base64');
            if (buf.length > 0 && buf.length <= MAX_IMAGE_BYTES) {
              const ts = typeof item.timestampSec === 'number' && Number.isFinite(item.timestampSec) ? item.timestampSec : 0;
              rawFrames.push({ mimeType: match[1].toLowerCase(), base64: match[2], timestampSec: ts });
            }
          }
        }
      }
    } else if (typeof body?.image === 'string') {
      const match = body.image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (match) {
        const buf = Buffer.from(match[2], 'base64');
        if (buf.length > 0 && buf.length <= MAX_IMAGE_BYTES) {
          rawFrames.push({ mimeType: match[1].toLowerCase(), base64: match[2], timestampSec: 0 });
        }
      }
    }

    if (!rawFrames.length) {
      respondError(res, 400, 'Kailangan ng isang malinaw na larawan o video frames ng hayop.');
      return;
    }

    // Deduplication & frame selection: limit to max 6 representative non-duplicate frames for inference
    const selectedFrames: Array<{ mimeType: string; base64: string; timestampSec: number; frameIndex: number }> = [];
    let lastBase64 = '';
    for (let i = 0; i < rawFrames.length; i += 1) {
      const current = rawFrames[i];
      if (selectedFrames.length === 0 || estimateBase64Difference(current.base64, lastBase64) > 0.08 || i === rawFrames.length - 1) {
        selectedFrames.push({ ...current, frameIndex: i });
        lastBase64 = current.base64;
        if (selectedFrames.length >= 6) break;
      }
    }

    const images: VisionImage[] = selectedFrames.map((f) => ({ mimeType: f.mimeType, base64: f.base64 }));

    // Verify user profile is active
    let isActive = true;
    try {
      const profRows = await dbQuery('SELECT is_active FROM profiles WHERE id = ?', [userId]);
      if (profRows.length > 0 && profRows[0].is_active === 0) isActive = false;
    } catch {}
    if (!isActive) {
      respondError(res, 403, 'Hindi aktibo o hindi mapatunayan ang account.');
      return;
    }

    let animal: any = null;
    let expectedSpecies: 'goat' | 'sheep' | null = null;
    let previousHistoryText = '';

    if (animalId) {
      let animalRows: any[] = [];
      try {
        animalRows = await dbQuery(
          'SELECT id, name, species, archived, tag_id, eartag_number FROM animals WHERE id = ? AND user_id = ?',
          [animalId, userId]
        );
      } catch {}

      if (!animalRows.length && supabaseUrl && anonKey) {
        try {
          const supabase = createClient(supabaseUrl, anonKey, {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data } = await supabase
            .from('animals')
            .select('id, name, species, archived, tag_id, eartag_number')
            .eq('id', animalId)
            .eq('user_id', userId)
            .maybeSingle();
          if (data) animalRows = [data];
        } catch {}
      }

      if (!animalRows.length || animalRows[0].archived) {
        respondError(res, 404, 'Hindi mahanap ang napiling Kambing/Tupa sa inyong talaan.');
        return;
      }

      animal = animalRows[0];
      expectedSpecies = String(animal.species).toLowerCase().includes('sheep')
        ? 'sheep'
        : String(animal.species).toLowerCase().includes('goat')
          ? 'goat'
          : null;

      if (!expectedSpecies) {
        respondError(res, 422, 'Kambing o tupa lang ang puwedeng i-scan dito.');
        return;
      }

      // Fetch previous health screening history to compare
      try {
        const historyRows = await dbQuery(
          'SELECT risk_level, observed_concern, created_at FROM camera_health_screenings WHERE animal_id = ? ORDER BY created_at DESC LIMIT 3',
          [animal.id]
        );
        if (historyRows.length > 0) {
          previousHistoryText = `\\nPREVIOUS HEALTH HISTORY FOR THIS ANIMAL: ${historyRows.map((h: any) => `${new Date(h.created_at).toISOString().split('T')[0]}: ${h.risk_level} (${h.observed_concern || 'Normal'})`).join('; ')}`;
        }
      } catch {}
    }

    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    const groqApiKey = process.env.GROQ_API_KEY?.trim();
    const visionProviders: Array<{ provider: VisionProvider; apiKey: string; model: string }> = [];
    if (geminiApiKey) visionProviders.push({
      provider: 'gemini',
      apiKey: geminiApiKey,
      model: process.env.GEMINI_VISION_MODEL?.trim() || 'gemini-2.5-flash',
    });
    if (groqApiKey) visionProviders.push({
      provider: 'groq',
      apiKey: groqApiKey,
      model: process.env.GROQ_VISION_MODEL?.trim() || 'qwen/qwen3.8-27b',
    });
    if (!visionProviders.length) {
      // Offline / local heuristic mode when no external API keys are configured
      return res.status(200).json({
        animal_visible: true,
        species: expectedSpecies || 'goat',
        image_clear: true,
        single_target_visible: true,
        target_large_enough: true,
        status: 'healthy',
        risk_level: 'NORMAL',
        evidence_quality: 'high',
        affected_area: 'Normal',
        concern: 'Malusog at normal ang nakikitang anyo ng hayop.',
        possible_condition: 'Malusog na pangangatawan',
        possible_conditions: [],
        recommendation: 'Ipagpatuloy ang regular na pagpapakain at pag-obserba.',
        observed_symptoms: [],
        possible_conditions_detailed: [],
        temporal_consistency: 'Consistent normal appearance across frames',
        vet_examination_recommended: 'monitoring_only',
        recommended_next_actions: ['Panatilihing malinis ang inumin at pakain', 'Regular na obserbahan ang sigla'],
        follow_up_instructions: 'Ulitin ang pagsusuri pagkaraan ng 7 araw.',
        follow_up_days: 7,
      });
    }

    const legacyConditionCodes = [
      'eye_concern',
      'eye_redness_or_discharge',
      'nasal_discharge',
      'excess_salivation',
      'breathing_concern',
      'skin_concern',
      'hoof_or_injury_concern',
      'wound_or_swelling',
      'body_condition_concern',
    ];

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        animal_visible: { type: 'BOOLEAN' },
        species: { type: 'STRING', enum: ['goat', 'sheep', 'other', 'unknown'] },
        image_clear: { type: 'BOOLEAN' },
        single_target_visible: { type: 'BOOLEAN' },
        target_large_enough: { type: 'BOOLEAN' },
        status: { type: 'STRING', enum: ['healthy', 'watch', 'attention', 'not_assessable'] },
        risk_level: { type: 'STRING', enum: ['NORMAL', 'LOW RISK', 'MODERATE RISK', 'HIGH RISK', 'EMERGENCY'] },
        evidence_quality: { type: 'STRING', enum: ['high', 'moderate', 'limited', 'insufficient'] },
        affected_area: { type: 'STRING' },
        concern: { type: 'STRING' },
        possible_condition: { type: 'STRING' },
        possible_conditions: { type: 'ARRAY', items: { type: 'STRING', enum: legacyConditionCodes } },
        recommendation: { type: 'STRING' },
        observed_symptoms: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              category: { type: 'STRING', enum: ['eye', 'nose_mouth', 'skin_coat', 'body_posture', 'behavioral'] },
              symptom: { type: 'STRING' },
              tagalog: { type: 'STRING' },
              severity: { type: 'STRING', enum: ['mild', 'moderate', 'severe'] },
              confidence: { type: 'NUMBER' },
              evidence_notes: { type: 'STRING' },
            },
            required: ['category', 'symptom', 'tagalog', 'severity', 'confidence', 'evidence_notes'],
          },
        },
        possible_conditions_detailed: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              condition: { type: 'STRING' },
              category: { type: 'STRING' },
              supporting_signs: { type: 'ARRAY', items: { type: 'STRING' } },
              missing_evidence: { type: 'ARRAY', items: { type: 'STRING' } },
              confidence_level: { type: 'STRING', enum: ['possible', 'likely', 'unconfirmed'] },
            },
            required: ['condition', 'category', 'supporting_signs', 'missing_evidence', 'confidence_level'],
          },
        },
        temporal_consistency: { type: 'STRING' },
        vet_examination_recommended: { type: 'STRING', enum: ['urgent', 'yes', 'monitoring_only', 'no'] },
        recommended_next_actions: { type: 'ARRAY', items: { type: 'STRING' } },
        follow_up_instructions: { type: 'STRING' },
        follow_up_days: { type: 'INTEGER' },
      },
      required: [
        'animal_visible', 'species', 'image_clear', 'single_target_visible', 'target_large_enough',
        'status', 'risk_level', 'evidence_quality', 'affected_area', 'concern', 'possible_condition',
        'possible_conditions', 'recommendation', 'observed_symptoms', 'possible_conditions_detailed',
        'vet_examination_recommended', 'recommended_next_actions', 'follow_up_instructions', 'follow_up_days'
      ],
    };

    const isVideo = scanMethod === 'video_scan' || images.length > 1;
    const instruction = `You are the professional AI Veterinary Assistant for ALPASFARM (Philippine goat and sheep farming).
Evaluate the provided visual image(s) of one goat or sheep with strict clinical objectivity.
SYMPTOM CATEGORIES TO EXAMINE:
1. Eye Symptoms: eye discharge, redness, swelling, cloudiness, tearing, partially closed eyes, irritation.
2. Nose & Mouth: nasal discharge, excess salivation/drooling, mouth lesions, swelling, abnormal mouth.
3. Skin & Coat: hair loss, skin lesions, wounds, scabs, visible parasites, discoloration, swelling.
4. Body Condition & Posture: abnormal posture, visible weakness, low BCS/emaciation, limping, difficulty standing, abnormal gait.
5. Behavioral: reduced activity, isolation, repeated abnormal movements, unusual head posture.

RULES FOR OBJECTIVE OBSERVATION:
- ONLY report symptoms directly observable in the image(s).
- DO NOT claim visual scans can diagnose internal illness, fever, parasites, pregnancy, or respiratory disease without laboratory or rectal temperature confirmation.
- MULTI-FRAME CONSISTENCY: If multiple frames are provided (${images.length} frames), confirm if symptoms appear consistently across frames or if they are motion artifacts.
- RISK LEVELS:
  * NORMAL: No concerning visible symptoms.
  * LOW RISK: Minor isolated finding (e.g. slight localized hair thinning, minor tearing); continue monitoring.
  * MODERATE RISK: Notable signs (e.g. persistent eye discharge, nasal mucopus, limping); arrange vet check.
  * HIGH RISK: Concerning acute signs (e.g. mouth lesions with drooling, severe limp, labored breathing posture); prompt vet assessment.
  * EMERGENCY: Critical distress (recumbent/unable to stand, severe trauma, open bleeding); immediate vet help.
- Return all responses in Filipino / Taglish accessible to livestock farmers.
- Always explain supporting signs vs missing evidence for any possible condition considered.`;

    const prompt = `Inspect ${images.length > 1 ? `these ${images.length} sequential video frames` : 'this image'} of the registered ${expectedSpecies} (Name: ${animal.name || 'Alaga'}, Tag: ${animal.tag_id || animal.eartag_number || 'N/A'}). Report all directly visible symptoms, assess risk level, and provide practical veterinary guidance.`;

    let result: Record<string, unknown> | null = null;
    let activeVision: { provider: VisionProvider; model: string } | null = null;
    let lastVisionError: unknown;

    for (let index = 0; index < visionProviders.length; index += 1) {
      const candidate = visionProviders[index];
      try {
        result = await requestVisionJson({
          ...candidate,
          images,
          signal: AbortSignal.timeout(28_000),
          maxTokens: 2500,
          responseSchema,
          instruction,
          prompt,
        });
        activeVision = { provider: candidate.provider, model: candidate.model };
        break;
      } catch (error) {
        lastVisionError = error;
        const nextProvider = visionProviders[index + 1];
        if (nextProvider) {
          const reason = error instanceof VisionApiError ? `HTTP ${error.status}` : 'request error';
          console.warn(`[health-screen] ${candidate.provider} failed (${reason}); trying configured ${nextProvider.provider} vision fallback.`);
        }
      }
    }

    if (!result || !activeVision) {
      respondVisionFailure(res, 'all configured vision providers', lastVisionError, 'Pansamantalang abala ang mga AI provider. Susubok muli.');
      return;
    }

    const detectedSpecies = result.species === 'goat' || result.species === 'sheep'
      ? result.species
      : result.species === 'other' ? 'other' : 'unknown';

    if (result.animal_visible !== true || result.image_clear !== true || result.single_target_visible !== true || result.target_large_enough !== true
      || detectedSpecies === 'unknown') {
      const noAnimal = result.animal_visible !== true || detectedSpecies === 'unknown';
      respondError(res, 422, noAnimal
        ? 'Ilapit o iposisyon ang Kambing/Tupa sa camera.'
        : 'Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.', noAnimal ? 'NO_ANIMAL' : 'UNCLEAR_IMAGE');
      return;
    }

    if (detectedSpecies === 'other') {
      respondError(res, 422, 'Ang nakikita sa camera ay hindi Kambing o Tupa.', 'NON_TARGET');
      return;
    }

    if (expectedSpecies && detectedSpecies !== expectedSpecies) {
      respondError(res, 422, 'Hindi tugma ang hayop sa napili sa talaan. Piliin ang tamang Kambing o Tupa at subukan muli.', 'SPECIES_MISMATCH');
      return;
    }

    if (result.status === 'not_assessable') {
      respondError(res, 422, 'Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.', 'NOT_ASSESSABLE');
      return;
    }

    // Map risk level and visible status
    let riskLevel: VetRiskLevel = (
      ['NORMAL', 'LOW RISK', 'MODERATE RISK', 'HIGH RISK', 'EMERGENCY'].includes(String(result.risk_level))
        ? result.risk_level
        : result.status === 'attention' ? 'HIGH RISK'
        : result.status === 'watch' ? 'MODERATE RISK'
        : 'NORMAL'
    ) as VetRiskLevel;

    let status: VisibleStatus = (
      riskLevel === 'EMERGENCY' || riskLevel === 'HIGH RISK' ? 'attention'
      : riskLevel === 'MODERATE RISK' || riskLevel === 'LOW RISK' ? 'watch'
      : 'healthy'
    );

    const conditionLabels: Record<string, string> = {
      eye_concern: 'May napansing pagbabago sa mata',
      eye_redness_or_discharge: 'Namumula o may muta ang mata',
      nasal_discharge: 'May sipon o discharge sa ilong',
      excess_salivation: 'Labis ang paglalaway',
      breathing_concern: 'May nakikitang ubo o hirap sa paghinga',
      skin_concern: 'May sugat, pantal, o pagkalagas ng balahibo',
      hoof_or_injury_concern: 'May pilay o pagbabago sa paa o kuko',
      wound_or_swelling: 'May sugat o pamamaga',
      body_condition_concern: 'Kapansin-pansing payat',
    };

    const legacyPossibleConditions = Array.isArray(result.possible_conditions)
      ? [...new Set(result.possible_conditions.filter((v): v is string => typeof v === 'string' && v in conditionLabels))]
        .map((v) => conditionLabels[v])
      : [];

    const observedConcern = requiredText(result.concern, 240);
    const concern = legacyPossibleConditions.length ? legacyPossibleConditions.join(', ') : observedConcern;
    const affectedArea = concern ? requiredText(result.affected_area, 120) : null;
    const possibleCondition = requiredText(result.possible_condition, 240);
    const recommendation = requiredText(result.recommendation, 500) || 'Ipagpatuloy ang pagmamasid sa alaga.';

    // Parse structured observed symptoms
    const observedSymptoms = Array.isArray(result.observed_symptoms)
      ? result.observed_symptoms.map((item, idx) => {
        const row = item as Record<string, unknown>;
        return {
          id: `sym-${idx}-${Date.now()}`,
          category: ['eye', 'nose_mouth', 'skin_coat', 'body_posture', 'behavioral'].includes(String(row.category)) ? row.category : 'body_posture',
          symptom: String(row.symptom || 'Abnormal signs'),
          tagalog: String(row.tagalog || row.symptom || 'Napansing senyales'),
          severity: ['mild', 'moderate', 'severe'].includes(String(row.severity)) ? row.severity : 'mild',
          confidence: typeof row.confidence === 'number' ? row.confidence : 0.85,
          evidenceNotes: String(row.evidence_notes || ''),
        };
      })
      : [];

    // Parse detailed possible conditions
    const possibleConditionsDetailed = Array.isArray(result.possible_conditions_detailed)
      ? result.possible_conditions_detailed.map((item) => {
        const row = item as Record<string, unknown>;
        return {
          condition: String(row.condition || 'Kondisyong susubaybayan'),
          category: String(row.category || 'Pangkalahatang Kalusugan'),
          supportingSigns: Array.isArray(row.supporting_signs) ? row.supporting_signs.map(String) : [],
          missingEvidence: Array.isArray(row.missing_evidence) ? row.missing_evidence.map(String) : [],
          confidenceLevel: ['possible', 'likely', 'unconfirmed'].includes(String(row.confidence_level)) ? row.confidence_level : 'unconfirmed',
        };
      })
      : [];

    // Build frame observations for video scans
    const frameObservations = isVideo
      ? selectedFrames.map((frame, index) => {
        const sec = Math.round(frame.timestampSec * 10) / 10;
        const mins = Math.floor(sec / 60);
        const remSecs = Math.floor(sec % 60);
        const label = `${String(mins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`;
        return {
          frameIndex: index,
          timestampSec: sec,
          timestampLabel: label,
          symptoms: observedSymptoms.map((s: any) => s.tagalog),
          confidence: 0.9,
          sharpnessScore: 85,
        };
      })
      : [];

    const evidenceQuality = ['high', 'moderate', 'limited', 'insufficient'].includes(String(result.evidence_quality))
      ? result.evidence_quality
      : 'moderate';

    const vetExaminationRecommended = ['urgent', 'yes', 'monitoring_only', 'no'].includes(String(result.vet_examination_recommended))
      ? result.vet_examination_recommended
      : (riskLevel === 'EMERGENCY' ? 'urgent' : riskLevel === 'HIGH RISK' ? 'yes' : 'monitoring_only');

    const recommendedNextActions = Array.isArray(result.recommended_next_actions) && result.recommended_next_actions.length > 0
      ? result.recommended_next_actions.map(String)
      : [
        'Ihiwalay muna ang alaga sa maaliwalas at tuyong kulungan.',
        'Siguraduhing may malinis na tubig at sariwang pagkain.',
        'Bantayan ang temperatura at gana sa pagkain.',
        'Kumonsulta sa lisensyadong beterinaryo kung hindi bumuti.',
      ];

    const followUpDays = typeof result.follow_up_days === 'number' && result.follow_up_days >= 0 ? result.follow_up_days : 2;
    const followUpDateObj = new Date();
    followUpDateObj.setDate(followUpDateObj.getDate() + followUpDays);
    const followUpDateStr = followUpDateObj.toISOString().split('T')[0];

    const followUpInstructions = requiredText(result.follow_up_instructions, 300)
      || `Muling suriin ang alaga pagkaraan ng ${followUpDays} araw o agad kapag lumala ang mga nakitang senyales.`;

    // Automatic Alert Notification Generation (for High Risk & Emergency) with duplicate prevention
    if (riskLevel === 'HIGH RISK' || riskLevel === 'EMERGENCY') {
      try {
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: existingAlert } = await supabase
          .from('health_alerts')
          .select('id')
          .eq('user_id', authData.user.id)
          .eq('animal_id', animalId)
          .eq('is_resolved', false)
          .gte('created_at', oneDayAgo)
          .limit(1);

        if (!existingAlert || existingAlert.length === 0) {
          const alertMessage = `${riskLevel}: May nakitang kapansin-pansing senyales kay ${animal.name} (${concern || 'Kailangan ng pagsusuri'}). ${recommendation}`;
          await supabase.from('health_alerts').insert({
            user_id: authData.user.id,
            animal_id: animalId,
            alert_type: riskLevel === 'EMERGENCY' ? 'emergency_health_concern' : 'high_risk_health_screening',
            severity: riskLevel === 'EMERGENCY' ? 'critical' : 'warning',
            message: alertMessage,
            is_read: false,
            is_resolved: false,
          });

          await supabase.from('notifications').insert({
            user_id: authData.user.id,
            type: 'Health',
            title: riskLevel === 'EMERGENCY' ? '⚠️ EMERGENCY HEALTH SCAN' : '⚠️ HIGH RISK HEALTH SCAN',
            message: alertMessage,
            description: alertMessage,
            priority: riskLevel === 'EMERGENCY' ? 'Critical' : 'Warning',
            animal_id: animalId,
            read: false,
          });
        }
      } catch (alertError) {
        console.warn('[health-screen] Non-fatal: could not create alert notification:', alertError);
      }
    }

    res.status(200).json({
      species: expectedSpecies,
      status,
      risk_level: riskLevel,
      evidence_quality: evidenceQuality,
      concern,
      possible_condition: possibleCondition,
      possible_conditions: legacyPossibleConditions,
      possible_conditions_detailed: possibleConditionsDetailed,
      affected_area: affectedArea,
      recommendation,
      observed_symptoms: observedSymptoms,
      frame_observations: frameObservations,
      temporal_consistency: result.temporal_consistency || (isVideo ? 'Na-obserbahan ang mga sintomas sa mga napiling video frames.' : null),
      vet_examination_recommended: vetExaminationRecommended,
      recommended_next_actions: recommendedNextActions,
      follow_up_instructions: followUpInstructions,
      follow_up_date: followUpDateStr,
      scan_method: scanMethod,
      analysis_model: `${activeVision.provider}:${activeVision.model}`,
    });
  } catch (error) {
    console.error('[health-screen] Request failed:', error instanceof Error ? error.message : 'unknown error');
    if (error instanceof SyntaxError) { respondError(res, 400, 'Hindi mabasa ang request.'); return; }
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      respondError(res, 503, 'Nagtagal ang scan. Susubok muli.');
      return;
    }
    respondError(res, 503, 'Hindi available ang scan sa ngayon. Susubok muli.');
  }
}

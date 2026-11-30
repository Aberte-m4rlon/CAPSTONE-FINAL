/**
 * AlpasFarm per-user AI conversation storage.
 *
 * GET    /api/ai/conversations       → list the signed-in user's conversations
 * PUT    /api/ai/conversations       → save one conversation
 * DELETE /api/ai/conversations?id=…  → delete one conversation
 *
 * Conversations are kept in a private Supabase Storage bucket under a path
 * derived from the verified Supabase user id. The service-role key never
 * leaves the API server, and callers can only touch their own path.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyApiCors } from '../_lib/cors';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';

const BUCKET = 'alpasfarm-ai-conversations';
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_CONVERSATIONS = 50;
const MAX_MESSAGES = 120;
const MAX_CONTENT_CHARS = 20_000;
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_CONVERSATION_BYTES = 4 * 1024 * 1024;

interface StoredMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  image?: string;
  timestamp: number;
}

interface StoredConversation {
  id: string;
  title: string;
  messages: StoredMessage[];
  createdAt: number;
  updatedAt: number;
}

function jsonError(res: VercelResponse, status: number, error: string): void {
  res.status(status).json({ error });
}

function safeTimestamp(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
}

function safeId(value: unknown): string | null {
  return typeof value === 'string' && SAFE_ID.test(value) ? value : null;
}

function sanitizeConversation(raw: unknown): StoredConversation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const id = safeId(input.id);
  if (!id) return null;

  const rawMessages = Array.isArray(input.messages) ? input.messages.slice(-MAX_MESSAGES) : [];
  const messages: StoredMessage[] = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const message = item as Record<string, unknown>;
    const role = message.role === 'user' || message.role === 'assistant' || message.role === 'system'
      ? message.role
      : null;
    if (!role) continue;
    const content = typeof message.content === 'string'
      ? message.content.slice(0, MAX_CONTENT_CHARS)
      : '';
    if (!content.trim() && typeof message.image !== 'string') continue;
    const image = typeof message.image === 'string'
      && /^data:image\/(?:jpeg|png|webp);base64,/i.test(message.image)
      && message.image.length <= MAX_IMAGE_CHARS
      ? message.image
      : undefined;
    messages.push({
      id: safeId(message.id) || `msg-${messages.length}-${safeTimestamp(message.timestamp)}`,
      role,
      content,
      image,
      timestamp: safeTimestamp(message.timestamp),
    });
  }

  const updatedAt = safeTimestamp(input.updatedAt);
  return {
    id,
    title: typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 200)
      : 'Pag-uusap',
    messages,
    createdAt: safeTimestamp(input.createdAt) || updatedAt,
    updatedAt,
  };
}

async function ensureBucket(client: SupabaseClient): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.storage.getBucket(BUCKET);
    if (data) return { ok: true };
    if (error && Number((error as { statusCode?: number }).statusCode) !== 404) {
      return { ok: false, message: error.message || 'Hindi mabasa ang conversation storage.' };
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Hindi mabasa ang conversation storage.' };
  }

  try {
    const { error } = await client.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: MAX_CONVERSATION_BYTES,
    });
    if (error && !/already|exist|duplicate/i.test(error.message)) {
      return { ok: false, message: error.message || 'Hindi mabuo ang conversation storage.' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Hindi mabuo ang conversation storage.' };
  }
}

async function loadUserConversations(
  client: SupabaseClient,
  userId: string,
): Promise<StoredConversation[]> {
  const storage = client.storage.from(BUCKET);
  const { data: objects, error } = await storage.list(userId, { limit: MAX_CONVERSATIONS + 10 });
  if (error) throw new Error(error.message || 'Hindi maload ang mga pag-uusap.');

  const conversations: StoredConversation[] = [];
  for (const object of objects ?? []) {
    const name = String(object?.name ?? '');
    if (!name.endsWith('.json')) continue;
    const expectedId = name.slice(0, -'.json'.length);
    if (!safeId(expectedId)) continue;
    const { data: file, error: downloadError } = await storage.download(`${userId}/${name}`);
    if (downloadError || !file) continue;
    try {
      const parsed = sanitizeConversation(JSON.parse(await file.text()));
      if (parsed && parsed.id === expectedId) conversations.push(parsed);
    } catch {
      // Skip corrupt/legacy files instead of breaking the whole conversation list.
    }
  }

  return conversations
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONVERSATIONS);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (!['GET', 'PUT', 'DELETE'].includes(req.method || '')) {
    jsonError(res, 405, 'Method not allowed.');
    return;
  }

  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    jsonError(res, auth.status, auth.error);
    return;
  }

  const client = getSupabaseServiceRole();
  if (!client) {
    jsonError(res, 503, 'Conversation storage is not configured on the server.');
    return;
  }

  const bucketReady = await ensureBucket(client);
  if (!bucketReady.ok) {
    console.error('[ai-conversations] Storage bucket unavailable:', bucketReady.message);
    jsonError(res, 503, 'Conversation storage is temporarily unavailable.');
    return;
  }

  // Every object path is explicitly scoped to the verified auth user id.
  const userId = auth.user.id;

  try {
    if (req.method === 'GET') {
      const conversations = await loadUserConversations(client, userId);
      res.status(200).json({ conversations });
      return;
    }

    if (req.method === 'PUT') {
      let body: unknown = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { jsonError(res, 400, 'Invalid JSON request body.'); return; }
      }
      const payload = sanitizeConversation(
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>).conversation ?? body
          : null,
      );
      if (!payload) {
        jsonError(res, 400, 'A valid conversation is required.');
        return;
      }

      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_CONVERSATION_BYTES) {
        jsonError(res, 413, 'Conversation is too large. Remove old images or start a new chat.');
        return;
      }

      const { error } = await client.storage
        .from(BUCKET)
        .upload(`${userId}/${payload.id}.json`, Buffer.from(serialized, 'utf8'), {
          contentType: 'application/json',
          upsert: true,
        });
      if (error) {
        console.error('[ai-conversations] Save failed:', error.message);
        jsonError(res, 503, 'Hindi nai-save ang pag-uusap. Pakisubukan muli.');
        return;
      }
      res.status(200).json({ ok: true, conversation: payload });
      return;
    }

    const rawId = Array.isArray(req.query?.id) ? req.query?.id[0] : req.query?.id;
    const id = safeId(rawId);
    if (!id) {
      jsonError(res, 400, 'A valid conversation id is required.');
      return;
    }
    const { error } = await client.storage.from(BUCKET).remove([`${userId}/${id}.json`]);
    if (error) {
      console.error('[ai-conversations] Delete failed:', error.message);
      jsonError(res, 503, 'Hindi mabura ang pag-uusap. Pakisubukan muli.');
      return;
    }
    res.status(200).json({ ok: true });
  } catch (error) {
    console.error('[ai-conversations] Request failed:', error instanceof Error ? error.message : error);
    jsonError(res, 503, 'Hindi maabot ang conversation storage.');
  }
}

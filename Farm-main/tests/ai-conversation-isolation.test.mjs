import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('AI conversation local cache is keyed by the authenticated user id', () => {
  const myai = readRepoFile('src/lib/myai.ts');
  assert.ok(
    myai.includes("const STORAGE_KEY_PREFIX = 'myai_conversations'") &&
    myai.includes('`${STORAGE_KEY_PREFIX}:${userId}`'),
    'localStorage keys must include the signed-in Supabase user id',
  );
  assert.ok(
    myai.includes('export function clearLegacyConversations()') &&
    myai.includes('localStorage.removeItem(LEGACY_STORAGE_KEY)'),
    'the old browser-global conversation key must be discarded, never inherited by another account',
  );
  assert.ok(
    myai.includes("const CONVERSATIONS_ENDPOINT = '/api/ai/conversations'") &&
    myai.includes('export async function loadRemoteConversations()') &&
    myai.includes('export async function saveRemoteConversation(') &&
    myai.includes('export async function deleteRemoteConversation('),
    'conversations must sync through the authenticated server API',
  );
  assert.ok(
    myai.includes('export function mergeConversations('),
    'local cache and server copy must be merged per conversation id',
  );
});

test('AI conversation hook scopes loading, saving and deletion to the signed-in user', () => {
  const hook = readRepoFile('src/lib/useUserConversations.ts');
  assert.ok(
    hook.includes('const { user } = useAuth()') &&
    hook.includes('const userId = user?.id ?? null'),
    'the hook must derive the scope from the authenticated user',
  );
  assert.ok(
    hook.includes('loadConversations(userId)') &&
    hook.includes('saveConversations(conversations, userId)') &&
    hook.includes('if (userId) {\n      void deleteRemoteConversation(id)'),
    'cache and remote writes must be guarded by the user id',
  );
  assert.ok(
    hook.includes('clearLegacyConversations()'),
    'the hook must remove the old shared browser key on load',
  );

  const floating = readRepoFile('src/components/FloatingAICloud.tsx');
  assert.ok(
    floating.includes('useUserConversations()') &&
    !floating.includes('loadConversations()') &&
    !floating.includes('saveConversations(conversations)'),
    'the floating AI chat must use the per-user conversation hook',
  );
});

test('AI conversation API verifies the bearer and isolates every storage path by user id', () => {
  const api = readRepoFile('api/ai/conversations.ts');
  assert.ok(
    api.includes('authenticateSupabaseRequest(req.headers.authorization)'),
    'every conversation request must verify the Supabase bearer token',
  );
  assert.ok(
    api.includes('getSupabaseServiceRole()') &&
    api.includes('const userId = auth.user.id'),
    'storage access must use the server service role with a verified user scope',
  );
  assert.ok(
    api.includes('`${userId}/${payload.id}.json`') &&
    api.includes('`${userId}/${id}.json`') &&
    api.includes("storage.list(userId"),
    'all reads, writes and deletes must stay under the user-specific path',
  );
  assert.ok(
    api.includes('const BUCKET = \'alpasfarm-ai-conversations\'') &&
    api.includes('public: false'),
    'conversation storage must be a private bucket',
  );

  const routeMap = readRepoFile('deploy/hostinger/api-server.mjs');
  assert.ok(
    routeMap.includes("['/api/ai/conversations', 'ai/conversations.mjs']"),
    'Hostinger API server must register the conversation storage route',
  );
});

test('AI chat and Vet Assistant share rich AIMessageRenderer formatting and responsive theme-aware conversation styling', () => {
  const renderer = readRepoFile('src/components/ai/AIMessageRenderer.tsx');
  const aiChat = readRepoFile('src/components/ai/AIChat.tsx');
  const vetChat = readRepoFile('src/components/domain/health/VetChatAssistantPanel.tsx');
  const themeCss = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(
    renderer.includes('export function AIMessageRenderer') &&
    renderer.includes('alpas-ai-table') &&
    renderer.includes('alpas-ai-callout') &&
    renderer.includes('alpas-ai-list'),
    'AIMessageRenderer must format headings, lists, callouts, and tables cleanly',
  );
  assert.ok(
    aiChat.includes('AIMessageRenderer') &&
    aiChat.includes('alpas-ai-typing-dots') &&
    aiChat.includes('alpas-ai-prompt-card') &&
    aiChat.includes('alpas-ai-new-btn'),
    'AIChat must render structured AI replies, typing animation, quick prompts, and new chat control',
  );
  assert.ok(
    vetChat.includes('AIMessageRenderer') &&
    vetChat.includes('alpas-vet-chat-panel') &&
    vetChat.includes('alpas-ai-typing-dots'),
    'VetChatAssistantPanel must render structured AI replies and theme-aware chat UI',
  );
  assert.ok(
    themeCss.includes('.alpas-ai-chat-panel') &&
    themeCss.includes('.alpas-ai-markdown') &&
    themeCss.includes('.alpas-ai-bubble.is-assistant'),
    'alpasfarm-theme.css must define cohesive light/dark/mobile styles for AI conversations',
  );

  const floating = readRepoFile('src/components/FloatingAICloud.tsx');
  const chatApi = readRepoFile('api/_routes/ai/chat.ts');
  assert.ok(
    !floating.includes('image: m.image') &&
    floating.includes('[Nakaraang larawan na nasuri]'),
    'FloatingAICloud must strip prior base64 images from historyMsgs so subsequent image scans succeed',
  );
  assert.ok(
    chatApi.includes('latestImageIdx') &&
    !chatApi.includes('Attach at most one image to a user message.'),
    'api/_routes/ai/chat.ts must allow scanning new images in conversations that already had prior images',
  );
});


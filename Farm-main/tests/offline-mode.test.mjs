import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function loadOfflineStoreModule() {
  const outFile = path.join(rootDir, '.tmp-offline-store-test.mjs');
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'src/lib/offlineStore.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: outFile,
  });
  try {
    return await import(`file://${outFile}?t=${Date.now()}`);
  } finally {
    fs.rmSync(outFile, { force: true });
  }
}

test('offlineStore queues farm writes offline, applies optimistic updates, and replays FIFO on reconnect', async () => {
  const store = await loadOfflineStoreModule();
  const userId = '11111111-1111-4111-8111-111111111111';
  const otherUserId = '22222222-2222-4222-8222-222222222222';

  await store.clearOfflineUserData(userId);
  await store.clearOfflineUserData(otherUserId);

  const initial = store.createEmptySnapshot();
  initial.inventory = [
    { id: 'inv-1', user_id: userId, name: 'Feeds', category: 'Feed', quantity: 10, unit: 'kg', min_stock: 2 },
  ];
  await store.saveOfflineFarmSnapshot(userId, initial, '2026-12-03T10:00:00.000Z');

  // 1. Insert animal offline
  const { syntheticData: inserted } = await store.recordAndApplyOfflineMutation({
    userId,
    kind: 'table',
    table: 'animals',
    operation: 'insert',
    payload: { name: 'Kambing Offline', tag_id: 'TAG-OFF-1', species: 'Goat', weight_kg: 18 },
  });
  const animalId = Array.isArray(inserted) ? inserted[0]?.id : inserted?.id;
  assert.ok(animalId, 'Offline insert should generate a UUID');

  // 2. Update weight offline
  await store.recordAndApplyOfflineMutation({
    userId,
    kind: 'table',
    table: 'animals',
    operation: 'update',
    payload: { weight_kg: 21.5 },
    filters: [{ method: 'eq', args: ['id', animalId] }],
  });

  // 3. Stock-in inventory via RPC offline
  await store.recordAndApplyOfflineMutation({
    userId,
    kind: 'rpc',
    rpcName: 'record_inventory_stock_in',
    rpcParams: { p_inventory_id: 'inv-1', p_quantity: 5 },
  });

  // Verify optimistic snapshot updated immediately and isolated from otherUserId
  const snapA = await store.loadOfflineFarmSnapshot(userId);
  assert.equal(snapA.snapshot.animals.length, 1);
  assert.equal(snapA.snapshot.animals[0].weight_kg, 21.5);
  assert.equal(snapA.snapshot.inventory[0].quantity, 15);

  const snapB = await store.loadOfflineFarmSnapshot(otherUserId);
  assert.equal(snapB, null, 'Other user must not see userId cached data');

  // Query offline table helper
  const queried = await store.queryOfflineTable(userId, 'animals', {
    filters: [{ method: 'eq', args: ['id', animalId] }],
    single: true,
  });
  assert.equal(queried.error, null);
  assert.equal(queried.data.tag_id, 'TAG-OFF-1');

  // 4. Replay queued mutations in FIFO order against mock Supabase client
  const replayed = [];
  const mockClient = {
    from(table) {
      return {
        insert(payload) {
          replayed.push({ kind: 'insert', table, payload });
          return Promise.resolve({ error: null });
        },
        update(payload) {
          const entry = { kind: 'update', table, payload, eqs: [] };
          replayed.push(entry);
          return {
            eq(col, val) {
              entry.eqs.push([col, val]);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
    rpc(fnName, params) {
      replayed.push({ kind: 'rpc', fnName, params });
      return Promise.resolve({ error: null });
    },
  };

  const syncRes = await store.syncOfflineMutations(mockClient, userId);
  assert.equal(syncRes.syncedCount, 3);
  assert.equal(syncRes.remainingCount, 0);
  assert.deepEqual(
    replayed.map((r) => `${r.kind}:${r.table || r.fnName}`),
    ['insert:animals', 'update:animals', 'rpc:record_inventory_stock_in'],
  );

  // 5. Logout cleanup removes snapshot + queue
  await store.clearOfflineUserData(userId);
  assert.equal(await store.loadOfflineFarmSnapshot(userId), null);
});

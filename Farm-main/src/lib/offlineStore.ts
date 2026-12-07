/**
 * ALPASFARM Offline-First Storage & Mutation Sync Engine
 *
 * Provides per-user IndexedDB caching for all farm collections plus an
 * ordered (FIFO) offline write queue so farmers can view and record farm
 * operations without internet signal and auto-sync upon reconnection.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Animal,
  HealthRecord,
  HealthCase,
  TreatmentRecord,
  HealthAlert,
  WeightRecord,
  BreedingRecord,
  Vaccination,
  InventoryItem,
  InventoryTransaction,
  InventoryUsageRecord,
  Notification,
  Recommendation,
  Settings,
  AnimalSale,
  MortalityRecord,
} from '../types';

export interface OfflineFarmSnapshot {
  animals: Animal[];
  healthRecords: HealthRecord[];
  cameraHealthScreenings: any[];
  cameraHealthScreeningsAvailable: boolean;
  healthCases: HealthCase[];
  treatmentRecords: TreatmentRecord[];
  healthAlerts: HealthAlert[];
  weightRecords: WeightRecord[];
  breedingRecords: BreedingRecord[];
  breedingBirthCounts: any[];
  breedingBirthCountsAvailable: boolean;
  vaccinations: Vaccination[];
  inventory: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
  inventoryUsage: InventoryUsageRecord[];
  notifications: Notification[];
  recommendations: Recommendation[];
  sales: AnimalSale[];
  mortalityRecords: MortalityRecord[];
  settings: Settings | null;
}

export interface StoredSnapshotRecord {
  userId: string;
  updatedAt: string;
  snapshot: OfflineFarmSnapshot;
}

export interface QueuedFilter {
  method: 'eq' | 'neq' | 'in' | 'is' | 'gte' | 'lte' | 'gt' | 'lt' | 'ilike' | 'like';
  args: unknown[];
}

export interface QueuedMutation {
  id?: number;
  userId: string;
  kind: 'table' | 'rpc';
  table?: string;
  operation?: 'insert' | 'update' | 'upsert' | 'delete';
  payload?: unknown;
  filters?: QueuedFilter[];
  rpcName?: string;
  rpcParams?: Record<string, unknown>;
  createdAt: string;
  retries: number;
  lastError?: string | null;
}

export interface OfflineSyncState {
  userId: string | null;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export const OFFLINE_CHANGE_EVENT = 'alpasfarm:offline-change';

const DB_NAME = 'alpasfarm_offline_v1';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'farm_snapshots';
const QUEUE_STORE = 'mutation_queue';

export const OFFLINE_ENABLED_TABLES = new Set([
  'animals',
  'health_records',
  'camera_health_screenings',
  'health_cases',
  'treatment_records',
  'health_alerts',
  'weight_records',
  'breeding_records',
  'vaccinations',
  'inventory',
  'inventory_transactions',
  'inventory_usage',
  'notifications',
  'recommendations',
  'animal_sales',
  'mortality_records',
  'settings',
]);

export const OFFLINE_WRITE_RPCS = new Set([
  'record_animal_sale',
  'record_animal_death',
  'correct_animal_death',
  'record_inventory_transaction',
  'record_inventory_stock_in',
  'save_inventory_item',
  'administer_medication_treatment',
  'acknowledge_breeding_due_alert',
  'reschedule_breeding_due_date',
  'record_breeding_birth',
]);

type ArraySnapshotKey =
  | 'animals'
  | 'healthRecords'
  | 'cameraHealthScreenings'
  | 'healthCases'
  | 'treatmentRecords'
  | 'healthAlerts'
  | 'weightRecords'
  | 'breedingRecords'
  | 'vaccinations'
  | 'inventory'
  | 'inventoryTransactions'
  | 'inventoryUsage'
  | 'notifications'
  | 'recommendations'
  | 'sales'
  | 'mortalityRecords';

export const TABLE_TO_SNAPSHOT_KEY: Record<string, ArraySnapshotKey | 'settings'> = {
  animals: 'animals',
  health_records: 'healthRecords',
  camera_health_screenings: 'cameraHealthScreenings',
  health_cases: 'healthCases',
  treatment_records: 'treatmentRecords',
  health_alerts: 'healthAlerts',
  weight_records: 'weightRecords',
  breeding_records: 'breedingRecords',
  vaccinations: 'vaccinations',
  inventory: 'inventory',
  inventory_transactions: 'inventoryTransactions',
  inventory_usage: 'inventoryUsage',
  notifications: 'notifications',
  recommendations: 'recommendations',
  animal_sales: 'sales',
  mortality_records: 'mortalityRecords',
  settings: 'settings',
};

let activeUserId: string | null = null;
let lastSyncedAtMemory: string | null = null;
let isSyncingMemory = false;
let syncInFlight: Promise<{ syncedCount: number; remainingCount: number; failedCount: number }> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

// In-memory fallback when IndexedDB is unavailable (e.g., strict private mode or Node tests)
const memorySnapshots = new Map<string, StoredSnapshotRecord>();
let memoryQueueSeq = 1;
const memoryQueue: QueuedMutation[] = [];

export function getOfflineActiveUser(): string | null {
  return activeUserId;
}

export function setOfflineActiveUser(userId: string | null): void {
  activeUserId = userId;
  void emitOfflineState(userId);
}

export function createEmptySnapshot(): OfflineFarmSnapshot {
  return {
    animals: [],
    healthRecords: [],
    cameraHealthScreenings: [],
    cameraHealthScreeningsAvailable: false,
    healthCases: [],
    treatmentRecords: [],
    healthAlerts: [],
    weightRecords: [],
    breedingRecords: [],
    breedingBirthCounts: [],
    breedingBirthCountsAvailable: false,
    vaccinations: [],
    inventory: [],
    inventoryTransactions: [],
    inventoryUsage: [],
    notifications: [],
    recommendations: [],
    sales: [],
    mortalityRecords: [],
    settings: null,
  };
}

export function generateOfflineUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isLikelyNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!error) return false;
  const msg = typeof error === 'string'
    ? error
    : typeof (error as { message?: unknown }).message === 'string'
      ? String((error as { message: string }).message)
      : '';
  const code = typeof (error as { code?: unknown }).code === 'string'
    ? String((error as { code: string }).code)
    : '';
  const status = Number((error as { status?: unknown }).status || 0);
  if (status === 503 && /offline|walang internet/i.test(msg)) return true;
  if (code === 'NETWORK_ERROR' || code === 'OFFLINE') return true;
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|the internet connection appears to be offline|walang internet|service unavailable \(offline\)/i.test(msg);
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
          db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
          const queueStore = db.createObjectStore(QUEUE_STORE, { keyPath: 'id', autoIncrement: true });
          queueStore.createIndex('by_user', 'userId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export async function loadOfflineFarmSnapshot(userId: string): Promise<StoredSnapshotRecord | null> {
  if (!userId) return null;
  const db = await openOfflineDb();
  if (!db) {
    return memorySnapshots.get(userId) ?? null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
      const req = tx.objectStore(SNAPSHOT_STORE).get(userId);
      req.onsuccess = () => resolve((req.result as StoredSnapshotRecord | undefined) ?? null);
      req.onerror = () => resolve(memorySnapshots.get(userId) ?? null);
    } catch {
      resolve(memorySnapshots.get(userId) ?? null);
    }
  });
}

export async function saveOfflineFarmSnapshot(
  userId: string,
  snapshot: OfflineFarmSnapshot,
  updatedAt = new Date().toISOString(),
): Promise<void> {
  if (!userId) return;
  const record: StoredSnapshotRecord = { userId, updatedAt, snapshot };
  memorySnapshots.set(userId, record);
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listQueuedMutations(userId: string): Promise<QueuedMutation[]> {
  if (!userId) return [];
  const db = await openOfflineDb();
  if (!db) {
    return memoryQueue.filter((m) => m.userId === userId).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const index = tx.objectStore(QUEUE_STORE).index('by_user');
      const req = index.getAll(userId);
      req.onsuccess = () => {
        const rows = ((req.result as QueuedMutation[]) || []).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function enqueueOfflineMutation(mutation: Omit<QueuedMutation, 'id' | 'createdAt' | 'retries'>): Promise<QueuedMutation> {
  const full: QueuedMutation = {
    ...mutation,
    createdAt: new Date().toISOString(),
    retries: 0,
    lastError: null,
  };
  const db = await openOfflineDb();
  if (!db) {
    full.id = memoryQueueSeq++;
    memoryQueue.push(full);
    return full;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      const req = tx.objectStore(QUEUE_STORE).add(full);
      req.onsuccess = () => {
        full.id = Number(req.result);
        resolve(full);
      };
      req.onerror = () => {
        full.id = memoryQueueSeq++;
        memoryQueue.push(full);
        resolve(full);
      };
    } catch {
      full.id = memoryQueueSeq++;
      memoryQueue.push(full);
      resolve(full);
    }
  });
}

async function deleteQueuedMutation(id: number): Promise<void> {
  const idx = memoryQueue.findIndex((m) => m.id === id);
  if (idx >= 0) memoryQueue.splice(idx, 1);
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function updateQueuedMutation(mutation: QueuedMutation): Promise<void> {
  const idx = memoryQueue.findIndex((m) => m.id === mutation.id);
  if (idx >= 0) memoryQueue[idx] = mutation;
  const db = await openOfflineDb();
  if (!db || mutation.id === undefined) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(mutation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearOfflineUserData(userId?: string | null): Promise<void> {
  const target = userId || activeUserId;
  if (!target) return;
  memorySnapshots.delete(target);
  for (let i = memoryQueue.length - 1; i >= 0; i -= 1) {
    if (memoryQueue[i].userId === target) memoryQueue.splice(i, 1);
  }
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([SNAPSHOT_STORE, QUEUE_STORE], 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).delete(target);
        const index = tx.objectStore(QUEUE_STORE).index('by_user');
        const req = index.getAllKeys(target);
        req.onsuccess = () => {
          for (const key of req.result || []) {
            tx.objectStore(QUEUE_STORE).delete(key);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (target === activeUserId) {
    activeUserId = null;
  }
  await emitOfflineState(null);
}

export function matchesFilters(row: Record<string, any>, filters?: QueuedFilter[]): boolean {
  if (!filters || filters.length === 0) return true;
  for (const filter of filters) {
    const col = String(filter.args[0] ?? '');
    const expected = filter.args[1];
    const actual = row[col];
    switch (filter.method) {
      case 'eq':
        if (actual !== expected) return false;
        break;
      case 'neq':
        if (actual === expected) return false;
        break;
      case 'in':
        if (!Array.isArray(expected) || !expected.includes(actual)) return false;
        break;
      case 'is':
        if ((expected === null && actual !== null && actual !== undefined) || (expected !== null && actual !== expected)) {
          return false;
        }
        break;
      case 'gte':
        if (actual === null || actual === undefined || actual < (expected as any)) return false;
        break;
      case 'lte':
        if (actual === null || actual === undefined || actual > (expected as any)) return false;
        break;
      case 'gt':
        if (actual === null || actual === undefined || actual <= (expected as any)) return false;
        break;
      case 'lt':
        if (actual === null || actual === undefined || actual >= (expected as any)) return false;
        break;
      case 'ilike':
      case 'like': {
        const pattern = String(expected ?? '').replace(/%/g, '.*');
        const regex = new RegExp(`^${pattern}$`, filter.method === 'ilike' ? 'i' : '');
        if (!regex.test(String(actual ?? ''))) return false;
        break;
      }
      default:
        break;
    }
  }
  return true;
}

const TABLES_WITHOUT_UPDATED_AT = new Set([
  'camera_health_screenings',
  'inventory_usage',
  'inventory_transactions',
  'recommendations',
  'mortality_records',
]);

export function prepareTablePayload(
  userId: string,
  operation: 'insert' | 'update' | 'upsert' | 'delete',
  payload: unknown,
  table?: string,
): unknown {
  const nowIso = new Date().toISOString();
  const includeUpdatedAt = !table || !TABLES_WITHOUT_UPDATED_AT.has(table);
  if (operation === 'insert' || operation === 'upsert') {
    const normalizeRow = (row: any) => {
      if (!row || typeof row !== 'object') return row;
      return {
        ...row,
        id: row.id || generateOfflineUuid(),
        user_id: row.user_id || userId,
        created_at: row.created_at || nowIso,
        ...(includeUpdatedAt ? { updated_at: row.updated_at || nowIso } : {}),
      };
    };
    return Array.isArray(payload) ? payload.map(normalizeRow) : normalizeRow(payload);
  }
  return payload;
}

export function applyMutationToSnapshot(
  inputSnapshot: OfflineFarmSnapshot,
  mutation: QueuedMutation,
): { snapshot: OfflineFarmSnapshot; syntheticData: any } {
  const snapshot: OfflineFarmSnapshot = { ...inputSnapshot };
  const nowIso = mutation.createdAt || new Date().toISOString();

  if (mutation.kind === 'table' && mutation.table && mutation.operation) {
    const key = TABLE_TO_SNAPSHOT_KEY[mutation.table];
    if (!key) return { snapshot, syntheticData: mutation.payload ?? null };

    if (key === 'settings') {
      const patch = (mutation.payload && typeof mutation.payload === 'object' ? mutation.payload : {}) as Partial<Settings>;
      const nextSettings: Settings = {
        ...(snapshot.settings || ({
          id: (patch.id as string) || generateOfflineUuid(),
          user_id: mutation.userId,
          farm_name: 'My Farm',
          target_weight_kg: 40,
          gestation_days: 150,
          expiry_warning_days: 15,
          vaccine_due_days: 30,
          breeding_min_age_months: 8,
          breeding_min_weight_kg: 25,
          created_at: nowIso,
          updated_at: nowIso,
        } as Settings)),
        ...patch,
        updated_at: nowIso,
      };
      snapshot.settings = nextSettings;
      return { snapshot, syntheticData: [nextSettings] };
    }

    const existingRows = Array.isArray(snapshot[key]) ? [...(snapshot[key] as any[])] : [];

    if (mutation.operation === 'insert' || mutation.operation === 'upsert') {
      const inserted = Array.isArray(mutation.payload) ? mutation.payload : [mutation.payload];
      const nextRows = [...existingRows];
      for (const item of inserted) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, any>;
        const existingIdx = row.id ? nextRows.findIndex((r) => r.id === row.id) : -1;
        if (existingIdx >= 0) {
          nextRows[existingIdx] = { ...nextRows[existingIdx], ...row };
        } else {
          nextRows.unshift(row);
        }
      }
      (snapshot as any)[key] = nextRows;
      return { snapshot, syntheticData: inserted };
    }

    if (mutation.operation === 'update') {
      const patch = (mutation.payload && typeof mutation.payload === 'object' ? mutation.payload : {}) as Record<string, any>;
      const updatedRows: any[] = [];
      const nextRows = existingRows
        .map((row) => {
          if (matchesFilters(row, mutation.filters)) {
            const merged = { ...row, ...patch, updated_at: patch.updated_at || nowIso };
            updatedRows.push(merged);
            return merged;
          }
          return row;
        })
        .filter((row) => !(key !== 'animals' && key !== 'sales' && key !== 'mortalityRecords' && row.archived_at));
      (snapshot as any)[key] = nextRows;
      return { snapshot, syntheticData: updatedRows };
    }

    if (mutation.operation === 'delete') {
      const deletedRows: any[] = [];
      const nextRows = existingRows.filter((row) => {
        if (matchesFilters(row, mutation.filters)) {
          deletedRows.push(row);
          return false;
        }
        return true;
      });
      (snapshot as any)[key] = nextRows;
      return { snapshot, syntheticData: deletedRows };
    }
  }

  if (mutation.kind === 'rpc' && mutation.rpcName) {
    const params = mutation.rpcParams || {};
    switch (mutation.rpcName) {
      case 'record_animal_sale': {
        const animalId = String(params.p_animal_id || '');
        const animal = snapshot.animals.find((a) => a.id === animalId);
        const soldWeight = Number(params.p_sold_weight || 0);
        const sellingPrice = Number(params.p_selling_price || 0);
        const amountReceived = Number(params.p_amount_received || 0);
        const saleId = String(params._offline_sale_id || generateOfflineUuid());
        const sale: AnimalSale = {
          id: saleId,
          user_id: mutation.userId,
          animal_id: animalId,
          animal_name: animal?.name || animal?.tag_id || 'Alaga',
          animal_tag_id: animal?.tag_id || animal?.eartag_number || '',
          species: animal?.species || 'Goat',
          breed: animal?.breed || null,
          sold_weight: soldWeight,
          selling_price: sellingPrice,
          price_per_kg: soldWeight > 0 ? Number((sellingPrice / soldWeight).toFixed(2)) : null,
          buyer_name: (params.p_buyer_name as string | null) ?? null,
          buyer_contact: (params.p_buyer_contact as string | null) ?? null,
          payment_status: (params.p_payment_status as any) || 'Paid',
          amount_received: amountReceived,
          remaining_balance: Math.max(0, sellingPrice - amountReceived),
          sale_date: String(params.p_sale_date || nowIso.slice(0, 10)),
          notes: (params.p_notes as string | null) ?? null,
          sold_by: (params.p_sold_by as string | null) ?? null,
          created_at: nowIso,
          updated_at: nowIso,
        } as AnimalSale;
        snapshot.sales = [sale, ...snapshot.sales.filter((s) => s.id !== sale.id)];
        snapshot.animals = snapshot.animals.map((a) =>
          a.id === animalId
            ? { ...a, status: 'Sold', is_sold: true, archived: true, weight_kg: soldWeight || a.weight_kg }
            : a,
        );
        return { snapshot, syntheticData: sale };
      }

      case 'record_animal_death': {
        const animalId = String(params.p_animal_id || '');
        const animal = snapshot.animals.find((a) => a.id === animalId);
        const mort = {
          id: generateOfflineUuid(),
          user_id: mutation.userId,
          animal_id: animalId,
          animal_name: animal?.name || animal?.tag_id || 'Alaga',
          animal_tag_id: animal?.tag_id || '',
          species: animal?.species || 'Goat',
          date_of_death: String(params.p_date_of_death || nowIso.slice(0, 10)),
          cause_of_death: String(params.p_cause_of_death || 'Hindi matukoy'),
          notes: (params.p_notes as string | null) ?? null,
          created_at: nowIso,
          updated_at: nowIso,
        } as unknown as MortalityRecord;
        snapshot.mortalityRecords = [mort, ...snapshot.mortalityRecords];
        snapshot.animals = snapshot.animals.map((a) =>
          a.id === animalId
            ? { ...a, status: 'Deceased', is_deceased: true, date_of_death: mort.date_of_death }
            : a,
        );
        return { snapshot, syntheticData: mort };
      }

      case 'save_inventory_item': {
        const itemId = String(params.p_inventory_item_id || params.p_id || generateOfflineUuid());
        const existing = snapshot.inventory.find((i) => i.id === itemId);
        const oldStock = Number(existing?.quantity ?? 0);
        const nextStock = Number(params.p_quantity ?? existing?.quantity ?? 0);
        const delta = nextStock - oldStock;
        const unit = String(params.p_unit ?? existing?.unit ?? 'pcs').trim() || 'pcs';
        const item: InventoryItem = {
          ...(existing || { id: itemId, user_id: mutation.userId, created_at: nowIso }),
          name: String(params.p_name ?? existing?.name ?? 'Item'),
          category: (params.p_category ?? existing?.category ?? 'Other') as InventoryItem['category'],
          quantity: nextStock,
          unit,
          minimum_stock: Number(params.p_minimum_stock ?? params.p_min_stock ?? existing?.minimum_stock ?? 0),
          purchase_date: (params.p_purchase_date as string | null | undefined) ?? existing?.purchase_date ?? null,
          expiry_date: (params.p_expiry_date as string | null | undefined) ?? existing?.expiry_date ?? null,
          supplier: (params.p_supplier as string | null | undefined) ?? existing?.supplier ?? null,
          cost: params.p_cost !== undefined ? (params.p_cost === null ? null : Number(params.p_cost)) : (existing?.cost ?? null),
          notes: (params.p_notes as string | null | undefined) ?? existing?.notes ?? null,
          updated_at: nowIso,
        };
        snapshot.inventory = existing
          ? snapshot.inventory.map((i) => (i.id === itemId ? item : i))
          : [item, ...snapshot.inventory];

        if ((!existing && nextStock > 0) || (existing && delta !== 0)) {
          const txType: InventoryTransaction['type'] = !existing
            ? 'STOCK_IN'
            : delta > 0
              ? 'ADJUSTMENT_IN'
              : 'ADJUSTMENT_OUT';
          const tx: InventoryTransaction = {
            id: generateOfflineUuid(),
            user_id: mutation.userId,
            inventory_item_id: itemId,
            type: txType,
            quantity: existing ? Math.abs(delta) : nextStock,
            unit,
            reason: existing ? 'Manual adjustment via edit' : 'Initial stock entry',
            notes: null,
            previous_stock: oldStock,
            new_stock: nextStock,
            cost_per_unit: item.cost,
            reference_type: null,
            reference_id: null,
            created_at: nowIso,
          };
          snapshot.inventoryTransactions = [tx, ...snapshot.inventoryTransactions];
        }
        return {
          snapshot,
          syntheticData: {
            success: true,
            inventory_item_id: itemId,
            previous_stock: oldStock,
            new_stock: nextStock,
          },
        };
      }

      case 'record_inventory_stock_in': {
        const invId = String(params.p_inventory_item_id || params.p_inventory_id || '');
        const delta = Number(params.p_quantity || 0);
        const existing = snapshot.inventory.find((i) => i.id === invId);
        const prevStock = Number(existing?.quantity || 0);
        const newStock = prevStock + delta;
        const costPerUnit = params.p_cost_per_unit !== undefined && params.p_cost_per_unit !== null
          ? Number(params.p_cost_per_unit)
          : existing?.cost ?? null;
        snapshot.inventory = snapshot.inventory.map((i) =>
          i.id === invId
            ? {
                ...i,
                quantity: newStock,
                supplier: (params.p_supplier as string | null | undefined) || i.supplier,
                purchase_date: (params.p_purchase_date as string | null | undefined) || i.purchase_date,
                cost: costPerUnit ?? i.cost,
                updated_at: nowIso,
              }
            : i,
        );
        if (existing) {
          snapshot.inventoryTransactions = [
            {
              id: generateOfflineUuid(),
              user_id: mutation.userId,
              inventory_item_id: invId,
              type: 'STOCK_IN',
              quantity: delta,
              unit: existing.unit,
              reason: (params.p_reason as string | null) ?? 'Stock replenishment',
              notes: (params.p_notes as string | null) ?? null,
              previous_stock: prevStock,
              new_stock: newStock,
              cost_per_unit: costPerUnit,
              reference_type: null,
              reference_id: null,
              created_at: nowIso,
            },
            ...snapshot.inventoryTransactions,
          ];
        }
        return {
          snapshot,
          syntheticData: {
            success: true,
            previous_stock: prevStock,
            new_stock: newStock,
            offline: true,
          },
        };
      }

      case 'record_inventory_transaction': {
        const invId = String(params.p_inventory_item_id || params.p_inventory_id || '');
        const qty = Math.abs(Number(params.p_quantity || 0));
        const rawType = String(params.p_type || params.p_transaction_type || '').toUpperCase();
        const isAddition = rawType === 'STOCK_IN' || rawType === 'ADJUSTMENT_IN' || rawType === 'RETURN';
        const existing = snapshot.inventory.find((i) => i.id === invId);
        const prevStock = Number(existing?.quantity || 0);
        const newStock = Math.max(0, prevStock + (isAddition ? qty : -qty));
        snapshot.inventory = snapshot.inventory.map((i) =>
          i.id === invId ? { ...i, quantity: newStock, updated_at: nowIso } : i,
        );
        if (existing) {
          snapshot.inventoryTransactions = [
            {
              id: generateOfflineUuid(),
              user_id: mutation.userId,
              inventory_item_id: invId,
              type: (rawType || (isAddition ? 'STOCK_IN' : 'CONSUMPTION')) as InventoryTransaction['type'],
              quantity: qty,
              unit: existing.unit,
              reason: (params.p_reason as string | null) ?? null,
              notes: (params.p_notes as string | null) ?? null,
              previous_stock: prevStock,
              new_stock: newStock,
              cost_per_unit: params.p_cost_per_unit !== undefined && params.p_cost_per_unit !== null
                ? Number(params.p_cost_per_unit)
                : existing.cost,
              reference_type: (params.p_reference_type as string | null) ?? null,
              reference_id: (params.p_reference_id as string | null) ?? null,
              created_at: nowIso,
            },
            ...snapshot.inventoryTransactions,
          ];
        }
        return {
          snapshot,
          syntheticData: {
            success: true,
            previous_stock: prevStock,
            new_stock: newStock,
            offline: true,
          },
        };
      }

      case 'administer_medication_treatment': {
        const invId = String(params.p_inventory_id || '');
        const qty = Math.abs(Number(params.p_quantity ?? params.p_quantity_used ?? 0));
        const existing = snapshot.inventory.find((i) => i.id === invId);
        const prevStock = Number(existing?.quantity || 0);
        const newStock = Math.max(0, prevStock - qty);
        const minStock = Number(existing?.minimum_stock || 0);
        const unit = String(params.p_unit || existing?.unit || '');
        const usageId = generateOfflineUuid();
        const txId = generateOfflineUuid();

        if (existing && qty > 0) {
          snapshot.inventory = snapshot.inventory.map((i) =>
            i.id === invId ? { ...i, quantity: newStock, updated_at: nowIso } : i,
          );
          snapshot.inventoryUsage = [
            {
              id: usageId,
              user_id: mutation.userId,
              inventory_id: invId,
              animal_id: String(params.p_animal_id || ''),
              quantity_used: qty,
              unit,
              usage_date: String(params.p_start_date || nowIso.slice(0, 10)),
              reason: (params.p_reason as string | null) ?? 'Treatment',
              treatment_status: (params.p_status as string | null) ?? null,
              dosage: (params.p_dosage as string | null) ?? null,
              frequency: (params.p_frequency as string | null) ?? null,
              next_due_date: (params.p_end_date as string | null) ?? null,
              notes: (params.p_notes as string | null) ?? null,
              created_at: nowIso,
            },
            ...snapshot.inventoryUsage,
          ];
          snapshot.inventoryTransactions = [
            {
              id: txId,
              user_id: mutation.userId,
              inventory_item_id: invId,
              type: 'CONSUMPTION',
              quantity: qty,
              unit,
              reason: String(params.p_reason || existing.name),
              notes: (params.p_notes as string | null) ?? null,
              previous_stock: prevStock,
              new_stock: newStock,
              cost_per_unit: existing.cost,
              reference_type: 'animal',
              reference_id: String(params.p_animal_id || ''),
              created_at: nowIso,
            },
            ...snapshot.inventoryTransactions,
          ];
        }
        return {
          snapshot,
          syntheticData: {
            success: true,
            usage_id: usageId,
            health_record_id: null,
            transaction_id: txId,
            previous_stock: prevStock,
            new_stock: newStock,
            is_low_stock: newStock <= minStock,
            minimum_stock: minStock,
            item_name: existing?.name || 'Gamot',
            unit,
            offline: true,
          },
        };
      }

      case 'reschedule_breeding_due_date': {
        const brId = String(params.p_breeding_id || '');
        const newDue = String(params.p_expected_due_date || params.p_expected_kidding_date || '');
        if (brId && newDue) {
          snapshot.breedingRecords = snapshot.breedingRecords.map((b) =>
            b.id === brId ? { ...b, expected_kidding_date: newDue, updated_at: nowIso } : b,
          );
        }
        return { snapshot, syntheticData: { ok: true, offline: true } };
      }

      case 'record_breeding_birth': {
        const brId = String(params.p_breeding_id || '');
        if (brId) {
          snapshot.breedingRecords = snapshot.breedingRecords.map((b) =>
            b.id === brId
              ? {
                  ...b,
                  status: 'Kidded' as const,
                  actual_kidding_date: String(params.p_birth_date || params.p_actual_kidding_date || nowIso.slice(0, 10)),
                  updated_at: nowIso,
                }
              : b,
          );
        }
        return { snapshot, syntheticData: { ok: true, offline: true } };
      }

      case 'correct_animal_death': {
        const mortId = String(params.p_mortality_id || '');
        if (mortId) {
          const targetMort = snapshot.mortalityRecords.find((m) => m.id === mortId);
          snapshot.mortalityRecords = snapshot.mortalityRecords.map((m) =>
            m.id === mortId
              ? { ...m, notes: (params.p_reason as string | null) ?? m.notes, updated_at: nowIso }
              : m,
          );
          if (targetMort?.animal_id) {
            snapshot.animals = snapshot.animals.map((a) =>
              a.id === targetMort.animal_id
                ? { ...a, status: 'Active', is_deceased: false, date_of_death: null }
                : a,
            );
          }
        }
        return { snapshot, syntheticData: { ok: true, offline: true } };
      }

      case 'acknowledge_breeding_due_alert': {
        return { snapshot, syntheticData: { ok: true, offline: true } };
      }

      default:
        return { snapshot, syntheticData: { ok: true, offline: true } };
    }
  }

  return { snapshot, syntheticData: null };
}

export async function recordAndApplyOfflineMutation(
  mutation: Omit<QueuedMutation, 'id' | 'createdAt' | 'retries'>,
): Promise<{ syntheticData: any; queued: QueuedMutation }> {
  const preparedMutation: Omit<QueuedMutation, 'id' | 'createdAt' | 'retries'> =
    mutation.kind === 'table' && mutation.operation
      ? { ...mutation, payload: prepareTablePayload(mutation.userId, mutation.operation, mutation.payload, mutation.table) }
      : mutation;

  const queued = await enqueueOfflineMutation(preparedMutation);
  const existing = await loadOfflineFarmSnapshot(mutation.userId);
  const baseSnapshot = existing?.snapshot ?? createEmptySnapshot();
  const { snapshot: updatedSnapshot, syntheticData } = applyMutationToSnapshot(baseSnapshot, queued);
  await saveOfflineFarmSnapshot(mutation.userId, updatedSnapshot, existing?.updatedAt ?? new Date().toISOString());
  await emitOfflineState(mutation.userId);
  return { syntheticData, queued };
}

export async function queryOfflineTable(
  userId: string,
  table: string,
  options: {
    filters?: QueuedFilter[];
    orderBy?: Array<{ column: string; ascending: boolean }>;
    limit?: number;
    single?: boolean;
    maybeSingle?: boolean;
  },
): Promise<{ data: any; error: any; count: number | null }> {
  const key = TABLE_TO_SNAPSHOT_KEY[table];
  if (!key) return { data: options.single || options.maybeSingle ? null : [], error: null, count: 0 };

  const record = await loadOfflineFarmSnapshot(userId);
  if (!record) {
    return {
      data: options.single || options.maybeSingle ? null : [],
      error: options.single ? { message: 'Walang naka-save na offline data para sa record na ito.' } : null,
      count: 0,
    };
  }

  if (key === 'settings') {
    const rows = record.snapshot.settings ? [record.snapshot.settings] : [];
    const matched = rows.filter((r) => matchesFilters(r as any, options.filters));
    if (options.single) {
      return matched[0]
        ? { data: matched[0], error: null, count: 1 }
        : { data: null, error: { message: 'Row not found', code: 'PGRST116' }, count: 0 };
    }
    if (options.maybeSingle) {
      return { data: matched[0] ?? null, error: null, count: matched.length };
    }
    return { data: matched, error: null, count: matched.length };
  }

  const allRows = Array.isArray(record.snapshot[key]) ? [...(record.snapshot[key] as any[])] : [];
  let filtered = allRows.filter((row) => matchesFilters(row, options.filters));

  if (options.orderBy && options.orderBy.length > 0) {
    filtered.sort((a, b) => {
      for (const ord of options.orderBy!) {
        const av = a?.[ord.column] ?? '';
        const bv = b?.[ord.column] ?? '';
        if (av === bv) continue;
        const cmp = av > bv ? 1 : -1;
        return ord.ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  if (typeof options.limit === 'number' && options.limit >= 0) {
    filtered = filtered.slice(0, options.limit);
  }

  if (options.single) {
    return filtered[0]
      ? { data: filtered[0], error: null, count: 1 }
      : { data: null, error: { message: 'Row not found', code: 'PGRST116' }, count: 0 };
  }
  if (options.maybeSingle) {
    return { data: filtered[0] ?? null, error: null, count: filtered.length };
  }
  return { data: filtered, error: null, count: filtered.length };
}

export async function getOfflineSyncState(userId?: string | null): Promise<OfflineSyncState> {
  const target = userId ?? activeUserId;
  if (!target) {
    return { userId: null, pendingCount: 0, isSyncing: false, lastSyncedAt: lastSyncedAtMemory, lastError: null };
  }
  const [queue, snapshot] = await Promise.all([
    listQueuedMutations(target),
    loadOfflineFarmSnapshot(target),
  ]);
  return {
    userId: target,
    pendingCount: queue.length,
    isSyncing: isSyncingMemory,
    lastSyncedAt: lastSyncedAtMemory || snapshot?.updatedAt || null,
    lastError: queue.find((m) => m.lastError)?.lastError ?? null,
  };
}

export async function emitOfflineState(userId?: string | null): Promise<void> {
  if (typeof window === 'undefined') return;
  const state = await getOfflineSyncState(userId);
  window.dispatchEvent(new CustomEvent<OfflineSyncState>(OFFLINE_CHANGE_EVENT, { detail: state }));
}

export async function syncOfflineMutations(
  rawClient: SupabaseClient,
  userId?: string | null,
): Promise<{ syncedCount: number; remainingCount: number; failedCount: number }> {
  const target = userId ?? activeUserId;
  if (!target) return { syncedCount: 0, remainingCount: 0, failedCount: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const pending = await listQueuedMutations(target);
    return { syncedCount: 0, remainingCount: pending.length, failedCount: 0 };
  }
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    isSyncingMemory = true;
    await emitOfflineState(target);
    let syncedCount = 0;
    let failedCount = 0;

    try {
      const pending = await listQueuedMutations(target);
      for (const item of pending) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

        let execError: any = null;
        try {
          if (item.kind === 'table' && item.table && item.operation) {
            let query: any = rawClient.from(item.table);
            if (item.operation === 'insert') query = query.insert(item.payload);
            else if (item.operation === 'upsert') query = query.upsert(item.payload);
            else if (item.operation === 'update') query = query.update(item.payload);
            else if (item.operation === 'delete') query = query.delete();

            for (const f of item.filters || []) {
              if (typeof query[f.method] === 'function') {
                query = query[f.method](...f.args);
              }
            }
            const res = await query;
            execError = res?.error ?? null;
          } else if (item.kind === 'rpc' && item.rpcName) {
            const cleanParams: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(item.rpcParams || {})) {
              if (!k.startsWith('_offline_')) cleanParams[k] = v;
            }
            const res = await rawClient.rpc(item.rpcName, cleanParams);
            execError = res?.error ?? null;
          }
        } catch (err) {
          execError = err;
        }

        if (!execError) {
          if (item.id !== undefined) await deleteQueuedMutation(item.id);
          syncedCount += 1;
          continue;
        }

        // Duplicate key (already inserted on a previous partial attempt) → treat as synced
        if (execError?.code === '23505' && item.operation === 'insert') {
          if (item.id !== undefined) await deleteQueuedMutation(item.id);
          syncedCount += 1;
          continue;
        }

        // Transient network error → stop replay and retry on next reconnect
        if (isLikelyNetworkError(execError)) {
          break;
        }

        // Non-network server error: retry up to 3 times before dropping so it doesn't block other farm records
        failedCount += 1;
        const nextRetries = (item.retries || 0) + 1;
        if (nextRetries >= 3 && item.id !== undefined) {
          console.warn('[offlineStore] Dropping permanently rejected offline mutation after 3 attempts:', item.table || item.rpcName, execError?.message || execError);
          await deleteQueuedMutation(item.id);
        } else {
          await updateQueuedMutation({
            ...item,
            retries: nextRetries,
            lastError: String(execError?.message || 'Sync error'),
          });
        }
      }

      if (syncedCount > 0) {
        lastSyncedAtMemory = new Date().toISOString();
      }
      const remaining = await listQueuedMutations(target);
      return { syncedCount, remainingCount: remaining.length, failedCount };
    } finally {
      isSyncingMemory = false;
      syncInFlight = null;
      await emitOfflineState(target);
    }
  })();

  return syncInFlight;
}

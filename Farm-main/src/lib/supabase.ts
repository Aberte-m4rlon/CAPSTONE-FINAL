import { AuthClient, createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mysqlClient } from './mysqlClient';
import {
  DEFAULT_SUPABASE_ANON_KEY,
  resolveSupabaseEndpoints,
} from './supabaseConfig';
import {
  OFFLINE_ENABLED_TABLES,
  OFFLINE_WRITE_RPCS,
  getOfflineActiveUser,
  isLikelyNetworkError,
  loadOfflineFarmSnapshot,
  queryOfflineTable,
  recordAndApplyOfflineMutation,
  syncOfflineMutations,
  type QueuedFilter,
} from './offlineStore';

const dbBackend = import.meta.env.VITE_DB_BACKEND || 'supabase';
const endpoints = resolveSupabaseEndpoints({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_AUTH_URL: import.meta.env.VITE_SUPABASE_AUTH_URL,
  VITE_SUPABASE_STORAGE_KEY: import.meta.env.VITE_SUPABASE_STORAGE_KEY,
  VITE_APP_URL: import.meta.env.VITE_APP_URL,
});

export const supabaseUrl = endpoints.projectUrl;
export const supabaseAuthUrl = endpoints.authBaseUrl;
export const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim() || DEFAULT_SUPABASE_ANON_KEY;
export const supabaseEndpoints = endpoints;

const customAuthClient = endpoints.usesCustomAuthDomain
  ? new AuthClient({
      url: endpoints.authEndpoint,
      headers: {
        Authorization: `Bearer ${supabaseAnonKey}`,
        apikey: supabaseAnonKey,
      },
      storageKey: endpoints.storageKey,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    })
  : null;

const baseClient = customAuthClient
  ? createClient(endpoints.projectUrl, supabaseAnonKey, {
      accessToken: async () => {
        const { data } = await customAuthClient.getSession();
        return data.session?.access_token ?? null;
      },
    })
  : createClient(endpoints.projectUrl, supabaseAnonKey, {
      auth: {
        storageKey: endpoints.storageKey,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });

if (customAuthClient) {
  customAuthClient.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
      baseClient.realtime.setAuth(session?.access_token);
    } else if (event === 'SIGNED_OUT') {
      baseClient.realtime.setAuth();
    }
  });
}

function readOfflineUserIdFallback(): string | null {
  const active = getOfflineActiveUser();
  if (active) return active;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(endpoints.storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { user?: { id?: string }; currentSession?: { user?: { id?: string } } };
    return parsed?.user?.id || parsed?.currentSession?.user?.id || null;
  } catch {
    return null;
  }
}

const FILTER_METHODS = new Set<QueuedFilter['method']>([
  'eq', 'neq', 'in', 'is', 'gte', 'lte', 'gt', 'lt', 'ilike', 'like',
]);

function createOfflineAwareQueryBuilder(table: string, initialBuilder: any) {
  let operation: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  let payload: unknown = undefined;
  const filters: QueuedFilter[] = [];
  const orderBy: Array<{ column: string; ascending: boolean }> = [];
  let limitCount: number | undefined = undefined;
  let isSingle = false;
  let isMaybeSingle = false;

  const formatSyntheticResponse = (syntheticData: any) => {
    if (isSingle) {
      const row = Array.isArray(syntheticData) ? syntheticData[0] ?? null : syntheticData;
      return { data: row, error: null, count: row ? 1 : 0, status: 200, statusText: 'OK (Offline)' };
    }
    if (isMaybeSingle) {
      const row = Array.isArray(syntheticData) ? syntheticData[0] ?? null : syntheticData;
      return { data: row, error: null, count: row ? 1 : 0, status: 200, statusText: 'OK (Offline)' };
    }
    return {
      data: syntheticData,
      error: null,
      count: Array.isArray(syntheticData) ? syntheticData.length : syntheticData ? 1 : 0,
      status: 200,
      statusText: 'OK (Offline)',
    };
  };

  const executeOfflineFallback = async (userId: string) => {
    if (operation === 'select') {
      const result = await queryOfflineTable(userId, table, {
        filters,
        orderBy,
        limit: limitCount,
        single: isSingle,
        maybeSingle: isMaybeSingle,
      });
      return { ...result, status: 200, statusText: 'OK (Offline Cache)' };
    }
    const { syntheticData } = await recordAndApplyOfflineMutation({
      userId,
      kind: 'table',
      table,
      operation,
      payload,
      filters: [...filters],
    });
    return formatSyntheticResponse(syntheticData);
  };

  const wrapBuilder = (builder: any): any =>
    new Proxy(builder, {
      get(target, prop, receiver) {
        if (prop === 'then') {
          return (onFulfilled?: any, onRejected?: any) => {
            const run = async () => {
              const userId = readOfflineUserIdFallback();
              const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

              if (isBrowserOffline && userId) {
                return executeOfflineFallback(userId);
              }

              try {
                const response = await target;
                if (response?.error && userId && isLikelyNetworkError(response.error)) {
                  return executeOfflineFallback(userId);
                }
                return response;
              } catch (err) {
                if (userId && isLikelyNetworkError(err)) {
                  return executeOfflineFallback(userId);
                }
                throw err;
              }
            };
            return run().then(onFulfilled, onRejected);
          };
        }

        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== 'function') return value;

        return (...args: any[]) => {
          const methodName = String(prop);
          if (methodName === 'insert' || methodName === 'update' || methodName === 'upsert') {
            operation = methodName;
            payload = args[0];
          } else if (methodName === 'delete') {
            operation = 'delete';
          } else if (methodName === 'select') {
            // Keep write operation intact when .insert(...).select() is chained
            if (operation === 'select') operation = 'select';
          } else if (FILTER_METHODS.has(methodName as QueuedFilter['method'])) {
            filters.push({ method: methodName as QueuedFilter['method'], args });
          } else if (methodName === 'order') {
            const col = String(args[0] ?? '');
            const ascending = args[1]?.ascending !== false;
            if (col) orderBy.push({ column: col, ascending });
          } else if (methodName === 'limit') {
            const n = Number(args[0]);
            if (Number.isFinite(n)) limitCount = n;
          } else if (methodName === 'single') {
            isSingle = true;
          } else if (methodName === 'maybeSingle') {
            isMaybeSingle = true;
          }

          const next = value.apply(target, args);
          if (next && (typeof next === 'object' || typeof next === 'function')) {
            return wrapBuilder(next);
          }
          return next;
        };
      },
    });

  return wrapBuilder(initialBuilder);
}

async function executeOfflineAwareRpc(fnName: string, params?: Record<string, any>, options?: any) {
  const userId = readOfflineUserIdFallback();
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const fallbackOffline = async () => {
    if (!userId) {
      return { data: null, error: { message: 'Walang internet connection.' } };
    }
    if (fnName === 'get_farm_birth_counts') {
      const rec = await loadOfflineFarmSnapshot(userId);
      return { data: rec?.snapshot.breedingBirthCounts ?? [], error: null };
    }
    if (OFFLINE_WRITE_RPCS.has(fnName)) {
      const { syntheticData } = await recordAndApplyOfflineMutation({
        userId,
        kind: 'rpc',
        rpcName: fnName,
        rpcParams: params || {},
      });
      return { data: syntheticData, error: null };
    }
    return { data: null, error: { message: 'Walang internet connection para sa operasyong ito.' } };
  };

  if (isBrowserOffline && userId && (OFFLINE_WRITE_RPCS.has(fnName) || fnName === 'get_farm_birth_counts')) {
    return fallbackOffline();
  }

  try {
    const response = await baseClient.rpc(fnName, params, options);
    if (
      response?.error &&
      userId &&
      isLikelyNetworkError(response.error) &&
      (OFFLINE_WRITE_RPCS.has(fnName) || fnName === 'get_farm_birth_counts')
    ) {
      return fallbackOffline();
    }
    return response;
  } catch (err) {
    if (userId && isLikelyNetworkError(err) && (OFFLINE_WRITE_RPCS.has(fnName) || fnName === 'get_farm_birth_counts')) {
      return fallbackOffline();
    }
    throw err;
  }
}

export async function syncPendingOfflineChanges(userId?: string | null) {
  if (dbBackend === 'mysql') {
    return { syncedCount: 0, remainingCount: 0, failedCount: 0 };
  }
  return syncOfflineMutations(baseClient, userId);
}

// Proxy to mysqlClient when dbBackend === 'mysql', or expose offline-aware Supabase client
export const supabase: SupabaseClient = new Proxy(baseClient, {
  get(target, prop, receiver) {
    if (dbBackend === 'mysql') {
      if (prop in mysqlClient) {
        return (mysqlClient as any)[prop];
      }
    }
    if (customAuthClient && prop === 'auth') {
      return customAuthClient;
    }
    if (prop === 'from') {
      return (table: string) => {
        const builder = target.from(table);
        if (OFFLINE_ENABLED_TABLES.has(table)) {
          return createOfflineAwareQueryBuilder(table, builder);
        }
        return builder;
      };
    }
    if (prop === 'rpc') {
      return (fnName: string, params?: Record<string, any>, options?: any) =>
        executeOfflineAwareRpc(fnName, params, options);
    }
    return Reflect.get(target, prop, receiver);
  },
});

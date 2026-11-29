import { AuthClient, createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mysqlClient } from './mysqlClient';
import {
  DEFAULT_SUPABASE_ANON_KEY,
  resolveSupabaseEndpoints,
} from './supabaseConfig';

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

// Proxy to mysqlClient when dbBackend === 'mysql', or expose custom AuthClient for custom auth domain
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
    return Reflect.get(target, prop, receiver);
  },
});

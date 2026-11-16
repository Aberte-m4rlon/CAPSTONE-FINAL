import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mysqlClient } from './mysqlClient';

const dbBackend = import.meta.env.VITE_DB_BACKEND || 'supabase';
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://hhhagfydxhetspmudyrl.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhoaGFnZnlkeGhldHNwbXVkeXJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5MjQ2NzcsImV4cCI6MjEwMTUwMDY3N30.bD2aDdQ9g_ePgcCNSw008uuGR1_nl9n4IlNiPUZc_3E';

const baseClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

// Proxy to mysqlClient when dbBackend === 'mysql' (default)
export const supabase: SupabaseClient = new Proxy(baseClient, {
  get(target, prop, receiver) {
    if (dbBackend === 'mysql') {
      if (prop in mysqlClient) {
        return (mysqlClient as any)[prop];
      }
    }
    return Reflect.get(target, prop, receiver);
  },
});

/**
 * ALPASFARM MySQL REST Client Adapter
 * Emulates the Supabase Chainable API over standard HTTP/REST endpoints.
 * Connects directly to the MySQL backend with zero external BaaS dependency.
 */

const AUTH_STORAGE_KEY = 'alpasfarm_mysql_session';

export interface AuthSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: {
    id: string;
    email: string;
    role: 'farm_manager' | 'system_admin' | 'super_admin';
    user_metadata: {
      full_name?: string | null;
      phone?: string | null;
    };
  };
}

class QueryBuilder {
  private tableName: string;
  private selectedColumns = '*';
  private whereFilters: Record<string, any> = {};
  private orderBy = '';
  private limitCount = 200;
  private offsetCount = 0;
  private operation: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' = 'SELECT';
  private payload: any = null;
  private isSingle = false;
  private isMaybeSingle = false;

  constructor(tableName: string) {
    this.tableName = tableName;
  }

  select(columns = '*'): this {
    this.selectedColumns = columns;
    this.operation = 'SELECT';
    return this;
  }

  insert(data: any): this {
    this.operation = 'INSERT';
    this.payload = data;
    return this;
  }

  update(data: any): this {
    this.operation = 'UPDATE';
    this.payload = data;
    return this;
  }

  upsert(data: any): this {
    this.operation = 'INSERT';
    this.payload = data;
    return this;
  }

  delete(): this {
    this.operation = 'DELETE';
    return this;
  }

  eq(column: string, value: any): this {
    this.whereFilters[column] = value;
    return this;
  }

  neq(column: string, value: any): this {
    this.whereFilters[column] = { neq: value };
    return this;
  }

  in(column: string, values: any[]): this {
    this.whereFilters[column] = values;
    return this;
  }

  gte(column: string, value: any): this {
    this.whereFilters[column] = { gte: value };
    return this;
  }

  lte(column: string, value: any): this {
    this.whereFilters[column] = { lte: value };
    return this;
  }

  gt(column: string, value: any): this {
    this.whereFilters[column] = { gt: value };
    return this;
  }

  lt(column: string, value: any): this {
    this.whereFilters[column] = { lt: value };
    return this;
  }

  like(column: string, pattern: string): this {
    this.whereFilters[column] = { like: pattern };
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    const dir = options?.ascending === false ? 'desc' : 'asc';
    this.orderBy = `${column}.${dir}`;
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number): this {
    this.offsetCount = from;
    this.limitCount = Math.max(1, to - from + 1);
    return this;
  }

  single(): this {
    this.isSingle = true;
    this.limitCount = 1;
    return this;
  }

  maybeSingle(): this {
    this.isMaybeSingle = true;
    this.limitCount = 1;
    return this;
  }

  // Promise-like resolution
  async then(resolve: (value: { data: any; error: any; count?: number | null }) => void, reject?: (reason: any) => void) {
    try {
      const res = await this.execute();
      resolve(res);
    } catch (err) {
      if (reject) reject(err);
      else resolve({ data: null, error: err });
    }
  }

  private async execute(): Promise<{ data: any; error: any; count?: number | null }> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const queryParams = new URLSearchParams({
      table: this.tableName,
    });

    if (this.operation === 'SELECT') {
      queryParams.set('select', this.selectedColumns);
      queryParams.set('limit', String(this.limitCount));
      queryParams.set('offset', String(this.offsetCount));
      if (this.orderBy) queryParams.set('order', this.orderBy);
      if (Object.keys(this.whereFilters).length > 0) {
        queryParams.set('filter', JSON.stringify(this.whereFilters));
      }

      const response = await fetch(`/api/db/query?${queryParams.toString()}`, {
        method: 'GET',
        headers,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { data: null, error: { message: errorData.error || `HTTP ${response.status}` } };
      }

      let data = await response.json();
      if (this.isSingle) {
        if (!data || data.length === 0) {
          return { data: null, error: { message: 'Row not found', code: 'PGRST116' } };
        }
        data = data[0];
      } else if (this.isMaybeSingle) {
        data = data && data.length > 0 ? data[0] : null;
      }

      return { data, error: null, count: Array.isArray(data) ? data.length : 1 };
    }

    if (this.operation === 'INSERT') {
      const response = await fetch(`/api/db/query?${queryParams.toString()}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(this.payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { data: null, error: { message: errorData.error || `HTTP ${response.status}` } };
      }

      let data = await response.json();
      if (this.isSingle && Array.isArray(data)) data = data[0] || null;
      return { data, error: null };
    }

    if (this.operation === 'UPDATE') {
      if (Object.keys(this.whereFilters).length > 0) {
        queryParams.set('filter', JSON.stringify(this.whereFilters));
      }

      const response = await fetch(`/api/db/query?${queryParams.toString()}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(this.payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { data: null, error: { message: errorData.error || `HTTP ${response.status}` } };
      }

      const data = await response.json();
      return { data, error: null };
    }

    if (this.operation === 'DELETE') {
      if (Object.keys(this.whereFilters).length > 0) {
        queryParams.set('filter', JSON.stringify(this.whereFilters));
      }

      const response = await fetch(`/api/db/query?${queryParams.toString()}`, {
        method: 'DELETE',
        headers,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { data: null, error: { message: errorData.error || `HTTP ${response.status}` } };
      }

      const data = await response.json();
      return { data, error: null };
    }

    return { data: null, error: { message: 'Unsupported operation' } };
  }
}

function getStoredToken(): string | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as AuthSession;
    return session.access_token || null;
  } catch {
    return null;
  }
}

function getStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

function setStoredSession(session: AuthSession | null) {
  try {
    if (session) {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Storage quota or disabled
  }
}

// ── Auth Module ─────────────────────────────────────────────────────────────
const authListeners = new Set<(event: string, session: AuthSession | null) => void>();

function notifyAuthChange(event: string, session: AuthSession | null) {
  authListeners.forEach((listener) => {
    try {
      listener(event, session);
    } catch (e) {
      console.error('[mysqlClient] Auth listener error:', e);
    }
  });
}

let pendingCaptchaProof: string | null = null;

export function setPendingCaptchaProof(proof: string | null) {
  pendingCaptchaProof = proof;
}

export function consumePendingCaptchaProof(): string | null {
  const proof = pendingCaptchaProof;
  pendingCaptchaProof = null;
  return proof;
}

export const mysqlAuth = {
  async getSession(): Promise<{ data: { session: AuthSession | null }; error: null }> {
    const session = getStoredSession();
    return { data: { session }, error: null };
  },

  async getUser(): Promise<{ data: { user: AuthSession['user'] | null }; error: any }> {
    const session = getStoredSession();
    if (!session) return { data: { user: null }, error: null };
    return { data: { user: session.user }, error: null };
  },

  async signInWithPassword({ email, password, options }: { email: string; password: string; options?: any }): Promise<{ data: { user: any; session: any }; error: any }> {
    try {
      const captchaProof = options?.captchaProof || consumePendingCaptchaProof();
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          email,
          password,
          captchaProof,
          turnstileToken: options?.turnstileToken,
          captchaToken: options?.captchaToken,
          captchaAnswer: options?.captchaAnswer,
        }),
      });

      const body = await response.json();
      if (!response.ok) {
        return { data: { user: null, session: null }, error: { message: body.error || 'Login failed' } };
      }

      const session: AuthSession = {
        access_token: body.access_token,
        token_type: body.token_type,
        expires_in: body.expires_in,
        user: body.user,
      };

      setStoredSession(session);
      notifyAuthChange('SIGNED_IN', session);
      return { data: { user: session.user, session }, error: null };
    } catch (error: any) {
      return { data: { user: null, session: null }, error: { message: error.message || 'Network error' } };
    }
  },

  async signUp({ email, password, options }: { email: string; password: string; options?: any }): Promise<{ data: { user: any; session: any }; error: any }> {
    try {
      const captchaProof = options?.captchaProof || consumePendingCaptchaProof();
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'signup',
          email,
          password,
          fullName: options?.data?.full_name || options?.data?.fullName,
          phone: options?.data?.phone,
          captchaProof,
          turnstileToken: options?.turnstileToken,
          captchaToken: options?.captchaToken,
          captchaAnswer: options?.captchaAnswer,
        }),
      });

      const body = await response.json();
      if (!response.ok) {
        return { data: { user: null, session: null }, error: { message: body.error || 'Signup failed' } };
      }

      const session: AuthSession = {
        access_token: body.access_token,
        token_type: body.token_type,
        expires_in: body.expires_in,
        user: body.user,
      };

      setStoredSession(session);
      notifyAuthChange('SIGNED_IN', session);
      return { data: { user: session.user, session }, error: null };
    } catch (error: any) {
      return { data: { user: null, session: null }, error: { message: error.message || 'Network error' } };
    }
  },

  async signOut(): Promise<{ error: null }> {
    try {
      await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      }).catch(() => {});
    } finally {
      setStoredSession(null);
      notifyAuthChange('SIGNED_OUT', null);
    }
    return { error: null };
  },

  async resetPasswordForEmail(email: string): Promise<{ data: any; error: any }> {
    return { data: {}, error: null };
  },

  async signInWithOtp(options: { email?: string; phone?: string }): Promise<{ data: any; error: any }> {
    return { data: {}, error: null };
  },

  async verifyOtp(options: { email?: string; phone?: string; token: string; type?: string }): Promise<{ data: any; error: any }> {
    return { data: {}, error: null };
  },

  onAuthStateChange(callback: (event: string, session: AuthSession | null) => void) {
    authListeners.add(callback);
    // Fire initially
    const current = getStoredSession();
    if (current) callback('INITIAL_SESSION', current);
    return {
      data: {
        subscription: {
          unsubscribe: () => {
            authListeners.delete(callback);
          },
        },
      },
    };
  },
};

// ── Storage Module ──────────────────────────────────────────────────────────
export const mysqlStorage = {
  from(bucket: string) {
    return {
      async upload(path: string, file: Blob | File | string): Promise<{ data: { path: string } | null; error: any }> {
        // Return local object path reference
        const safePath = `${bucket}/${path.replace(/^\/+/, '')}`;
        return { data: { path: safePath }, error: null };
      },
      getPublicUrl(path: string): { data: { publicUrl: string } } {
        return { data: { publicUrl: `/uploads/${path.replace(/^\/+/, '')}` } };
      },
    };
  },
};

// ── Root MySQL Client ───────────────────────────────────────────────────────
export const mysqlClient = {
  from(tableName: string) {
    return new QueryBuilder(tableName);
  },

  async rpc(fnName: string, params: Record<string, any> = {}): Promise<{ data: any; error: any }> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    try {
      const response = await fetch('/api/db/rpc', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fn: fnName, args: params }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        return { data: null, error: { message: errorData.error || `HTTP ${response.status}` } };
      }

      const data = await response.json();
      return { data, error: null };
    } catch (err: any) {
      return { data: null, error: { message: err.message || 'RPC execution error' } };
    }
  },

  auth: mysqlAuth,
  storage: mysqlStorage,

  channel(_channelName: string) {
    return {
      on(_event: string, _filter: any, _callback?: any) {
        return this;
      },
      subscribe(callback?: (status: string) => void) {
        if (typeof callback === 'function') {
          setTimeout(() => callback('SUBSCRIBED'), 0);
        }
        return {
          unsubscribe: () => {},
        };
      },
      unsubscribe() {
        return Promise.resolve();
      },
    };
  },

  removeChannel(_channel: any) {
    return Promise.resolve();
  },
};

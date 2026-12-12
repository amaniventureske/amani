import fs from 'node:fs';
import path from 'node:path';

export function loadEnvFile(envPath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export class SupabaseAdminClient {
  constructor(url, serviceRoleKey, anonKey = '') {
    if (!url || !serviceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env');
    }
    if (serviceRoleKey.startsWith('sb_publishable_')) {
      throw new Error('SUPABASE_SERVICE_ROLE_KEY is set to a publishable key (sb_publishable_...). Replace it with your legacy service_role or sb_secret_... key.');
    }
    this.baseUrl = url.replace(/\/+$/, '');
    this.serviceRoleKey = serviceRoleKey;
    this.anonKey = anonKey || '';
  }

  _headers(extra = {}, overrideAuthToken = null) {
    const headers = {
      apikey: this.serviceRoleKey,
      'Content-Type': 'application/json',
      ...extra
    };
    if (overrideAuthToken) {
      headers.Authorization = `Bearer ${overrideAuthToken}`;
    } else if (!this.serviceRoleKey.startsWith('sb_')) {
      headers.Authorization = `Bearer ${this.serviceRoleKey}`;
    }
    return headers;
  }

  async _request(endpoint, options = {}, overrideAuthToken = null) {
    const res = await fetch(`${this.baseUrl}${endpoint}`, {
      signal: AbortSignal.timeout(15000),
      ...options,
      headers: this._headers(options.headers || {}, overrideAuthToken)
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const msg = (data && (data.msg || data.message || data.error_description || data.error || data.hint)) || `Supabase error (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.details = data;
      throw err;
    }
    return data;
  }

  // ---- PostgREST Data Operations (Server-Side Service Role) ----
  async select(table, queryString = 'select=*') {
    return this._request(`/rest/v1/${table}?${queryString}`, { method: 'GET' });
  }

  async insert(table, payload, { returnRepresentation = true } = {}) {
    return this._request(`/rest/v1/${table}`, {
      method: 'POST',
      headers: returnRepresentation ? { Prefer: 'return=representation' } : {},
      body: JSON.stringify(payload)
    });
  }

  async update(table, matchQuery, payload, { returnRepresentation = true } = {}) {
    return this._request(`/rest/v1/${table}?${matchQuery}`, {
      method: 'PATCH',
      headers: returnRepresentation ? { Prefer: 'return=representation' } : {},
      body: JSON.stringify(payload)
    });
  }

  async upsert(table, payload, onConflict = '') {
    const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
    return this._request(`/rest/v1/${table}${q}`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(payload)
    });
  }

  async remove(table, matchQuery) {
    return this._request(`/rest/v1/${table}?${matchQuery}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' }
    });
  }

  async rpc(fnName, params = {}) {
    return this._request(`/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      body: JSON.stringify(params)
    });
  }

  // ---- Supabase Auth Operations ----
  async signInWithPassword(email, password) {
    return this._request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
  }

  async refreshSession(refreshToken) {
    return this._request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken })
    });
  }

  async getUser(accessToken) {
    return this._request('/auth/v1/user', { method: 'GET' }, accessToken);
  }

  async recoverPassword(email, redirectTo = '') {
    const body = redirectTo ? { email, redirect_to: redirectTo } : { email };
    return this._request('/auth/v1/recover', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }

  async updatePassword(accessToken, password) {
    return this._request('/auth/v1/user', {
      method: 'PUT',
      body: JSON.stringify({ password })
    }, accessToken);
  }

  async adminCreateUser({ email, password, full_name = '' }) {
    return this._request('/auth/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name }
      })
    });
  }

  async adminFindUserByEmail(email) {
    const res = await this._request(`/auth/v1/admin/users?page=1&per_page=100`, { method: 'GET' });
    const users = res?.users || (Array.isArray(res) ? res : []);
    return users.find(u => String(u.email || '').toLowerCase() === String(email).toLowerCase()) || null;
  }

  async adminUpdateUser(userId, payload) {
    return this._request(`/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }
}
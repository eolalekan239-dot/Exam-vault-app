// What SchoolVault's Edge Functions share: their settings, the database as the function itself
// (the service role, which skips the students' rules), the database as the signed-in student
// (their own access token, so the database's own checks see who they are), the sign-in check, and
// work that carries on after the reply.
//
// SUPABASE_URL and the project's keys are provided by Supabase. Nothing here is ever sent to the
// app: replies carry only what each function chooses to return.

export function env(name: string) {
  return Deno.env.get(name)?.trim() || '';
}

/** The project's keys, new style (JSON maps) first, then the legacy ones. */
export function keysFrom(newStyle: string, legacy: string): string[] {
  const keys: string[] = [];
  try {
    const map = JSON.parse(env(newStyle) || '{}') as Record<string, string>;
    keys.push(...Object.values(map).filter(Boolean));
  } catch {
    // not set
  }
  if (env(legacy)) keys.push(env(legacy));
  return keys;
}

export const SUPABASE_URL = env('SUPABASE_URL');
export const SECRET_KEY = keysFrom('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')[0] || '';
export const PUBLIC_KEY = keysFrom('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')[0] || '';

/** A refusal or failure from the database, with Postgres's code and hint when it sent them. */
export class DbError extends Error {
  status: number;
  code: string;
  hint: string;
  detail: string;
  constructor(status: number, body: string) {
    let parsed: { code?: string; hint?: string; message?: string } = {};
    try {
      parsed = JSON.parse(body) as typeof parsed;
    } catch {
      // not JSON
    }
    super(`database ${status}: ${(parsed.message || body).slice(0, 200)}`);
    this.status = status;
    this.code = typeof parsed.code === 'string' ? parsed.code : '';
    this.hint = typeof parsed.hint === 'string' ? parsed.hint : '';
    this.detail = typeof parsed.message === 'string' ? parsed.message.slice(0, 300) : '';
  }
}

function serviceAuth(): Record<string, string> {
  return SECRET_KEY.startsWith('sb_secret_') ? { apikey: SECRET_KEY } : { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` };
}

async function rest(path: string, init: RequestInit, auth: Record<string, string>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new DbError(res.status, text);
  return { body: text ? JSON.parse(text) : null, headers: res.headers };
}

/** The database's REST API, as the function itself. */
export function db(path: string, init: RequestInit = {}) {
  return rest(path, init, serviceAuth());
}

/** A database function, as the function itself. */
export async function serviceRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { body } = await db(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
  return body as T;
}

/** A database function, as the signed-in student: auth.uid() is theirs, so its own checks apply. */
export async function userRpc<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  const { body } = await rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) }, {
    apikey: PUBLIC_KEY || SECRET_KEY,
    Authorization: `Bearer ${token}`,
  });
  return body as T;
}

export type Caller = { id: string; email: string | null; token: string };

/** The signed-in student who called, checked with Supabase Auth from their own access token. */
export async function caller(req: Request): Promise<Caller | null> {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: req.headers.get('apikey') || PUBLIC_KEY || SECRET_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => null)) as { id?: string; email?: string } | null;
  return user?.id ? { id: user.id, email: user.email || null, token } : null;
}

/**
 * Which app sent the request, from its x-sv-client header ("app/1.4 android", "web", "store").
 * Kept with an order for the record only: anyone can send any header, so nothing is decided by it.
 */
export function clientChannel(req: Request): 'app' | 'web' | 'store' {
  const said = (req.headers.get('x-sv-client') || '').toLowerCase();
  if (said.startsWith('store')) return 'store';
  if (said.startsWith('web')) return 'web';
  return 'app';
}

/**
 * Work that carries on after the reply, such as copying a paid pack's papers from ALOC. Supabase
 * keeps the function running for it (EdgeRuntime.waitUntil) up to the function's time limit; the
 * work is safe to stop at any point, and the next request carries on.
 */
export function background(task: Promise<unknown>) {
  const done = task.catch((error) => console.error('background', error instanceof Error ? error.message : String(error)));
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(done);
}

export function corsHeaders(methods: string) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sv-client',
    'Access-Control-Allow-Methods': methods,
  };
}

export function json(body: unknown, status: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

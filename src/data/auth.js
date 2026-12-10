// Email + password accounts through the Supabase Auth REST API (PLAN D10).
//
// No SDK and no build step: three small requests (sign up, sign in, refresh) plus sign out.
// Tokens live in localStorage under `ictlingo:v2:auth`; the password is never stored or
// logged. The anon key is public by design; Row Level Security protects the save row.
//
// Everything is injected (fetch, storage, clock) so the client is unit-testable without a
// network or a browser.
export const AUTH_STORAGE_KEY = 'ictlingo:v2:auth';
const REFRESH_MARGIN_MS = 60_000;

export class AuthError extends Error {
  constructor(message, { code = 'auth-error', status = 0 } = {}) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

const FRIENDLY = [
  [/invalid login credentials/i, 'Email or password is incorrect.'],
  [/user already registered|already been registered/i, 'An account with this email already exists. Sign in instead.'],
  [/email not confirmed/i, 'Confirm your email address first (check your inbox), then sign in.'],
  [/password should be at least/i, 'Use a password with at least 6 characters.'],
  [/unable to validate email|invalid email/i, 'That email address does not look valid.'],
  [/rate limit|too many requests|over_email_send_rate_limit/i, 'Too many attempts. Wait a minute and try again.'],
  [/signups? not allowed|signup is disabled/i, 'New accounts are disabled for this project.'],
];

function friendly(message) {
  for (const [pattern, text] of FRIENDLY) if (pattern.test(message)) return text;
  return message || 'Could not reach the account service. Check your connection and try again.';
}

function parseError(status, body) {
  const message = body?.error_description || body?.msg || body?.message || body?.error || `HTTP ${status}`;
  return new AuthError(friendly(String(message)), { code: String(message), status });
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function toSession(body, now) {
  if (!body || !body.access_token) return null;
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token || null,
    expires_at: body.expires_in ? now() + Number(body.expires_in) * 1000 : null,
    user: body.user ? { id: body.user.id, email: body.user.email } : null,
  };
}

export function createAuthClient({
  url,
  key,
  fetchImpl = (...args) => fetch(...args),
  storage = (typeof window !== 'undefined' ? window.localStorage : null),
  storageKey = AUTH_STORAGE_KEY,
  now = () => Date.now(),
  redirectTo = (typeof location !== 'undefined' ? `${location.origin}${location.pathname}` : undefined),
} = {}) {
  function readSession() {
    try {
      const raw = storage && storage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object' || !parsed.access_token) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function writeSession(session) {
    try {
      if (session) storage.setItem(storageKey, JSON.stringify(session));
      else storage.removeItem(storageKey);
    } catch {
      // Private mode / quota: the account still works for this page load.
    }
    return session;
  }

  function headers(token, extra = {}) {
    return {
      apikey: key,
      Authorization: `Bearer ${token || key}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async function post(path, body, token = null) {
    const res = await fetchImpl(`${url}${path}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify(body),
    });
    const json = await readJson(res);
    if (!res.ok) throw parseError(res.status, json);
    return json;
  }

  async function send(method, path, body, token = null) {
    const res = await fetchImpl(`${url}${path}`, {
      method,
      headers: headers(token),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await readJson(res);
    if (!res.ok) throw parseError(res.status, json);
    return json;
  }

  async function signUp(email, password) {
    const body = await post('/auth/v1/signup', { email, password });
    const session = toSession(body, now);
    writeSession(session);
    return {
      session,
      user: session?.user || (body && body.user ? { id: body.user.id, email: body.user.email } : null),
      needsConfirmation: !session,
    };
  }

  async function signIn(email, password) {
    const body = await post('/auth/v1/token?grant_type=password', { email, password });
    const session = toSession(body, now);
    if (!session) throw new AuthError('The account service returned no session. Try again.', { code: 'no-session' });
    writeSession(session);
    return { session, user: session.user };
  }

  async function refresh(session = readSession()) {
    if (!session || !session.refresh_token) return null;
    try {
      const body = await post('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
      const next = toSession(body, now);
      if (!next) throw new AuthError('Refresh returned no session', { code: 'no-session' });
      if (!next.user && session.user) next.user = session.user;
      writeSession(next);
      return next;
    } catch (err) {
      // A rejected refresh token means the session is over; a network failure does not.
      if (err instanceof AuthError && err.status >= 400 && err.status < 500) writeSession(null);
      throw err;
    }
  }

  async function ensureSession() {
    const session = readSession();
    if (!session) return null;
    // An explicit 0 means "already expired"; only a missing/null expiry skips the check.
    if (session.expires_at === null || session.expires_at === undefined) return session;
    if (now() < session.expires_at - REFRESH_MARGIN_MS) return session;
    return refresh(session);
  }

  async function signOut() {
    const session = readSession();
    writeSession(null);
    if (!session) return;
    try {
      await fetchImpl(`${url}/auth/v1/logout`, { method: 'POST', headers: headers(session.access_token) });
    } catch {
      // Local sign-out is enough; the token expires on its own.
    }
  }

  async function requestPasswordReset(email) {
    await post('/auth/v1/recover', {
      email,
      ...(redirectTo ? { redirect_to: redirectTo } : {}),
    });
  }

  async function resendConfirmation(email) {
    await post('/auth/v1/resend', { type: 'signup', email });
  }

  async function loadUser() {
    const session = readSession();
    if (!session) throw new AuthError('Not signed in.', { code: 'no-session' });
    const res = await fetchImpl(`${url}/auth/v1/user`, { headers: headers(session.access_token) });
    const json = await readJson(res);
    if (!res.ok) throw parseError(res.status, json);
    const user = json ? { id: json.id, email: json.email } : null;
    if (user) writeSession({ ...session, user });
    return user;
  }

  async function updatePassword(password) {
    const session = readSession();
    if (!session) throw new AuthError('Not signed in.', { code: 'no-session' });
    const body = await send('PUT', '/auth/v1/user', { password }, session.access_token);
    return body;
  }

  // The recovery email link arrives as #access_token=...&type=recovery (implicit flow).
  // Store those tokens so the app can set a new password, and let the caller clean the URL.
  function consumeRecoveryHash(hash = (typeof location !== 'undefined' ? location.hash : '')) {
    if (!hash || hash.length < 2) return null;
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    if (params.get('error_description') || params.get('error')) {
      return { error: String(params.get('error_description') || params.get('error')) };
    }
    if (params.get('type') !== 'recovery') return null;
    const accessToken = params.get('access_token');
    if (!accessToken) return null;
    const session = {
      access_token: accessToken,
      refresh_token: params.get('refresh_token') || null,
      expires_at: params.get('expires_in') ? now() + Number(params.get('expires_in')) * 1000 : null,
      user: null,
    };
    writeSession(session);
    return { session };
  }

  // Deletes the signed-in user through a Postgres SECURITY DEFINER function (see
  // docs/CLOUD_SYNC.md). The anon key cannot delete an auth user on its own.
  async function deleteAccount() {
    const session = readSession();
    if (!session) throw new AuthError('Not signed in.', { code: 'no-session' });
    await send('POST', '/rest/v1/rpc/delete_my_account', {}, session.access_token);
  }

  return {
    getSession: readSession,
    signUp,
    signIn,
    refresh,
    ensureSession,
    signOut,
    clear: () => writeSession(null),
    requestPasswordReset,
    resendConfirmation,
    loadUser,
    updatePassword,
    consumeRecoveryHash,
    deleteAccount,
  };
}

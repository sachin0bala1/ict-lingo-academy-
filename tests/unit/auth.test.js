// D10: the Supabase Auth REST client, with an injected fetch/storage/clock.
import { test, assert } from './harness.js';
import { AUTH_STORAGE_KEY, AuthError, createAuthClient } from '../../src/data/auth.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

function reply(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

const tokenBody = (suffix = '1') => ({
  access_token: `at${suffix}`,
  refresh_token: `rt${suffix}`,
  expires_in: 3600,
  user: { id: 'user-1', email: 'trader@example.com' },
});

test('signIn posts email/password with the anon key and stores the session', async () => {
  const calls = [];
  const storage = memoryStorage();
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'anon-key-012345678901234567890',
    storage, now: () => 1000,
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(200, tokenBody()); },
  });
  const { session, user } = await auth.signIn('trader@example.com', 'hunter22');
  assert.eq(calls.length, 1);
  assert.eq(calls[0].url, 'https://proj.supabase.co/auth/v1/token?grant_type=password');
  assert.eq(calls[0].opts.method, 'POST');
  assert.eq(calls[0].opts.headers.apikey, 'anon-key-012345678901234567890');
  assert.deepEq(JSON.parse(calls[0].opts.body), { email: 'trader@example.com', password: 'hunter22' });
  assert.eq(session.access_token, 'at1');
  assert.eq(session.expires_at, 1000 + 3600_000);
  assert.eq(user.email, 'trader@example.com');
  const stored = JSON.parse(storage.getItem(AUTH_STORAGE_KEY));
  assert.eq(stored.access_token, 'at1');
  assert.ok(!JSON.stringify(stored).includes('hunter22'), 'the password must never be stored');
});

test('an invalid login becomes a readable error', async () => {
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage: memoryStorage(),
    fetchImpl: async () => reply(400, { error_description: 'Invalid login credentials' }),
  });
  let err = null;
  try { await auth.signIn('a@b.c', 'wrong-password'); } catch (e) { err = e; }
  assert.ok(err instanceof AuthError);
  assert.ok(/Email or password is incorrect/.test(err.message), err.message);
  assert.eq(err.status, 400);
});

test('signUp reports when email confirmation is required', async () => {
  const storage = memoryStorage();
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage,
    fetchImpl: async () => reply(200, { user: { id: 'user-2', email: 'new@example.com' } }),
  });
  const result = await auth.signUp('new@example.com', 'secret123');
  assert.eq(result.needsConfirmation, true);
  assert.eq(result.session, null);
  assert.eq(result.user.email, 'new@example.com');
  assert.eq(storage.getItem(AUTH_STORAGE_KEY), null);
});

test('signUp with confirmation off signs in immediately', async () => {
  const storage = memoryStorage();
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage,
    fetchImpl: async () => reply(200, tokenBody('9')),
  });
  const result = await auth.signUp('new@example.com', 'secret123');
  assert.eq(result.needsConfirmation, false);
  assert.eq(result.session.access_token, 'at9');
  assert.ok(storage.getItem(AUTH_STORAGE_KEY));
});

test('ensureSession refreshes an expired access token', async () => {
  const storage = memoryStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({
      access_token: 'old', refresh_token: 'refresh-1', expires_at: 500,
      user: { id: 'user-1', email: 'trader@example.com' },
    }),
  });
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage, now: () => 1000,
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return reply(200, { access_token: 'new', refresh_token: 'refresh-2', expires_in: 3600 });
    },
  });
  const session = await auth.ensureSession();
  assert.eq(session.access_token, 'new');
  assert.eq(calls[0].url, 'https://proj.supabase.co/auth/v1/token?grant_type=refresh_token');
  assert.deepEq(JSON.parse(calls[0].opts.body), { refresh_token: 'refresh-1' });
  assert.eq(JSON.parse(storage.getItem(AUTH_STORAGE_KEY)).user.email, 'trader@example.com',
    'the user is kept when a refresh response omits it');
});

test('a valid token is used without a refresh call', async () => {
  const storage = memoryStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ access_token: 'at', refresh_token: 'r', expires_at: 9_999_999, user: { id: 'u' } }),
  });
  let calls = 0;
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage, now: () => 1000,
    fetchImpl: async () => { calls++; return reply(200, {}); },
  });
  const session = await auth.ensureSession();
  assert.eq(session.access_token, 'at');
  assert.eq(calls, 0);
});

test('a rejected refresh clears the session; a network failure does not', async () => {
  const make = (fetchImpl) => createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), now: () => 1000,
    storage: memoryStorage({
      [AUTH_STORAGE_KEY]: JSON.stringify({ access_token: 'old', refresh_token: 'r', expires_at: 0, user: { id: 'u' } }),
    }),
    fetchImpl,
  });

  const rejected = make(async () => reply(401, { error_description: 'Invalid Refresh Token' }));
  let err = null;
  try { await rejected.ensureSession(); } catch (e) { err = e; }
  assert.ok(err instanceof AuthError);
  assert.eq(rejected.getSession(), null, 'a dead refresh token must be cleared');

  const offline = make(async () => { throw new Error('Failed to fetch'); });
  // A network error is not an AuthError, so the session stays for the next attempt.
  let netErr = null;
  try { await offline.ensureSession(); } catch (e) { netErr = e; }
  assert.ok(netErr && !(netErr instanceof AuthError));
  assert.ok(offline.getSession(), 'a transient network failure must keep the session');
});

test('signOut clears local tokens and calls logout best-effort', async () => {
  const storage = memoryStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ access_token: 'at', refresh_token: 'r', user: { id: 'u' } }),
  });
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage,
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(204, null); },
  });
  await auth.signOut();
  assert.eq(storage.getItem(AUTH_STORAGE_KEY), null);
  assert.eq(calls[0].url, 'https://proj.supabase.co/auth/v1/logout');
});

test('a garbage stored session is ignored', () => {
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30),
    storage: memoryStorage({ [AUTH_STORAGE_KEY]: '{not json' }),
  });
  assert.eq(auth.getSession(), null);
});

test('password reset posts a recover request with the app redirect URL', async () => {
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage: memoryStorage(),
    redirectTo: 'https://app.example/ict-lingo/index.html',
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(200, {}); },
  });
  await auth.requestPasswordReset('trader@example.com');
  assert.eq(calls[0].url, 'https://proj.supabase.co/auth/v1/recover');
  assert.deepEq(JSON.parse(calls[0].opts.body), {
    email: 'trader@example.com', redirect_to: 'https://app.example/ict-lingo/index.html',
  });
});

test('resend confirmation uses the signup type and the email', async () => {
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage: memoryStorage(),
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(200, {}); },
  });
  await auth.resendConfirmation('new@example.com');
  assert.eq(calls[0].url, 'https://proj.supabase.co/auth/v1/resend');
  assert.deepEq(JSON.parse(calls[0].opts.body), { type: 'signup', email: 'new@example.com' });
});

test('recovery hash: tokens are adopted and error links are reported', () => {
  const storage = memoryStorage();
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage, now: () => 1000,
  });
  const ok = auth.consumeRecoveryHash('#access_token=at&refresh_token=rt&expires_in=3600&type=recovery');
  assert.eq(ok.session.access_token, 'at');
  assert.eq(ok.session.expires_at, 1000 + 3600_000);
  assert.eq(JSON.parse(storage.getItem(AUTH_STORAGE_KEY)).refresh_token, 'rt');
  const err = auth.consumeRecoveryHash('#error_description=Email+link+is+invalid+or+has+expired&type=recovery');
  assert.ok(/invalid/.test(err.error));
  assert.eq(auth.consumeRecoveryHash('#/learn'), null);
});

test('loadUser fills the missing user and updatePassword uses PUT with the token', async () => {
  const storage = memoryStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ access_token: 'at', refresh_token: 'r', expires_at: 9_999_999_999_999, user: null }),
  });
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage,
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith('/auth/v1/user') && opts.method === 'PUT') return reply(200, {});
      return reply(200, { id: 'user-9', email: 'recover@example.com' });
    },
  });
  const user = await auth.loadUser();
  assert.eq(user.email, 'recover@example.com');
  assert.eq(JSON.parse(storage.getItem(AUTH_STORAGE_KEY)).user.id, 'user-9');
  await auth.updatePassword('new-secret');
  const put = calls.find((c) => c.opts.method === 'PUT');
  assert.eq(put.url, 'https://proj.supabase.co/auth/v1/user');
  assert.eq(put.opts.headers.Authorization, 'Bearer at');
  assert.deepEq(JSON.parse(put.opts.body), { password: 'new-secret' });
});

test('deleteAccount calls the SECURITY DEFINER RPC with the session token', async () => {
  const storage = memoryStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ access_token: 'at', refresh_token: 'r', user: { id: 'u' } }),
  });
  const calls = [];
  const auth = createAuthClient({
    url: 'https://proj.supabase.co', key: 'k'.repeat(30), storage,
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(204, null); },
  });
  await auth.deleteAccount();
  assert.eq(calls[0].url, 'https://proj.supabase.co/rest/v1/rpc/delete_my_account');
  assert.eq(calls[0].opts.method, 'POST');
  assert.eq(calls[0].opts.headers.Authorization, 'Bearer at');
});

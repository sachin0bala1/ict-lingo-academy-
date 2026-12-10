// D10: the per-user save row (one JSON document) over Supabase REST.
import { test, assert } from './harness.js';
import { CloudError, loadCloudSave, saveCloudSave } from '../../src/data/cloud-save.js';

const SESSION = { access_token: 'at', user: { id: 'user-1', email: 'trader@example.com' } };
const CONFIG = { url: 'https://proj.supabase.co', key: 'anon-key-012345678901234567890' };
const STATE = {
  schemaVersion: 2,
  profile: { xp: 10 },
  progression: { completedLessons: {} },
};
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('an empty account returns null', async () => {
  const calls = [];
  const result = await loadCloudSave({
    ...CONFIG, session: SESSION,
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(200, []); },
  });
  assert.eq(result, null);
  assert.ok(calls[0].url.includes('/rest/v1/saves?select=state,updated_at'));
  assert.ok(calls[0].url.includes('user_id=eq.user-1'));
  assert.eq(calls[0].opts.headers.Authorization, 'Bearer at');
  assert.eq(calls[0].opts.headers.apikey, CONFIG.key);
});

test('an existing save returns its state and updated_at', async () => {
  const result = await loadCloudSave({
    ...CONFIG, session: SESSION,
    fetchImpl: async () => reply(200, [{ state: STATE, updated_at: '2026-12-09T10:00:00Z' }]),
  });
  assert.deepEq(result.state, STATE);
  assert.eq(result.updatedAt, '2026-12-09T10:00:00Z');
});

test('a malformed cloud save is refused', async () => {
  let err = null;
  try {
    await loadCloudSave({ ...CONFIG, session: SESSION, fetchImpl: async () => reply(200, [{ state: { nope: 1 } }]) });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'bad-state');
});

test('saving upserts one row for the user with merge-duplicates', async () => {
  const calls = [];
  await saveCloudSave({
    ...CONFIG, session: SESSION, state: STATE, now: () => new Date('2026-12-09T12:00:00Z'),
    fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(201, null); },
  });
  assert.eq(calls[0].url, 'https://proj.supabase.co/rest/v1/saves');
  assert.eq(calls[0].opts.method, 'POST');
  assert.ok(calls[0].opts.headers.Prefer.includes('resolution=merge-duplicates'));
  const body = JSON.parse(calls[0].opts.body);
  assert.eq(body.user_id, 'user-1');
  assert.deepEq(body.state, STATE);
  assert.eq(body.updated_at, '2026-12-09T12:00:00.000Z');
});

test('a 401 asks the learner to sign in again', async () => {
  let err = null;
  try {
    await saveCloudSave({
      ...CONFIG, session: SESSION, state: STATE,
      fetchImpl: async () => reply(401, { message: 'JWT expired' }),
    });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'unauthorized');
  assert.ok(/sign in again/i.test(err.message));
});

test('a missing table points at the setup SQL', async () => {
  let err = null;
  try {
    await loadCloudSave({
      ...CONFIG, session: SESSION,
      fetchImpl: async () => reply(404, { message: 'relation "public.saves" does not exist' }),
    });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'missing-table');
  assert.ok(/CLOUD_SYNC\.md/.test(err.message));
});

test('a row-level-security rejection is explained', async () => {
  let err = null;
  try {
    await saveCloudSave({
      ...CONFIG, session: SESSION, state: STATE,
      fetchImpl: async () => reply(403, { message: 'new row violates row-level security policy' }),
    });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'unauthorized');
});

test('no session never reaches the network', async () => {
  let calls = 0;
  let err = null;
  try {
    await loadCloudSave({ ...CONFIG, session: null, fetchImpl: async () => { calls++; return reply(200, []); } });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'no-session');
  assert.eq(calls, 0);
});

test('an oversized save is refused before it reaches the network', async () => {
  const huge = { schemaVersion: 2, profile: {}, progression: {}, blob: 'x'.repeat(300_000) };
  let calls = 0;
  let err = null;
  try {
    await saveCloudSave({ ...CONFIG, session: SESSION, state: huge, fetchImpl: async () => { calls++; return reply(201, null); } });
  } catch (e) { err = e; }
  assert.ok(err instanceof CloudError);
  assert.eq(err.code, 'too-large');
  assert.eq(calls, 0);
});

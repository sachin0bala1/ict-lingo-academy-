// D10: the controller that restores a session, merges and pushes saves.
import { test, assert } from './harness.js';
import { createCloudSync } from '../../src/app/cloud-sync.js';

function state(xp = 0, lessons = {}) {
  return {
    schemaVersion: 2,
    profile: { xp, hearts: 5, maxHearts: 5, streakDays: 0, lastActiveDate: null, soundEnabled: true, colorblindCandles: false, sandboxUnlockAll: false },
    progression: { unlockedUnitIds: ['unit_1'], bossClearedUnitIds: [], completedLessons: lessons, attemptLog: [] },
    stats: { liquiditySpotted: 0, fvgsSpotted: 0, setupsCompleted: 0, bestSetupRR: 0 },
    badges: [],
  };
}

function fakeAuth(overrides = {}) {
  const session = { access_token: 'at', user: { id: 'u1', email: 'trader@example.com' } };
  const calls = [];
  return {
    calls,
    getSession: () => session,
    ensureSession: async () => session,
    signIn: async (email, password) => { calls.push(['signIn', email, password]); return { session }; },
    signUp: async (email, password) => { calls.push(['signUp', email, password]); return { session, needsConfirmation: false }; },
    signOut: async () => { calls.push(['signOut']); },
    clear: () => { calls.push(['clear']); },
    requestPasswordReset: async (email) => { calls.push(['reset', email]); },
    resendConfirmation: async (email) => { calls.push(['resend', email]); },
    deleteAccount: async () => { calls.push(['delete']); },
    ...overrides,
  };
}

function makeSync({
  configured = true, auth = fakeAuth(), local = state(), cloud = null,
  validateState = null, writeError = null, writeSave = null,
} = {}) {
  let current = local;
  const applied = [];
  const writes = [];
  const sync = createCloudSync({
    configured,
    auth,
    loadSave: async () => cloud,
    writeSave: writeSave || (async (session, next) => {
      if (writeError) throw writeError;
      writes.push(next);
      return { updatedAt: 'x' };
    }),
    getState: () => current,
    applyState: (next) => { applied.push(next); current = next; },
    validateState,
    schedule: () => 0,
    cancel: () => {},
  });
  return { sync, applied, writes, auth, local: () => current, setLocal: (next) => { current = next; } };
}

test('unconfigured builds never touch the network', async () => {
  const { sync, auth } = makeSync({ configured: false });
  const result = await sync.init();
  assert.eq(result.ok, false);
  assert.eq(sync.getState().status, 'unconfigured');
  assert.eq(auth.calls.length, 0);
});

test('init with no stored session is signed out and local-only', async () => {
  const { sync, auth } = makeSync();
  auth.getSession = () => null;
  await sync.init();
  assert.eq(sync.getState().status, 'signed-out');
});

test('sign in merges the account save, applies it, then pushes the merged state', async () => {
  const cloudState = state(500, { u1_l2: { bestScore: 1, attempts: 1, masteryTier: 3 } });
  const { sync, applied, writes } = makeSync({ cloud: { state: cloudState } });
  const result = await sync.signIn('trader@example.com', 'hunter22');
  assert.eq(result.ok, true);
  assert.eq(applied.length, 1);
  assert.eq(applied[0].profile.xp, 500);
  assert.ok(applied[0].progression.completedLessons.u1_l2);
  assert.eq(writes.length, 1, 'the merged state must be pushed');
  assert.eq(writes[0].profile.xp, 500);
  const s = sync.getState();
  assert.eq(s.status, 'synced');
  assert.eq(s.email, 'trader@example.com');
  assert.ok(s.lastSyncAt);
});

test('a push merges with a newer cloud row before writing (no device erases another)', async () => {
  const cloudState = state(500, { u1_l2: { bestScore: 1, attempts: 1, masteryTier: 3 } });
  const local = state(120, { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } });
  const { sync, applied, writes } = makeSync({ local, cloud: { state: cloudState } });
  await sync.init();
  assert.eq(applied.length, 1, 'the cloud progress is merged into this device');
  const last = writes.at(-1);
  assert.ok(last.progression.completedLessons.u1_l1, 'local lesson kept');
  assert.ok(last.progression.completedLessons.u1_l2, 'cloud lesson kept');
  assert.eq(last.profile.xp, 500);
});

test('an unreadable cloud row is ignored, local progress is written and a notice shown', async () => {
  const cloudState = state(999, { u1_l3: { bestScore: 1, attempts: 1, masteryTier: 3 } });
  const { sync, applied, writes } = makeSync({
    local: state(10, { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } }),
    cloud: { state: cloudState },
    validateState: () => ({ ok: false, errors: ['bad'] }),
  });
  await sync.init();
  assert.eq(applied.length, 0);
  const last = writes.at(-1);
  assert.ok(last.progression.completedLessons.u1_l1);
  assert.ok(!last.progression.completedLessons.u1_l3);
  assert.ok(/could not be read/.test(sync.getState().notice));
});

test('pushes are serialized and a change during a push is pushed afterwards', async () => {
  const writes = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  let started;
  const startedP = new Promise((r) => { started = r; });
  const { sync, setLocal } = makeSync({
    local: state(1),
    cloud: null,
    writeSave: async (_session, next) => {
      started();
      await gate;
      writes.push(next.profile.xp);
      return { updatedAt: 'x' };
    },
  });
  const first = sync.flush();
  await startedP;
  setLocal(state(2));
  const second = sync.flush();
  release();
  await Promise.all([first, second]);
  assert.deepEq(writes, [1, 2], 'both states were written, in order');
});

test('a failed push reports an error but keeps the local save', async () => {
  const local = state(10);
  const { sync, applied } = makeSync({ local, writeError: new Error('offline') });
  await sync.init();
  const result = await sync.flush();
  assert.eq(result.ok, false);
  assert.eq(sync.getState().status, 'error');
  assert.ok(/offline/.test(sync.getState().error));
  assert.eq(applied.length, 0);
});

test('refresh pulls and merges without writing', async () => {
  const cloudState = state(700, { u1_l2: { bestScore: 1, attempts: 1, masteryTier: 3 } });
  const { sync, applied, writes } = makeSync({ local: state(10), cloud: { state: cloudState } });
  const result = await sync.refresh();
  assert.eq(result.ok, true);
  assert.eq(applied.length, 1);
  assert.eq(applied[0].profile.xp, 700);
  assert.eq(writes.length, 0, 'refresh is pull-only');
});

test('an expired session during boot becomes signed-out without wiping progress', async () => {
  const auth = fakeAuth({ ensureSession: async () => null });
  const { sync, applied } = makeSync({ auth });
  await sync.init();
  assert.eq(sync.getState().status, 'signed-out');
  assert.eq(applied.length, 0);
});

test('sign up that needs email confirmation reports it and keeps local progress', async () => {
  const auth = fakeAuth({
    signUp: async () => ({ session: null, needsConfirmation: true }),
  });
  const { sync, applied, writes } = makeSync({ auth, cloud: { state: state(1) } });
  const result = await sync.signUp('new@example.com', 'secret123');
  assert.eq(result.ok, true);
  assert.eq(result.needsConfirmation, true);
  assert.eq(sync.getState().status, 'confirm-email');
  assert.eq(sync.getState().email, 'new@example.com');
  assert.eq(applied.length, 0);
  assert.eq(writes.length, 0);
});

test('password reset and resend go through the auth client and report a notice', async () => {
  const auth = fakeAuth();
  const { sync } = makeSync({ auth });
  const reset = await sync.requestPasswordReset('trader@example.com');
  assert.eq(reset.ok, true);
  assert.ok(auth.calls.some((c) => c[0] === 'reset' && c[1] === 'trader@example.com'));
  assert.ok(/reset link/.test(sync.getState().notice));

  const resend = await sync.resendConfirmation('new@example.com');
  assert.eq(resend.ok, true);
  assert.ok(auth.calls.some((c) => c[0] === 'resend' && c[1] === 'new@example.com'));
  assert.eq(sync.getState().status, 'confirm-email');
});

test('delete account clears the session and announces deletion', async () => {
  const auth = fakeAuth();
  const { sync } = makeSync({ auth });
  const result = await sync.deleteAccount();
  assert.eq(result.ok, true);
  assert.ok(auth.calls.some((c) => c[0] === 'delete'));
  assert.ok(auth.calls.some((c) => c[0] === 'clear'));
  assert.eq(sync.getState().status, 'signed-out');
  assert.ok(/deleted/.test(sync.getState().notice));
});

test('sign out waits for an in-flight push before removing the token', async () => {
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  let started;
  const startedP = new Promise((r) => { started = r; });
  const auth = fakeAuth({
    signOut: async () => { order.push('auth.signOut'); },
  });
  const { sync } = makeSync({
    auth,
    cloud: null,
    writeSave: async () => { started(); await gate; order.push('write'); return {}; },
  });
  const push = sync.flush();
  await startedP;
  const out = sync.signOut();
  release();
  await Promise.all([push, out]);
  assert.deepEq(order, ['write', 'auth.signOut']);
  assert.eq(sync.getState().status, 'signed-out');
});

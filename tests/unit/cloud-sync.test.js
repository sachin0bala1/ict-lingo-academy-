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
    ...overrides,
  };
}

function makeSync({ configured = true, auth = fakeAuth(), local = state(), cloud = null, writeError = null } = {}) {
  let current = local;
  const applied = [];
  const writes = [];
  const sync = createCloudSync({
    configured,
    auth,
    loadSave: async () => cloud,
    writeSave: async (session, next) => {
      if (writeError) throw writeError;
      writes.push(next);
      return { updatedAt: 'x' };
    },
    getState: () => current,
    applyState: (next) => { applied.push(next); current = next; },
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

test('a push after a local change sends the current state', async () => {
  const local = state(10);
  const { sync, writes, setLocal } = makeSync({ local });
  await sync.init();
  setLocal(state(120, { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } }));
  // Simulate the store notification; then flush instead of waiting for the debounce.
  sync.schedulePush();
  await sync.flush();
  const last = writes.at(-1);
  assert.eq(last.profile.xp, 120);
  assert.ok(last.progression.completedLessons.u1_l1);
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

test('sign out clears the account and stops pushing', async () => {
  const { sync, auth } = makeSync();
  await sync.init();
  await sync.signOut();
  assert.ok(auth.calls.some((c) => c[0] === 'signOut'));
  assert.eq(sync.getState().status, 'signed-out');
  assert.eq(sync.getState().email, null);
});

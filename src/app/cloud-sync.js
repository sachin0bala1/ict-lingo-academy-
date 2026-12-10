// Account state + cloud save orchestration (PLAN D10).
//
// Responsibilities:
//  * restore a stored session on boot, refresh it if needed;
//  * pull the account save, merge it with this device's progress, apply it, then push;
//  * on every push, merge with the cloud row first, so two devices cannot erase each
//    other's progress (last writer no longer wins over a newer row);
//  * push after local changes (debounced) and refresh on focus/online;
//  * keep the UI informed with a small status snapshot.
//
// Pushes are serialized through one promise chain: a change made during a push is pushed
// afterwards with the state read at that moment, never dropped.
//
// The app keeps working when this module is unconfigured, signed out or offline: every
// failure is surfaced in the status and the local save is never touched.
import { mergeStates } from '../core/merge.js';

const SNAPSHOT = Object.freeze({
  status: 'local',       // unconfigured | signed-out | confirm-email | syncing | synced | error
  email: null,
  lastSyncAt: null,
  error: null,
  notice: null,
  busy: false,
});

function messageOf(err) {
  if (!err) return 'Cloud sync failed.';
  return String(err.message || err);
}

export function createCloudSync({
  configured,
  auth,
  loadSave,
  writeSave,
  getState,
  applyState,
  validateState = null,
  onChange = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  debounceMs = 1500,
} = {}) {
  let snapshot = { ...SNAPSHOT };
  let timer = null;
  let applyingRemote = false;
  // Serializes every network operation (pull, merge, push, sign-out drain).
  let chain = Promise.resolve();

  function emit(patch) {
    snapshot = { ...snapshot, ...patch };
    try {
      onChange({ ...snapshot });
    } catch {
      // A broken listener must not break syncing.
    }
  }

  function cancelPending() {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  function enqueue(task) {
    const run = chain.then(task, task);
    // Keep the chain alive after a failed task; the task itself reports its error.
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function emailOf(session) {
    return session?.user?.email || null;
  }

  function usableCloudState(raw) {
    if (!raw) return { state: null, invalid: false };
    if (!validateState) return { state: raw, invalid: false };
    const result = validateState(raw);
    if (result && result.ok) return { state: result.state, invalid: false };
    return { state: null, invalid: true };
  }

  // Pull, merge and push. `session` must be fresh enough to authorize the requests.
  async function pullMergePushTask(session) {
    const cloud = await loadSave(session);
    const admitted = usableCloudState(cloud && cloud.state);
    const local = getState();
    const merged = admitted.state ? mergeStates(local, admitted.state) : local;
    if (merged !== local && JSON.stringify(merged) !== JSON.stringify(local)) {
      applyingRemote = true;
      try {
        applyState(merged);
      } finally {
        applyingRemote = false;
      }
    }
    await writeSave(session, getState());
    emit({
      status: 'synced',
      lastSyncAt: new Date().toISOString(),
      error: null,
      email: emailOf(session),
      notice: admitted.invalid
        ? 'The account save could not be read, so this device’s progress was saved instead.'
        : null,
    });
    return { ok: true };
  }

  async function startWithSession(session) {
    emit({ status: 'syncing', email: emailOf(session), error: null, notice: null });
    return enqueue(async () => {
      try {
        const fresh = await auth.ensureSession();
        if (!fresh) {
          emit({ status: 'signed-out', email: null, busy: false });
          return { ok: false, error: 'Session expired. Sign in again.' };
        }
        await pullMergePushTask(fresh);
        emit({ busy: false });
        return { ok: true };
      } catch (err) {
        if (err && err.code === 'unauthorized') {
          auth.clear();
          emit({ status: 'signed-out', email: null, error: 'Session expired. Sign in again.', busy: false });
        } else {
          emit({ status: 'error', error: messageOf(err), busy: false, email: emailOf(auth.getSession()) });
        }
        return { ok: false, error: messageOf(err) };
      }
    });
  }

  async function signIn(email, password) {
    emit({ busy: true, error: null, notice: null });
    try {
      const { session } = await auth.signIn(email, password);
      return await startWithSession(session);
    } catch (err) {
      emit({ status: 'signed-out', error: messageOf(err), busy: false });
      return { ok: false, error: messageOf(err) };
    }
  }

  async function signUp(email, password) {
    emit({ busy: true, error: null, notice: null });
    try {
      const result = await auth.signUp(email, password);
      if (result.needsConfirmation) {
        emit({ status: 'confirm-email', email, busy: false, error: null });
        return { ok: true, needsConfirmation: true };
      }
      return await startWithSession(result.session);
    } catch (err) {
      emit({ status: 'signed-out', error: messageOf(err), busy: false });
      return { ok: false, error: messageOf(err) };
    }
  }

  async function signOut() {
    cancelPending();
    emit({ busy: true });
    try {
      // Let an in-flight push finish before the token is removed, so it cannot write later.
      await chain;
      await auth.signOut();
    } finally {
      emit({ ...SNAPSHOT, status: 'signed-out', busy: false });
    }
  }

  async function syncNow() {
    const session = auth.getSession();
    if (!session) {
      emit({ status: 'signed-out', email: null });
      return { ok: false, error: 'Not signed in.' };
    }
    cancelPending();
    emit({ status: 'syncing', busy: true, error: null, notice: null });
    return startWithSession(session);
  }

  // Pull-only sync: merge the account save into this device without writing. Used when the
  // tab becomes visible again or the network returns.
  async function refresh() {
    if (!configured) return { ok: false };
    const session = auth.getSession();
    if (!session) return { ok: false };
    return enqueue(async () => {
      try {
        const fresh = await auth.ensureSession();
        if (!fresh) {
          emit({ status: 'signed-out', email: null });
          return { ok: false };
        }
        const cloud = await loadSave(fresh);
        const admitted = usableCloudState(cloud && cloud.state);
        if (admitted.state) {
          const local = getState();
          const merged = mergeStates(local, admitted.state);
          if (JSON.stringify(merged) !== JSON.stringify(local)) {
            applyingRemote = true;
            try {
              applyState(merged);
            } finally {
              applyingRemote = false;
            }
          }
        }
        emit({
          status: 'synced',
          lastSyncAt: new Date().toISOString(),
          error: null,
          email: emailOf(fresh),
          notice: admitted.invalid ? 'The account save could not be read; keeping this device’s progress.' : null,
        });
        return { ok: true };
      } catch (err) {
        emit({ status: 'error', error: messageOf(err), email: emailOf(auth.getSession()) });
        return { ok: false, error: messageOf(err) };
      }
    });
  }

  function schedulePush() {
    if (applyingRemote || !configured) return;
    if (!auth.getSession()) return;
    cancelPending();
    timer = schedule(() => {
      timer = null;
      flush();
    }, debounceMs);
  }

  async function flush() {
    if (!auth.getSession()) return { ok: false };
    return enqueue(async () => {
      emit({ status: 'syncing' });
      try {
        const fresh = await auth.ensureSession();
        if (!fresh) {
          emit({ status: 'signed-out', email: null, error: 'Session expired. Sign in again.' });
          return { ok: false };
        }
        await pullMergePushTask(fresh);
        return { ok: true };
      } catch (err) {
        emit({ status: 'error', error: messageOf(err), email: emailOf(auth.getSession()) });
        return { ok: false, error: messageOf(err) };
      }
    });
  }

  async function requestPasswordReset(email) {
    emit({ busy: true, error: null, notice: null });
    try {
      await auth.requestPasswordReset(email);
      emit({
        busy: false,
        notice: 'If that email has an account, a password reset link is on its way. Check your inbox and spam.',
      });
      return { ok: true };
    } catch (err) {
      emit({ busy: false, error: messageOf(err) });
      return { ok: false, error: messageOf(err) };
    }
  }

  async function resendConfirmation(email) {
    emit({ busy: true, error: null, notice: null });
    try {
      await auth.resendConfirmation(email);
      emit({ busy: false, status: 'confirm-email', email, notice: 'Confirmation email sent again.' });
      return { ok: true };
    } catch (err) {
      emit({ busy: false, error: messageOf(err) });
      return { ok: false, error: messageOf(err) };
    }
  }

  async function deleteAccount() {
    emit({ busy: true, error: null, notice: null });
    return enqueue(async () => {
      try {
        await auth.deleteAccount();
        auth.clear();
        emit({ ...SNAPSHOT, status: 'signed-out', busy: false, notice: 'Your account and its cloud save were deleted.' });
        return { ok: true };
      } catch (err) {
        emit({ status: 'error', error: messageOf(err), busy: false, email: emailOf(auth.getSession()) });
        return { ok: false, error: messageOf(err) };
      }
    });
  }

  async function init() {
    if (!configured) {
      emit({ status: 'unconfigured' });
      return { ok: false };
    }
    const session = auth.getSession();
    if (!session) {
      emit({ status: 'signed-out' });
      return { ok: false };
    }
    return startWithSession(session);
  }

  return {
    init,
    signIn,
    signUp,
    signOut,
    syncNow,
    refresh,
    schedulePush,
    flush,
    requestPasswordReset,
    resendConfirmation,
    deleteAccount,
    getState: () => ({ ...snapshot }),
    subscribe(fn) {
      onChange = fn;
      fn({ ...snapshot });
      return () => { onChange = () => {}; };
    },
  };
}

export const CLOUD_STATUS = SNAPSHOT;

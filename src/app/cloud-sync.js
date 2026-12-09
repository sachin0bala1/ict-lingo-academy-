// Account state + cloud save orchestration (PLAN D10).
//
// Responsibilities:
//  * restore a stored session on boot, refresh it if needed;
//  * pull the account save, merge it with this device's progress, apply it, then push;
//  * push again (debounced) after local progress changes;
//  * keep the UI informed with a small status snapshot.
//
// The app keeps working when this module is unconfigured, signed out or offline: every
// failure is surfaced in the status and the local save is never touched.
import { mergeStates } from '../core/merge.js';

const SNAPSHOT = Object.freeze({
  status: 'local',       // unconfigured | signed-out | confirm-email | syncing | synced | error
  email: null,
  lastSyncAt: null,
  error: null,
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
  onChange = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  debounceMs = 1500,
} = {}) {
  let snapshot = { ...SNAPSHOT };
  let timer = null;
  let applyingRemote = false;
  let pushInFlight = null;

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

  function emailOf(session) {
    return session?.user?.email || null;
  }

  async function pullMergePush(session) {
    const cloud = await loadSave(session);
    const local = getState();
    if (cloud) {
      const merged = mergeStates(local, cloud.state);
      if (JSON.stringify(merged) !== JSON.stringify(local)) {
        applyingRemote = true;
        try {
          applyState(merged);
        } finally {
          applyingRemote = false;
        }
      }
    }
    const target = getState();
    await writeSave(session, target);
    emit({ status: 'synced', lastSyncAt: new Date().toISOString(), error: null, email: emailOf(session) });
  }

  async function startWithSession(session) {
    emit({ status: 'syncing', email: emailOf(session), error: null });
    try {
      const fresh = await auth.ensureSession();
      if (!fresh) {
        emit({ status: 'signed-out', email: null, busy: false });
        return { ok: false, error: 'Session expired. Sign in again.' };
      }
      await pullMergePush(fresh);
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
  }

  async function signIn(email, password) {
    emit({ busy: true, error: null });
    try {
      const { session } = await auth.signIn(email, password);
      return await startWithSession(session);
    } catch (err) {
      emit({ status: 'signed-out', error: messageOf(err), busy: false });
      return { ok: false, error: messageOf(err) };
    }
  }

  async function signUp(email, password) {
    emit({ busy: true, error: null });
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
    emit({ status: 'syncing', busy: true, error: null });
    return startWithSession(session);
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
    const session = auth.getSession();
    if (!session) return { ok: false };
    if (pushInFlight) return pushInFlight;
    emit({ status: 'syncing' });
    pushInFlight = (async () => {
      try {
        const fresh = await auth.ensureSession();
        if (!fresh) {
          emit({ status: 'signed-out', email: null, error: 'Session expired. Sign in again.' });
          return { ok: false };
        }
        await writeSave(fresh, getState());
        emit({ status: 'synced', lastSyncAt: new Date().toISOString(), error: null, email: emailOf(fresh) });
        return { ok: true };
      } catch (err) {
        emit({ status: 'error', error: messageOf(err), email: emailOf(auth.getSession()) });
        return { ok: false, error: messageOf(err) };
      } finally {
        pushInFlight = null;
      }
    })();
    return pushInFlight;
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
    schedulePush,
    flush,
    getState: () => ({ ...snapshot }),
    subscribe(fn) {
      onChange = fn;
      fn({ ...snapshot });
      return () => { onChange = () => {}; };
    },
  };
}

export const CLOUD_STATUS = SNAPSHOT;

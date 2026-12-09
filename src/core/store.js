// Single app-state store (PLAN P3-01, code_audit.md §4.3 "Store sketch").
//
//   const { store, boot } = createPersistentStore({ storage: localStorage, index });
//   store.get()                      current state (the validated Phase 2 shape, core/schema.js)
//   store.set(next, meta)            replace the state, persist it, notify subscribers
//   store.update(fn, meta)           fn(state) returns the next state (or mutates and returns nothing)
//   store.commit(meta)               persist + notify after an in-place change (legacy views mutate)
//   store.subscribe(fn) -> unsub     fn(state, meta) after every set/update/commit
//
// No DOM and no clock here. Storage is passed in (window.localStorage in the app, a fake in
// unit tests). Loading goes through core/persistence.js, so every saved or imported state
// passes core/schema.js validateAndMigrate before the app sees it (CA-B3, CA-M4).
import { loadPersistedState, persistState } from './persistence.js';

export function createStore({ initialState, save = null } = {}) {
  if (initialState === undefined) throw new TypeError('createStore needs an initialState');
  let state = initialState;
  const subscribers = new Set();
  let lastSaveOk = true;

  function emit(meta) {
    if (save) lastSaveOk = save(state) !== false;
    for (const fn of [...subscribers]) {
      try {
        fn(state, meta);
      } catch (err) {
        // One broken subscriber must not stop the others (or the caller).
        setTimeout(() => { throw err; }, 0);
      }
    }
  }

  return {
    get() {
      return state;
    },
    set(next, meta = {}) {
      if (next === undefined || next === null) throw new TypeError('store.set needs a state object');
      state = next;
      emit(meta);
      return state;
    },
    update(fn, meta = {}) {
      const result = fn(state);
      return this.set(result === undefined ? state : result, meta);
    },
    commit(meta = {}) {
      emit(meta);
      return state;
    },
    subscribe(fn) {
      if (typeof fn !== 'function') throw new TypeError('subscribe needs a function');
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    // false when the last write to storage failed (quota, private mode, disabled storage).
    lastSaveOk() {
      return lastSaveOk;
    },
  };
}

/**
 * Store backed by storage (ictlingo:v2:state, read-only migration from ict_lingo_v1).
 * @returns {{store: ReturnType<typeof createStore>, boot: {state, source, recovered, errors}}}
 */
export function createPersistentStore({ storage, index }) {
  const boot = loadPersistedState(storage, index);
  const store = createStore({ initialState: boot.state, save: (s) => persistState(storage, s) });
  return { store, boot };
}

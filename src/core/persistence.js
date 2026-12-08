// Load, save and import the app state through validateAndMigrate (CA-B3, CA-M4, PLAN P2-10).
// Storage is passed in (window.localStorage in the app, a fake in unit tests); nothing here
// touches the DOM or the clock.
//
// Keys: the app reads and writes STORAGE_KEY (ictlingo:v2:state). If that key is missing it
// reads the legacy key (ict_lingo_v1) once and migrates it; the legacy key is never written
// or deleted, so a rollback to the legacy app still finds its data.
import { BACKUP_STORAGE_KEY, LEGACY_STORAGE_KEY, MAX_SAVE_BYTES, STORAGE_KEY } from '../config.js';
import { createDefaultState, validateAndMigrate } from './schema.js';

function safeGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false; // quota exceeded, private mode, storage disabled
  }
}

function parseSave(text) {
  if (typeof text !== 'string' || text.length > MAX_SAVE_BYTES) return { ok: false, reason: 'too large' };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'not JSON' };
  }
}

/**
 * @returns {{state: object, source: 'v2'|'v1'|'default', recovered: boolean, errors: string[]}}
 *   recovered: a stored save existed but could not be used; its text was copied to the backup key
 */
export function loadPersistedState(storage, index) {
  for (const [key, source] of [[STORAGE_KEY, 'v2'], [LEGACY_STORAGE_KEY, 'v1']]) {
    const text = safeGet(storage, key);
    if (text === null) continue;
    const parsed = parseSave(text);
    const result = parsed.ok ? validateAndMigrate(parsed.value, index) : null;
    if (result && result.ok) return { state: result.state, source, recovered: false, errors: result.errors };
    safeSet(storage, BACKUP_STORAGE_KEY, text);
    return {
      state: createDefaultState(index), source: 'default', recovered: true,
      errors: [`${key}: ${result ? result.errors.join('; ') : parsed.reason}`],
    };
  }
  return { state: createDefaultState(index), source: 'default', recovered: false, errors: [] };
}

export function persistState(storage, state) {
  return safeSet(storage, STORAGE_KEY, JSON.stringify(state));
}

// Size check before a save file is read at all (File.size is known up front).
export function checkSaveFileSize(bytes) {
  return Number.isFinite(bytes) && bytes >= 0 && bytes <= MAX_SAVE_BYTES;
}

/**
 * Validate the text of an imported save file.
 * @returns {{ok: true, state: object, errors: string[]} | {ok: false, error: string}}
 */
export function parseImportedSave(text, index) {
  if (typeof text !== 'string') return { ok: false, error: 'unreadable file' };
  if (text.length > MAX_SAVE_BYTES) return { ok: false, error: 'file too large' };
  const parsed = parseSave(text);
  if (!parsed.ok) return { ok: false, error: parsed.reason };
  const result = validateAndMigrate(parsed.value, index);
  if (!result.ok) return { ok: false, error: result.errors.join('; ') };
  if (!result.isSave) return { ok: false, error: 'missing profile or progression' };
  return { ok: true, state: result.state, errors: result.errors };
}

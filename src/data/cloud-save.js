// The account's save row: one JSON blob per user in `public.saves` (PLAN D10).
//
// REST calls only, with the signed-in user's access token. Row Level Security on the table is
// what keeps one learner's save away from another; this module also filters by user_id so a
// misconfigured policy cannot accidentally read someone else's row.
import { MAX_SAVE_BYTES } from '../config.js';

const TABLE = '/rest/v1/saves';

export class CloudError extends Error {
  constructor(message, { code = 'cloud-error', status = 0 } = {}) {
    super(message);
    this.name = 'CloudError';
    this.code = code;
    this.status = status;
  }
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function parseError(res, body) {
  const message = String(body?.message || body?.error_description || body?.error || `HTTP ${res.status}`);
  if (res.status === 401 || res.status === 403) {
    return new CloudError('Your session expired. Sign in again.', { code: 'unauthorized', status: res.status });
  }
  if (/relation .*saves.* does not exist|42P01/i.test(message)) {
    return new CloudError('The cloud save table does not exist yet. Run the SQL in docs/CLOUD_SYNC.md.', {
      code: 'missing-table', status: res.status,
    });
  }
  if (/row-level security|permission denied/i.test(message)) {
    return new CloudError('The account is not allowed to read or write this save (check the RLS policy).', {
      code: 'rls', status: res.status,
    });
  }
  return new CloudError(message, { code: 'cloud-error', status: res.status });
}

function authHeaders(key, token, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function validateState(state) {
  if (!state || typeof state !== 'object' || !state.profile || !state.progression) {
    throw new CloudError('The cloud save is not a valid ICT Lingo save.', { code: 'bad-state' });
  }
  return state;
}

/**
 * @returns {Promise<{state:object, updatedAt:string|null}|null>} null when the account has no save yet
 */
export async function loadCloudSave({ url, key, session, fetchImpl = (...a) => fetch(...a) }) {
  if (!session?.access_token || !session?.user?.id) throw new CloudError('Not signed in.', { code: 'no-session' });
  const query = `?select=state,updated_at&user_id=eq.${encodeURIComponent(session.user.id)}&limit=1`;
  const res = await fetchImpl(`${url}${TABLE}${query}`, {
    headers: authHeaders(key, session.access_token, { Accept: 'application/json' }),
  });
  const body = await readJson(res);
  if (!res.ok) throw parseError(res, body);
  if (!Array.isArray(body) || body.length === 0) return null;
  return { state: validateState(body[0].state), updatedAt: body[0].updated_at || null };
}

/** Upsert this user's save (one row per user; user_id is the primary key). */
export async function saveCloudSave({ url, key, session, state, fetchImpl = (...a) => fetch(...a), now = () => new Date() }) {
  if (!session?.access_token || !session?.user?.id) throw new CloudError('Not signed in.', { code: 'no-session' });
  validateState(state);
  const body = {
    user_id: session.user.id,
    state,
    updated_at: now().toISOString(),
  };
  const payload = JSON.stringify(body);
  if (payload.length > MAX_SAVE_BYTES) {
    throw new CloudError(
      `This save is too large to sync (${Math.round(payload.length / 1024)} KB; limit ${Math.round(MAX_SAVE_BYTES / 1024)} KB).`,
      { code: 'too-large' },
    );
  }
  const res = await fetchImpl(`${url}${TABLE}`, {
    method: 'POST',
    headers: authHeaders(key, session.access_token, {
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: payload,
  });
  if (!res.ok) throw parseError(res, await readJson(res));
  return { updatedAt: body.updated_at };
}

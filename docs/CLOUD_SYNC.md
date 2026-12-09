# Accounts and cloud sync

The app is local-first: without an account, everything works and progress is saved in this
browser (`localStorage`, key `ictlingo:v2:state`). Signing in adds an account so the same
progress follows you to another device and survives clearing the browser.

This is decision **D10** in `docs/DECISIONS.md`: a free-tier database, login optional, the
offline path never blocked.

## How it behaves

- **Signed out:** local save only. No network request is made.
- **Sign in on device A:** the cloud save (if any) is merged with the local one. Completed
  lessons, badges, XP, stats and unlocked units are unioned; per lesson the best score and
  most attempts win; counters take the larger value so repeated syncs cannot farm XP.
- **Device preferences stay local:** sound, colour-blind mode and Explore mode are not synced.
- **After every change:** the save is pushed after a short debounce (about 1.5 s).
- **Boot with a session:** the stored token is refreshed if needed, the cloud save is pulled
  and merged, then pushed back. A failure only changes the status shown on Profile; the local
  save is never overwritten.
- **Sign out:** the session token is deleted locally. The cloud copy stays.

There is no real-time collaboration and no server-side progression logic: the server stores
one JSON document per user, and Row Level Security keeps rows private.

## Setup (about 10 minutes, free)

1. Create a project at <https://supabase.com>. The free tier is enough (500 MB database,
   50k monthly active users).
2. **Project Settings → API**: copy the **Project URL** and the **anon public** key.
3. Put them in `src/auth-config.js`:

   ```js
   export const SUPABASE_URL = 'https://YOURPROJECT.supabase.co';
   export const SUPABASE_ANON_KEY = 'eyJhbGciOi...';
   ```

   The anon key is meant to be public; Row Level Security is what protects data. **Never**
   put the `service_role` key in the app.
4. **SQL Editor** → run this once:

   ```sql
   create table if not exists public.saves (
     user_id uuid primary key references auth.users(id) on delete cascade,
     state jsonb not null,
     updated_at timestamptz not null default now()
   );

   alter table public.saves enable row level security;

   create policy "read own save"   on public.saves for select using (auth.uid() = user_id);
   create policy "insert own save" on public.saves for insert with check (auth.uid() = user_id);
   create policy "update own save" on public.saves for update
     using (auth.uid() = user_id) with check (auth.uid() = user_id);

   grant select, insert, update on public.saves to authenticated;
   ```

5. **Authentication → Providers → Email**: enabled by default. Decide on confirmation:
   - **Confirm email ON** (default): the app says "check your email", then the learner signs
     in. Safer, but the free email sender is rate-limited and may land in spam.
   - **Confirm email OFF** (Authentication → Settings): "Create account" signs in immediately.
     Fine for a personal or classroom deployment; anyone can then register.
6. Rebuild the CSS only if you changed classes (`bash tools/build-css.sh`), then reload.
   Profile now shows **Account & cloud sync**.

If `src/auth-config.js` is empty, the card says cloud sync is not configured and nothing else
changes.

## Security notes

- Passwords are sent only to `https://<project>.supabase.co/auth/v1/*` over TLS; the app never
  stores or logs them.
- The session (access + refresh token) is kept in `localStorage` under `ictlingo:v2:auth`.
  Any script that can run on this origin could read it; the CSP (`script-src 'self'`) and the
  escaping helper are what prevent that. This is a normal trade-off for a static app without
  a server session.
- The Content Security Policy allows `connect-src https://*.supabase.co`, so any Supabase
  project URL works without editing `index.html`.
- Saves are validated on load and on import before they reach the app; a crafted cloud save
  is held to the same rules as a local file.
- To delete an account: delete its row in `public.saves`, then delete the user under
  Authentication → Users. Progress on the device remains until the learner resets it.

## Admin and cost

- Free tier pauses a project after about a week with no activity; the next request wakes it.
  If you expect quiet weeks, check the project before a demo.
- Bandwidth per save push is a few KB. A lesson generates one push, not one per answer.
- The app sends no analytics.

## Testing

Unit tests cover the merge rules, the auth client (with a fake `fetch`) and the save client.
The E2E test sets `window.__ICT_CLOUD__ = { url, key }` before boot and intercepts the three
Supabase endpoints with Playwright, so the real project is not needed in CI.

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
- **After every change:** the save is pushed after a short debounce (about 1.5 s). Every push
  first pulls the account row and merges it, so a device that synced later cannot erase a
  lesson finished on another device. Pushes are serialized; a change made during a push is
  pushed next, never dropped.
- **Boot with a session, and when the tab becomes visible again:** the cloud save is pulled and
  merged. A failure only changes the status shown on Profile; the local save is never
  overwritten.
- **Forgot password:** the app asks Supabase to email a recovery link. Opening that link lands
  on the app, which asks for a new password, then resumes syncing.
- **Delete account:** removes the auth user and the cloud save (cascade); local progress stays
  until the learner uses Reset Progress.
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

   -- In-app account deletion. SECURITY DEFINER lets the signed-in user delete only themself;
   -- the auth user delete cascades to public.saves.
   create or replace function public.delete_my_account()
   returns void
   language sql
   security definer
   set search_path = public
   as $$
     delete from auth.users where id = auth.uid();
   $$;

   revoke all on function public.delete_my_account() from public;
   grant execute on function public.delete_my_account() to authenticated;
   ```

   The function must be owned by a role allowed to delete `auth.users` (the SQL editor's
   `postgres` role is). If your project blocks that, delete users from
   **Authentication → Users** instead and the save row follows. Run the script again after
   upgrading an older project: it is written to be re-runnable.

5. **Authentication → Providers → Email**: enabled by default. Decide on confirmation:
   - **Confirm email ON** (default): the app says "check your email", then the learner signs
     in. The form also offers **Resend confirmation**.
   - **Confirm email OFF** (Authentication → Settings): "Create account" signs in immediately.
     Fine for a personal or classroom deployment; anyone can then register.
6. **Authentication → URL Configuration** (needed for password reset):
   - **Site URL**: the app's public URL (for local testing, `http://127.0.0.1:8080`).
   - **Redirect URLs**: add the same URL (and the GitHub Pages URL once deployed), including
     the exact path if the app is under `/<repo>/`.
   - **Auth Flow**: the app reads the recovery tokens from the URL fragment, so use the
     **implicit** flow. With PKCE the link carries a `code` that this client does not exchange;
     reset links would fail.
7. Rebuild the CSS only if you changed classes (`bash tools/build-css.sh`), then reload.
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
- Saves are validated on load, on import and when pulled from the cloud before they reach the
  app; a crafted cloud save is held to the same rules as a local file. Oversized saves are
  refused before they are sent.
- **Delete account** in the app calls `delete_my_account()` and removes the auth user and the
  cloud save. If the function is missing, delete the user under Authentication → Users.
- The in-app **Privacy and your data** notice matches what this code stores; `docs/PRIVACY.md`
  is the same text for hosting review.
- Feedback links to the repository's GitHub Issues; enable Issues in Settings if they are off.

## Admin and cost

- Free tier pauses a project after about a week with no activity; the next request wakes it.
  If you expect quiet weeks, check the project before a demo.
- Bandwidth per save push is a few KB. A lesson generates one push, not one per answer.
- The app sends no analytics.

## Testing

Unit tests cover the merge rules, the auth client (with a fake `fetch`), the save client and
the sync controller (including merge-before-push, serialized pushes, pull-on-focus, reset,
resend and delete). The E2E test sets `window.__ICT_CLOUD__ = { url, key }` before boot and
intercepts the Supabase endpoints with Playwright, so the real project is not needed in CI.

# Privacy and your data

Last updated: 2026-12-09. This is the same notice the app shows from Profile → **Privacy and
your data**. It is a learning app, not a broker: it never asks for a trading account and never
places trades.

## Without an account

Progress (lessons, XP, badges, settings) is stored in your browser only, under the
`localStorage` key `ictlingo:v2:state`. It is not sent anywhere. Clearing browser data or using
another browser starts fresh; **Export Save** and **Import Save** move it by hand.

## With an account

Creating an account sends your email address and password to the Supabase project configured
in `src/auth-config.js`. Supabase hashes the password; this app never stores it. Progress is
stored in one row of `public.saves`, linked to your user id and protected by Row Level
Security. Every sync pulls the row, merges it with this device's progress, then writes it back.

## What is not collected

No analytics, advertising, tracking pixels, crash reporting, name, phone number, address,
payment details or trading account credentials. Market data is requested from a public feed
only when you open the live chart.

## Signing out and deletion

- **Sign out** removes the session token from this browser but keeps the cloud copy.
- **Delete account** (in the app) removes the auth user and the cloud save. Local progress
  stays until you also choose **Reset Progress** in the profile.
- **Forgot password** emails a recovery link; the app asks for a new password when the link
  opens. The link is time-limited by Supabase.

## Who can see it

Only you and the operator of the Supabase project (the database administrator) can read a
save row. Do not use an account for anything you would not want the project operator to see.

## Contact

Open an issue on the project repository, or contact the person who provided this app. For a
deletion request, use **Delete account** first; the operator can confirm the row is gone.

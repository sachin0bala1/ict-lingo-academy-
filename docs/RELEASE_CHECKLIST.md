# Release checklist (public beta)

Automated checks run on the development machine and in CI. Only a human can sign off the
items in the second table, so they stay **Pending** until someone does them.

## Automated gate

```bash
bash tools/run_all_tests.sh        # unit + runner self-test + E2E + content
bash tools/build-css.sh --check    # app.css matches the source
py -3.12 tools/gen_precache.py --check
py -3.12 tools/gen_icons.py && git diff --exit-code assets/icons
```

Expected: unit 252, E2E 169 (no known xfails), content 533. CI runs the content suite,
`gen_precache --check` and the icon determinism check before deploying.

## Human checks before opening the beta

| Area | Check | Status |
|---|---|---|
| Deploy | Enable Pages once (Settings → Pages → Source: GitHub Actions), then the deploy workflow runs | Pending (workflow ready; Pages not enabled) |
| Install | Chrome/Edge "Install app" or iOS "Add to Home Screen" works | Pending |
| Offline | Reload with the network off after one visit; lesson opens | Pending (automated on Edge) |
| Desktop | Chrome, Edge, Firefox: learn, Vault, Lab, Detective, Profile, lesson | Pending |
| iPhone | Safari: layout, chart tap, keyboard not needed, safe areas | Pending |
| Android | Chrome: layout, install, back button, file import | Pending |
| Screen reader | VoiceOver (iOS/macOS) and NVDA (Windows): routes, lesson feedback, dialogs | Pending |
| Accounts | Real Supabase: sign up, confirm email, sign in, sync across two devices, reset password, delete account | Pending |
| Privacy | Operator contact and retention wording filled in `docs/PRIVACY.md` | Pending |
| Feedback | GitHub Issues enabled, or `FEEDBACK_URL` in `src/config.js` points at a form | Pending |
| Repo | Visibility decided (public vs private); no secrets in history | Pending |
| Data | Market-data display terms re-checked; no Yahoo snapshots deployed | Pending |

## Known limitations accepted for the beta

- **Clickjacking:** a meta CSP cannot carry `frame-ancestors`, and GitHub Pages cannot set
  response headers. `src/main.js` frame-busts as a fallback. A host with headers (Cloudflare,
  Netlify `_headers`) should add `Content-Security-Policy: frame-ancestors 'none'` and
  `X-Frame-Options: DENY` before a public launch.
- **Session storage:** tokens live in `localStorage`; CSP and escaping are the mitigations.
  Short-lived access tokens limit the window.
- **Concurrent edits:** merge is union-based. Simultaneous progress on two devices is kept,
  but XP uses the larger value rather than the sum (anti-farming), so concurrent XP is not
  additive.
- **No analytics or crash reporting** by choice; the feedback link is the only channel.
- **Content:** 24 lessons in Units 1–5. Units 0 and 6–13 are the next content phase.

## After the beta starts

- Watch GitHub Issues; reproduce and triage weekly.
- Re-run the backtest follow-ups in `docs/PLAN.md` Phase 5 before making any numerical claim.
- Rotate/replace the Supabase project if abuse appears; the anon key is public by design.

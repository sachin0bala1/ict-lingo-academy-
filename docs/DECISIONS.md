# Decisions log

Decisions the user made in the planning sessions, recorded so later phases do not re-ask or
silently reverse them. Each entry: date, decision, scope, source.

| # | Date | Decision | Applies to |
|---|---|---|---|
| D1 | 2026-12-08 | Git starts local only; the raw Yahoo CSVs are excluded from the repo. | Phase 2 (done) |
| D2 | 2026-12-08 | Pass marks: 80% for a checkpoint/boss, 60% for a standard lesson. | Phase 2 (done) |
| D3 | 2026-12-08 | Full transparency about the research: no proven ICT edge; label conventions as conventions. | Phases 2–8 |
| D4 | 2026-12-08 | Time sources: one interim canonical table plus labelled variants (`content/windows.json`). | Phase 2 (done) |
| D5 | 2026-12-08 | Repo owner `sachin0bala1`; private repo requested. Repo is currently public; see D10. | Phase 2–4 |
| D6 | 2026-12-08 | Minimum reward-to-risk 1:2 app-wide; NY lunch window shown as "no source located"; failed attempts still earn XP for correct answers. | Phase 2 defaults (confirmed) |
| D7 | 2026-12-08 | Hearts: keep them, but as a risk budget in checkpoints and boss tests only, refilled by review. Normal lessons do not lose hearts. | Engagement plan, Phase 4.5 |
| D8 | 2026-12-09 | Market data: use Binance's free public data (BTC/ETH/SOL) for the live/“try it live” surface. Yahoo stays a personal, local-only export (no public feed). A paid source can be added later behind a premium tier. | Engagement plan + Ask-the-Chart, Phase 5 |
| D9 | 2026-12-09 | Hosting: use a free tier (GitHub Pages for the static app; a free edge/serverless tier if a server is ever needed). No paid infrastructure for now. **Delivered 2026-12-09:** `.github/workflows/deploy.yml` runs the content/PWA checks and deploys to Pages; Pages must be enabled in repository settings. | Phase 4 |
| D10 | 2026-12-09 | Accounts and persistence: login with a free database so stats and progress survive across devices. **Implemented 2026-12-09** with Supabase Auth (email + password) and one `public.saves` row per user under RLS; see `docs/CLOUD_SYNC.md`. Password reset, resend confirmation, in-app deletion and a privacy notice are included. The app stays fully usable without an account; the feature is off until `src/auth-config.js` is filled. | Phase 4.5 (delivered early) |
| D11 | 2026-12-09 | Name/branding: keep "ICT Lingo" for now; revisit the name before the public v1.0 launch. | Phase 4 |
| D12 | 2026-12-09 | Beta feedback goes to the repository's GitHub Issues (`FEEDBACK_URL` in `src/config.js`); no analytics or third-party tracking. | Phase 4 |

## Constraints that follow from these decisions

- D8: no Yahoo data may be published or committed; the deploy must not contain Yahoo snapshots.
- D9 + D10: GitHub Free Pages needs a public repo (D5 conflict) or another host; the database
  choice must have a free tier that does not expire idle projects without warning.
- D7 + D3: XP, streaks and celebrations never reward trades, win rate or profit.
- D10: authentication is optional and never blocks the offline learning path.

## Open questions (not blocking the current phase)

1. Final repo visibility (private vs public) and host.
2. Database provider and the exact auth flow.
3. Whether the app name changes before v1.0.
4. Whether a journal may ever log real trades (current plan: practice only).

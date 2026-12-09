# ICT Lingo — Smart Money Concepts & Risk Management Academy

A Duolingo-style interactive web app for learning authentic ICT (Inner Circle Trader), Smart Money Concepts (SMC), and institutional risk management.

## Features
- **5 Progressive Units (Beginner to Pro):** Liquidity & Market Structure, PD Arrays & OTE, Killzones & Power of 3, 2022 Model & SMT Divergence, and Institutional Risk Management & Expectancy.
- **Per-Step Concept Guide:** Every lesson step includes an expandable Concept Briefing with rules, formulas, invalidation criteria, and source links.
- **Chart Detective:** Live public crypto feed (`5m`, `15m`, `1h`) + Yahoo Finance / TradingView CSV import with clickable candle diagnostics ("Why did price reverse here?"), X-Ray overlays, and Quiz Mode.
- **Validation Lab:** Blind bar-by-bar replay with automated FVG (`BISI`/`SIBI`) & `BSL`/`SSL` detection and a Paper Trade Expectancy Scorecard.
- **Optional account & cloud sync:** email + password sign-in (Supabase free tier) merges this device's progress with the account's progress, then keeps both in step. Local-only mode works exactly as before; see `docs/CLOUD_SYNC.md`.
- **ICT Vault & Risk Calculator:** Quick-reference ET (New York) killzones, PD Array rules, and an interactive Futures Position Size & Drawdown Calculator (`ES`, `MES`, `NQ`, `MNQ`).

## Local Yahoo Finance Exporter
To export live Yahoo Finance futures data (`ES=F`, `NQ=F`, `SPY`, etc.) into CSV for **Chart Detective** or **Validation Lab**:
```bash
pip install yfinance
python fetch_yahoo_ict.py --symbol ES=F --interval 15m --period 5d
```

## Development

No Node.js is needed. You need Python 3.12 (`py -3.12` on Windows), Git Bash and Microsoft Edge (or Chrome).

### Project layout
| Path | What it is |
|---|---|
| `index.html` | Page markup, CSP and the app shell (header, nav, lesson overlay). Loads `assets/css/app.css` and `src/main.js` (an ES module). |
| `src/main.js` | Boot: loads the content bundle, creates the shell and the hash router, mounts the views. |
| `src/core/` | Router (`router.js`), store and persistence (`store.js`, `persistence.js`, `schema.js`), escaping helper (`dom.js`), content loaders (`content.js`, `content-v2.js`, `legacy-content.js`), time/date helpers. |
| `src/app/app.js` | The screens: Learn path, Vault, Profile, Validation Lab, Chart Detective, lesson player, dialogs and the honesty notice. |
| `src/ui/` | Shell (HUD, nav, lesson overlay), `<dialog>` and toast helpers, the shared candlestick renderer (`chart.js`, keyboard-accessible). |
| `src/lesson/` | Pure lesson engine (`engine.js`) and one grader per exercise type (`exercises/`). |
| `src/gamification/`, `src/data/` | XP, streaks, hearts, progression, quiz ledger; the Binance market feed; the account client (`auth.js`, `cloud-save.js`). |
| `src/app/cloud-sync.js`, `src/core/merge.js` | Account orchestration and the pure local+cloud progress merge. |
| `src/auth-config.js` | Supabase project URL + anon key (empty = cloud sync off). Setup: `docs/CLOUD_SYNC.md`. |
| `src/analysis/` | Pure CSV parsing, replay/backtest order model, pattern detectors and the risk calculator maths. Unit-tested; also used by the app. |
| `content/curriculum.json`, `content/units/*.json` | The curriculum (schemaVersion 2): index + policy + badges + notices, and one file per unit with lessons, guides and exercises. |
| `content/legacy/` | The pre-P3-10 shape, kept as the converter's input and for the round-trip test. Not loaded by the app. |
| `docs/PLAN.md`, `docs/DECISIONS.md` | The roadmap and the recorded user decisions. |
| `assets/css/input.css` | Source CSS (custom rules + `@tailwind` layers). `assets/css/fonts.css` holds the `@font-face` rules. |
| `assets/css/app.css` | **Generated** by `tools/build-css.sh`. Committed, so GitHub Pages needs no build step. |
| `assets/fonts/` | Self-hosted Inter and JetBrains Mono (SIL OFL 1.1, licence files and sha256 list in the same folder). |
| `vendor/` | Self-hosted canvas-confetti 1.9.3 (ISC, licence file and sha256 in `vendor/vendor.json`). |
| `backtest/` | The Python real-data research pipeline and `REPORT.md` (no edge found for the tested ICT setups). |

The page makes no requests to third-party hosts except the optional Binance market feed in Chart Detective and Validation Lab. Every screen, font, image and style is served from the repo, so the app loads offline once fetched.

### Data and privacy
- Progress is saved in `localStorage` under `ictlingo:v2:state`; saves are validated on load and on import (a crafted or corrupted file cannot inject markup or break the app).
- A Content Security Policy in `index.html` allows scripts, styles and fonts only from this site.
- Passing marks: 80% for a checkpoint/boss, 60% for a standard lesson (`src/config.js`).

### Serve locally
ES modules do not load over `file://`, so use a local server:
```bash
bash tools/serve.sh          # http://127.0.0.1:8000/  (unit tests at /tests/unit/)
bash tools/serve.sh 8123     # another port
```
`py -3.12 -m http.server` also works when the `.js` MIME type is registered correctly. `tools/serve.sh` sets it for you.

### Build the CSS
After you change class names in `index.html`, `src/**/*.js` or `content/**/*.json`, or edit `assets/css/input.css` or `tailwind.config.js`:
```bash
bash tools/build-css.sh          # downloads the Tailwind CSS v3.4.17 standalone CLI into tools/bin/ (gitignored), checks its sha256, builds app.css
bash tools/build-css.sh --watch  # rebuild on every change
bash tools/build-css.sh --check  # fail if app.css is out of date
```
Tailwind only sees class names written out in full (`'text-emerald-400'`, not `` `text-${color}-400` ``), and it picks up any word in those files that matches a class name, comments included.

### Run the tests
```bash
bash tools/run_all_tests.sh --setup   # first time: creates .venv from requirements-dev.txt, then runs every tier
bash tools/run_all_tests.sh           # unit + runner self-test + E2E (+ content once tests/content exists)
bash tools/run_all_tests.sh --fast    # skip the runner self-test
py -3.12 tests/run_unit.py            # unit tests only (tests/unit/*.test.js in headless Edge)
.venv/Scripts/python -m pytest tests/e2e -q   # E2E / characterization tests (Playwright)
```
Playwright drives the installed Edge (`channel="msedge"`), so `playwright install` is not needed. Set `ICTLINGO_BROWSER_CHANNEL=chrome` to use Chrome instead.
Known bugs from `docs/audit/code_audit.md` are strict expected failures in `tests/e2e/test_known_bugs.py`. When you fix one, remove its `@known_bug(...)` decorator in the same change.

## Deploying to GitHub Pages
1. Push the repository, including `index.html`, `assets/`, `vendor/`, `src/` and `content/`, to GitHub.
2. Go to **Settings → Pages**, select the `main` branch (`/ (root)`), and save.

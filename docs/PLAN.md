# ICT Lingo: Master Plan (0 to 100)

- **Status:** Phase 1 (audit, research, plan) complete. This document is the plan for Phase 2 onward.
- **Date:** 2026-12-08
- **Owner:** Leader agent
- **Inputs (read these; this plan only summarises them):**
  - [CA] Code audit: `docs/audit/code_audit.md` (issue IDs B1–B5, M1–M14, m1–m17)
  - [CU] Curriculum audit: `docs/research/curriculum_audit.md` (error table rows #1–#28, sources S1–S21, testable claims T1–T16)
  - [BT] Backtest: `backtest/src/`, `backtest/results/` (`report_facts.json`, `tables.md`, `01`–`06` CSVs, `data_quality.json`, `verdict_tallies.json`, `exercise_candidates/`)
  - [V1], [V2] Backtest verification rounds 1 and 2 (returned as structured output only; no files on disk)
- **Rule for this document:** every number below is copied from one of those inputs. Anything not verified in Phase 1 is marked **(unverified)**.

---

## 1. Current-state assessment

### 1.1 What is solid (keep)

| Area | Evidence |
|---|---|
| Risk maths | Sizing (EUR/USD 0.50 lots; 2 ES / 20 MES; 1 NQ / 16 MNQ), point values (ES $50, MES $5, NQ $20, MNQ $2, tick 0.25), expectancy (+0.40R, +0.10R, +0.408R), drawdown recovery (25% / 66.7% / 100%), 10-loss streak (9.6% at 1%, 40.1% at 5%), and the Vault calculator formulas all recompute correctly [CU §2 "Verified correct"]. CME pages were blocked, so point values rest on Wikipedia's table, which cites CME [CU S12]. |
| Confirmed ICT conventions | Silver Bullet windows 03–04, 10–11, 14–15 NY; London killzone 02:00–05:00 NY; PO3 and Judas anatomy; SMT logic; ES/NQ daily-return correlation 0.953 (503 days, Yahoo) [CU §2]. |
| Streak date maths | Daylight-saving handling of day differences is correct [CA M5]. |
| Visual design | Polished look and feel; the plan keeps the visual language [CA §0]. |
| Tooling, all proven without Node on this machine | Tailwind standalone CLI v3.4.17 (sha256 verified, 22,538 B CSS in 430 ms); native ES-module unit-test page run with `msedge --headless --dump-dom`; Python Playwright 1.65.3 driving the installed Edge with no browser download [CA §4.4, §5]. |
| Backtest pipeline | Reproducible: byte-identical re-runs, raw sha256 checked against the manifest, `selftest` 6/6, no lookahead found in code review, DST-safe trading-day labels, costs in R, day-clustered bootstrap, Benjamini–Hochberg (BH) correction per test family [BT, V1, V2]. |
| Real-data exercise candidates | 30 windows with provenance (`fvg` 8, `sweep_mss` 6, `silver_bullet` 6, `ote` 6, `killzone_day` 4). Candles end at the decision bar; the outcome is in `reveal_candles` [BT CHANGELOG 10]. |

### 1.2 What is broken (must fix)

**Integrity and security (code)** [CA §1]
- B1: a lesson or boss counts as completed at any accuracy. A 0/3 boss run unlocked Unit 2 and awarded `boss_slayer`.
- B2: Enter-key handling restarts lessons, skips exercises and awards a lesson's XP twice.
- B3: saved state is never validated. Confirmed: stored XSS, a save that bricks the app, XP turning into a string (`"10065"`). Every project site under the same `*.github.io` origin can write the storage key.
- B4: the app needs the dev-only Tailwind Play CDN (407 KB JS) and is unusable offline.
- B5: `api.binance.com` returns HTTP 451 from this machine. `data-api.binance.vision` returns 200 with CORS headers.
- M1/M2/M3/m9 gamification exploits: the refill drill cannot be failed, Detective XP can be farmed, MC options are never shuffled (35 of 37 correct answers are "a"), and replaying a lesson farms badges.
- M4 Reset does not reset; M5 streak off-by-one and stale streak in the header; M6 Detective tab-switch race; M7 CSV parser breaks on the companion script's own output (`00-05:00` labels, FX cut to 2 decimals); M8 Lab fills limit orders that price never reached; M9 a frozen snapshot labelled "Live"; M10 chart exercises have 0 keyboard-focusable elements and there are no dialog roles or aria-live regions; M11 the page is 657 px wide on a 390 px phone; M12 `innerHTML` everywhere; M13 transparent lesson footer; M14 Detective heuristics presented as ICT facts.

**Facts and answers (curriculum)** [CU §2]
- Wrong answers: #1 the macro windows ("every hour XX:50–XX:10"), #3 `u4_l3_e2` marks the wrong candle, #13 `u4_b2` asks for 4 elements and its answer lists 5.
- Systemic: #2 every time is labelled "EST" with no EDT; ICT windows are New York local time.
- Broken items: #4 `u1_l2_e2` (target is not a swing low), #5 `u3_l2_e2` (the "sweep" closes beyond the level), #6 `u2_b1` and #7 `u4_b1` (stops accepted on the wrong side of the stated level; R:R promises that some accepted entries cannot reach; minimum R:R inconsistent: 1.8 / 1.3 / "1:2+" / 1.5).
- Wrong or overstated claims: #8 "negative at 1.3R" (it is still +0.065R), #9 "Van Tharp pro range", #10 "30–50 trades is reliable", #11 "will hit a 10-loss streak" (about 29% over 300 trades), #12 an invented "80% of false FVGs", #18 Turtle rule, #19 breaker vs mitigation definitions, #20 "dramatically lower follow-through", #23 "AUTHENTIC / Verified / Trusted", #24 low-quality and third-party sources not labelled as such, #25 hand-made Detective candles labelled as a real ES session on a Sunday.
- Minor items: #14–#17, #21, #22, #26–#28.

**Honesty gap**
- ICT/SMC is not peer-reviewed. The only systematic evaluation found (S15, an SSRN preprint, also not peer-reviewed) reports no evidence that ICT works as taught. The app never says this, and never mentions that most day traders lose money (S16: 97% of Brazilian futures day traders who persisted more than 300 days lost money) [CU §4].

**Backtest open items** [V2]
- `backtest/REPORT.md` was never written (harness policy blocks subagents from writing report `.md` files).
- EURUSD=X intraday prices sit on a coarse inverse-quote grid (about 1.2–1.35 pips). The EURUSD 5m FVG "hold" edge is concentrated in 1–2 grid-step gaps, so it is likely a data artifact. The 15m/1h difference is unexplained.
- The 1h PDH/PDL sweep test does not exclude futures roll days. Some per-row verdicts and BH p-values come from different tests.

### 1.3 What is missing

- **Engineering:** git history (the folder is not a repository), tests of any kind, a module structure, a build for CSS, PWA/offline support, a deploy pipeline, a CSP, an escaping template helper, schema-versioned state migration [CA §4].
- **Curriculum:** market basics, order types, candles, futures mechanics, sessions and DST, news calendar, execution and replay, statistics and sample size, journaling review, psychology, prop-firm rules, an honest-odds unit, evidence labels per concept [CU §5.1].
- **Data:** a single rule specification shared by the app, the backtest and the exercise generator; a provenance label on every chart; an archive of real intraday bars (Yahoo serves 5m bars for the last 60 days only, and 1m for 8 days per request) [CU §6, `backtest/results/yfinance_limits.json`]; a decision on whether Yahoo bars may be published (licence terms **unverified**).

---

## 2. Product vision and success criteria

### 2.1 Vision

ICT Lingo is a free, offline-capable, Duolingo-style trainer. It teaches day-trading **vocabulary, chart reading and risk discipline**, from first principles to professional process. It teaches ICT/SMC as a **descriptive language with labelled conventions**, not as a proven edge. Every claim about edge is backed by the project's own reproducible backtest, including null and negative results. It runs as a static site on GitHub Pages with no accounts and no tracking, and all progress stays in the browser.

### 2.2 Quality gates (measurable; each has one owning agent, see §5)

| Gate | Criterion (pass = all true) | How it is measured | Owner |
|---|---|---|---|
| **G1 Sourced** | Every exercise, guide and Vault statement carries `evidence` ∈ {convention, testable_untested, tested, established} and at least one `sources[]` id that resolves in `content/sources.json`. Third-party ICT sites are labelled "third-party, not affiliated". | `tests/content/test_sources.py` | Researcher |
| **G2 Facts** | 0 open known factual errors: all 28 rows of [CU §2] closed, each with a regression check; Validator sign-off on every content change. | Issue ledger `docs/ledger/issues.json` (see §5.4) plus content tests | Validator |
| **G3 Items** | Content invariants pass: unique IDs, exactly one correct MC option, MC shuffled at runtime with no answer position above 40% in the data, valid OHLC, sequence 2–6 unique steps, every lesson has a guide, trade-setup stop ranges entirely beyond the stated level, stated minimum R:R reachable across the whole accepted entry range, one consistent minimum R:R policy. | `tests/content/test_invariants.py` | Validator |
| **G4 Chart provenance** | 100% of chart items either reference a real-data episode (provenance + licence status `cleared`) or carry `provenance.kind = "illustrative"`, which renders a visible "Illustrative, not real market data" label. Every chart answer is **derived** by the rule engine and unique in the visible window. | `tools/validate_items.py` + `tests/content/test_charts.py` | Data & Backtest Engineer |
| **G5 Honest edge** | Every technique lesson that maps to a backtested claim (T1–T16) shows an evidence card generated from `backtest/results/report_facts.json` (no hand-typed numbers; values and source sha256 checked by test). Unit 0 "Honest Odds" exists. The disclaimer "Education only, not financial advice; ICT is unvalidated" appears in onboarding, the Vault and the footer. | `tests/content/test_evidence.py` (compares `content/evidence.json` with `report_facts.json`) | Validator |
| **G6 Unit tests** | 100% of the unit-test page passes in headless Edge; every pure module has tests; every fixed bug ID has a regression test. | `py -3.12 tests/run_unit.py` exit 0 | QA & Accessibility Tester |
| **G7 E2E** | The Playwright suite passes in Edge (and Chrome) with 0 console errors on every view. It covers the keyboard-only lesson, failing a boss (no unlock), the refill drill, import/export round-trip, a rejected malicious save, Reset, the Detective race, CSV fixtures, Lab fills, mobile at 390×844 (`scrollWidth <= innerWidth`). | `pytest tests/e2e` | QA & Accessibility Tester |
| **G8 Accessibility** | axe-core: 0 serious/critical violations on every view and the lesson overlay. Every exercise type can be completed with the keyboard alone (E2E). Text contrast ≥ 4.5:1 (computed). `prefers-reduced-motion` honoured. Targets ≥ 24×24 px. One manual screen-reader pass before v1.0 (needs a human; see §7). | E2E with vendored axe-core (licence to be checked); contrast script | QA & Accessibility Tester |
| **G9 Offline/PWA** | After the first load, with the network blocked: all views render, lessons are playable, bundled datasets load. The manifest is valid and the app is installable. An old service-worker cache is replaced on version bump. | `tests/e2e/test_offline.py` | QA & Accessibility Tester |
| **G10 Security** | No third-party runtime requests except the optional market feed; a CSP meta tag; all untrusted strings rendered through the escaping helper (lint test bans raw `innerHTML` with interpolation outside `core/dom.js`); `validateAndMigrate` fuzz/regression tests for every B3/M4 repro; import size limit. | `tests/content/test_lint.py` + unit tests | Frontend Engineer |
| **G11 Performance** | Lighthouse (mobile) Performance ≥ 90, Accessibility ≥ 95, Best Practices ≥ 95. App shell ≤ 150 KB gzip excluding datasets (target; the prebuilt CSS was 4,877 B gzip [CA §3]). Lighthouse needs Node, so it runs in CI or manually from Edge DevTools (see §7 risks). | Lighthouse report attached to the release | QA & Accessibility Tester |
| **G12 Deploy** | The GitHub Pages URL passes the smoke E2E subset (boot, one lesson, offline reload). | `pytest tests/e2e -m smoke --base-url <pages-url>` | Frontend Engineer |

**Definition of done for any task:** the task's acceptance criteria are met → the **Validator** reviews (facts, logic, diff) → the **QA & Accessibility Tester** runs the gates the task touches → the Leader merges, records it in the ledger, and updates the decisions log if needed. Shorthand used in §6: **validated → tested**.

---

## 3. Target architecture

Reconciled from [CA §4] (module layout, no JS build step) and [CU §6.3] (single rule spec, episodes, derived answers). The differences are noted in §3.6.

### 3.1 Directory tree

```
ict-lingo-academy/
├─ index.html                    # thin shell: CSS link, <script type=module src=src/main.js>, CSP meta
├─ 404.html                      # GitHub Pages fallback -> index.html#/...
├─ manifest.webmanifest          # relative paths (project site lives under /<repo>/)
├─ sw.js                         # service worker at root; precache list generated by tools/gen_precache.py
├─ fetch_yahoo_ict.py            # kept at root until README changes; fixed copy lives in tools/
├─ assets/
│  ├─ css/input.css  app.css     # app.css GENERATED by Tailwind standalone CLI v3.4.17, committed
│  ├─ fonts/                     # self-hosted woff2 + licence files
│  └─ icons/                     # favicon, 192, 512, maskable
├─ vendor/canvas-confetti-1.9.3.mjs     # pinned, hash checked by a test
├─ content/                      # DATA ONLY: no styling classes, no HTML except whitelisted inline marks
│  ├─ curriculum/index.json      # unit order, schemaVersion, pass-threshold policy
│  ├─ curriculum/units/unit_00.json ... unit_13.json   # lessons + guides + exercises
│  ├─ badges.json                # rules are data; the evaluator is code
│  ├─ sources.json               # citation registry (G1)
│  ├─ rules.json                 # THE rule spec: swing, FVG, sweep, BOS, MSS, OB, CE, IFVG, OTE band, windows
│  ├─ windows.json               # killzone/macro/Silver Bullet tables, labelled "convention", with variants
│  ├─ evidence.json              # GENERATED from backtest/results/report_facts.json (G5)
│  └─ episodes/manifest.json + *.json   # real-data episodes (G4); only licence-cleared ones are deployed
├─ src/
│  ├─ main.js
│  ├─ core/        store.js schema.js dates.js nytime.js dom.js router.js content.js audio.js
│  ├─ gamification/ xp.js hearts.js streak.js badges.js progression.js review-queue.js   [PURE]
│  ├─ lesson/      engine.js (pure reducer) player.js exercises/registry.js + one file per type
│  ├─ charts/      scale.js [PURE] candles-svg.js (one renderer: lessons, Detective, Lab; a11y; colour-blind)
│  ├─ analysis/    csv.js patterns.js diagnose.js backtest.js risk.js stats.js   [PURE]
│  ├─ data/        market-feed.js (data-api.binance.vision first, timeout, validation)
│  └─ views/       path vault lab detective profile evidence
├─ tests/
│  ├─ unit/        index.html harness.js *.test.js          # browser runner, no installs
│  ├─ run_unit.py                                             # headless Edge, parses output, sets exit code
│  ├─ e2e/         conftest.py test_*.py fixtures/            # Python Playwright, channel="msedge"
│  ├─ content/     test_invariants.py test_sources.py test_charts.py test_evidence.py test_lint.py
│  └─ fixtures/rules/*.json                                   # golden cases shared by JS and Python rule code
├─ tools/
│  ├─ serve.sh  build-css.sh  run_all_tests.sh
│  ├─ extract_content.py        # one-off: legacy UNITS/LESSON_GUIDES/BADGES -> JSON via headless Edge
│  ├─ gen_precache.py  gen_evidence.py  validate_items.py  build_episodes.py  link_check.py
│  ├─ fetch_yahoo_ict.py         # fixed: keeps Volume, writes ISO-8601 UTC
│  └─ bin/                       # gitignored (tailwindcss.exe downloaded and sha-checked by build-css.sh)
├─ backtest/                     # existing Python package; reads content/rules.json once Phase 5 lands
├─ docs/  PLAN.md  DECISIONS.md  audit/  research/  ledger/
├─ requirements-dev.txt          # playwright==1.65.3, pytest, jsonschema (pinned)
└─ .github/workflows/pages.yml   # tests then deploy (optional, needs user approval)
```

**Module rules** [CA §4.1]: `analysis/`, `gamification/`, `core/schema.js`, `core/dates.js`, `charts/scale.js` and `lesson/engine.js` are pure: no `document`, `window`, `localStorage` or `Date.now()`; time is passed in. Views read from the store and dispatch actions. A new exercise type = one file + a registry entry + a schema entry + a content test.

**Time:** all market times are stored as UTC epoch seconds and displayed with `Intl.DateTimeFormat(..., {timeZone: "America/New_York"})`, labelled **"ET (New York)"**. A fixed UTC−5 offset is never used [CU #2].

### 3.2 Curriculum JSON (schemaVersion 2)

```jsonc
// content/curriculum/units/unit_06.json
{
  "schemaVersion": 2,
  "unit": { "id": "unit_06", "title": "Structure & Liquidity (ICT vocabulary)", "level": "intermediate",
            "color": "emerald", "description": "..." },
  "lessons": [{
    "id": "u6_l2", "kind": "standard",             // "standard" | "checkpoint" (boss)
    "title": "Sweep vs Break of Structure",
    "evidence": { "level": "tested", "claims": ["T1", "T2"] },   // claims resolve in evidence.json
    "guide": { "summary": "...", "rules": ["..."], "invalidation": ["..."], "sources": ["S1", "S21"] },
    "exercises": [
      { "id": "u6_l2_e1", "type": "multiple_choice",
        "prompt": "In ICT terminology, a sweep is ...",
        "options": [ { "id": "a", "text": "...", "why": "..." }, { "id": "b", "text": "...", "why": "..." } ],
        "correct": "a",                            // shuffled at runtime with a seeded RNG
        "evidence": "convention", "sources": ["S21"], "tags": ["sweep"] },
      { "id": "u6_l2_e2", "type": "chart_spotter",
        "prompt": "Tap the candle that sweeps the Asian low and closes back inside.",
        "chart": { "episode": "es_2026-11-12_5m_sweep_001", "event": "sweep#1" },  // answer DERIVED, never typed
        "evidence": "convention", "sources": ["S21"] },
      { "id": "u6_l2_e3", "type": "chart_spotter",
        "chart": { "provenance": { "kind": "illustrative", "reason": "concept sketch" },
                   "candles": [ { "t": 0, "o": 1.0830, "h": 1.0836, "l": 1.0811, "c": 1.0828 } ],
                   "rule": "sweep_low", "level": 1.0820 },   // still checked by the rule engine
        "evidence": "convention", "sources": ["S21"] }
    ]
  }]
}
```

Common exercise fields: `id`, `type`, `prompt`, `explanation`, `evidence`, `sources[]`, `tags[]`. Type payloads are registered in `src/lesson/exercises/registry.js` and in a JSON Schema used by `tests/content`. Existing types: `multiple_choice`, `chart_spotter`, `sequence`, `trade_setup` (renamed internally to `price_line`, with a `uiStep` separate from the instrument `tick`, and `minRR` taken from one policy [CU #6, #7]). New types are listed in §4.3.

`content/sources.json` entry: `{ "id": "S15", "title": "...", "url": "https://doi.org/10.2139/ssrn.7430998", "kind": "preprint|peer_reviewed|primary|secondary_third_party|data|exchange", "affiliation_note": "...", "accessed": "2026-12-08" }`.

`content/evidence.json` entry (generated by `tools/gen_evidence.py`, never edited by hand):
`{ "claim": "T10", "setup": "Silver Bullet ES CE/12:00", "market": "ES=F", "interval": "5m", "window": "2026-09-29..2026-12-08", "n": 15, "metric": "avg R minus random same-direction entry", "value": -0.354, "ci95": [-0.526, -0.1813], "q_bh": 0.006, "verdict_bh": "not_supported", "precision": "effect_detected", "plain_language": "underperformed random entries in this 48-day sample (15 trades; not robust to small-n inference)", "source_file": "backtest/results/report_facts.json", "source_sha256": "...", "run_generated_at_utc": "..." }`.

### 3.3 Real-candle episode schema

Derived from the backtest's existing `exercise_candidates/*.json` (fields `id, category, symbol, interval, timezone, timestamp_convention, source, raw_file, raw_sha256, selection_rule, candles, reveal_candles, annotation, outcome`), with these additions and changes:

```jsonc
{
  "schemaVersion": 1,
  "id": "es_2026-10-14_5m_fvg_001",
  "symbol": "ES=F", "contract": "continuous_front_month",   // roll days excluded by the generator
  "interval": "5m", "display_timezone": "America/New_York", "timestamp_convention": "bar_open",
  "provenance": { "kind": "real", "source": "Yahoo Finance via yfinance 1.8.0", "retrieved_at_utc": "2026-12-08T15:33:00Z",
                  "raw_sha256": "f0ca9c56...", "licence": { "status": "pending|cleared|withdrawn", "note": "..." } },
  "rule_version": "rules.json@<sha>",
  "bars":        [ { "t": 1792072800, "o": 7807.75, "h": 7813.75, "l": 7805.25, "c": 7808.0, "v": 40405 } ],
  "reveal_bars": [ ... ],                                       // shown only after the answer (hindsight control)
  "events": [ { "id": "fvg#1", "type": "fvg", "direction": "bearish", "indices": [25, 26, 27],
                "top": 7778.75, "bottom": 7770.25, "ce": 7774.5, "size_atr": 1.283 } ],
  "outcome": { "ce_touched_within_20_bars": true, "held_to_plus_1R_before_close_beyond_far_edge": true },
  "quality_flags": [], "price_tick": 0.25
}
```

Rules: `t` is UTC epoch seconds; prices respect the instrument tick; failed setups are included at roughly their real base rates (no survivorship) [CU §6.1]; a blind mode may hide symbol/date and rebase prices.

### 3.4 Test strategy

| Tier | What | Tool (no Node) | Runs |
|---|---|---|---|
| 0 Characterization | Current legacy behaviour, known bugs marked `xfail`, so each fix flips one to pass | Python Playwright + Edge | Phase 2 first |
| 1 Unit | Pure modules, grading, schema migration, CSV, patterns, backtest fills, risk, streak (incl. DST dates 2026-03-08 and 2026-11-01) | `tests/unit/index.html` in headless Edge via `run_unit.py` | every change |
| 2 Content | JSON Schema, invariants, sources, derived chart answers, evidence numbers vs `report_facts.json`, lint (raw `innerHTML`) | pytest (+ `jsonschema`) | every content change |
| 3 Rule parity | The same golden fixtures pass in JS (`analysis/patterns.js`) and Python (`backtest/src/detect.py`) | browser unit page + pytest | every rule change |
| 4 E2E | Flows, keyboard-only, offline, mobile viewport, axe-core, console-error check | pytest + Playwright, `channel="msedge"` and `"chrome"` | every merge |
| 5 Release | Lighthouse, manual screen reader, deployed-URL smoke, link check (403/429 reported, not failed) | Lighthouse in CI or Edge DevTools; human | each release |

`msedge --dump-dom` always exits 0, so `run_unit.py` must parse the output for `ALL PASS n/n` [CA §5.3]. ES modules need a server; all tests run against `py -3.12 -m http.server --bind 127.0.0.1` on a free port.

### 3.5 Deploy strategy

- GitHub Pages from `main` (root). `app.css` and the precache list are committed, so Pages needs no build.
- Hash router (`#/learn`, `#/lesson/u6_l2`), so deep links never 404; `404.html` redirects as a fallback.
- Versioned service-worker cache `ictlingo-v<semver>`: cache-first for the shell, stale-while-revalidate for `content/`, network-only for the market feed with a fallback to bundled datasets; an "Update available" toast on `controllerchange` [CA §4.5].
- State key moves from `ict_lingo_v1` to `ictlingo:v2:state` through `validateAndMigrate`; the v1 key stays read-only for one release so a rollback works.
- A custom domain is recommended to avoid the shared `*.github.io` origin (B3d). This is a user decision.
- Optional `.github/workflows/pages.yml`: unit + content + E2E tests, then deploy. Whether the GitHub-hosted runner ships Chrome is **unverified** [CA §7]; fallback is `playwright install chromium` in CI.

### 3.6 Reconciliation notes

- [CA] proposed `content/curriculum.json` + `guides.json`; [CU] proposed `curriculum/units/*.json`. **Decision:** split by unit (scales to ~84 lessons) and embed the guide in each lesson (enforces the 1:1 lesson–guide invariant). Phase 2 keeps the mechanically extracted legacy shape; Phase 3 converts it with a script and a deep-equality test.
- [CU] proposed `data/episodes/`; [CA] proposed `content/datasets/`. **Decision:** `content/episodes/` for exercise windows and `content/datasets/` for longer Lab/Detective replays. Both use the provenance block in §3.3.
- [CU] proposed `curriculum/rules.json`. **Decision:** `content/rules.json`, read by the app, the episode generator and the backtest, with shared golden fixtures (Tier 3).

---

## 4. Content plan

### 4.1 Correct the existing 24 lessons first (Phase 2)

All 28 rows of [CU §2] go into the issue ledger. Phase 2 fixes the wrong answers, broken items and overclaims (#1–#13, #18, #20, #23–#25). Phase 3 fixes the rest (#14–#17, #19, #21, #22, #26–#28). Every fix gets a regression check in `tests/content`. Interim conventions until the user decides (§7 Q4):

- **Times:** "ET (New York)" everywhere; computed with `America/New_York`.
- **Killzones:** one table in `content/windows.json`, labelled "app convention; variants exist", listing the variants from S2/S7/S11. The Vault, the guides and the exercises all read the same table.
- **Macros:** the commonly taught list from S1 (02:33–03:00, 04:03–04:30, 08:50–09:10, 09:50–10:10, 10:50–11:10, 11:50–12:10, 13:10–13:40, 15:15–15:45), labelled "commonly taught list", with a note that S8 lists different times. Exercises ask "which of these is a listed macro window", never a universal rule.
- **OTE:** 0.62–0.79 with 0.705 (as the app's own sources say).
- **Minimum R:R:** one policy value in `curriculum/index.json`, used by trade-setup grading, the Vault checklist and the `precision_rr` badge (renamed "Setup Builder" unless the user prefers otherwise).
- **Tone:** "In ICT terminology, X is defined as…"; remove "AUTHENTIC", "Verified institutional", "Trusted Risk Tool"; label third-party ICT sites "not affiliated".

### 4.2 Expanded syllabus: 14 units, about 84 lessons, about 600 items [CU §5.2]

| # | Unit (level) | Notes |
|---|---|---|
| 0 | Orientation & Honest Odds (Beginner) | New. Base rates (S16), what ICT is and is not (S15), evidence badges, how to read a backtest card, "not financial advice". |
| 1 | Market Basics | New. Instruments, bid/ask/spread, order book, microstructure meaning of liquidity, leverage, order types. |
| 2 | Time, Sessions & DST | New. NY time as reference, DST mismatch weeks (London open at 04:00 NY), exchange hours, holidays. |
| 3 | Reading Candles & Charts | New. OHLC, timeframes, gaps, volume, spotting bad data (uses the backtest's real cleaning log). |
| 4 | Futures Mechanics | New. Specs, ticks, contract months and roll, margin, fees and slippage. CME specifics must be re-verified first (CME blocked automated access in Phase 1). |
| 5 | Risk Foundations | Current Unit 5, fixed and moved earlier; adds CIs and streak probabilities. |
| 6 | Structure & Liquidity (ICT vocabulary) | Current Unit 1, fixed; real-data items. |
| 7 | PD Arrays | Current Unit 2, fixed; definition variants for breaker/mitigation. |
| 8 | Time-Based ICT Models | Current Unit 3, fixed; killzones, macros, Silver Bullet, PO3/Judas with evidence cards. |
| 9 | ICT Composite Models | Current Unit 4, fixed; IRL/ERL, SMT, 2022 model checklist. |
| 10 | News & Economic Calendar | New (release times to be verified; BLS blocked automated access in Phase 1). |
| 11 | Execution & Replay | New; replay gauntlet. |
| 12 | Statistics, Journaling & Review | New; sample size, overfitting, look-ahead, process vs outcome. |
| 13 | Psychology, Prop Firms & the Business | New; generic prop-rule types unless the user approves named firms with dated citations. |

**MVP (Phase 6): Units 0–7, about 46 lessons, about 320 items.** Units 8–13 in Phase 7. Scope is a user decision (§7 Q6).

### 4.3 New exercise types (priority order) [CU §5.3]

P1 (MVP): `numeric_input`, `match_pairs`, `true_false_lightning`, `price_line` (generalised trade setup with tick snapping), `draw_zone` (IoU ≥ 0.6), `replay_decision` (process scored separately from outcome), `timezone_converter`.
P2: `order_ticket`, `spot_the_mistake`, `multi_select_checklist`, `confidence_rating` (Brier score), `streak_simulator`.
P3: `candle_builder`, `calendar_triage`, `prop_rule_check`, `daily_chart_puzzle`, `fill_blank`.
Each type must be keyboard-operable and screen-reader-labelled before it ships (G8).

### 4.4 Teaching the backtest honestly: "Does it really work?"

Every technique lesson ends with a **"Does it really work?"** card rendered from `content/evidence.json`. Each card shows: the rule tested, market, interval, date window, sample size, the result with a 95% CI, the baseline, the BH-adjusted verdict, the precision label (`effect_detected` / `excludes_meaningful_edge` / `underpowered`), and the plain-language reading. Wording rules:
- `underpowered` → "not distinguishable from the baseline; the test could not rule out a meaningful edge". Never "proven useless" [V1 major issue].
- `excludes_meaningful_edge` → "no meaningful difference from the baseline in this data".
- Every card states the "meaningful edge" thresholds (5 pp, 0.10R, 0.10 pct-pts) were chosen after the first run [BT critical issue 4].
- EURUSD rows are excluded from cards until the price-grid issue is resolved [V2]. They may appear in Unit 3 as a "bad data" case study.

Planned cards from the current results (final wording validated against `REPORT.md` once written):

| Technique (claim) | What the data currently says | Source |
|---|---|---|
| FVG revisit (T3) | ES/NQ touch rate is indistinguishable from a random-level baseline, with tight CIs (9/9 rows exclude a meaningful edge). Example: ES 1h touch 0.7900 vs 0.7939, diff CI [−0.0214, 0.0151]. | `02_fvg.csv` |
| FVG "hold" (T3) | ES/NQ inconclusive. EURUSD looked "supported" but is likely a price-grid artifact; not taught as an edge. | `02_fvg.csv`, [V2] |
| Silver Bullet (T10) | ES CE/12:00, 15 trades: avg −0.7044R; underperformed random same-direction entries (diff −0.3540, CI [−0.5260, −0.1813], q 0.006) in this 48-day sample; still negative under the tick/trade-through sensitivity. NQ inconclusive (12 trades). | `04_silver_bullet.csv` |
| Judas / PO3 (T11) | ES 1h: the "opposite extreme first" share is 0.8881 vs 0.8860 from a bar-permutation null; a random walk produces the same pattern. Against a naive 50% baseline 9 rows look "supported", which is a good lesson on choosing baselines. 5m rows are underpowered. | `05_judas.csv`, `verdict_tallies.json` |
| Liquidity sweeps (T1) | Daily: all rows inconclusive after BH; ES break_low next-day mean +0.1339% vs base +0.0293% (q 0.36), the opposite of the continuation reading. 1h sweeps: all 18 rows underpowered (CI half-widths about 0.10–0.18R). External: S15 (preprint) found continuation in FX. | `03_sweeps_*.csv`, S15 |
| OTE (T6) | All 54 rows inconclusive after BH; most continuation rows underpowered. | `06_ote.csv` |
| Killzones (T7) | All 126 rows vs Monte Carlo inconclusive after BH; 31 of the 1h rows exclude a meaningful effect. Intraday volume/volatility seasonality is established in the literature (S18), but that is not a setup edge. | `01_killzones.csv`, S18 |
| Breakers vs mitigation (T5), SMT (T12), IRL→ERL (T13), 2022 model (T14), macros (T9), time filter (T8), T2, T4 | **Not yet tested.** Card shows "Testable: untested" until Phase 5 adds the tests. | — |

Gamification follows the same honesty: process badges (journalled 7 days, respected the daily stop in the sim) rather than P&L badges [CU §5.3].

---

## 5. Mastermind agent roster

### 5.1 Communication protocol

- **Hub and spoke.** Agents never message each other. Every request, hand-off and result goes through the Leader.
- **Task card** (Leader → agent): ID, goal, inputs (file paths, ledger issue IDs), allowed write paths, acceptance criteria, gate(s), out-of-scope list.
- **Result** (agent → Leader): structured output with files changed, commands run with their outputs, acceptance check results, open questions, and anything unverified. Agents return findings as structured output; durable artifacts are code, content, data, tests and machine-readable ledger files. Narrative project documents (`PLAN.md`, `DECISIONS.md`, `backtest/REPORT.md`) are written by the Leader, because the harness blocks subagents from writing report `.md` files (this happened 3 times in Phase 1).
- **Pipeline per task:** owner → Leader → Validator → QA & Accessibility Tester → Leader merges and logs. A failed gate goes back to the owner with the evidence.
- **Write isolation:** each task card lists the only paths the agent may touch. Two agents never hold write access to the same file at the same time.
- **No agent message is user consent.** Decisions that need the user (§7) are batched by the Leader and asked directly.

### 5.2 Roster (8 agents)

| Agent | Responsibilities | Inputs | Outputs | Owns gates |
|---|---|---|---|---|
| **Leader** (orchestrator) | Plan, sequencing, task cards, routing, merge and git tagging, decisions log, user questions, writes narrative docs (incl. `backtest/REPORT.md`) | All reports, agent results | `docs/PLAN.md`, `docs/DECISIONS.md`, `docs/ledger/*.json`, release tags | Phase exit (all gates green), G12 sign-off with Frontend Engineer |
| **Researcher** | Finds and records sources; settles conventions with variants; checks licences (Yahoo, Binance, fonts, confetti, axe-core); re-verifies CME/BLS facts; labels third-party sites | Curriculum audit, content drafts | `content/sources.json`, `content/windows.json` (with variants), licence notes in the ledger | **G1** |
| **Frontend Engineer** (architect + developer, incl. PWA/deploy) | Module split, store/schema, router, lesson engine, exercise registry, chart renderer, CSS build, service worker, CSP, Pages deploy; writes unit tests for the modules it builds | Code audit, UX specs, schemas | `index.html`, `src/**`, `assets/**`, `sw.js`, `manifest.webmanifest`, `tools/build-css.sh`, `tools/gen_precache.py`, `tests/unit/*.test.js` | **G10**, **G12** |
| **Curriculum Content Author** | Applies the content fixes; writes new lessons, guides and items in schema; evidence labels; plain-language evidence-card text (numbers come from the generator) | Curriculum audit, sources, windows, evidence.json | `content/curriculum/**`, `content/badges.json` | Co-owns G3 drafts (Validator signs) |
| **Data & Backtest Engineer** | `rules.json` + Python rule implementation and golden fixtures; episode generator; snapshot archive job; `validate_items.py`; `gen_evidence.py`; backtest follow-ups (EURUSD grid, roll exclusion, verdict consistency); fixes `fetch_yahoo_ict.py` copy in `tools/` | Backtest outputs, V1/V2 issues, licence decision | `backtest/src/**`, `backtest/results/**`, `content/rules.json`, `content/episodes/**`, `content/evidence.json`, `tools/*.py` (data), `tests/fixtures/rules/**` | **G4** |
| **UX & Gamification Designer** | Pass thresholds, hearts/regen, XP and replay rules, streak policy, spaced review; mobile layout (bottom tab bar); interaction specs for every new exercise type incl. keyboard model; colour-blind and contrast palette | Code audit (B1, M1–M5, M10, M11, m2, m6, m7), user decisions | Specs as structured output (Leader files them in the ledger), `content/curriculum/index.json` policy values, `tailwind.config.js` tokens | Co-owns G8 design (Tester verifies) |
| **Validator** (independent reviewer) | Re-derives every number and checks every fact in each change against sources and generated outputs; reviews diffs for logic, lookahead, hand-typed numbers; re-checks `backtest/REPORT.md` against CSVs | Diffs, sources, backtest outputs | Pass/fail verdict + issue list (structured), ledger updates via Leader | **G2**, **G3**, **G5** |
| **QA & Accessibility Tester** | Characterization suite; E2E; axe-core and keyboard tests; offline, mobile, performance; test runners; release checks | App, gates | `tests/e2e/**`, `tests/run_unit.py`, `tests/unit/harness.js`, `tests/content/**`, `requirements-dev.txt`, `tools/run_all_tests.sh` | **G6**, **G7**, **G8**, **G9**, **G11** |

**Roles considered and not added:** a separate Accessibility Reviewer (automated a11y checks fit QA; the manual screen-reader pass needs a human anyway); a separate DevOps agent (Pages deploy is small and belongs with the Frontend Engineer); a separate Frontend Architect (one engineer with Validator review avoids hand-off overhead at this size). The Validator never validates its own work, and the Researcher never validates content it sourced.

### 5.3 Separation of duties

- An author never closes its own gate: Author → Validator (G2/G3/G5), Researcher → Validator spot-check, Data Engineer → Validator re-derivation (G4 tests run by QA).
- Numbers that appear in the app come from generators (`gen_evidence.py`, `validate_items.py`), never from an author's text.

### 5.4 Issue ledger

`docs/ledger/issues.json`: one entry per issue (`id` like `CA-B1`, `CU-03`, `V2-grid`), `status` (open / in_progress / fixed / verified / wontfix with reason), `task`, `regression_test` path. Seeded in P2-03 from the three audits. Gate G2 = no `open` or `in_progress` entries with severity E/I/blocker.

---

## 6. Phased roadmap

Every task: **owner**, **files**, **acceptance**, **gate (validated → tested)**. Tasks are small enough for one agent run. "Characterization green" means the Phase 2 suite passes with only the `xfail` markers still expected.

### Phase 2: Safe foundation (git baseline, zero-behaviour-change split, harness, critical fixes)

| ID | Task | Owner | Files touched | Acceptance criteria | Gate |
|---|---|---|---|---|---|
| P2-01 | **Git baseline** (after user OK): `git init`, `.gitignore` (`.venv/`, `backtest/.venv/`, `__pycache__/`, `tools/bin/`, `backtest/data/raw/*.csv` unless the user approves committing Yahoo data), first commit of the legacy app + docs + backtest code, tag `v0-legacy` | Leader | `.gitignore` | `git log` shows 1 commit; `git status` clean; tag exists; no raw data files or secrets committed | Validator checks the file list → QA none |
| P2-02 | **Dev environment:** root `.venv`, `requirements-dev.txt` (`playwright==1.65.3`, `pytest`, `jsonschema`, pinned), `tools/serve.sh`, `tools/run_all_tests.sh` | QA & Accessibility Tester | `requirements-dev.txt`, `tools/serve.sh`, `tools/run_all_tests.sh` | Fresh venv installs; Playwright launches Edge headless with `channel="msedge"`, no browser download | Validator → QA |
| P2-03 | **Seed the issue ledger** with every CA, CU, V1 and V2 issue | Leader | `docs/ledger/issues.json` | 5+14+17 CA issues, 28 CU rows, open V1/V2 items present with severity and status | Validator counts → QA none |
| P2-04 | **Characterization E2E suite** against the legacy `index.html` (rewrite the `%TEMP%` probes inside the repo): boot per tab, lesson pass, Detective, Lab step, import/export, plus `xfail` tests for B1, B2, B3, M1–M6, M11, M13 | QA & Accessibility Tester | `tests/e2e/conftest.py`, `tests/e2e/test_*.py`, `tests/e2e/fixtures/**` | Suite runs in Edge; passing tests pass and each known bug is a strict `xfail` | Validator reviews repro fidelity vs CA → QA runs |
| P2-05 | **Unit-test harness:** `tests/unit/index.html`, `harness.js`, `run_unit.py` (free port, parses `ALL PASS n/n`, non-zero exit on failure), with one smoke test | QA & Accessibility Tester | `tests/unit/**`, `tests/run_unit.py` | A deliberately failing test makes `run_unit.py` exit 1; passing exits 0 | Validator → QA (G6 live) |
| P2-06 | **CSS without the CDN:** Tailwind standalone CLI v3.4.17 (sha256 `67f1c5e3…` checked in `build-css.sh`), `tailwind.config.js` copied from the inline config, `input.css` from the `<style>` block; self-host fonts and confetti; fix M13 (`/98` → `/95`) | Frontend Engineer | `index.html` (head only), `assets/**`, `vendor/**`, `tailwind.config.js`, `tools/build-css.sh` | No requests to third-party hosts (Playwright request log); screenshots of 5 tabs + lesson overlay match the baseline except the footer; footer background not transparent; characterization green | Validator → QA (B4, M13 xfails flip) |
| P2-07 | **Lift the script out** verbatim into `src/legacy/app.js`, then switch to `type="module"` | Frontend Engineer | `index.html`, `src/legacy/app.js` | `git diff` of the script body is whitespace/wrapper only; characterization green; 0 console errors | Validator diffs → QA |
| P2-08 | **Extract content to JSON** mechanically with `tools/extract_content.py` (evaluate the literals in headless Edge, `JSON.stringify`); legacy app loads it with `fetch()` | Frontend Engineer | `tools/extract_content.py`, `content/legacy/units.json`, `guides.json`, `badges.json`, `src/legacy/app.js` | Deep-equality test: extracted JSON equals the in-page literals; 24 lessons / 53 exercises (37/9/5/2); characterization green | Validator counts → QA |
| P2-09 | **Content test scaffold:** JSON Schema for the legacy shape + invariants from G3; known violations listed as expected failures tied to ledger IDs | QA & Accessibility Tester | `tests/content/**` | Runs in pytest; each currently failing invariant maps to a ledger ID (e.g. MC position 35/37 = CA-M3; trade-setup ranges = CU-06/07) | Validator → QA |
| P2-10 | **State safety:** pure `core/schema.js` (`DEFAULT_STATE` deep-frozen, `validateAndMigrate`), new key `ictlingo:v2:state` with read-only v1 migration, import size limit; wire into legacy load/import/reset | Frontend Engineer | `src/core/schema.js`, `src/legacy/app.js`, `tests/unit/schema.test.js` | Unit tests for every B3/M4 repro (string XP, null arrays, HTML strings, missing sub-objects, huge input, v1→v2); E2E: malicious save rejected, no XSS, Reset really resets | Validator → QA (B3, M4 xfails flip) (G10 start) |
| P2-11 | **Escaping helper + CSP:** `core/dom.js` `html```/`raw()`; convert every place that renders state, file names, CSV cells or error messages; CSP meta tag; lint test for raw `innerHTML` interpolation in new code | Frontend Engineer | `src/core/dom.js`, `src/legacy/app.js`, `index.html`, `tests/content/test_lint.py` | XSS payloads in save, CSV filename and CSV cell render as text (E2E); CSP present and no violations logged | Validator → QA (M12) |
| P2-12 | **Pass threshold + progression:** pure `gamification/progression.js`; below threshold → no completion, no unlock, no lesson XP, "Try again" modal; store `passed` per attempt | Frontend Engineer (spec: UX Designer) | `src/gamification/progression.js`, `src/legacy/app.js`, tests | 0/3 boss does not unlock or award `boss_slayer`; threshold values come from config (defaults pending §7 Q1) | Validator → QA (B1 flips) |
| P2-13 | **Keyboard and engine guards:** `continueExercise` guard, idempotent `finishLesson`, keydown ignores focused controls/repeats/open modals, focus moves into the overlay, background `inert` | Frontend Engineer | `src/legacy/app.js`, tests | Keyboard-only lesson E2E passes; no double XP; no TypeErrors after finish | Validator → QA (B2 flips) |
| P2-14 | **Exploit fixes:** seeded Fisher–Yates MC shuffle graded by id; refill drill needs all correct and is disabled (or no XP) at full hearts; Detective quiz locks after first answer; streak defaults `0/null` + `effectiveStreak` for display | Frontend Engineer (spec: UX Designer) | `src/gamification/*.js`, `src/legacy/app.js`, tests | E2E for M1, M2, M5 flip to pass; unit tests for shuffle determinism and DST streak dates | Validator → QA (M1, M2, M3, M5) |
| P2-15 | **Market feed:** `data-api.binance.vision` first, AbortController timeout, response validation, request token so tab switches cannot be overwritten; drop or mark the forming candle | Frontend Engineer | `src/data/market-feed.js`, `src/legacy/app.js`, tests | Mocked-feed E2E for race and empty array pass; live fetch works from this machine | Validator → QA (B5, M6, m11) |
| P2-16 | **Data honesty labels:** remove "Live" from the frozen CME tiles (or replace with a dated snapshot + source); Detective default bars labelled "Illustrative, not real market data"; fix the BTCUSDT/ES mismatch | Frontend Engineer + Content Author | `src/legacy/app.js`, `content/legacy/*.json` | No "Live" wording on static data; every hand-made chart shows the label (E2E text check) | Validator → QA (CA-M9, CU-25) |
| P2-17 | **Canonical windows and sources registry (interim):** `content/windows.json` (killzones with variants, macro list from S1 noting S8, Silver Bullet), `content/sources.json` from CU S1–S21 with kind and affiliation notes | Researcher | `content/windows.json`, `content/sources.json` | Every window has ≥1 source id; third-party sites flagged; variants listed | Validator re-fetches a sample → QA schema test |
| P2-18 | **Critical content fixes:** CU #1 macros, #2 "ET (New York)" labels, #3 `u4_l3_e2` (split or reword), #4 `u1_l2_e2`, #5 `u3_l2_e2`, #6 `u2_b1`, #7 `u4_b1` (ranges, ticks vs `uiStep`, one min-R:R policy, badge alignment), #8–#13, #18, #20, #23, #24 | Curriculum Content Author | `content/legacy/*.json` | Each fix has a content regression test; trade-setup invariants pass; Vault, guides and exercises read times from `windows.json` | **Validator re-derives every changed number** → QA content + E2E |
| P2-19 | **Interim honesty notice:** onboarding screen + Vault + footer text citing S15 (preprint, not peer-reviewed) and S16; "not financial advice"; "not affiliated with ICT" (wording pending §7 Q12) | Curriculum Content Author + Frontend Engineer | `content/legacy/*.json`, `src/legacy/app.js` | Text present on first run and in the Vault; sources resolve | Validator → QA |
| P2-20 | **Backtest REPORT.md:** Leader writes it from `report_facts.json`, `tables.md` and the changelog, including V2's EURUSD price-grid finding and corrected labels (V2 minor a–d) | Leader | `backtest/REPORT.md` | Every number traceable to a results file; EURUSD framed as "likely data artifact / unexplained" | **Validator round 3** checks every number → QA none |
| P2-21 | **Phase 2 exit:** all Phase 2 xfails flipped, G6/G7 green for implemented scope, G10 partial, ledger shows CU #1–#13 and all CA blockers `verified`; tag `v0.2` | Leader | ledger, tag | Gate report in the result; user informed of open decisions | Validator + QA sign-off |

### Phase 3: Complete the architecture, UX and accessibility (still the existing 24 lessons)

| ID | Task | Owner | Acceptance | Gate |
|---|---|---|---|---|
| P3-01 | Store, router (hash), content loader; `main.js` boots the new shell | Frontend Engineer | All routes deep-linkable; characterization + E2E green | Validator → QA |
| P3-02 | Convert views one at a time: Vault (with `analysis/risk.js`, m3 fixes, actual-risk and 0-contracts warnings) → Profile → Path → Lab → Detective; delete `src/legacy/` at the end | Frontend Engineer | Each view on the escaping helper; E2E green after each step | Validator → QA |
| P3-03 | Pure `lesson/engine.js` reducer + exercise registry (MC, chart_spotter, sequence with Fisher–Yates and n slots (m5), price_line) | Frontend Engineer | Grading unit tests per type; keyboard E2E per type | Validator → QA |
| P3-04 | One shared candle renderer: colour-blind mode everywhere (m2), radiogroup candles with labels and arrow keys, tick inputs for price lines, `<title>/<desc>`, mobile viewBox | Frontend Engineer (spec: UX Designer) | axe 0 serious; chart exercises keyboard-completable | Validator → QA (M10) |
| P3-05 | Dialogs via `<dialog>`, `aria-live` toasts, `role=status` feedback, contrast fixes (m6), reduced motion (m7), `aria-current` nav | Frontend Engineer (spec: UX Designer) | G8 automated checks pass | Validator → QA |
| P3-06 | Mobile layout: bottom tab bar below `sm`, compact HUD, dynamic footer padding | UX Designer (spec) + Frontend Engineer | 390×844: `scrollWidth <= innerWidth`, all tabs reachable | QA (M11) |
| P3-07 | `analysis/csv.js` `parseOHLC` (header mapping, ISO/unix, sort, OHLC sanity, precision inference) + fixtures; data-driven price formatting and Lab defaults | Frontend Engineer | CSV fixtures (yfinance tz, TradingView unix, newest-first, FX 5dp, JPY 3dp, bad rows) pass | Validator → QA (M7, m10) |
| P3-08 | `analysis/backtest.js` Lab order model (limit fills only on trade-through, gaps at open, documented same-bar rule, end-of-data mark, dataset tagging, Reset clears or flags "seen data", journal persisted) | Frontend Engineer | Unit tests per rule; E2E reproduces the +12.50R case as "not filled" | Validator → QA (M8) |
| P3-09 | Detective heuristics on confirmed swings, FVG mitigation states, bearish OB, "uses future bar" labels (M14, m16) | Frontend Engineer | Patterns unit tests with no-lookahead checks | Validator → QA |
| P3-10 | Restructure content to schemaVersion 2 (`units/*.json`, guide embedded, `color` tokens instead of classes) with a conversion script and deep-equality test; remaining CU fixes #14–#17, #19, #21, #22, #26–#28; minors m1, m8, m9, m14 | Content Author + Frontend Engineer | Content tests green; ledger shows all CU rows `verified` | Validator → QA (G2, G3 full) |
| P3-11 | Fixed `tools/fetch_yahoo_ict.py` (keeps Volume, ISO-8601 UTC); README updated to the new layout and honesty wording | Data Engineer + Leader | Its output parses with `parseOHLC` (fixture test) | Validator → QA |

### Phase 4: PWA and first public deploy (v1.0 = corrected 24 lessons, honest, offline)

| ID | Task | Owner | Acceptance | Gate |
|---|---|---|---|---|
| P4-01 | Manifest, icons, favicon (m14) | Frontend Engineer | Manifest valid; no 404s | QA |
| P4-02 | `sw.js` + `tools/gen_precache.py`; update toast; old-cache cleanup | Frontend Engineer | G9 offline E2E passes; version bump replaces cache | Validator → QA |
| P4-03 | Repo on GitHub, Pages enabled, optional Actions workflow (tests then deploy) — needs user approval and repo name | Leader + Frontend Engineer | G12 smoke passes on the live URL | QA |
| P4-04 | Release checks: Lighthouse (CI or Edge DevTools), axe on all views, link check, manual screen-reader pass by the user or a human tester | QA & Accessibility Tester | G8, G11 met or deviations logged with user sign-off | Leader |
| P4-05 | Tag `v1.0`; release notes | Leader | All gates G1–G12 for the 24-lesson scope | Validator + QA |

### Phase 5: Real data, shared rules and the evidence pipeline

| ID | Task | Owner | Acceptance | Gate |
|---|---|---|---|---|
| P5-00 | **Licence decision gate:** Researcher reports on Yahoo and alternative sources' redistribution terms; user decides (§7 Q5). Until cleared, real episodes stay local and are not deployed | Researcher → Leader → user | Decision logged in `DECISIONS.md` | — |
| P5-01 | `content/rules.json` + golden fixtures (incl. every CU #3–#7 bug as a regression case) | Data Engineer | JS and Python both pass all fixtures (Tier 3) | Validator → QA |
| P5-02 | `analysis/patterns.js` reads `rules.json`; backtest `detect.py` reads it too | Frontend Engineer + Data Engineer | Parity tests green; backtest re-run is byte-identical or differences explained | Validator → QA |
| P5-03 | Backtest follow-ups from V2: EURUSD price-grid diagnostic in `data_quality.json`/`report_facts.json` (and snap baselines to the grid or exclude EURUSD 5m); roll-day exclusion for 1h sweeps; per-row verdicts from the same test as the BH p-value | Data Engineer | Re-run reproducible; `REPORT.md` updated by Leader | Validator round 4 |
| P5-04 | Snapshot archive job (manual `py -3.12` run or scheduled Action) that accumulates 5m/1m bars with sha256 manifest | Data Engineer | Two runs append without duplicates; manifest verifies | Validator → QA |
| P5-05 | Commit rule definitions before the next data window; re-run on bars after 2026-12-08 as a genuine out-of-sample check | Data Engineer | OOS results in `report_facts.json` with dates | Validator |
| P5-06 | `tools/build_episodes.py` (mining + clarity score + base-rate sampling of failures) and `tools/validate_items.py` (rule satisfied, unique in window, overlays match data, price-line ranges valid) | Data Engineer | All episodes valid; G4 test passes | Validator → QA |
| P5-07 | `tools/gen_evidence.py` → `content/evidence.json`; evidence card view; "Does it really work?" card per technique lesson | Data Engineer + Frontend Engineer + Content Author (wording) | `test_evidence.py` passes (values + sha256 match); cards render offline | **Validator** → QA (G5) |
| P5-08 | Add tests for untested claims in priority order: T8 time filter, T2, T13 IRL→ERL, T12 SMT, T5 breakers vs mitigation (both definitions), T9 macros, T14 2022 model | Data Engineer | Each with costs, baselines, BH, precision labels | Validator |
| P5-09 | Replace illustrative chart items with real episodes where licence allows | Content Author + Data Engineer | Illustrative share reported; each remaining illustrative item justified | Validator → QA |

### Phase 6: Curriculum MVP (Units 0–7, about 46 lessons, about 320 items)

| ID | Task | Owner | Acceptance | Gate |
|---|---|---|---|---|
| P6-01 | P1 exercise types one at a time (`numeric_input`, `match_pairs`, `true_false_lightning`, `price_line` upgrades, `draw_zone`, `replay_decision`, `timezone_converter`), each with spec, schema, grader tests and keyboard E2E | UX Designer (spec) + Frontend Engineer | Per type: unit + E2E + axe green | Validator → QA |
| P6-02 | Spaced-review queue (Leitner boxes) replacing the refill drill's fixed questions | UX Designer + Frontend Engineer | Missed items reappear; refill uses review items | QA |
| P6-03 | Research packs per new unit (0–4) — sources, verified facts, re-checked CME specs and release times | Researcher | Every fact sourced (G1) | Validator |
| P6-04 | Author units 0–4 (one lesson per task card) | Content Author | Content tests + Validator per lesson | Validator → QA |
| P6-05 | Re-author units 5–7 from the corrected legacy units into the new types with real episodes | Content Author | Same | Validator → QA |
| P6-06 | Release `v2.0` with full gate run | Leader | G1–G12 | Validator + QA |

### Phase 7: Advanced units and features (Units 8–13, P2/P3 exercise types)

Same pattern as Phase 6: research pack → spec → implementation → per-lesson authoring → validation → tests. Adds `order_ticket`, `spot_the_mistake`, `multi_select_checklist`, `confidence_rating`, `streak_simulator`, then `candle_builder`, `calendar_triage`, `prop_rule_check`, `daily_chart_puzzle`, `fill_blank`. Prop-firm content stays generic unless the user approves named firms with dated citations.

### Phase 8: Hardening and maintenance

- Quarterly: snapshot top-up, backtest re-run, evidence regeneration (cards show their data window), link check, licence re-check.
- Optional Tailwind v4 migration behind visual-regression screenshots (separate decision).
- Real-device testing (iOS Safari, Android Chrome) by a human; Safari is not testable on this Windows machine with the proven tools.

---

## 7. Decisions, assumptions, risks, questions

### 7.1 Decisions log (seed for `docs/DECISIONS.md`)

| # | Decision | Status | Basis |
|---|---|---|---|
| D1 | Modular static web app; curriculum as JSON; tests; PWA/offline; GitHub Pages; no accounts; progress in localStorage | User decision | Brief |
| D2 | No Node: native ES modules (no JS build), Tailwind standalone CLI, Python tooling, Python Playwright driving installed Edge | Adopted | CA §4.4, §5 (all proven) |
| D3 | Tailwind v3.4.17 for the migration; v4 later as a separate change | Proposed (Q11) | CA §4.4 |
| D4 | Hash router; content loaded with `fetch()`, not JSON module imports | Adopted | CA §4.2 |
| D5 | Times stored as UTC epochs, shown as "ET (New York)" via `America/New_York` | Adopted | CU #2 |
| D6 | ICT taught as labelled vocabulary/conventions with evidence badges; no edge claims without backtest cards | Proposed (Q7) | CU §4 |
| D7 | All in-app statistics generated from backtest outputs; never hand-typed | Adopted | BT, V1 |
| D8 | EURUSD excluded from evidence cards until the price-grid issue is resolved | Proposed (Q8) | V2 |
| D9 | Chart answers derived by a shared rule engine; illustrative charts labelled | Adopted | CU §6 |
| D10 | State key `ictlingo:v2:state`, validated migration from `ict_lingo_v1` | Adopted | CA B3 |
| D11 | Market feed: `data-api.binance.vision` first, `api.binance.com` second | Proposed (Q16) | CA B5 |
| D12 | Agents communicate only via the Leader; narrative docs written by the Leader | Adopted | Brief; harness policy |
| D13 | Split curriculum by unit with guides embedded in lessons | Adopted | §3.6 |
| D14 | Phase 2 changes behaviour only to fix logged bugs and facts; everything else is a refactor with characterization tests green | Adopted | CA §4.2 |

### 7.1a User decisions (2026-12-08)

| # | Decision | Resolves |
|---|---|---|
| U1 | Git baseline approved: local repo, raw Yahoo CSVs **excluded** (manifest + sha256 committed). Author `sachin1bala1`. Remote: **private** GitHub repo `sachin1bala1/ict-lingo-academy`. P2-01 done (`v0-legacy` = 5311cf3). | Q14 (partly) |
| U2 | Pass thresholds: **80% for boss lessons, 60% for standard lessons.** Below threshold: no completion, no unlock, no badge; XP scales with accuracy (no full lesson XP). | Q1 |
| U3 | **Full transparency:** Unit 0 "Honest Odds", per-concept evidence badges, and "Does it really work?" cards that show real backtest stats even when null or negative. D6 moves from Proposed to Adopted. | Q7 |
| U4 | Time windows: **interim table + variants** (commonly taught macro list; one killzone set labelled "app convention" with known variants; all in ET / America/New_York, DST-aware). | Q4 |

Still open (not blocking Phase 2): Q2 hearts regen, Q3 streak scope, Q5 data licensing/primary market, Q6 scope, Q8 EURUSD (default: excluded per D8), Q9 edge thresholds, Q10 prop firms, Q11 Tailwind (default v3.4.17), Q12 branding (default: keep name + non-affiliation notice), Q13 domain, Q15 probe scripts (default: rewrite), Q16 feed (default: binance.vision first), Q17 human device/screen-reader pass.

### 7.2 Assumptions

- The GitHub repository will be public and served as a Pages project site (relative paths everywhere).
- Target browsers: current Edge, Chrome, Firefox and Safari. Only Edge and Chrome are testable on this machine.
- English only for now.
- The user will run (or approve) git commits and the GitHub push; agents commit only when told to.
- The 30 backtest exercise candidates are usable as development fixtures locally even if their public use is not yet cleared.

### 7.3 Open risks

| Risk | Impact | Mitigation |
|---|---|---|
| Yahoo redistribution terms **unverified** | Real-data exercises may not be publishable | P5-00 licence gate; keep episodes local; consider other sources (licences unverified) |
| ICT definitions disagree between secondary sources; no primary transcripts were accessed | Users may see "different" times elsewhere | Variants listed in `windows.json`; "app convention" labels; optional primary-source research (Q4) |
| Small samples (5m data = about 48–59 days) | Most intraday results are underpowered | Precision labels; snapshot archive; OOS re-runs; never say "proven useless" |
| EURUSD data artifacts (grid, rollover sensitivity, unusable daily close) | False "supported" results | D8; diagnostic in Phase 5 |
| Post-hoc thresholds and BH families | Possible criticism of the stats | Documented as post-hoc on every card; committed before the OOS run |
| Lighthouse needs Node | G11 cannot run locally with the proven tools | Run in GitHub Actions (Node availability on runners **unverified**) or manually in Edge DevTools |
| No real-device or Safari testing | Mobile/Safari bugs | Human check before each release |
| Harness blocks subagent `.md` reports | Missing narrative docs | Leader writes them (D12) |
| Scope (about 600 items) | Long timeline; quality drift | MVP first (Units 0–7); per-lesson Validator gate; generated chart items |
| Shared `*.github.io` origin | Other pages can write localStorage | Validation (B3 fix); custom domain (Q13) |
| Financial-education liability | Users may treat content as advice | Disclaimers (G5); no P&L promises; regulation pointers only |
| Third-party data/feed outages or blocks (451 seen) | Detective live feed fails | Fallback to bundled datasets; offline-first |

### 7.4 Questions that need the user's input

1. **Pass thresholds:** what score unlocks the next lesson/unit (proposal: 80% for checkpoints, 60% for standard lessons)? Should a failed attempt give partial XP?
2. **Hearts:** regenerate over time, or only through a review drill that must be passed? Block the drill at full hearts?
3. **Streak:** lessons only, or also review drills, Lab replays and Detective quizzes?
4. **Canonical windows:** accept the interim tables (S1 macro list, one killzone set labelled "app convention" with variants), or spend time sourcing Michael Huddleston's own material to settle them?
5. **Data licensing and primary market:** may real Yahoo bars (as small derived episodes) be published on a public site, or should we find a source that allows redistribution or pay a vendor? Which market is primary for real-data exercises: ES/NQ futures, FX or crypto?
6. **Scope:** Phase 6 MVP = Units 0–7 (about 46 lessons, ~320 items), with Units 8–13 later — or all 14 units before v2.0?
7. **Honesty framing:** approve Unit 0 "Honest Odds", evidence badges, and showing null/negative backtest results in-app?
8. **EURUSD:** drop it from the evidence base (restrict to ES/NQ), or keep it with the artifact caveat?
9. **"Meaningful edge" thresholds:** accept 5 pp (rates), 0.10R (per trade) and 0.10 pct-pts (next-day return) as the reporting bar?
10. **Prop-firm content:** generic rule types only, or named firms with dated citations?
11. **Tailwind:** stay on v3.4.17 (recommended for the migration) or move to v4.x?
12. **Branding:** keep the name "ICT Lingo" with a "not affiliated with Michael Huddleston / The Inner Circle Trader" notice, or rename? (Trademark status not checked.)
13. **Hosting:** GitHub repo name and account; is a custom domain planned?
14. **Repo hygiene:** OK to `git init` and commit now (P2-01)? Commit raw Yahoo CSVs, or keep only the manifest with hashes? OK to add a dev-only venv (`requirements-dev.txt`) and an optional GitHub Actions workflow?
15. **Probe scripts:** the Phase 1 probes live in `%TEMP%\ictaudit\tests`. Rewrite them into `tests/e2e` (planned), or copy them as-is?
16. **Live feed:** keep the crypto feed via `data-api.binance.vision`, or replace it with bundled real snapshots only?
17. **Manual accessibility check:** can you (or someone) do one screen-reader and real-phone pass before v1.0?

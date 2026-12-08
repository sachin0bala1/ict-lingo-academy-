# ICT Lingo — Code & Architecture Audit (Phase 1)

- **Audited file:** `index.html` (3,499 lines; read in full). Also read: `README.md`, `fetch_yahoo_ict.py`.
- **Date:** 2026-12-08
- **Method:** I read the code by hand. Then I checked the findings by **driving the real `index.html` in headless Microsoft Edge** with Python Playwright (`channel="msedge"`), served over `py -3.12 -m http.server`. Anything marked **VERIFIED** came from an actual run. Anything marked *code-read* comes from reading the code and was not run.
- **Not modified:** `index.html`, `README.md`, `fetch_yahoo_ict.py`. All throwaway probes ran from `%TEMP%\ictaudit` (outside the project).

> Correction to the project context: the curriculum has **24 lessons (19 standard + 5 boss)**, not 20 + 5. Unit 3 has 3 standard lessons. Exercise counts match the context: 37 multiple_choice, 9 chart_spotter, 5 sequence, 2 trade_setup = 53. VERIFIED by evaluating the `UNITS` literal in Edge.

---

## 0. Executive summary

The app looks polished. Under the surface it has **integrity, security and robustness problems**, and a modular rewrite should fix them while splitting the file:

1. **Gamification can be bypassed.** You can clear a boss with 0% accuracy and still unlock the next unit. The heart-refill drill cannot be failed. Detective quiz XP can be farmed without limit. 35 of 37 multiple-choice answers are option "a" (press `1` every time).
2. **Keyboard bugs corrupt progress.** Pressing Enter after a mouse click restarts the lesson and costs a heart. Enter on a focused Continue button skips an exercise or finishes the lesson twice (double XP).
3. **Saved state is trusted blindly.** The import and localStorage path allows stored XSS, can brick the app permanently, and can turn XP into a string ("100" + 65 = "10065"). Reset Progress does not actually reset after a partial save.
4. **Offline / production readiness.** The app depends on the Tailwind *Play* CDN, which is dev-only (it prints its own console warning). Without network the UI is completely unstyled and the lesson overlay covers the page.
5. **The live crypto feed is dead from this machine.** `api.binance.com` answers **HTTP 451** ("restricted location"). `data-api.binance.vision` works and sends CORS headers.
6. **The data tools mislead.** CSVs from the companion script show `00-05:00` as every bar's time label. FX prices are cut to 2 decimals. Paper trades fill limit orders that price never reached. A stale intraday CME snapshot is labeled "Live".

Testing **without Node is proven to work** on this machine (section 5). Edge and Chrome are installed, Python Playwright 1.65.3 installs from pip and drives the installed Edge with no browser download, and a plain ES-module unit-test page runs in `msedge --headless --dump-dom` with no installs at all. The **Tailwind standalone CLI is also proven**: I downloaded v3.4.17 (sha256 verified), ran it with no Node, and it built 22.5 KB of CSS from `index.html` in 430 ms.

---

## 1. Prioritized issue list

Severity: **Blocker** = must fix before public release or the refactor baseline. **Major** = wrong behavior users will hit. **Minor** = polish or latent.
Line numbers refer to the current `index.html`.

### Blockers

| ID | Area | Lines | Issue | Repro (status) | Fix |
|---|---|---|---|---|---|
| B1 | Lesson engine / unlocks | 3379–3407, 1532–1538 | **A lesson or boss is "completed" whatever the accuracy.** Clearing the boss unlocks the next unit and awards `boss_slayer`. There is no pass threshold. | Seed u1_l1–u1_l4 as completed. Open the Unit 1 Boss and answer all 3 wrong (5→2 hearts). The modal says "Lesson Complete! +60 XP". `unlockedUnitIds=["unit_1","unit_2"]`, `bossClearedUnitIds=["unit_1"]`, badges `["first_lesson","boss_slayer"]`. **VERIFIED** | Add a `passThreshold` (e.g. 0.8 for boss, 0.6 for standard). Below it: no completion record, no unlock, no lesson XP, and show a "Try again" modal. Store `passed:boolean` per attempt. Unlock from `passed`, not from the existence of a record. |
| B2 | Keyboard handling | 3478–3492, 3333–3353, 1917–1929, 185 | **(a)** After you mouse-click a lesson node, focus stays on that node *behind* the overlay. Pressing Enter submits the answer (heart lost) *and* re-activates the node, which **restarts the lesson at Q1**. **(b)** Enter on a focused Continue button runs `continueExercise()` twice. That **skips an exercise**, and on the last exercise it **runs `finishLesson()` twice** (double XP, `attempts: 2`). **(c)** Any keypress while the completion modal is open throws `TypeError: Cannot read properties of undefined (reading 'type')`. | (a) Click the u1_l1 node, press `2` then Enter. Result: lesson back at "Question 1/3", stored hearts 4. (b) Answer Q1, focus Continue, press Enter. Result: jumps to "Question 3/3". Finishing via a focused Continue gives xp=130 (2×65), attempts=2. (c) TypeError ×2 in the console. **VERIFIED** | Guard `continueExercise()` with `if (!session.checked) return;` and make `finishLesson` idempotent (`session.finished` flag). In the global keydown handler, skip when `e.target` is a `BUTTON/INPUT/SELECT/A` (let native activation work), when `e.repeat` is set, or when a modal is open. Move focus into the overlay when it opens (`stage.focus()` or the first option), mark the background `inert` (`#app-main`, header), and restore focus on close. |
| B3 | Persistence / security | 280–295, 2868–2891, 2819–2831, 1878 | **Saved state is never validated.** Import only checks that `profile` and `progression` are truthy, and `loadState()` checks nothing. Results: **(a) stored XSS.** `profile.xp` is put into `innerHTML` on the Profile tab, and the payload persists in localStorage. **(b) Permanent brick.** `progression.unlockedUnitIds:null` makes `renderPathView` throw on boot (empty `#app-main`) on every reload. Reset lives on another tab and only works if the user finds it. **(c) Type corruption.** `xp:"100"` + lesson gives `"10065"`. **(d) Shared origin.** On GitHub Pages every project site of a user shares the origin `https://<user>.github.io`, so any other page there can write `ict_lingo_v1`. | (a) `localStorage.ict_lingo_v1 = {"profile":{"xp":"<img src=x onerror=\"window.__xss=1\">"},"progression":{}}`, reload, open Profile: `window.__xss===1`. (b) `{"profile":{},"progression":{"unlockedUnitIds":null}}`, reload: page error "Cannot read properties of null (reading 'includes')", main is empty. (c) `{"profile":{"xp":"100"},"progression":{}}`, complete u1_l1: stored xp `"10065"`. **VERIFIED** (d) is architectural (same-origin policy), not run. | Write a `validateAndMigrate(raw)` that builds a **fresh** state from DEFAULT_STATE. Copy only known keys, coerce numbers (`Number.isFinite`, clamp hearts 0..maxHearts, xp ≥0 integer), keep only arrays of known IDs (filter unit/lesson/badge IDs against the curriculum), and validate dates with `/^\d{4}-\d{2}-\d{2}$/`. Use it for **both** `loadState` and import. If validation fails at boot, fall back to defaults and keep the raw blob under a backup key. Render all state through an escaping template helper (see section 4). Also prefix the storage key with something specific (e.g. `ictlingo:v2:state`) and consider a custom domain to avoid the shared github.io origin. |
| B4 | Production / offline | 7, 12–32, 8, 11 | **The Tailwind Play CDN is required to render anything.** Tailwind's own console message: "cdn.tailwindcss.com should not be used in production…". It weighs **407,279 bytes** of JS (126,451 bytes compressed) and compiles CSS at runtime. With CDNs blocked the page is unstyled, `.hidden` does nothing, and the lesson overlay renders inline over the app (`display:block`). Confetti and fonts are also third-party. | Block `cdn.tailwindcss.com`, `cdn.jsdelivr.net` and `fonts.*` with Playwright routing. Screenshot: unstyled, `#lesson-overlay` computed display is `block`. **VERIFIED** Size measured with curl. **VERIFIED** | Prebuild CSS with the Tailwind **standalone CLI** (section 4.4). Self-host fonts (woff2) and `canvas-confetti` (`dist/confetti.module.mjs`, an ES module). Add a service worker that precaches the app shell (section 4.5). |
| B5 | Chart Detective live feed | 2128 | **`api.binance.com` returns HTTP 451 here** ("Service unavailable from a restricted location…"). That 451 response has no `Access-Control-Allow-Origin`, so the browser reports a CORS error. The "Fetch Live" feature **never works** on this machine. | curl gives `HTTP/1.1 451`. In Edge: "blocked by CORS policy… No 'Access-Control-Allow-Origin'". The app shows the fallback warning. **VERIFIED** `https://data-api.binance.vision/api/v3/klines?...` gives `200` with `Access-Control-Allow-Origin: *`. **VERIFIED** | Switch the base URL to `https://data-api.binance.vision` (public market data only) and keep `api.binance.com` as a secondary. Add an `AbortController` timeout, validate the response (`Array.isArray`, length ≥3, finite numbers), and show a non-crashing empty state. |

### Major

| ID | Area | Lines | Issue | Repro (status) | Fix |
|---|---|---|---|---|---|
| M1 | Hearts / XP | 3436–3448, 2932, 3360–3376, 170 | **The heart-refill drill cannot be failed and can be farmed.** It always uses the same 2 questions (both answer "a"), starts with 3 session hearts, so 2 wrong answers still finish. It grants +1 heart and +15 XP even when both answers are wrong, and it can be opened at 5/5 hearts (HUD button) for unlimited +15 XP. | Seed hearts=2, click the HUD hearts button, answer "b" twice. Modal: "Heart Restored!", hearts 3, xp 15. **VERIFIED** | Require ≥N correct answers (e.g. 2/2, retry until correct), draw questions from completed lessons (spaced review), disable it at full hearts (or no XP at full hearts), and add time-based regen if wanted. |
| M2 | Detective quiz | 2303–2328 | **Unlimited XP farming.** After a correct answer the options stay clickable, and each click gives +15 XP. | Detective → "Quiz Me" → find the correct option → click it 5 more times: XP 0 → 90. **VERIFIED** | Lock the challenge after the first answer and award XP once per (dataset, bar). Re-roll on "Next". Cap daily quiz XP. |
| M3 | MC grading | 3011–3028, curriculum | **Options are never shuffled, and 35 of 37 MC questions have the correct option in position "a"** (2 in "b"). Pressing `1` repeatedly passes almost everything. | Data check over `UNITS`: `mc_correct_pos_a: 35, mc_correct_pos_b: 2`. **VERIFIED** | Shuffle options per attempt (Fisher–Yates with a seeded RNG so a re-render does not reshuffle) and grade by option `id` (already the case). Add a content test that warns when one position is correct more than 40% of the time. |
| M4 | Persistence | 286–290, 2879–2881, 2904 | **Reset Progress does not reset.** `loadState`/import shallow-merge `{...DEFAULT_STATE.progression, ...parsed.progression}`. When the save lacks `completedLessons`/`unlockedUnitIds`/`bossClearedUnitIds`, state **shares DEFAULT_STATE's array/object references**. Later pushes mutate DEFAULT_STATE itself, so `structuredClone(DEFAULT_STATE)` on reset restores the progress. | Seed `{"profile":{},"progression":{}}`, complete u1_l1, Profile → Reset → confirm. Stored `completedLessons=["u1_l1"]` and "Lessons Done 1/24". **VERIFIED** | Never spread DEFAULT_STATE sub-objects. Build state with `structuredClone(DEFAULT_STATE)` and then assign validated fields (B3). `Object.freeze` the defaults deeply to catch regressions. |
| M5 | Streak (date logic) | 254–259, 1583–1596, 1598–1600 | **(a)** A new user starts at streak **1** with `lastActiveDate = today` before doing anything. If they first study the *next* day, the streak becomes **2**. **(b)** The streak is only re-evaluated when a lesson finishes, so the HUD shows a long-dead streak. **(c)** Only lessons count (not refill or quiz). That is a valid choice but undocumented. DST is handled correctly (`Math.round` on local-midnight diff). Travel or a clock moving backward makes `diffDays<0`, which keeps the streak and rewrites `lastActiveDate` to the earlier date. | (a) Seed `{streakDays:1,lastActiveDate:<yesterday>, completedLessons:{}}` (exactly what a fresh user saved yesterday), finish u1_l1 → streakDays 2. Fresh HUD shows 1. (b) Seed `{streakDays:12,lastActiveDate:"2026-10-01"}` → HUD shows 12. **VERIFIED** | Default `streakDays:0, lastActiveDate:null`. Add a pure `effectiveStreak(state, todayISO)` used for display (0 if gap > 1 day). Keep `updateStreakOnCompletion` as a pure function `nextStreak(last, today, streak)` and ignore negative diffs. Unit-test DST boundaries (2026-03-08, 2026-11-01 US) and year rollover. |
| M6 | Detective async | 2123–2149 | **Race condition.** `fetchLiveCryptoCandles` re-renders Detective into the shared `#app-main` in `finally`, even if the user has switched tabs. An empty kline array crashes the render (`selBar.t` of undefined) inside `finally`. | Click "Fetch Live", immediately click "Learn", respond 300 ms later. The nav shows Learn active but the main area shows Chart Detective. **VERIFIED** (empty-array crash *code-read*) | Keep a request token or AbortController, and re-render only if `currentTab==='detective'` and the token matches. Abort on tab change. Guard `bars.length===0`. |
| M7 | CSV import | 2393–2404, 2427, 2540, 2562–2570, 1988–2030, 2205 | **The parser and display break real-world files.** (a) Companion-script output (`yfinance` tz-aware index, e.g. `2026-12-07 09:30:00-05:00`) goes through `.slice(-8)`, so **every bar is labeled `00-05:00`**. Date-only rows give `26-12-07`. (b) Lab and Detective format prices with `toFixed(2)`, so EUR/USD becomes `1.08` everywhere. (c) The Lab defaults SL = close−10 and TP = close+20 (for FX: **SL −8.92**). Inputs use `step=0.25`. (d) Columns are positional with no header mapping (TradingView `time,open,high,low,close` uses unix seconds as the label). (e) No order check, so newest-first exports replay **backwards**. (f) No OHLC sanity check (h ≥ max(o,c) ≥ min(o,c) ≥ l, finite, >0). Real feeds do produce bad bars: Yahoo's ES=F daily bar for 2026-12-08 came back with open 7300.0 > high 7277.5 when I queried it today. (g) Quoted numbers like `"1,234.50"` break `split(',')`. | Imported a yfinance-format CSV → "Current Bar (00-05:00)". Imported an FX CSV → "O 1.08 · H 1.08 · L 1.08 · C 1.08", default SL `-8.92`, TP `21.08`. **VERIFIED** (d–g *code-read*) | Write a pure `parseOHLC(text)`: detect the header row and map columns by name (case-insensitive: date/datetime/time, open, high, low, close), parse ISO / unix-seconds / unix-ms into `Date`, sort ascending, drop invalid rows with a reported count, and infer price precision from the data (max decimals, capped at 5). Format prices with that precision everywhere. Size default SL/TP from ATR or recent range. Set `step` from the inferred tick. |
| M8 | Validation Lab scorecard | 2606–2644, 2601–2605, 2655–2658 | **Paper-trade math is not realistic.** (a) A limit entry far from price counts as **filled immediately**. (b) SL and TP in the same bar always count as SL (conservative, but undocumented). (c) Gap-through-stop always books exactly −1R (no slippage). (d) "Reset Replay" keeps `closedTrades`, so you can watch the future, reset, and log trades with hindsight. That defeats the "blind replay" claim. Trades from different CSVs mix. (e) A trade still open at the end of the data is never closed or counted. (f) The scorecard is not persisted. The formulas themselves (win rate = wins/total, expectancy = mean R) are correct. | Long entry 7200 / SL 7190 / TP 7325 while price ≈ 7321, Step → **+12.50R win, 1 trade**. Price never traded at 7200. **VERIFIED** | Model orders: market (fill at next open) vs limit (fill only when the bar's range crosses entry, after which SL/TP are checked from the *next* bar, or intrabar with a documented pessimistic rule). Fill gaps at the open. Tag trades with a dataset ID, and on reset either clear the trades or mark later trades as "seen data" and exclude them from stats. Mark open trades at end-of-data at the last close. Persist the journal in localStorage. |
| M9 | Data honesty | 2501–2523, 1962, 2366 | The "CME **Live** Reference" ESZ6/NQZ26 tiles are hard-coded. Yahoo `ES=F` for 2026-12-07 (queried today) shows O 7300.0 / H 7331.0 / L 7209.5 / C 7231.25. The tile's Open, High and prior close (7305.00 = Fri 12-04 close) match, but its Low 7,288.25 and "last" 7,319.00 do not match the final bar, so it is a **frozen intraday snapshot labeled Live**. NQ is the same: prior 26,937.75 and High 27,120.00 match, Low 26,621.50 vs final 26,373.5. The Detective default bars are labeled "ESZ6 Reference Session (Dec 6–7, 2026 Range)" but are hand-authored, and the default symbol dropdown says BTCUSDT. | Compared with the Yahoo chart API (`query1.finance.yahoo.com/v8/finance/chart/ES%3DF?range=10d&interval=1d`). **VERIFIED** for the values listed. | Remove "Live" wording from static data. Ship real snapshot datasets as CSV/JSON with provenance metadata (`source`, `symbol`, `retrievedAt`, `timezone`) and render that metadata. Label hand-authored candles "Illustrative". |
| M10 | Accessibility | 1701–1708, 2109–2116, 3196–3208, 185, 230, 235, 207 | Chart Spotter and Trade Setup **cannot be operated by keyboard or screen reader**: candles are `<g>` with no tabindex or role (**0 focusable elements**), and price is picked only by pointer Y. The lesson overlay and modals have no `role="dialog"`, `aria-modal` or focus trap, and Escape does nothing. The background stays focusable (this causes B2a). Toasts and answer feedback have **no `aria-live`**, so screen-reader users get no correct/incorrect feedback. The SVG charts have no text alternative. Emoji icons are read aloud. | `role`/`aria-live` attributes all `null`, focusable count 0. **VERIFIED** | Candles: `<g role="radio" tabindex>` inside `role="radiogroup"` with an `aria-label` like "Candle 4, 08:45, O 1.0830 H 1.0836 L 1.0811 C 1.0828", plus arrow-key navigation. Trade setup: add numeric inputs or ↑/↓ by tick next to the chart. Use the `<dialog>` element (native focus trap and Escape) or a focus-trap utility, and `inert` on the background. Add `aria-live="polite"` on the toast container and `role="status"` on the feedback box. Add `aria-hidden="true"` on decorative emoji. Add a `<title>`/`<desc>` per SVG. |
| M11 | Mobile layout | 139–179 | **The header overflows on phones.** At 390 px the document is **657 px wide**. The nav (5 tabs) and the HUD stats (streak, XP, hearts) are pushed off-screen. The sound toggle is hidden below `sm` anyway. | Playwright at 390×844 (mobile, touch): `scrollWidth 657`. Screenshot shows "Chart Detective" cut off and Profile and the stats off-screen. **VERIFIED** | Below `sm`, use a bottom tab bar (icons + labels, `fixed bottom-0`) or a horizontally scrollable nav. Collapse the HUD to compact pills. Add `overflow-x: clip` on `body` only as a safety net. |
| M12 | XSS hygiene (innerHTML everywhere) | 2191/2341, 2529/2657, 2114, 2205, 2223, 2461, 2540, 1669, 1821, 3033, 3025 | Every view is built as template strings into `innerHTML`. Untrusted strings currently inserted: **CSV `file.name`** (Detective `sourceLabel`, Lab `dataLabel`), **CSV date cells** (`b.t`; the accidental `.slice(-8)` cap makes a working payload hard, but that is luck, not design), the live-feed `err.message`, and saved state (B3). Windows forbids `<>` in filenames but macOS, Linux and Android allow them. Curriculum strings are trusted today but will move to JSON. | `file.name` path *code-read*. The saved-state path is **VERIFIED** (B3). | Add an `html` tagged-template helper that escapes every interpolation by default, with an explicit `raw()` for trusted markup. Use `textContent` for single values. Add a CSP (section 2). |
| M13 | Styling bug | 205 | `bg-[#131822]/98` is **not a valid Tailwind v3 class** (98 is not in the opacity scale), so **the lesson feedback footer has a transparent background**. Lesson content scrolls visibly under the feedback text. | `getComputedStyle(#lesson-footer).backgroundColor` = `rgba(0, 0, 0, 0)`. The standalone CLI build also emits no rule for it. **VERIFIED** | Use `bg-[#131822]/95` or `bg-[#131822]/[.98]`. |
| M14 | Detective "diagnosis" heuristics | 1980–2047, 2081 | The "Why did price react here?" panel presents heuristics as ICT facts. "BSL/SSL sweep" and "BOS/MSS" compare against the **highest high / lowest low of all prior bars in the window**, not confirmed swing points. The text still says "prior Swing High". FVG "TAP" ignores whether the gap was already mitigated and claims price "reacted" without checking. Only **bullish** OBs are detected, and that check uses the **next** bar (look-ahead, fine for hindsight but should be labeled). The X-Ray EQ line uses the whole window while the panel's Premium/Discount uses bars ≤ idx, so they can disagree on screen. | *code-read*. Example: import any steadily rising CSV and every bar gets "BULLISH BOS / MSS". | Reuse confirmed swings (`detectSwings`, confirmed one bar later) for structure. Track FVG mitigation state (untouched / partially filled / CE reached / fully filled / inverted). Add bearish OB. Label each finding with its rule and "uses future bar" where applicable. Unit-test each detector with hand-built fixtures. |

### Minor

| ID | Lines | Issue | Status | Fix |
|---|---|---|---|---|
| m1 | 1938 | Explore toast says "All **4** Units unlocked!", but there are 5. | code-read | Use `${UNITS.length}`. |
| m2 | 1698, 2104–2113, 2454–2460, 1940–1943 | The colorblind "hollow bear" option only affects lesson charts, not Detective or Lab. FVG BISI/SIBI boxes are green/red only. The toggle does not re-render. | code-read | One shared candle renderer that reads the setting. Add pattern/label redundancy (e.g. ▲/▼ glyphs, dashed vs solid). |
| m3 | 2757–2766 | Risk calculator: `parseFloat(x) \|\| 1` turns **0% risk into 1%** and SL 0 into 1 pt. Clamp minimums (0.05%, 0.25 pt) differ from the input `min` (0.1, 0.5). With 0 contracts there is no warning. Actual risk after flooring (`contracts × slPts × ptVal`) is not shown. The math itself is correct: fixed fractional, `DD10 = 1−(1−r)^10`, recovery = DD/(1−DD). Point values ES $50, MES $5, NQ $20, MNQ $2 are the standard CME multipliers. | code-read | Use `Number.isFinite` checks with explicit validation messages. Show "Actual risk $X (Y%)". Warn "Stop too wide for this account: 0 contracts". Move to `analysis/risk.js` with unit tests. |
| m4 | 3478–3481 | Keypresses after a lesson finishes throw TypeErrors (see B2c). | VERIFIED | Covered by the B2 fix. |
| m5 | 3087, 3098 | Sequence: slots are hard-coded `[0,1,2,3]`, so a 5-step sequence would be impossible to answer. Shuffle uses the biased `sort(()=>Math.random()-0.5)` and can show the already-correct order. Duplicate step strings would break `includes`. All current sequences are 3–4 unique steps (VERIFIED), so this is latent. | code-read | `Array.from({length:n})`, Fisher–Yates, re-shuffle if the result equals the answer, work with item indices instead of strings. |
| m6 | many | Contrast: `text-gray-500` (#6B7280) on #0B0E14 = **4.00:1**, on #131822 = **3.68:1**, on #1C2331 = **3.26:1**, used for 10–11 px text (locked lesson titles, "+20 XP"). White on `btn-danger` #EF4444 = **3.76:1**. WCAG AA needs 4.5:1 for normal text. `gray-400` on surfaces is 7.0–7.6:1 (OK). | computed (WCAG formula) | Use gray-400 for small text and a darker red (#DC2626 or #B91C1C) for danger buttons. |
| m7 | 105–127, 3358 | No `prefers-reduced-motion` support (pulsing halo, floating pill, confetti). | code-read | Add a `@media (prefers-reduced-motion: reduce)` block. canvas-confetti has a `disableForReducedMotion: true` option. |
| m8 | 1781–1782, 2793 | Mastery % and "Lessons Done" count every key in `completedLessons`, including unknown IDs from imports or removed lessons, so they can exceed 100%. | code-read | Count only IDs that exist in the curriculum. |
| m9 | 3235, 3258, 3385 | Replaying completed lessons gives full XP and increments `liquiditySpotted` / `fvgsSpotted` / `setupsCompleted` again (badge farming). Stats increment even if the lesson is abandoned. | code-read | Reduced XP on replay. Count stats per unique exercise ID (`Set` in state). |
| m10 | 1609–1614 | `formatPrice` picks decimals from the first candle's high only (<10 → 4 dp, <10000 → 2 dp). JPY pairs need 3 dp. Inputs need data-driven precision (see M7). | code-read | Precision from tick size or the data. |
| m11 | 2132–2139 | The last Binance kline is the **still-forming** candle. It is auto-selected and diagnosed as if complete. Times are browser-local, while the Vault uses "EST" (New York is EDT in summer). | code-read | Drop or mark the open candle. Display times in America/New_York via `Intl.DateTimeFormat` with `timeZone`, labeled "NY time". |
| m12 | 2857–2866 | `URL.revokeObjectURL` runs synchronously right after `a.click()`. Some browsers have been reported to cancel the download this way. **Not verified** in this audit. | not verified | Revoke in `setTimeout(…, 0)` or later. |
| m13 | 805, 1068/1082 | Content/grading consistency (hand off to the content audit): u2_b1 accepts **SL 20005**, which is *above* the 20,000 OB origin the prompt says to place the stop below. u4_l3_e2 asks for the candle that "delivers the MSS close below 5892 **and** completes the SIBI", but C3 makes the close (5886) while the target is C4. u1_l2_e2's "internal swing low" (index 2, low 1.2654) is not a 3-bar swing low (index 1's low 1.2639 is lower). | code-read | Fix the data. Add a fixture test that runs the app's own `detectSwings`/`detectFVGs` over each chart_spotter and checks the target agrees with the claimed concept. |
| m14 | — | `favicon.ico` 404 on every load (console error). | VERIFIED | Add icons (also needed for the PWA manifest). |
| m15 | 11 | Google Fonts sends visitor IPs to Google and is render-blocking. | code-read | Self-host woff2 with `font-display: swap`. |
| m16 | 2080–2098 | The Detective X-Ray draws every swing and FVG in the window with no "mitigated" state, which gets cluttered at 32–45 bars. | code-read | Show only unmitigated arrays, or let the user filter. |
| m17 | 2366, 2655 | The Lab replay has only 8 built-in bars (4 steps). | code-read | Ship real multi-session datasets (see M9). |

---

## 2. Security review

| Topic | Finding | Recommendation |
|---|---|---|
| innerHTML / XSS | All rendering is template strings into `innerHTML` (≈40 sites). Confirmed exploitable via saved state (**B3, VERIFIED**). Reachable via CSV filename / date cells (M12). Curriculum is trusted for now. | `html` tagged template with escape-by-default (`&<>"'`). Never put untrusted strings in attributes without escaping. Ban `innerHTML` with untrusted input in code review. Consider a lint-style test in Python that greps `innerHTML =` and requires use of the helper. |
| Save import validation | Only checks truthiness (2875). No schema version check, no type checks, no size limit. | `validateAndMigrate()` (B3). Reject files over e.g. 256 KB. Check `schemaVersion` and run migrations. Show a diff summary ("XP 0 → 1,240, 12 lessons") before applying. |
| Fetched data | Binance values go through `parseFloat`, so they are not an injection vector. The HTTPS endpoint is fine. The missing shape validation is a crash risk (M6). | Validate shape, use a timeout, respect rate limits. |
| SRI | **No `integrity` attributes.** `cdn.tailwindcss.com/3.4.17` sends **no CORS headers**, so SRI is **impossible** for it (SRI on cross-origin scripts requires a CORS fetch). jsDelivr's `canvas-confetti@1.9.3/dist/confetti.browser.min.js` is **auto-generated by jsDelivr** (not in the npm package; its header says *"Minified by jsDelivr using Terser v5.39.0 … Do NOT use SRI with dynamically generated files!"*). | **Self-host everything** (needed for offline anyway). If a CDN is kept: use the real package file `/dist/confetti.browser.js` with `integrity="sha256-4QOrAnhDOdVsk8o96+LFopk3LK/FIVFI1VKD3gRuhtE=" crossorigin="anonymous"` (hash from jsDelivr's package metadata API). |
| Tailwind Play CDN | Dev-only per Tailwind's own runtime warning. Runs a JIT compiler in the page and needs `'unsafe-eval'`-style freedom plus inline styles. | Replace with a prebuilt CSS file (section 4.4). |
| CSP | None. | After modularization (no inline scripts), add `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://data-api.binance.vision https://api.binance.com; base-uri 'none'; form-action 'none'; object-src 'none'">`. Note: GitHub Pages cannot set headers, so `frame-ancestors` is unavailable via meta. Inline `style="…"` attributes created via innerHTML (e.g. path-node `translateX`, progress widths) need `style-src 'unsafe-inline'` or must be set via CSSOM (`el.style.x = …`, which CSP allows). Prefer CSSOM. |
| External links | Guide links use `target="_blank" rel="noopener noreferrer"`. Good. Link status checked with curl today: 13×200, 1×302, 2×403 (cmegroup.com, takeprofittrader.com), 1×429 (fundingpips.com). The 403/429 responses are likely bot blocking, not dead links; I did not confirm in a browser. | Add a periodic link-check script (Python `urllib`) that reports but does not fail CI on 403/429. |
| Privacy | Google Fonts and jsDelivr receive visitor IPs. No analytics present. | Self-host. |

---

## 3. Performance, accessibility, mobile, offline

**Performance** (no runtime profiling done; observations and measured sizes):
- The biggest cost is the Play CDN: **407 KB JS (126 KB compressed)**, plus runtime CSS generation through a MutationObserver on every `innerHTML` change. The prebuilt CSS for the same markup is **22,538 B minified (4,877 B gzip)**. Measured.
- Every interaction re-renders a whole view with `innerHTML` and re-binds listeners. At this data size (≤60 bars, ≤6 candles per exercise) that is fine. Old nodes are discarded, so there is no listener leak. The modular version should use event delegation (one listener per view root) to simplify wiring.
- `Math.min(...array)` spreads are fine at ≤60 bars. Keep the CSV slice caps.
- Fonts: a render-blocking Google Fonts stylesheet. Self-host and preload the two woff2 weights actually used.

**Accessibility:** see M10, m6, m7, m2. Also: nav buttons need `aria-current="page"`. Locked lesson buttons should be real `disabled` buttons or `aria-disabled` with an explanation in `aria-describedby`. Lesson progress needs `role="progressbar"` with `aria-valuenow`. The "1–4" keyboard hint is not shown in the UI.

**Mobile:** M11 (header overflow, VERIFIED). Detective candle hit areas are ~28 CSS px wide at 32 bars inside a 657 px layout, and smaller at a true 390 px width. Text at 9–11 SVG units scales down to ≈5–6 px on phones because the 640–680-unit viewBox shrinks. Fixes: a mobile-specific viewBox (fewer bars, larger fonts), pinch/scroll for long series, and minimum 24×24 px targets (WCAG 2.2 SC 2.5.8). The lesson footer is `fixed` with `pb-36` on the stage. When the feedback text is long on small screens the footer grows past 144 px and covers content. Measure the footer height (ResizeObserver) and pad dynamically.

**Offline:** B4 (VERIFIED unusable offline). Live feed and CSV: CSV import works offline once the shell is cached, so a PWA makes the Lab and Detective fully usable offline with bundled datasets.

---

## 4. Maintainability: target modular architecture (no build step for JS)

### 4.1 Directory tree

```
ict-lingo-academy/
├─ index.html                     # thin shell: <link rel=stylesheet href=assets/css/app.css>, <script type=module src=src/main.js>
├─ manifest.webmanifest
├─ sw.js                          # service worker at root so its scope covers the whole app
├─ 404.html                       # GitHub Pages fallback → redirects to index.html#/...
├─ assets/
│  ├─ css/
│  │  ├─ input.css                # @tailwind base/components/utilities + custom (.btn-3d, keyframes)
│  │  └─ app.css                  # GENERATED by tailwind standalone CLI, committed
│  ├─ fonts/                      # inter-*.woff2, jetbrains-mono-*.woff2 (+ LICENSE files)
│  └─ icons/                      # favicon.ico, icon-192.png, icon-512.png, maskable-512.png
├─ vendor/
│  └─ canvas-confetti-1.9.3.mjs   # copied from npm dist/confetti.module.mjs (ISC) – pinned, hashed in tests
├─ content/                       # pure data, no presentation classes
│  ├─ curriculum.json             # units → lessons → exercises (schemaVersion field)
│  ├─ guides.json                 # LESSON_GUIDES
│  ├─ badges.json                 # id, icon, title, desc, rule {stat, gte}  (rules are data; evaluator is code)
│  └─ datasets/
│     ├─ index.json               # provenance: source, symbol, interval, tz, retrievedAt
│     └─ es_f_5m_2026-12-07.csv   # real Yahoo export (via fetch_yahoo_ict.py)
├─ src/
│  ├─ main.js                     # boot: load content, create store, mount router, register SW
│  ├─ core/
│  │  ├─ store.js                 # state container: get(), update(fn), subscribe(); persistence adapter
│  │  ├─ schema.js                # DEFAULT_STATE (deep-frozen), validateAndMigrate(raw) → state   [PURE]
│  │  ├─ dates.js                 # localISODate(d), dayDiff(a,b)                                  [PURE]
│  │  ├─ dom.js                   # html`` (auto-escape), raw(), mount(el, tpl), delegate(root, sel, evt, fn)
│  │  ├─ router.js                # hash routes: #/learn #/vault #/lab #/detective #/profile #/lesson/:id
│  │  ├─ audio.js                 # Web Audio tones
│  │  └─ content.js               # fetch + validate content JSON (cached by SW)
│  ├─ gamification/               # all PURE (state in → new values out)
│  │  ├─ xp.js                    # comboMultiplier, exerciseXp, lessonXp, replay rules
│  │  ├─ hearts.js                # loseHeart, refill rules, regen
│  │  ├─ streak.js                # nextStreak, effectiveStreak
│  │  ├─ badges.js                # evaluateBadges(state, badgeDefs) → newIds
│  │  └─ progression.js           # isLessonUnlocked, activeLessonId, applyLessonResult (pass threshold)
│  ├─ lesson/
│  │  ├─ engine.js                # PURE reducer: (session, action) → session  {START, SELECT, SUBMIT, CONTINUE, FINISH}
│  │  ├─ player.js                # overlay DOM, footer, focus mgmt, keyboard, dialog
│  │  └─ exercises/
│  │     ├─ registry.js           # { [type]: { render(ex, ui), grade(ex, answer) → {correct, why}, isAnswerable(ui) } }
│  │     ├─ multiple-choice.js    # includes seeded shuffle
│  │     ├─ chart-spotter.js
│  │     ├─ sequence.js
│  │     └─ trade-setup.js        # grade() is pure; render adds keyboard tick controls
│  ├─ charts/
│  │  ├─ scale.js                 # linear scale, nice ticks, price precision/format   [PURE]
│  │  └─ candles-svg.js           # ONE renderer for lessons/detective/lab (colorblind, a11y labels, overlays)
│  ├─ analysis/                   # all PURE, no DOM
│  │  ├─ csv.js                   # parseOHLC(text) → {bars, warnings, precision}
│  │  ├─ patterns.js              # detectFVGs (with mitigation state), detectSwings (confirmation index)
│  │  ├─ diagnose.js              # diagnoseBar(bars, idx, {allowFuture})
│  │  ├─ backtest.js              # simulateOrder(order, bars) → fills/exits; scorecard stats
│  │  └─ risk.js                  # positionSize, drawdownAfterLosses, recoveryGain
│  ├─ data/
│  │  └─ market-feed.js           # Binance klines (data-api.binance.vision first), AbortController, validation
│  └─ views/
│     ├─ path-view.js
│     ├─ vault-view.js            # + risk calculator UI (uses analysis/risk.js)
│     ├─ lab-view.js
│     ├─ detective-view.js
│     └─ profile-view.js          # import/export through schema.validateAndMigrate
├─ tests/
│  ├─ unit/
│  │  ├─ index.html               # browser test runner page (imports *.test.js)
│  │  ├─ harness.js               # ~60 lines: test(), eq(), deepEq(), results → DOM + window.__TEST_RESULTS__
│  │  ├─ streak.test.js  xp.test.js  progression.test.js  schema.test.js
│  │  ├─ csv.test.js  patterns.test.js  diagnose.test.js  backtest.test.js  risk.test.js
│  │  ├─ engine.test.js  grading.test.js
│  │  └─ content.test.js          # curriculum invariants (see 5.4)
│  ├─ e2e/
│  │  ├─ conftest.py              # starts http.server on a free port; Playwright browser fixture (channel="msedge")
│  │  ├─ test_smoke.py  test_lesson_flow.py  test_keyboard.py  test_persistence.py
│  │  ├─ test_lab.py  test_detective.py  test_offline.py  test_mobile.py
│  │  └─ fixtures/ (CSV samples: yfinance tz, TradingView unix, newest-first, FX 5dp, bad OHLC)
│  └─ run_unit.py                 # runs tests/unit/index.html in headless Edge and sets the exit code
├─ tools/
│  ├─ serve.sh                    # py -3.12 -m http.server 8000
│  ├─ build-css.sh                # tailwind standalone CLI
│  ├─ extract_content.py          # one-off: pulls UNITS/LESSON_GUIDES/BADGES out of legacy index.html via headless Edge → JSON
│  └─ fetch_yahoo_ict.py          # (keep a copy at root too until README is updated)
├─ requirements-dev.txt           # playwright==1.65.3, pytest (pinned)
└─ .github/workflows/pages.yml    # optional: test + deploy
```

**Module rules:** `analysis/`, `gamification/`, `core/schema.js`, `core/dates.js`, `charts/scale.js` and `lesson/engine.js` are **pure** (no `document`, `window`, `localStorage` or `Date.now()`; time is passed in). That makes them unit-testable in the browser runner and portable. Views only read from the store and dispatch actions. Exercise types plug into `registry.js`, so a new type means one file plus a registry entry plus a content schema update.

**Presentation out of data:** curriculum entries currently carry Tailwind classes (`bannerBg`, `badgeColor`). Replace them with `color: "emerald"` and map it in `path-view.js` (literal class strings in JS so the Tailwind scanner sees them).

### 4.2 Incremental migration plan (each step shippable and tested)

0. **Baseline characterization tests first.** Before touching code, add the Playwright E2E smoke suite against the current `index.html` (lesson flow, tab nav, import/export, lab step). Mark known bugs `xfail` so fixes flip them to pass. `git init`, tag `v0-legacy`.
1. **CSS without the CDN, still one file.** Build `assets/css/app.css` with the standalone CLI v3.4.17 (same engine version as the current Play CDN, so classes behave identically). Swap the `<script src=cdn.tailwindcss.com>` + `tailwind.config` block for a `<link>`, and move the `<style>` block into `input.css`. Self-host fonts and confetti. Visual check with Playwright screenshots before/after. Fix M13 here.
2. **Lift the script out.** Move the inline IIFE verbatim into `src/legacy/app.js` loaded as a classic `<script defer>`. Zero behavior change. Then switch it to `type="module"` (remove the IIFE wrapper; module scope is already private). From now on use the dev server (`file://` cannot load modules, VERIFIED in section 5).
3. **Extract pure logic with tests** (low risk, high value): `dates/streak`, `xp`, `risk`, `csv`, `patterns`, `backtest`, `schema.validateAndMigrate`. The legacy file imports them. Fix B3, M4, M5, M7, M8 and m3 here, with unit tests written first.
4. **Extract content to JSON.** Generate it mechanically (`tools/extract_content.py` evaluates the literals in headless Edge and `JSON.stringify`s them, the same technique used in this audit), so no hand-copy errors. Add `content.test.js` invariants. Load via `fetch()`. A JSON `import … with {type:'json'}` is an option, but browser support is less universal, so `fetch` is the safer choice (not separately verified here).
5. **Introduce `dom.js` (escaped `html```).** Convert views one at a time, simplest first: Vault → Profile → Path → Lab → Detective. Each conversion keeps the E2E tests green. Fix M12, M6, M14, M2 and M11 along the way.
6. **Lesson engine and exercise registry last** (most stateful). Fix B1, B2, M1, M3, M10 and m5.
7. **PWA:** manifest, icons, `sw.js` (section 4.5). Offline E2E test.
8. **Deploy:** GitHub Pages from `main` (root). Optional Actions workflow running unit + E2E before deploy.

**State migration:** read `ict_lingo_v1`, validate and migrate to `schemaVersion: 2`, and write to the new key. Keep the old key read-only for one release so a rollback to the legacy file still works.

### 4.3 Store sketch

```js
// core/store.js
export function createStore({ storage, key, validate, now }) {
  let state = validate(safeParse(storage.getItem(key)), now());   // always returns a fresh, valid object
  const subs = new Set();
  return {
    get: () => state,
    update(mutator) { const next = structuredClone(state); mutator(next); state = validate(next, now()); persist(); subs.forEach(f => f(state)); },
    subscribe: (f) => (subs.add(f), () => subs.delete(f)),
  };
  function persist() { try { storage.setItem(key, JSON.stringify(state)); } catch { /* quota / private mode */ } }
}
```

### 4.4 Replacing the Tailwind Play CDN without Node (VERIFIED)

- **Is it true that no Node is needed?** Yes. Tailwind publishes self-contained executables on its GitHub releases. Verified via the GitHub API today:
  - `v3.4.17` (published 2024-12-17) has `tailwindcss-windows-x64.exe` (40,023,844 bytes) and an arm64 build.
  - Latest is `v4.3.5` (published 2026-11-06), with `tailwindcss-windows-x64.exe` (111,161,344 bytes).
- **How to get it:** `curl -sSLo tools/bin/tailwindcss.exe https://github.com/tailwindlabs/tailwindcss/releases/download/v3.4.17/tailwindcss-windows-x64.exe`, then check against the release's `sha256sums.txt`. I verified `67f1c5e3f5a03406a7bf5badf5ada09b79f3ae78ec43450c15f7e983068da346`, which matches. Do **not** commit the 40 MB binary. Gitignore `tools/bin/` and download it in `tools/build-css.sh`.
- **Proof run (no Node present):** with a `tailwind.config.js` copying the current inline config (darkMode `class`, Inter/JetBrains fonts, `terminal` colors) and `content: ['index.html']`:
  `tailwindcss.exe -c tailwind.config.js -i input.css -o out.css --minify` printed "Done in 430ms" and produced **22,538 bytes**. Spot-checked rules are present: `.bg-\[\#131822\]`, `.bg-\[\#131822\]\/95`, `.from-emerald-600\/25`, `.lg\:col-span-8`, `.text-\[10px\]`. `bg-[#131822]/98` is absent (that is bug M13). It printed a harmless "browserslist caniuse-lite is outdated" notice.
- **Recommendation:** stay on **v3.4.17** for the migration (identical semantics to the current Play CDN 3.4.17). Consider v4 later; it uses a CSS-first config and some utilities were renamed, so treat it as a separate visual-regression-tested change.
- **Config after modularization:** `content: ['index.html', 'src/**/*.js', 'content/**/*.json']`. Classes built dynamically (e.g. `` `text-${color}-400` ``) must exist as full literal strings somewhere, or go in `safelist`.
- Build: `tools/build-css.sh` → `tools/bin/tailwindcss.exe -c tailwind.config.js -i assets/css/input.css -o assets/css/app.css --minify`. Use `--watch` during development. Commit `app.css` so GitHub Pages needs no build.

### 4.5 PWA / offline

- `manifest.webmanifest`: name, short_name, `start_url: "./"`, `scope: "./"`, `display: "standalone"`, theme/background `#0B0E14`, icons 192/512 plus maskable. Use **relative paths** because a GitHub Pages project site lives under `/<repo>/`.
- `sw.js`: versioned cache (`ictlingo-v<semver>`). **Precache** the shell: `index.html`, `assets/css/app.css`, fonts, `src/**/*.js` (list generated by a small Python script, `tools/gen_precache.py`, and written into `sw.js`), `content/*.json`, bundled datasets. Use cache-first for the shell, stale-while-revalidate for `content/`, and **network-only** for Binance (fall back to bundled datasets in the UI). Delete old caches on `activate`. Show an "Update available, reload" toast on `controllerchange`.
- Service workers require a secure context: `http://localhost`/`127.0.0.1` counts as secure, and GitHub Pages serves HTTPS.

---

## 5. Testing without Node (VERIFIED on this machine)

### 5.1 What exists

- **Microsoft Edge:** `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` (version folders 157.0.4341.60, 158.0.4370.45, 158.0.4370.61 present).
- **Google Chrome:** `C:\Program Files\Google\Chrome\Application\` (folder 158.0.8127.108).
- **Python** 3.12.10 with pip 25.0.1. **git** 2.47.1. **No** node, npm, deno or bun.
- **Python Playwright:** `py -3.12 -m pip download playwright --no-deps` fetched `playwright-1.65.3-py3-none-win_amd64.whl` (42.6 MB; it bundles its own driver, so no Node install is needed). I installed it into a **throwaway venv in %TEMP%** and ran it with `p.chromium.launch(channel="msedge", headless=True)`. That **drives the installed Edge with no `playwright install` browser download**. All the VERIFIED repros above were produced this way.

### 5.2 Native ES modules need a server (VERIFIED)

The same unit-test page using `<script type="module">` + `import './lib.js'`:
- via `file:///…/test.html` in headless Edge, the module never ran (`NOT RUN`).
- via `http://127.0.0.1:8766/test.html` (`py -3.12 -m http.server`), it printed `ALL PASS 3/3`.

Use `py -3.12 -m http.server 8000 --bind 127.0.0.1` from the repo root for all development and tests.

### 5.3 Recommended setup

**Tier 1: unit tests with zero installs (browser test page + headless Edge).**
- `tests/unit/index.html` imports `harness.js` and every `*.test.js`. The harness writes `ALL PASS n/n` or `FAILED k/n` plus details into `<pre id="out">` and sets `window.__TEST_RESULTS__`.
- Runner (proven command; note `--dump-dom` **always exits 0**, so the wrapper must parse the output):
  ```bash
  py -3.12 -m http.server 8000 --bind 127.0.0.1 &   # or a Python runner that starts/stops it
  "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu \
     --virtual-time-budget=5000 --user-data-dir="$TEMP/ictlingo-edge" \
     --dump-dom "http://127.0.0.1:8000/tests/unit/index.html" | grep -q "ALL PASS"
  ```
  `tests/run_unit.py` should do the same in Python (subprocess, start/stop the server on a free port, regex the dump, `sys.exit(1)` on failure, print failures).
- You can also just open the page in a normal browser during development.

**Tier 2: E2E smoke and regression (Python Playwright + installed Edge).**
- `py -3.12 -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt` (`playwright==1.65.3`, `pytest`). No browser download: use `channel="msedge"` (or `"chrome"`). On CI Linux use `playwright install chromium` or `channel="chrome"`.
- A `conftest.py` fixture starts `http.server` in a thread on a free port and yields the base URL. A page fixture uses a fresh context, so localStorage is isolated per test. Useful APIs (all used in this audit): `page.route()` (mock or delay Binance, block CDNs for offline tests), `page.clock.install()` (deterministic dates for streak tests), `set_input_files()` (CSV/save import), viewport/`is_mobile` (mobile layout), `getComputedStyle` checks.
- The probe scripts used for this audit (`%TEMP%\ictaudit\tests\probe.py`, `probe_enter.py`, `probe_reset.py`, `probe_data.py`) are a ready starting point for `tests/e2e/`.

### 5.4 What to test

**Unit (pure modules):**
- `streak`: same day, +1 day, gap, US DST days (2026-03-08, 2026-11-01), year rollover, negative diff, fresh user = 0.
- `xp`: combo thresholds 3/5/7 → 1.5/2/3, flawless bonus, replay reduction, numeric coercion.
- `progression`: unlock order, pass threshold, boss → next unit, explore mode, unknown IDs ignored.
- `schema.validateAndMigrate`: every repro from B3/M4 as a test (string xp, null arrays, HTML strings, missing sub-objects, huge objects, v1 → v2), plus a deep-freeze check that DEFAULT_STATE is never mutated.
- `csv`: yfinance tz format, date-only, TradingView unix seconds/ms, header in any column order, newest-first → sorted, quoted numbers, bad OHLC rows dropped with a warning, precision inference (ES 0.25, EURUSD 5 dp, JPY 3 dp).
- `patterns`: hand-built BISI/SIBI fixtures, equal highs/lows, swing confirmation index (no look-ahead: a swing at i must not appear when only bars ≤ i are given), mitigation transitions.
- `backtest`: limit not reached → no fill, gap through stop fills at open, SL+TP same bar rule, end-of-data mark-to-market, expectancy/win-rate math.
- `risk`: the u4_l4_e1 example (10k, 1%, 20 pip, $10/pip → 0.50 lots), futures floor, 0 contracts warning, DD10 at 1% = 9.56%, recovery.
- `grading`: MC by id after shuffle, sequence order, trade_setup direction/zones/minRR, chart_spotter index.

**Content invariants (`content.test.js`, or Python reading the JSON):** unique IDs; exactly one correct MC option; correct-position distribution; chart_spotter `target.index` within range; every candle satisfies h ≥ max(o,c) and l ≤ min(o,c); sequence steps unique, 2–6 long; every lesson has a guide and every guide has a lesson; trade_setup ranges consistent with the prompt (e.g. SL range entirely beyond the stated level) and the midpoint R:R ≥ minRR; no HTML in strings unless whitelisted; source URLs are https.

**E2E smoke:**
- Boot with no console errors on each tab.
- Full lesson pass (mouse) and full lesson pass (**keyboard only**: Tab/1–4/Enter, a regression test for B2).
- Fail a boss → no unlock (B1).
- Hearts → 0 → modal → refill requires correct answers (M1).
- Export → import round-trip; malicious save rejected with no XSS (B3).
- Reset really resets (M4).
- Detective: mocked feed and the tab-switch race (M6). Lab: CSV import fixtures, limit-order fill rules (M7/M8).
- Offline: CDNs/network blocked after the SW is installed, app still renders (B4).
- Mobile 390×844: `scrollWidth <= innerWidth` (M11).
- Lesson footer background not transparent (M13).
- Basic a11y assertions: `role=dialog`, `aria-live`, focusable candles (M10). An axe-core scan via a vendored `axe.min.js` injected with `page.add_script_tag` is an option (axe-core licensing and size not checked here).

---

## 6. Evidence log (commands and outputs, abbreviated)

- Edge E2E probes (Playwright 1.65.3, `channel="msedge"`) against `http://127.0.0.1:8765/index.html`, all VERIFIED:
  `footer_bg: "rgba(0, 0, 0, 0)"` · `enter_on_focused_continue → "QUESTION 3/3"` · `A after '2'+Enter: QUESTION 1/3, stored hearts 4` · `D: xp=130, attempts=2` · `boss_zero_pct: unlockedUnitIds ["unit_1","unit_2"], badges ["first_lesson","boss_slayer"]` · `refill_all_wrong: "Heart Restored!", hearts 3, xp 15` · `xp_string_concat: stored_xp "10065"` · `xss_via_saved_state_profile_tab: true` · `null_unlockedUnitIds: "Cannot read properties of null (reading 'includes')", main_len 0` · `streak_fresh_user: 2` · `stale_streak_hud: "12"` · `detective_quiz_repeat_xp: 0 → 90` · `fetch_tab_switch_race: learn active, main shows detective` · `csv_yfinance_time_label: "00-05:00"` · `csv_fx: "O 1.08 · H 1.08 …", default_sl "-8.92"` · `lab_unfilled_limit: expectancy 12.50R, 1 trade` · `mobile scrollWidth 657 @390` · `offline: overlay display block, unstyled` · `chart_spotter focusable elements: 0` · `aria roles: all null` · `after Reset Progress: completedLessons ["u1_l1"]`.
- `curl https://api.binance.com/api/v3/klines?...` → `HTTP/1.1 451` "Service unavailable from a restricted location…". `curl https://data-api.binance.vision/...` → `200`, `Access-Control-Allow-Origin: *`.
- `curl -I https://cdn.tailwindcss.com/3.4.17` → `200`, `Content-Type: text/javascript`, **no ACAO header**. Size 407,279 B (126,451 B compressed).
- jsDelivr `confetti.browser.min.js` header: "Minified by jsDelivr using Terser v5.39.0 … Do NOT use SRI with dynamically generated files!". Package file list (jsDelivr API) contains only `confetti.browser.js`, `confetti.module.mjs`, `src/confetti.js`, etc.
- Tailwind v3.4.17 standalone: sha256 matches `sha256sums.txt`. Build "Done in 430ms", `out.css` 22,538 B.
- Yahoo `ES=F` and `NQ=F` daily (range 10d) used for M9.
- Contrast ratios computed with the WCAG relative-luminance formula (m6).

## 7. Things I could not verify

- Whether native Enter-key activation on buttons behaves the same in Firefox and Safari (B2 was verified in Chromium-based Edge only; the code fix is browser-independent).
- Real-device mobile behavior (Playwright mobile emulation only).
- Whether the 403/429 guide links open in a real browser.
- Whether GitHub Actions `ubuntu-latest` images still ship Chrome preinstalled (I believe they do; check before relying on `channel="chrome"` in CI).
- Browser support details for JSON module imports (`with { type: 'json' }`), which is why `fetch()` is recommended.
- The download-cancel behavior in m12.

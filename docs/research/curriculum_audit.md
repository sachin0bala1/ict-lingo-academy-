# ICT Lingo: Curriculum and Technique Validity Audit (Phase 1)

- **Audit date:** 2026-12-08
- **Scope:** `index.html`: `UNITS` (lines 356–1337), `LESSON_GUIDES` (1339–1508), `BADGES` (1510–1517), the Vault view (2666–2790), plus the Chart Detective defaults and CSV parser where they affect curriculum correctness.
- **Files changed:** none except this report. `index.html`, `README.md` and `fetch_yahoo_ict.py` were not modified.

---

## 0. Method, evidence standards and limitations

**What was done**

1. I read every exercise, guide, badge and Vault string.
2. I checked all 11 hand-authored candle sets (9 `chart_spotter` + 2 `trade_setup`) with a script (`/tmp/tools/candles.py`, not committed). For each set it checks:
   - OHLC validity;
   - open-to-previous-close continuity;
   - every 3-candle FVG (BISI: `C1.high < C3.low`; SIBI: `C1.low > C3.high`), using the app's own rule from `detectLabPatterns`, line 2373;
   - every 3-bar swing high and low;
   - the `validRanges` of each trade setup.
3. I recomputed every number with Python 3.12: sizing, OTE prices, expectancy, drawdown, streak probabilities, confidence intervals, and the ES/NQ correlation from Yahoo daily data.
4. I fetched and read the sources: the app's own cited URLs, the most common ICT reference sites, Wikipedia's CME contract table, Crossref metadata for academic and SSRN papers, and the Yahoo chart API.

**Limitations (stated plainly)**

- **No web search.** The WebSearch tool failed with an API error, and DuckDuckGo HTML returned no results. I worked from known URLs, site sitemaps and the Crossref API.
- **No primary ICT material.** I did not access Michael J. Huddleston's own transcripts (YouTube mentorships). Every "ICT definition" below comes from *secondary* sites. Those sites **disagree with each other** on several windows and definitions, as documented below. Where I write "ICT teaches", read it as "secondary sources report that ICT teaches".
- **CME pages blocked.** cmegroup.com returned HTTP 403 to automated requests, for both the contract-spec pages and the rulebook PDFs. I verified point values through Wikipedia's E-mini table, which cites CME. Re-check against CME before release.
- **BLS page blocked.** bls.gov returned 403. The 08:30 ET release time is not re-verified here. The NYSE 09:30 ET opening auction *was* verified.
- **One URL failed.** `theinnercircletraders.com` (the source the app links to) is a **third-party site**. It states: *"This site is independent and is not affiliated with Michael Huddleston or the Inner Circle Trader."* The app labels it "The Inner Circle Traders", which can mislead users into thinking it is official.

**Sources used (all fetched 2026-12-08 unless noted)**

| Key | Source | Notes |
|---|---|---|
| S1 | https://innercircletrader.net/tutorials/ict-macro-time-based-strategy/ | Third-party. Lists the macro windows. |
| S2 | https://innercircletrader.net/tutorials/master-ict-kill-zones/ | Third-party. Lists killzones (differs from the app). |
| S3 | https://innercircletrader.net/tutorials/ict-silver-bullet-strategy/ | Third-party. Silver Bullet windows. |
| S4 | https://innercircletrader.net/tutorials/ict-optimal-trade-entry-ote-pattern/ | Third-party. OTE 0.62–0.79, 0.705. |
| S5 | https://chartinglens.com/blog/ict-optimal-trade-entry-ote (cited by the app) | OTE "0.62 and 0.79". |
| S6 | https://www.luxalgo.com/library/concept/optimal-trade-entry/ (cited by the app) | "0.62 and 0.79 … 0.705 midline". |
| S7 | https://backtrex.com/en/blog/ict-killzone-session-times-complete-schedule (cited by the app) | Killzones. Internally inconsistent (see §1). |
| S8 | https://www.theinnercircletraders.com/ict-macro-times/ (cited by the app) | Third-party. Lists different macro times from both S1 and the app. |
| S9 | https://innercircletrader.net/tutorials/ict-breaker-block-trading/ and https://innercircletrader.net/tutorials/ict-mitigation-block-explained/ | Breaker and mitigation definitions. Conflict with the app. |
| S10 | https://innercircletrader.net/tutorials/ict-judas-swing-complete-guide/ and https://innercircletrader.net/tutorials/ict-power-of-3/ | Judas swing and PO3 timing. |
| S11 | https://www.theinnercircletraders.com/ict-power-of-3/ | Third-party. Asian range given as "8 PM – 2 AM". |
| S12 | https://en.wikipedia.org/wiki/E-mini | Contract table: ES $50, MES $5, NQ $20, MNQ $2 per point; tick 0.25. Cites CME. |
| S13 | https://www.turtletrader.com/recovery/ (cited by the app) | "For every 10% drawdown, they reduced their trading unit by 20%." |
| S14 | https://journalplus.co/learn/guides/how-to-calculate-expectancy/ (cited by the app) | "There is no official benchmark, but a common rule of thumb treats 0.2R–0.8R…". Not attributed to Van Tharp. |
| S15 | Mahadzva (2026), *Smart Money or Costly Folklore? A Systematic Evaluation of ICT/Smart-Money-Concepts Trading Rules in G10 FX*, SSRN preprint, https://doi.org/10.2139/ssrn.7430998 | **Not peer-reviewed.** Abstract read via Crossref. |
| S16 | Chague, De-Losso & Giovannetti (2019), *Day Trading for a Living?*, SSRN, https://doi.org/10.2139/ssrn.3423101 | "97% of all individuals who persisted for more than 300 days lost money." |
| S17 | Barber, Lee, Liu & Odean (2014), *The cross-section of speculator skill: Evidence from day trading*, J. Financial Markets, https://doi.org/10.1016/j.finmar.2013.05.006 | Metadata only. Not read in full. |
| S18 | Admati & Pfleiderer (1988), *A Theory of Intraday Patterns*, RFS, https://doi.org/10.1093/rfs/1.1.3; Andersen & Bollerslev (1997), *Intraday periodicity and volatility persistence…*, JEF, https://doi.org/10.1016/s0927-5398(97)00004-2 | Established intraday seasonality literature. Metadata only. |
| S19 | https://www.nyse.com/markets/hours-calendars | "Opening Auction at 9:30 a.m. ET". |
| S20 | Yahoo Finance chart API (`query1.finance.yahoo.com/v8/finance/chart/…`) | ES=F/NQ=F daily, 2024-12-09 → 2026-12-08. The 5m request returned: *"The requested range must be within the last 60 days."* |
| S21 | https://sozai.app/transcript/understanding-fair-value-gaps-fvg-ict-concepts/ (cited by the app) | BISI/SIBI/CE/inversion. Transcript says CE close-through invalidates. |

---

## 1. Executive summary

- **Risk mathematics is mostly correct.** Fixed-fractional sizing, the ES/MES/NQ/MNQ point values, drawdown asymmetry, the 10-loss-streak drawdown (9.6% / 40.1%) and the expectancy arithmetic (+0.40R, +0.10R, +0.408R) all recompute correctly. The errors are in the *surrounding claims*:
  - a false "negative at 1.3R" statement (the result is still +0.065R);
  - a misattributed "Van Tharp pro range";
  - an overstated "30–50 trades is enough" claim (a 95% CI at n=50 still includes zero);
  - an overstated "will hit a 10-loss streak over a few hundred trades" (about 29% at n=300).
- **ICT timing content has one clear factual error and one systemic error.**
  - **Clear error, macros.** "Hourly macros XX:50–XX:10" is wrong: they are not hourly, two London macros start at :33/:03, and two PM macros last 30 minutes (S1). The app's own cited macro source (S8) lists yet another set.
  - **Systemic error, "EST".** Everything is labelled "EST", but ICT times are New York *local* time, which is EDT (UTC−4) from the second Sunday of March to the first Sunday of November. The app must teach "ET / New York time" and compute it with IANA `America/New_York`.
  - **Killzones are not wrong, but they are one variant.** The app presents a single variant as "verified". Secondary sources disagree: Asian 19:00–22:00 vs 20:00–00:00 vs 20:00–02:00; NY 07:00–10:00 vs 07:00–11:00.
- **Four chart exercises have defects.**
  - **`u4_l3_e2`:** the marked candle is not the one that delivers the MSS close.
  - **`u1_l2_e2`:** the "inducement swing low" is not a swing low.
  - **`u3_l2_e2`:** the "sweep" candle closes *below* the level, which by the app's own Unit 1 rule is a BOS, not a sweep.
  - **Both `trade_setup` bosses:** their `validRanges` accept stops on the wrong side of the stated structural level, and their explanations promise R:R values that some accepted entries cannot reach.
- **One answer-count mismatch.** `u4_b2` asks for "4 elements" and its answer lists 5.
- **Pedagogy overclaims edge throughout.** Examples: "AUTHENTIC", "Verified institutional definitions", "Trusted Risk Tool", "dramatically lower follow-through", "significantly higher institutional probability", and an invented "Time filters out 80% of false intraday FVGs".
  - ICT/SMC is not peer-reviewed. The only systematic evaluation located is S15, an SSRN *preprint* that is not peer-reviewed. It reports *no evidence that ICT/SMC concepts work as literally taught in G10 FX*, and finds that swept levels predicted **continuation**, not the textbook reversal. This app must not present ICT setups as having an edge.
- **Major beginner-to-pro gaps.** Missing topics: market and order basics, candles, futures contract mechanics, news and calendar, execution and replay, statistics and sample size, journaling review, psychology, and prop-firm rules. §5 proposes a 14-unit, roughly 84-lesson syllabus with about 600 items and 15 new exercise types.
- **Real candles.** §6 proposes an offline Python pipeline that snapshots real bars with provenance, detects events with the *same* rule spec the app uses, and auto-validates that every marked answer satisfies the rule *uniquely*. It flags the Yahoo licensing/redistribution question, the 60-day intraday limit, roll gaps, and a likely CSV time-parsing bug (line 2401).

---

## 2. Table of factual errors and defects

Severity:
- **E** = factual or answer error. Must fix.
- **I** = internal inconsistency or a broken exercise. Must fix.
- **O** = overclaim, or an unsourced or misattributed statement. Must reword.
- **M** = minor imprecision.

| # | Sev | Location (id + line) | Current text | Correction | Source |
|---|---|---|---|---|---|
| 1 | E | `u3_l3_e2` L929–936; guide `u3_l3` L1425; Vault L2693 | "20-minute algorithmic repricing windows spanning XX:50 to XX:10"; "Macros repeat every trading day"; option b's why: "Macros are 20-minute windows from XX:50 to XX:10" | ICT macros (NY local time) as commonly listed: 02:33–03:00, 04:03–04:30, 08:50–09:10, 09:50–10:10, 10:50–11:10, 11:50–12:10, 13:10–13:40, 15:15–15:45. They are not every hour; London macros start at :33/:03; the PM macros last 30 min. Secondary sources disagree (S8 lists 08:30, 09:30, 10:10, 11:00, 13:30, 15:00, 16:00), so present this as "commonly taught list", not fact. Ask about "which of these is a macro window", not a universal XX:50 rule. | S1, S8 |
| 2 | E (systemic) | Every "EST" label: `u3_l1_e1` L847–852, `u3_l1_e2` L858–860, `u3_l2_e1` L880, `u3_l3_e1` L919–921, `u3_b1` L950–954, `u3_b2` L966, `u4_l3_e2`/`u4_b1` symbols L1067/L1130, guides L1411–1436, L1467, Vault L2671–2693 | "New York EST", "10:00–11:00 EST", etc. | ICT windows are New York **local** time: EST (UTC−5) in winter, EDT (UTC−4) from the 2nd Sunday of March to the 1st Sunday of November. Label as "ET (New York)". Code must use `Intl.DateTimeFormat(..., {timeZone:'America/New_York'})`, never a fixed UTC−5. `u3_l1_e1` already says "(EST/EDT)"; make everything else match. | S7 ("EST in winter = UTC-5, EDT in summer = UTC-4"), S1 (DST note) |
| 3 | I | `u4_l3_e2` L1065–1084 (prompt L1068, target L1082) | "Tap the candle that delivers the Bearish MSS close below C1 Low (5892.00) and completes the SIBI." Target = C4 (index 3). | C3 (o 5896, c **5886**) is the first body close below 5892, so C3 delivers the MSS. C4 only completes the SIBI (C2.low 5895 > C4.high 5889). Split into two taps (MSS candle = C3; SIBI-completing candle = C4), or reword to "Tap the candle that completes the SIBI". The explanation itself says "C3 breaks below 5892". | Recomputed from the candle data |
| 4 | I | `u1_l2_e2` L437–455 (target L452) | "Tap the internal Swing Low acting as Inducement" = 07:30 candle (low 1.2654) | 07:30 is **not** a swing low: its low 1.2654 is above the 07:15 low (1.2639). The app's own 3-bar detector finds no swing low there. Also, the 08:00 sweep candle's low (1.2642) never reaches the drawn 1.2640 line (it only enters the 07:00 body). Re-author so the IDM bar's low is below both neighbours, and draw the OB as a zone (body 1.2640–1.2652), not a line. | Recomputed; app rule L2386 |
| 5 | I | `u3_l2_e2` L887–905 | "London Open Judas Swing candle that sweeps Asian SSL" = Lon 03:00 (l 1.2682, **c 1.2696**) | The candle closes **below** the 1.2700 Asian low. Under the app's own rule ("Sweep = Wick pierces the level, body closes back inside", L1356; u1_l3_e1), this is a bearish BOS, not a sweep. Either set the close ≥ 1.2700, or teach explicitly that a Judas swing may close beyond the level and is confirmed by the *later* reclaim (03:30 candle). Also, the labels "Asia 1, Asia 2, 03:00, 03:30, 08:30, 09:30" are not consecutive 15M bars, which misrepresents a 15M chart. Label it a "session summary", or use real consecutive bars. | App's own definition L1355–1356 |
| 6 | I | `u2_b1` L785–811 (prompt L789, validRanges L803–808, explanation L810) | Prompt: "Stop-Loss below the 20,000 Bullish OB origin … (min 1:2 R:R)"; `sl:[19985,20005]`; `entry:[20018,20045]`; `minRR:1.8`; explanation: "Entering around 20,030–20,040 … yields ~2.0R–2.5R" | (a) The SL range accepts 20,001–20,005, which is *above* the origin the prompt says to stop below. Use `sl:[19980,19999.75]`. (b) The entry range accepts 20,018 (below the BISI bottom of 20,020) and 20,045 (above the 0.618 OTE level of 20,038.2). (c) The prompt says min 1:2 but the code enforces 1.8. (d) Entry 20,040 with SL 19,995 and TP 20,100 gives 60/45 = **1.33R**, which fails the app's own check, so "20,030–20,040 yields 2.0–2.5R" is false. Only entries near 20,030 reach about 2R to a 20,100 target. (e) The real NQ tick is 0.25, but `tickSize: 5` is used as a UI step. Rename it `uiStep`. | Recomputed; S12 (NQ tick 0.25) |
| 7 | I | `u4_b1` L1127–1152 (validRanges L1145–1149, explanation L1152) | Prompt: "Stop-Loss above C2 sweep high (5904+)… Take Profit at/below 5875 SSL"; `sl:[5903,5912]`; `tp:[5864,5878]`; `minRR:1.3`; explanation: "SL at 5904.50–5905 … (or 5867 for 2R)" | (a) SL 5903 is *below* the 5904 sweep high and is accepted. Use `sl:[5904.25,5912]`. (b) TP 5876–5878 is above the "at/below 5875" target. (c) `tickSize:1` makes 5904.50 impossible to enter; ES ticks are 0.25 (S12). (d) 5875 "SSL" is not a visible low in this 5-candle set (lowest low is 5880). Show the swing low or retarget. (e) With entry 5892, SL 5905, TP 5875 the trade is **1.31R**, while the Vault checklist (L2715) demands "1:2+" and badge `precision_rr` (L1514) requires ≥1.5R. Passing the final boss does not earn the "2022 Executioner" badge. Harmonise the minimum R:R. (f) "Short in Premium SIBI" (guide L1468): in the boss chart the dealing range is 5904–5880, so equilibrium = 5892 = the SIBI CE. The entry sits *at* equilibrium, not in premium. | Recomputed; S12 |
| 8 | E | `u5_l2_e1` option a why, L1222 | "A 65% win rate with 0.8R avg win yields … +0.17R (or negative if losses slip to 1.3R)" | At 1.3R avg loss: 0.65×0.8 − 0.35×1.3 = **+0.065R** (still positive). Break-even avg loss = 0.52/0.35 = **1.486R**. Also, option b uses 1.2R for the same trader, so keep one figure. | Recomputed |
| 9 | O | `u5_b2` L1327; guide `u5_l2` L1481 | "Van Tharp pro range is 0.2R–0.8R"; "Professional benchmarks sit around +0.2R to +0.8R" | The app's own cited source says: "There is no official benchmark, but a common rule of thumb treats 0.2R–0.8R per trade as a solid edge". It does not attribute this to Van Tharp. Reword: "a common rule of thumb (not a standard)". | S14 |
| 10 | O/E | `u5_l2_e2` L1233, L1236; guide `u5_l2` L1483; `u5_b2` L1327 ("strong positive edge") | "making 30–50+ trade samples directly comparable"; "30–50+ trades is the minimum sample to evaluate expectancy reliably" | 30 trades is a common *minimum*, but it is not "reliable". For a 40%-win, +2.5R/−1R system, the per-trade SD is about 1.71R. The 95% CI for mean R is **[−0.21, +1.01] at n=30** and **[−0.08, +0.88] at n=50**; you need about **71** trades for the lower bound to clear zero. For `u5_b2` (22/50, +2.2R/−1R) the 95% CI is **[−0.03, +0.85]**: not yet distinguishable from zero. Teach confidence intervals instead of "strong edge". S14 itself says "treat anything under 100 as preliminary". | Recomputed; S14 |
| 11 | O | `u5_l3_e2` prompt L1262; guide `u5_l3` L1488 | "Even a profitable 45% win-rate strategy will hit a 10-loss streak over a few hundred trades" | With a loss rate of 0.55, P(at least one run of ≥10 losses) is 10% at 100 trades, 20% at 200, **29% at 300**, 43% at 500 and 68% at 1,000 (exact DP). Reword: "has roughly a 1-in-3 chance over 300 trades and better-than-even odds over 1,000". The drawdown numbers (9.6% → needs 10.6%; 40.1% → needs 67.0%) are correct. | Recomputed |
| 12 | O | Guide `u3_boss` L1433 | "Time filters out 80% of false intraday FVGs." | No source; this looks invented. Delete it, or replace it with a figure from the project's own backtest (and cite that backtest). | None found |
| 13 | I | `u4_b2` L1157–1159 | "What **4** elements must be logged…" Answer: "HTF Bias, Session/Killzone, PD Array used, R-multiple & annotated chart screenshots" | That is **5** elements. Change to "5", or to "Which entry best describes a complete journal record". Also reword the why "turns discretionary observations into repeatable statistical edge" to "lets you *measure* whether you have an edge". | Count |
| 14 | M | `u2_l4_e1` L758; `u2_l4` title L748; guide L1397–1398; Vault L2704; unit desc L619 | "0.618–0.786 (sweet spot 0.705)" | ICT's OTE is usually given as **0.62–0.79** with 0.705; the 0.618/0.786 figures are the generic Fibonacci levels. The app's own cited sources (S5, S6) say 0.62–0.79. The difference is 0.2–0.4% of the leg, so no answer changes, but match the cited source. | S4, S5, S6 |
| 15 | M | `u2_l4_e2` option c why, L771 | "a 5-pip stop above the origin is easily wicked" | SL 1.0845 is 5 pips below *entry* and 45 pips above the origin. Reword: "a 5-pip stop sits inside the retracement, far above the 1.0800 origin". | Recomputed |
| 16 | M | `u4_l4_e1` option c, L1102 | "0.10 mini lots ($20 risk)" | 0.10 *standard* lots (= 1 mini lot) at $1/pip × 20 = $20. "0.10 mini lots" would be 0.01 standard = $2. | Arithmetic |
| 17 | M | `u5_l1_e2` why, L1202 | "$400 / $240 = 1.66 contracts" | 1.67 (1.666…). The floor of 1 NQ / 16 MNQ ($384) is correct. | Arithmetic |
| 18 | O | `u5_b1` L1314–1316; guide `u5_boss` L1502–1503 | "Following the Turtle Trader / Institutional protocol … cut 1% risk to 0.5%–0.8%" | The documented Turtle rule is a 20% unit reduction per 10% drawdown, so a 15% DD gives 1% → **0.8%**. 0.5% is more aggressive than the Turtle rule. Remove "Institutional" (no source). | S13 |
| 19 | O/I | `u2_l3_e2` L738–741; `u1_b2` option c L592; guide `u2_l3` L1390–1391; Vault L2703 | "Breaker sweeps liquidity first… a Mitigation Block fails without sweeping liquidity"; "Breakers carry significantly higher institutional probability" | Secondary sources define mitigation blocks inconsistently. S9 defines a Mitigation Block as an *old OB retested for continuation*, while the app (and other sources) use the "failure swing without a sweep" definition. Say which definition the app uses and that others exist. "Significantly higher probability" is an untested claim: move it to the backtest list (§4). | S9 |
| 20 | O | `u3_l1_e2` why, L860 | "Price without Time (an active Killzone or Macro) has dramatically lower follow-through." | Untested claim. Intraday volume and volatility seasonality are well established (S18), but setup follow-through by time of day is not. Reword: "ICT teaches that…; our backtest result: …". | S18; S15 |
| 21 | M (variant) | `u3_l1_e1` L847–852; guide `u3_l1` L1411–1412; Vault L2678–2682 | Asian 20:00–00:00, NY AM 07:00–11:00, NY Lunch 12:00–13:30, NY PM 13:30–16:00; London Close only in the guide, not in the Vault | Secondary sources disagree: S2 gives Asian 19:00–22:00, NY 07:00–10:00 (also 07:00–09:00 on the same page), London Close 10:00–12:00; S7 gives Asia 20:00–00:00, NY AM 07:00–11:00, NY PM 13:30–16:00 with no lunch or London Close; S11 gives Asian 20:00–02:00. Present one canonical set *labelled as the app's convention*, with a "variants exist" note. Make the Vault and guides list the same windows. | S2, S7, S11 |
| 22 | M | `u4_l3_e1` L1057; guide `u4_l3` L1453; Vault L2712 | "HTF Buy-Side Liquidity (BSL) Sweep during a Killzone" | Secondary descriptions of the 2022 model describe a *session/intraday* liquidity sweep taken in line with a higher-timeframe daily bias, not necessarily an HTF level. Reword: "Sweep of session/short-term liquidity (aligned with HTF bias)". | Secondary (innercircletrader.net, "complete-ict-trading-strategy-2022") |
| 23 | O | L354 comment; Vault subtitle L2671; Vault L2724; unit 5 title | "AUTHENTIC ICT & SMC"; "Verified institutional definitions"; "Trusted Risk Tool"; "Institutional Risk Desk" | No verification exists: definitions vary between sources and none is primary. Use "Reference (ICT conventions as commonly taught)". The calculator ignores commissions and slippage and shows "0 contracts" silently when one contract exceeds the risk budget. Add both warnings before calling it "trusted". | §0 |
| 24 | O | Guide sources `u1_l2` L1352, `u1_l3` L1359 | Medium "Top 30 Smart Money Trading Strategies for 2026" | Low-quality listicle, not a definitional source. Replace it, or label it secondary. Also label every theinnercircletraders.com link "third-party site (not affiliated with ICT)". | S8 disclaimer |
| 25 | I | Chart Detective default data, L1962–1963 | `sourceLabel: 'ESZ6 Reference Session (Dec 6–7, 2026 Range)'`, `symbol: 'BTCUSDT'` | The bars are hand-authored, the symbol says BTCUSDT, and Dec 6, 2026 is a **Sunday**. ES 08:00–10:15 bars cannot exist on that date (Globex reopens Sunday evening). Yahoo shows ES=F traded 7,209.5–7,331 on 2026-12-07, so the levels are plausible, but provenance is unverified. Label as "illustrative (not real data)", or replace with a real snapshot that carries metadata. | S20; calendar |
| 26 | I | `u2_l1_e2` vs `u2_b1` | Same scenario, but C5 low = 20,028 in one and 20,030 in the other | Use one dataset per scenario (single source of truth). | Data |
| 27 | M | `u2_l1_e2` L643 | Gap described as "between C2 High and C4 Low" created by "C3" | Correct, but the definition taught one exercise earlier is "C1 High / C3 Low". Relabel the candles locally (C1/C2/C3 = the three bars) or explain the windowing. Otherwise it confuses beginners. | Pedagogy |
| 28 | I (code) | CSV parser L2401 | `t: parts[0].slice(-8)` | Likely bug: a timezone-aware timestamp written by pandas, e.g. `2026-12-08 09:30:00-05:00`, gives `"00-05:00"`, not `"09:30:00"`. Not executed in this audit because yfinance is not installed; verify in Phase 2. The fetcher (`fetch_yahoo_ict.py`) also drops Volume. | Code reading; S20 shows ES=F exchange tz = America/New_York |

**Verified correct (no change needed):**
- EUR/USD sizing: $100 / (20 × $10) = 0.50 lots.
- ES: $500 / (5 × $50) = 2 contracts; 20 MES = $500.
- NQ/MNQ: 1 NQ ($240), 16 MNQ ($384).
- Point values: ES $50, MES $5, NQ $20, MNQ $2; ticks 0.25 = $12.50 / $1.25 / $5 / $0.50 (S12).
- Expectancy: Trader B +0.40R; Trader A +0.10R (at 1.2R); u5_b2 +0.408R.
- Drawdown asymmetry 20 → 25%, 40 → 66.7%, 50 → 100%; 10-loss streak 9.6% / 40.1% with recoveries 10.6% / 67.0%; the calculator formula (L2765–2766) is correct.
- OTE price math: 0.705 → 1.08295; 0.786 → 1.08214; option b is 29.5% retracement.
- BISI/SIBI naming and bounds; CE = midpoint 20,040; NWOG description.
- Silver Bullet windows 03:00–04:00, 10:00–11:00, 14:00–15:00 NY local (S3, S7).
- London Open killzone 02:00–05:00 NY (S2, S7).
- PO3 OLHC/OHLC anatomy; Judas swing as a false early-session move (S10).
- SMT bullish/bearish logic, including the inverse EUR/USD–DXY case.
- ES/NQ correlation premise: Pearson correlation of daily log returns was **0.953** over 503 common days (2024-12-09 → 2026-12-08, Yahoo ES=F/NQ=F continuous contracts).
- NYSE open 09:30 ET (S19).

---

## 3. Exercise-by-exercise verdicts (all 53)

Legend: ✔ = correct as taught; C = correct *as an ICT convention* (not a fact about markets); # = see the error table in §2.

| Exercise | Type | Verdict | Notes |
|---|---|---|---|
| u1_l1_e1 | MC | C | Liquidity = resting stops/orders at highs and lows. "Algorithms seek" is ICT narrative and unfalsifiable as stated. |
| u1_l1_e2 | CS | ✔ | EQL 1.0820 (08:00 and 08:30 lows). 08:45 wicks to 1.0811 and closes 1.0828. Unique correct candle. |
| u1_l1_e3 | MC | C ✔ | BSL above highs. |
| u1_l2_e1 | MC | C | Inducement is SMC (post-ICT) vocabulary. Label it "SMC term". |
| u1_l2_e2 | CS | #4 | Target bar is not a swing low. |
| u1_l2_e3 | SEQ | C | Narrative ordering; fine as convention. |
| u1_l3_e1 | MC | C | Body-close BOS rule is an SMC convention; educators differ (S21 transcript: "I'm pretty flexible with [a close outside]"). |
| u1_l3_e2 | CS | ✔ (minor) | 09:50 close 20,064 > 20,053. After 09:35's wick the operative swing high is 20,053, not 20,050 (09:30 is the first bar, with no left side), but the answer still holds. |
| u1_l4_e1 | MC | C | "Displacement proves institutional sponsorship" is an overclaim; say "ICT treats displacement as…". |
| u1_l4_e2 | CS | ✔ | C5 closes 1.0868 > C2's swing high 1.0850 and creates a BISI of 1.0848–1.0862. |
| u1_l4_e3 | SEQ | C | |
| u1_b1 | CS | ✔ | 02:30 bar: low 5874 < 5880, close 5883. The level comes from the first bar (no left side); acceptable. |
| u1_b2 | MC | C ✔ | Option c's why depends on the mitigation definition (#19). |
| u1_b3 | MC | C | "Protected higher low" invalidation is convention. |
| u2_l1_e1 | MC | ✔ | |
| u2_l1_e2 | CS | ✔ #27 #26 | BISI 20,020–20,060 created by C3. CE 20,040; C5 closes 20,042 (wick to 20,028). |
| u2_l1_e3 | MC | ✔ / C | CE math correct. "Invalidated on close through CE" is convention (S21). |
| u2_l2_e1 | MC | C ✔ | |
| u2_l2_e2 | CS | ✔ | SIBI 1.0840–1.0850 really exists (09:00 low 1.0850 > 09:10 high 1.0840). 09:15 closes 1.0856; 09:20 retests at 1.0844. |
| u2_l3_e1 | MC | C ✔ | |
| u2_l3_e2 | MC | #19 | Definition conflict; "higher probability" untested. |
| u2_l4_e1 | MC | C #14 | |
| u2_l4_e2 | MC | ✔ #15 | Math correct. |
| u2_b1 | TS | #6 | |
| u2_b2 | MC | C/O | Omits the real trade-off: deeper limit entries get filled less often. Add that. |
| u3_l1_e1 | MC | #2 #21 | |
| u3_l1_e2 | MC | #20 #21 | The lunch window is 12:00–13:30 here; other sources use 12:00–13:00. |
| u3_l2_e1 | SEQ | C #21 | Asian range as "accumulation" is a common framing (S11). S10 instead anchors PO3 to the midnight NY open. Mention both. |
| u3_l2_e2 | CS | #5 | |
| u3_l3_e1 | MC | ✔ #2 | Times correct; label as ET. |
| u3_l3_e2 | MC | **#1 (wrong answer)** | |
| u3_b1 | MC | C ✔ | |
| u3_b2 | MC | C ✔ #2 | |
| u4_l1_e1 | MC | C ✔ | |
| u4_l1_e2 | MC | C | |
| u4_l2_e1 | MC | C ✔ | "Prefer the stronger NQ" is a stylistic choice; label it as such. |
| u4_l2_e2 | MC | ✔ | Both inverse-SMT descriptions are logically consistent. |
| u4_l3_e1 | SEQ | C #22 | |
| u4_l3_e2 | CS | **#3 (wrong target)** | |
| u4_l4_e1 | MC | ✔ #16 | |
| u4_l4_e2 | MC | ✔ (standard) | |
| u4_b1 | TS | #7 | |
| u4_b2 | MC | #13 | |
| u5_l1_e1 | MC | ✔ | |
| u5_l1_e2 | MC | ✔ #17 | |
| u5_l2_e1 | MC | ✔ answer, #8 why | |
| u5_l2_e2 | MC | #10 | |
| u5_l3_e1 | MC | ✔ | |
| u5_l3_e2 | MC | ✔ math, #11 premise | |
| u5_l4_e1 | MC | ✔ | Correlation verified (0.953). "~2%" is a fair approximation of combined exposure. |
| u5_l4_e2 | SEQ | C (rule-of-thumb) | A −2R daily stop is a discipline rule, not math. Label it. |
| u5_b1 | MC | #18 | |
| u5_b2 | MC | ✔ math, #9 #10 | |

Count: 53 exercises (37 MC, 9 chart_spotter, 5 sequence, 2 trade_setup) across **24 lessons (19 standard + 5 boss)**. The brief said 20 + 5, but there are 19 standard lessons; Unit 3 has three.

**BADGES (L1510–1517):** the logic is fine except `precision_rr`, named "2022 Executioner". It requires ≥1.5R, but the 2022-model boss (u4_b1) accepts 1.3R (#7), and it can be earned on the u2_b1 OTE setup, which is not a 2022 model. Rename it ("Setup Builder") or align the thresholds. Consider also adding process badges (journal streak, respected daily stop in the sim) rather than XP-only badges.

**Vault calculator (L2757–2789):** the formulas are correct. Gaps:
- no commissions or slippage;
- no warning when `contracts = 0`;
- no rounding of stops to the 0.25 tick;
- no FX-lot or stock-share mode;
- drawdown only for a fixed 10-loss streak.

---

## 4. Classification of every technique: convention vs testable claim vs established maths

**Overall statement for the app (use it in onboarding and the Vault):**
ICT/SMC is a body of retail trading education spread mainly through YouTube and social media. It is **not peer-reviewed**, and its definitions vary between educators. The only systematic evaluation located in this audit, an SSRN *preprint* (S15) that is not peer-reviewed, reports "no evidence that ICT/SMC concepts work as literally taught" in G10 FX. It also found that swept levels predicted continuation rather than reversal. Separately, a study of every Brazilian futures day trader who started in 2013–2015 found that "97% of all individuals who persisted for more than 300 days lost money" (S16). The app teaches ICT as a **vocabulary and a way to describe charts**, and must not claim it confers edge. Claims about edge are shown only with the project's own backtest results, including costs and confidence intervals.

### (a) ICT/SMC teaching conventions (definitions; not true or false about markets)

BSL/SSL, EQH/EQL, PDH/PDL as named levels · inducement (SMC) · BOS vs sweep (body-close rule) · MSS/CHoCH · displacement · FVG/BISI/SIBI · CE / mean threshold · IFVG · order block (last opposing candle) · breaker / mitigation / rejection blocks (definitions conflict between sources) · premium/discount/equilibrium · OTE 0.62–0.79 / 0.705 · killzones, Silver Bullet windows and macro windows (lists vary) · PO3/AMD and OLHC/OHLC anatomy · Judas swing · IRL↔ERL and draw on liquidity · SMT divergence · the 2022 model checklist · NWOG/NDOG · "algorithm/IPDA" narratives (unfalsifiable as stated).

**Pedagogy rule:** phrase these as "In ICT terminology, X is defined as…". Grade the definition, not a claim about outcomes.

### (b) Empirically testable claims (backtest must cover these, with costs, out-of-sample data and CIs)

| ID | Claim as implied by the app | Suggested test (ES/NQ 1–5m, plus EURUSD; NY-local timestamps) |
|---|---|---|
| T1 | Sweeps of EQH/EQL / PDH/PDL / Asian high-low tend to **reverse** | P(reversal of X points before continuation of X points) after a wick-sweep vs. after a body close, vs. unconditional base rate. S15 found continuation in FX. |
| T2 | Body-close BOS → continuation; wick-only → sweep/reversal | Conditional forward returns over N bars by break type. |
| T3 | FVGs get revisited; CE "holds"; a close through CE invalidates | Fill rate by time-to-fill; P(hold at CE) vs. a random midpoint control; outcome after a close through CE. |
| T4 | IFVG retests hold | Hold rate vs. a matched random-zone control. |
| T5 | OBs react; **breakers beat mitigation blocks** (u2_l3_e2) | Reaction rate per definition. Report both mitigation definitions. |
| T6 | OTE 0.62–0.79 retracements give better reversals than other bands | Compare forward R for entries in 0.38–0.5, 0.5–0.62, 0.62–0.79 and 0.79–1.0. |
| T7 | Killzones concentrate range/volume | Expected to replicate intraday seasonality (S18). Report as *volatility*, not edge. |
| T8 | Setups **inside** killzones/macros outperform those outside; NY lunch is "low probability" (u3_l1_e2) | Same mechanical setup, stratified by time bucket. |
| T9 | Macro windows show abnormal movement | Absolute return / range in each listed macro window vs. adjacent 20–30-min controls. |
| T10 | Silver Bullet: liquidity sweep + FVG within the window → reaches the next liquidity | Win rate / expectancy vs. the same rule in random 60-min windows. |
| T11 | PO3/Judas: on up days the low forms early (00:00–05:00 NY) | Distribution of the time-of-low on up days vs. down days. |
| T12 | SMT (ES vs NQ) at swing extremes predicts reversal | Conditional forward returns when one index makes a new extreme and the other does not. |
| T13 | IRL→ERL: after a PDL sweep + LTF MSS, price reaches the PDH | Same-day P(hit PDH) vs. unconditional. |
| T14 | The full 2022 model has positive expectancy | Mechanical encoding plus commissions/slippage; walk-forward; bootstrap CI. |
| T15 | Inducement is swept before the true POI | Hard to define mechanically; mark "not testable without a precise rule" unless one is specified. |
| T16 | "Time filters out 80% of false FVGs" (guide L1433) | Delete, or replace with the T8/T3 results. |

### (c) Standard, well-established risk mathematics and market facts

Fixed-fractional sizing; contract point/tick values (S12); expectancy E = p·W − (1−p)·L (algebraically the mean R-multiple; the attribution of the R-multiple framing to Van Tharp is common but not verified against his book here); drawdown recovery g = d/(1−d); compounding loss streaks 1 − (1−r)^n; streak probabilities (exact DP / Markov chain); sampling error of the mean (CI = mean ± 1.96·sd/√n); correlation and portfolio risk; risk of ruin; Turtle drawdown de-risking (documented heuristic, S13); session open times (NYSE 09:30 ET, S19); DST rules.

**Correct DST framing for the time lesson:**
- US DST runs from the 2nd Sunday of March to the 1st Sunday of November (S1/S7).
- UK/EU DST runs from the last Sunday of March to the last Sunday of October. This is general knowledge, not re-fetched in this audit.
- During the mismatch weeks (late March, and late October to early November) London's 08:00 open lands at **04:00 New York time** instead of 03:00. NY-anchored ICT windows do not move, but the real London open does.
- Tokyo has no DST.
- CME equity futures hours are set in Chicago time, which shifts in step with New York.

---

## 5. Gap analysis and proposed beginner-to-pro syllabus

### 5.1 What is missing today

| Area | Present? | Gap |
|---|---|---|
| Honest base rates and risk disclosure | No | Nothing tells users that most day traders lose (S16, S17). |
| Market basics: instruments, exchanges, bid/ask/spread, order book, liquidity, leverage | No | Users meet "liquidity" (an ICT term) before the market-microstructure meaning. |
| Order types: market, limit, stop, stop-limit, bracket/OCO, partial fills, slippage | No | `trade_setup` assumes limit fills. |
| Sessions, hours, time zones, DST | Partly (wrong label) | See #2. |
| Candlestick reading and timeframes | No | Assumes users can read OHLC. |
| Futures mechanics: contract months (H/M/U/Z), roll, Globex hours and daily break, margin (initial/maintenance/day-trade), settlement, fees | Only point values | Verify all specifics with CME before authoring (CME was blocked in this audit). |
| Instrument-specific sizing: stocks (shares), FX lots, futures, micros | Partly | No stock sizing; no tick rounding. |
| News and economic calendar: release times, FOMC, CPI/NFP, spread widening, holiday/half-day sessions | No | Big real-world risk. |
| Execution: platform drill, bracket orders, management, partials, breakeven rules, scaling | Minimal | |
| Bar-replay and decision drills | Validation Lab only | Not integrated into lessons. |
| Statistics: sample size, CIs, overfitting, look-ahead/hindsight bias, survivorship | No | Essential to avoid overclaiming. |
| Journaling and **review of losing trades** | One MC item | Needs process-scoring practice. |
| Psychology: tilt, revenge, FOMO, outcome bias | No | |
| Prop-firm evaluations: daily loss, trailing drawdown (EOD vs intraday), consistency rules, news restrictions, contract caps, fee economics | No | Rules vary by firm. Teach them generically and do not quote a firm's numbers without a dated citation. |
| Regulation and tax basics | No | Jurisdiction-specific. Give a pointer only, not advice. (The US pattern-day-trader rule applies to margin *equity* accounts, not futures; FINRA was reviewing this rule recently, so verify its current status before teaching it.) |

### 5.2 Proposed syllabus (14 units, about 84 lessons)

**Sizing target.** About 70 standard lessons + 14 unit checkpoints = **84 lessons**, at roughly 7 items each, gives **~600 graded items**:
- about 350 hand-authored items (concepts, maths, scenarios);
- about 250 template-generated chart items built from the real-data episode bank (§6), which can grow without new authoring.

**Realistic Phase 2 MVP:** Units 0–7 (about 46 lessons, ~320 items). Units 8–13 follow in later phases.

Each lesson shows an **Evidence badge**: `Convention`, `Testable: untested`, `Tested: <result + CI + date>`, or `Established`.

| # | Unit (level) | Lessons (about 5–6 each + checkpoint) | Main exercise types |
|---|---|---|---|
| 0 | Orientation & Honest Odds (Beginner) | What day trading is; base rates (S16); what this app can and cannot teach; evidence badges; risk-only-what-you-can-lose | MC, true/false, confidence-rated MC |
| 1 | Market Basics (Beginner) | Instruments; exchanges and brokers; bid/ask/spread and the order book; liquidity (microstructure meaning); leverage and margin; order types | match-pairs, order_ticket, MC |
| 2 | Time, Sessions & DST (Beginner) | Global sessions; NY time as the reference; DST mismatch weeks; exchange hours and daily breaks; holidays and half-days | timezone_converter, timeline-drag, MC |
| 3 | Reading Candles & Charts (Beginner) | OHLC anatomy; timeframes and aggregation; wicks vs bodies; gaps; volume; multi-timeframe; bad-data spotting | candle_builder, chart_spotter (real), match-pairs |
| 4 | Futures Mechanics (Beginner→Int) | ES/MES/NQ/MNQ specs; ticks and points; contract months and roll; margin types; fees/commissions/slippage; continuous-contract artefacts | numeric_input, match-pairs, spot_the_mistake |
| 5 | Risk Foundations (All levels; moved earlier) | R and stop placement; sizing for FX, stocks and futures; R:R vs win rate; expectancy; streaks and drawdowns; risk of ruin; correlation; daily loss limits | numeric_input, streak_simulator, slider sizing |
| 6 | Structure & Liquidity, ICT vocabulary (Int) | Current U1, fixed. Plus: "what the evidence says about sweeps" (S15) | chart_spotter (real), draw_zone, replay_decision |
| 7 | PD Arrays (Int) | Current U2, fixed. Breaker/mitigation definition variants | draw_zone, numeric_input (CE/OTE), chart_spotter |
| 8 | Time-Based ICT Models (Adv) | Killzones (labelled variants), macros (fixed), Silver Bullet, PO3/Judas, each with backtest result cards | timeline-drag, replay_decision, multi-select checklist |
| 9 | ICT Composite Models (Adv) | IRL/ERL, SMT, 2022 model, model checklists, invalidation | multi-select checklist, trade_setup (fixed), replay_decision |
| 10 | News & Economic Calendar (Int) | Release schedule; FOMC/CPI/NFP behaviour; spread and slippage; no-trade windows; calendar triage | calendar_triage, MC, scenario |
| 11 | Execution & Replay (Adv) | Pre-market plan; bracket orders; management, partials and trailing; slippage drills; 10-session replay gauntlet | replay_decision, order_ticket, price_line |
| 12 | Statistics, Journaling & Review (Pro) | Sample size and CIs; overfitting and look-ahead; backtest vs forward test; journal fields; **reviewing losing trades**; process vs outcome grading | spot_the_mistake, numeric_input (CI), journal_review |
| 13 | Psychology, Prop Firms & the Business (Pro) | Tilt/FOMO/revenge; routines; prop rule types (daily loss, trailing DD EOD vs intraday, consistency, news bans); fee/pass economics; scams and red flags; tax/regulation pointer | prop_rule_check, scenario MC, confidence-rated MC |

### 5.3 New exercise types (Duolingo-style, all feasible in vanilla JS without accounts)

1. **match_pairs:** tap term ↔ definition (timed bonus).
2. **numeric_input:** sizing, CE, OTE price, R:R, expectancy, with tolerance, unit hints and worked solution.
3. **true_false_lightning:** 60-second streak round.
4. **fill_blank (cloze):** formulas and definitions.
5. **draw_zone:** drag a rectangle over the FVG/OB. Graded by IoU (≥0.6) against the detector's zone.
6. **price_line:** drag SL/TP/entry lines. Generalises `trade_setup`, with tick snapping.
7. **candle_builder:** drag O/H/L/C handles to build "a bearish sweep of 5880 that closes back inside". Validated by the rule engine.
8. **replay_decision:** bars reveal one by one; choose Long / Short / Wait at each step. Scored on *process rules* (were the conditions present?) separately from outcome, to teach outcome bias.
9. **timezone_converter:** NY time ↔ user local time on DST-edge dates.
10. **order_ticket:** pick an order type and bracket for a scenario. Graded on fill and risk logic.
11. **spot_the_mistake:** a journal entry or trade plan with one planted error.
12. **multi_select_checklist:** "Which 2022-model conditions are present on this real chart?"
13. **calendar_triage:** given today's calendar, mark the no-trade windows.
14. **streak_simulator:** Monte Carlo playground (choose win% / R / risk%, see the drawdown distribution). Unlocks a badge when the user finds a risk level that keeps the 95th-percentile drawdown under 20%.
15. **prop_rule_check:** an equity curve plus rule set; did it breach, and when?
16. **confidence_rating:** answer plus confidence slider, scored with a Brier score, to train calibration.
17. **daily_chart_puzzle:** a deterministic "chart of the day" from the episode bank (same for every user by date, Wordle-style), building streaks.

**Engagement mechanics to keep or add:**
- XP, hearts, streaks (existing);
- spaced-repetition review queue for missed items (Leitner boxes in localStorage);
- unit test-out checkpoints;
- "legendary" re-runs on fresh real charts;
- process badges (journal 7 days; respected the daily stop 5 times in the sim) rather than P&L badges.

---

## 6. Replacing hand-authored candles with real historical data

### 6.1 Principles

1. **Provenance on every chart.** Each episode JSON stores:
   - `source` (vendor, endpoint), `symbol` (and whether it is a continuous or specific contract), `interval`;
   - the UTC epoch per bar, the display timezone `America/New_York`, the retrieval timestamp;
   - a licence note and a SHA-256 of the raw file.

   Never label illustrative data as real (#25).
2. **One rule spec, two implementations, shared fixtures.** Write the definitions (swing = 3-bar fractal or N-bar, FVG strict inequality, sweep = wick beyond + close back inside, BOS = body close beyond, MSS, OB, CE, IFVG) once in `curriculum/rules.md` + `rules.json`. Implement them in Python (offline generator and backtest) and in JS (in-app checking). Both must pass the same golden fixtures. That way the app, the backtest and the exercises cannot drift apart, as the hand-authored sets did (#3–#7).
3. **Auto-validation of answers (CI test).** For every chart item, a test asserts:
   - the marked answer satisfies the rule;
   - **no other candle in the visible window also satisfies it** (uniqueness), or else the item becomes multi-answer;
   - every overlay level matches the data (e.g. "SSL 5875" must equal a visible swing low);
   - `trade_setup` ranges keep the SL beyond the structural level, and the stated minimum R:R is achievable across the whole accepted entry range.

   These tests would have caught every error in §2 rows 3–7.
4. **Event mining, then human curation.** The Python generator scans the archive for events (sweeps, FVGs, IFVGs, MSS, PO3 days, Silver-Bullet-window FVGs) and cuts episodes (e.g. 30–60 bars of context plus the answer bar). It scores clarity (gap size in ticks, displacement body/ATR) and queues the top candidates for human review before inclusion.
5. **Hindsight control.** Show only bars up to the decision point for prediction-style items (replay). Reveal the outcome afterwards, and include *failed* examples (sweeps that continued, FVGs that broke) at roughly their real base rates, so learners do not absorb a survivorship-biased picture. This matters because S15 reports that the textbook reversal reading failed out of sample.
6. **Optional anonymisation.** A "blind mode" hides symbol and date and rebases prices (keeping tick structure) so learners cannot recall the outcome. Real dates remain available in the reveal.

### 6.2 Data sourcing constraints (verified or flagged)

- **Yahoo intraday limits.** A 5m request outside the last 60 days returns *"The requested range must be within the last 60 days"* (verified, S20). Commonly cited limits for 1m (~7 days per request / ~30 days back) and 1h (~730 days) were **not verified** here.
  - Implication: run a **scheduled snapshot job** (manual `py -3.12` run or GitHub Action) to accumulate an archive, and commit curated *episodes*, not raw dumps.
- **Licensing/redistribution.** Yahoo Finance data is generally offered for personal use. Publishing raw Yahoo bars in a public GitHub Pages repo may breach its terms. **I did not verify the current terms. A human must check them before publishing.** Options:
  - ship only small derived episodes and verify that this is permitted;
  - use a source whose licence explicitly allows redistribution (e.g. some exchange or crypto public datasets; check each licence);
  - license data from a paid vendor with redistribution rights.
- **Continuous futures artefacts.** ES=F/NQ=F are front-month continuous series with roll jumps. Exclude roll days, or splice and back-adjust, so detectors do not "find" fake gaps. The daily Globex maintenance break and weekend gaps must not be treated as 3-candle FVGs. NWOG/NDOG are separate concepts.
- **Time handling.** Yahoo reports `exchangeTimezoneName = America/New_York` for ES=F (verified). Store UTC epochs and render NY-local times with `Intl`. Add test fixtures on the DST switch dates (2nd Sunday of March, 1st Sunday of November) and the UK mismatch weeks.
- **Data quality checks.**
  - OHLC sanity (H ≥ max(O,C), L ≤ min(O,C));
  - flag missing bars and zero-range bars;
  - flag outliers beyond k·ATR;
  - note the vendor's bar-timestamp convention (start vs end of bar).
- **Fix the existing pipeline.**
  - Keep Volume in `fetch_yahoo_ict.py`.
  - Write ISO-8601 UTC timestamps.
  - Fix the `slice(-8)` time parser (#28).

### 6.3 Suggested data layout (for the modular build)

```
data/
  episodes/es_2026-11-14_ny-am_sweep_001.json   # bars + provenance + detected events
  manifest.json                                  # index, licence notes, hashes
curriculum/
  rules.json                                     # single rule spec (thresholds, definitions)
  units/*.json                                   # items reference episode ids + event ids
tools/
  snapshot.py   detect.py   build_items.py   validate_items.py  (py -3.12)
tests/
  fixtures/*.json  (shared Python/JS golden cases, incl. every §2 bug as a regression)
```

An item references `{"episode":"es_2026-11-14_ny-am_sweep_001","event":"sweep#2"}`; the answer index is **derived** at build time, never typed by hand.

---

## 7. Priority fix list for Phase 2

1. Fix the wrong answers and targets: #1 (macros), #3 (u4_l3_e2), #13 (u4_b2 count).
2. Fix the broken chart and setup items: #4, #5, #6, #7. Better still, regenerate them from real episodes with automated validation (§6).
3. Make all times NY-local with correct EST/EDT handling (#2), and use one consistent killzone table labelled as a convention (#21).
4. Remove or reword overclaims (#9–#12, #18–#20, #23, #24). Add the honesty unit (Unit 0) and evidence badges.
5. Correct the minor items (#14–#17, #22, #25–#28).
6. Wire tests T1–T16 into the backtest workstream. Show results in-app with CIs and costs, including null and negative results.

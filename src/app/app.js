// ICT Lingo legacy app.
// P2-07: the IIFE below started as the main <script> element of index.html at tag v0-legacy,
// lifted verbatim and loaded with <script type="module">.
// P2-08: UNITS / LESSON_GUIDES / BADGES come from content/legacy/*.json. Since P3-01 they are
// fetched by src/main.js through core/content.js and passed to mountLegacyApp() (the former
// IIFE body), before the first render. main.js sets <html data-app-boot>.
// Phase 2 fixes (behaviour changes only for logged bugs, docs/audit/code_audit.md):
//   P2-10 saved state goes through core/schema.js validateAndMigrate (key ictlingo:v2:state,
//         read-only migration from ict_lingo_v1, save-file size limit, Reset really resets)
//         - CA-B3, CA-M4
//   P2-11 every view renders through core/dom.js html`` (escape by default) and setHtml();
//         no style attributes in markup, so the CSP in index.html can forbid them - CA-M12
//   P2-12 pass thresholds (config.js) via gamification/progression.js - CA-B1
//   P2-13 keyboard and lesson-engine guards, focus moves into the overlay/modal, the
//         background is inert while they are open - CA-B2
//   P2-14 seeded MC shuffle, refill drill needs all answers right and pays nothing at full
//         hearts, Detective quiz locks after one answer, streak 0/null + effectiveStreak
//         - CA-M1, CA-M2, CA-M3, CA-M5
//   P2-15 market feed via data/market-feed.js (binance.vision first, timeout, validation,
//         request token, forming candle dropped, times in ET (New York)) - CA-B5, CA-M6, CA-m11
//   P2-16 no "Live" wording on frozen data; hand-made charts say so - CA-M9, CU-25
// Integration (P2-16/P2-18/P2-19 content wiring): user-facing honesty copy comes from
//   content/legacy/notices.json (first-run notice, Vault banner, calculator warning, footer,
//   illustrative-chart label), every clock window from content/windows.json, the minimum
//   R:R from content/legacy/policy.json. No window or notice text is hard-coded here.
import { create as createConfetti } from '../../vendor/canvas-confetti-1.9.3.mjs';
import { html, raw, safeUrl, setHtml } from '../core/dom.js';
import { localISODate } from '../core/dates.js';
import { buildCurriculumIndex, createDefaultState, validateAndMigrate } from '../core/schema.js';
import { checkSaveFileSize, parseImportedSave } from '../core/persistence.js';
import { createPersistentStore } from '../core/store.js';
import { NY_TIME_LABEL, formatNyTime } from '../core/nytime.js';
import { DETECTIVE_QUIZ_XP, FEEDBACK_URL, HONESTY_NOTICE, MARKET_FEED, MAX_SAVE_BYTES, REFILL_DRILL } from '../config.js';
import { activeLessonId, applyLessonResult, correctNeededToPass, isLessonUnlocked as lessonUnlockedFor } from '../gamification/progression.js';
import { effectiveStreak } from '../gamification/streak.js';
import { comboMultiplier, exerciseXp } from '../gamification/xp.js';
import { applyRefillResult, loseHeart } from '../gamification/hearts.js';
import { QUIZ_OPTIONS, answerQuizQuestion, createQuizLedger, gradeConceptAnswer, quizKey } from '../gamification/quiz.js';
import { createRequestGate, fetchKlines } from '../data/market-feed.js';
import { hashSeed, mulberry32, shuffle } from '../core/rng.js';
import { attachCandleKeyboard, chartProvenanceNote, formatPrice, renderCandlestickSVG } from '../ui/chart.js';
import * as engine from '../lesson/engine.js';
import { parseOHLC } from '../analysis/csv.js';
import { atEnd, createReplay, datasetIdFor, placeOrder, reset as replayReset, step as replayStep, summarize } from '../analysis/backtest.js';
import { detectFVGs, detectSwings } from '../analysis/patterns.js';
import { positionSize, streakDrawdown } from '../analysis/risk.js';
import { cloudConfig, isCloudConfigured } from '../auth-config.js';
import { createAuthClient } from '../data/auth.js';
import { loadCloudSave, saveCloudSave } from '../data/cloud-save.js';
import { createCloudSync } from './cloud-sync.js';
import { PRIVACY_NOTICE } from '../privacy.js';

// P3-01: src/main.js loads the content (core/content.js), builds the shell (ui/shell.js) and
// the router (core/router.js), then calls mountLegacyApp(). The views below render into the
// shell's #app-main; navigation, HUD, the <dialog> modal and toasts are the shell's.
// showRoute() is the single entry point for every route change (nav click, deep link, back
// button), and afterFirstRender() shows the footer, the first-run notice and boot warnings.
export function mountLegacyApp({ content: LEGACY_CONTENT, shell, navigate, leaveLessonRoute }) {

    // =========================================================================
    // 1. CURRICULUM DATA (content/legacy/*.json, extracted by tools/extract_content.py)
    // =========================================================================
    const UNITS = LEGACY_CONTENT.units;

    const LESSON_GUIDES = LEGACY_CONTENT.guides;

    // Honesty / labelling copy (content/legacy/notices.json), time windows
    // (content/windows.json), policy values (content/legacy/policy.json), and the source
    // registry (content/sources.json) for titles and peer-review status.
    const NOTICES = LEGACY_CONTENT.notices.notices;
    const WINDOWS = LEGACY_CONTENT.windows;
    const POLICY = LEGACY_CONTENT.policy;
    const SOURCES_BY_ID = new Map(LEGACY_CONTENT.sources.sources.map(s => [s.id, s]));
    const ILLUSTRATIVE_LABEL = NOTICES.illustrative_chart_label.text;
    const TIME_LABEL = WINDOWS.time_basis.display_label;   // "ET (New York)"

    // Badge conditions are code, so they stay here (copied verbatim from the legacy
    // BADGES literal); badges.json holds the id/icon/title/desc of each badge.
    const BADGE_CHECKS = {
      first_lesson: (s) => Object.keys(s.progression.completedLessons).length >= 1,
      liquidity_hunter: (s) => s.stats.liquiditySpotted >= 3,
      fvg_sniper: (s) => s.stats.fvgsSpotted >= 2,
      precision_rr: (s) => s.stats.setupsCompleted >= 1 && s.stats.bestSetupRR >= 2,   // = content/legacy/policy.json risk.min_rr (CU #6c, #7e); literal, tests/content parse it
      boss_slayer: (s) => s.progression.bossClearedUnitIds.length >= 1,
      xp_250: (s) => s.profile.xp >= 250,
    };
    const BADGES = LEGACY_CONTENT.badges.map(b => ({ ...b, check: BADGE_CHECKS[b.id] }));

    // Known unit / lesson / badge ids: saved state is filtered against them (CA-B3).
    const CURRICULUM_INDEX = buildCurriculumIndex(UNITS, LEGACY_CONTENT.badges);

    // =========================================================================
    // 2. PERSISTENCE & AUDIO ENGINE
    // =========================================================================
    function getTodayISO() {
      return localISODate(new Date());
    }

    const MEMORY_STORAGE = { data: new Map(), getItem(k) { return this.data.has(k) ? this.data.get(k) : null; }, setItem(k, v) { this.data.set(k, String(v)); } };
    const STORAGE = (() => {
      try { return window.localStorage || MEMORY_STORAGE; } catch (e) { return MEMORY_STORAGE; }
    })();

    // A loaded or imported save keeps only the badges whose condition holds on the
    // validated state (QA Fixes Gate, P2-10): a hand-edited badge list grants nothing.
    // Returns true when a badge was dropped.
    function dropUnearnedBadges(s) {
      const before = s.badges.length;
      s.badges = s.badges.filter(id => Boolean(BADGE_CHECKS[id] && BADGE_CHECKS[id](s)));
      return s.badges.length !== before;
    }

    // One store for the app state (P3-01, core/store.js). These views still keep a local
    // `state` reference and mutate it; saveState() hands it to the store, which persists it
    // and notifies subscribers (the HUD).
    const { store: STORE, boot: BOOT_LOAD } = createPersistentStore({ storage: STORAGE, index: CURRICULUM_INDEX });
    let state = STORE.get();
    const BOOT_DROPPED_BADGES = dropUnearnedBadges(state);

    function saveState() {
      STORE.set(state);
    }
    STORE.subscribe(() => updateHud());

    // First run after the v1 -> v2 migration (or after recovering from an unreadable save):
    // write the validated state under the v2 key. The v1 key is left untouched.
    if (BOOT_LOAD.source === 'v1' || BOOT_LOAD.recovered || BOOT_DROPPED_BADGES) saveState();

    // =========================================================================
    // 2A. ACCOUNT + CLOUD SAVE (PLAN D10)
    // =========================================================================
    // The app is local-first: this sync runs only when the build is configured (src/auth-config.js)
    // and the learner signs in. Every failure keeps the local save and is shown in the UI.
    const CLOUD_CFG = cloudConfig();
    const cloudAuth = createAuthClient({ url: CLOUD_CFG.url, key: CLOUD_CFG.key, storage: STORAGE });
    const cloud = createCloudSync({
      configured: isCloudConfigured(CLOUD_CFG),
      auth: cloudAuth,
      loadSave: (session) => loadCloudSave({ url: CLOUD_CFG.url, key: CLOUD_CFG.key, session }),
      writeSave: (session, next) => saveCloudSave({ url: CLOUD_CFG.url, key: CLOUD_CFG.key, session, state: next }),
      getState: () => state,
      applyState: (next) => {
        state = next;
        saveState();
      },
      validateState: (next) => validateAndMigrate(next, CURRICULUM_INDEX),
      onChange: () => {
        if (currentTab === 'badges') renderProfileView(document.getElementById('app-main'));
      },
    });
    // Any local progress change is pushed to the account (debounced in the controller).
    STORE.subscribe(() => cloud.schedulePush());

    // A password-recovery link arrives as #access_token=...&type=recovery (implicit flow).
    // Consume it before the router starts so the token never stays in the URL or becomes a
    // route, then show the "set a new password" dialog after the first render.
    const BOOT_RECOVERY = cloudAuth.consumeRecoveryHash();
    if (BOOT_RECOVERY && BOOT_RECOVERY.session) {
      try {
        history.replaceState(null, '', `${location.pathname}${location.search}#/profile`);
      } catch {
        // Older browsers: the token remains in the URL until the next navigation.
      }
    }

    // Web Audio API synth for tactile Duolingo-like chimes
    let audioCtx = null;
    function playTone(type) {
      if (!state.profile.soundEnabled) return;
      try {
        if (!audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          audioCtx = new AC();
        }
        if (audioCtx.state === 'suspended') audioCtx.resume();
        const now = audioCtx.currentTime;

        const playNote = (freq, start, dur, wave = 'sine', gainVal = 0.12) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = wave;
          osc.frequency.setValueAtTime(freq, now + start);
          gain.gain.setValueAtTime(0.001, now + start);
          gain.gain.exponentialRampToValueAtTime(gainVal, now + start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now + start);
          osc.stop(now + start + dur + 0.02);
        };

        if (type === 'correct') {
          playNote(523.25, 0, 0.12, 'triangle', 0.14);
          playNote(659.25, 0.08, 0.18, 'triangle', 0.14);
        } else if (type === 'wrong') {
          playNote(220, 0, 0.14, 'sawtooth', 0.08);
          playNote(174.61, 0.11, 0.22, 'sawtooth', 0.08);
        } else if (type === 'complete') {
          playNote(523.25, 0, 0.12, 'triangle', 0.14);
          playNote(659.25, 0.09, 0.12, 'triangle', 0.14);
          playNote(783.99, 0.18, 0.14, 'triangle', 0.14);
          playNote(1046.5, 0.27, 0.30, 'triangle', 0.16);
        } else if (type === 'tap') {
          playNote(440, 0, 0.04, 'sine', 0.05);
        }
      } catch (e) {
        // Ignore audio errors
      }
    }

    // canvas-confetti without its blob: Web Worker, so the CSP can keep worker-src 'self'.
    let confettiCannon = null;
    function fireConfetti() {
      try {
        if (!confettiCannon) confettiCannon = createConfetti(null, { resize: true, useWorker: false, disableForReducedMotion: true });
        // CA-m7: no confetti for people who ask the system for reduced motion.
        confettiCannon({ particleCount: 70, spread: 65, origin: { y: 0.65 }, disableForReducedMotion: true });
      } catch (e) {
        // Decoration only
      }
    }

    // =========================================================================
    // 3. HELPER FUNCTIONS & STATE ACTIONS
    // =========================================================================
    function getAllLessonsFlat() {
      const list = [];
      for (const u of UNITS) {
        for (const l of u.lessons) {
          list.push({ unit: u, lesson: l });
        }
      }
      return list;
    }

    function isLessonUnlocked(unit, lessonIndex) {
      return lessonUnlockedFor(state, unit, lessonIndex);
    }

    function getActiveLessonId() {
      return activeLessonId(state, UNITS);
    }

    // Toasts live in the shell's polite live region (ui/toast.js, CA-M10).
    function showToast(msg, tone = 'info') {
      shell.toasts.show(msg, tone);
    }

    function evaluateBadges() {
      let newlyUnlocked = [];
      for (const b of BADGES) {
        if (!state.badges.includes(b.id) && b.check(state)) {
          state.badges.push(b.id);
          newlyUnlocked.push(b);
        }
      }
      if (newlyUnlocked.length > 0) {
        saveState();
        newlyUnlocked.forEach((b, idx) => {
          setTimeout(() => showToast(`🏆 Badge Unlocked: ${b.title}!`, 'success'), idx * 500);
        });
      }
    }

    // The streak shown in the UI: a streak whose last day is before yesterday is broken (CA-M5).
    function displayedStreak() {
      return effectiveStreak(state.profile, getTodayISO());
    }

    function updateHud() {
      shell.renderHud({
        streak: displayedStreak(),
        xp: state.profile.xp,
        hearts: state.profile.hearts,
        soundEnabled: state.profile.soundEnabled,
      });
    }

    // Layout values that used to be style attributes in markup are set through CSSOM after
    // rendering, which the CSP allows (it forbids style attributes in markup).
    function applyLayoutStyles(root) {
      root.querySelectorAll('[data-shift-x]').forEach(el => {
        el.style.transform = `translateX(${Number(el.dataset.shiftX) || 0}px)`;
      });
      root.querySelectorAll('[data-width-pct]').forEach(el => {
        el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.widthPct) || 0))}%`;
      });
    }

    // =========================================================================
    // 4. INTERACTIVE SVG CANDLESTICK CHART ENGINE
    // =========================================================================
    // Chart rendering lives in src/ui/chart.js (P3-04). These wrappers inject the values the
    // renderer must not know about (the content label, the colour-blind preference, the phone
    // width) and keep the call sites in this file short.
    const chartNote = (ex) => chartProvenanceNote(ex, ILLUSTRATIVE_LABEL);
    const renderChart = (ex, opts = {}) => renderCandlestickSVG(ex, {
      illustrativeLabel: ILLUSTRATIVE_LABEL,
      colorblind: state.profile.colorblindCandles,
      compact: typeof window !== 'undefined' && window.innerWidth < 640,
      ...opts,
    });

    // =========================================================================
    // 5. MAIN VIEWS (LEARN PATH, ICT VAULT, PROFILE/BADGES)
    // =========================================================================
    let currentTab = 'path';
    let renderedTab = null;

    // Routes (core/router.js) <-> legacy tab names.
    const ROUTE_TO_TAB = { learn: 'path', vault: 'vault', lab: 'lab', detective: 'detective', profile: 'badges', lesson: 'path' };
    const TAB_TO_ROUTE = { path: 'learn', vault: 'vault', lab: 'lab', detective: 'detective', badges: 'profile' };

    // In-app tab links go through the router, so the URL, history and Back stay in step.
    function setTab(tab) {
      navigate({ name: TAB_TO_ROUTE[tab] || 'learn', params: {} });
    }

    // Show a tab. Re-rendering the tab already on screen is skipped unless forced, so a route
    // change that only confirms what is shown (closing a lesson) keeps focus where it is.
    function showTab(tab, { force = false } = {}) {
      currentTab = tab;
      if (force || renderedTab !== tab) renderMain();
    }

    // Single entry point for every route change: nav click, deep link, Back/Forward (P3-01).
    let quietRouteChange = false;
    function showRoute(route) {
      shell.setActiveNav(route.name);
      if (quietRouteChange) return;
      // A dialog that belongs to the previous screen closes with it; the first-run notice
      // stays until it is acknowledged.
      if (isModalOpen() && !shell.modal.options().persistent) closeModal();
      if (route.name === 'lesson') {
        showTab('path');
        openLessonFromRoute(route.params.id);
        return;
      }
      if (session) closeLesson({ fromRoute: true });
      showTab(ROUTE_TO_TAB[route.name] || 'path');
    }

    function openLessonFromRoute(lessonId) {
      if (session && session.lesson.id === lessonId) return;   // already open (in-app click)
      const found = getAllLessonsFlat().find(x => x.lesson.id === lessonId);
      const idx = found ? found.unit.lessons.indexOf(found.lesson) : -1;
      if (!found || !isLessonUnlocked(found.unit, idx)) {
        showToast(found ? 'That lesson is locked: complete the previous lesson first (or enable Explore mode).' : 'That lesson does not exist.', 'error');
        navigate({ name: 'learn', params: {} }, { replace: true });
        return;
      }
      if (session) closeLesson({ fromRoute: true });
      startLesson(found.unit, found.lesson);
    }

    function renderMain() {
      updateHud();
      renderedTab = currentTab;
      const main = document.getElementById('app-main');
      if (currentTab === 'path') renderPathView(main);
      else if (currentTab === 'detective') renderDetectiveView(main);
      else if (currentTab === 'lab') renderLabView(main);
      else if (currentTab === 'vault') renderVaultView(main);
      else renderProfileView(main);
    }

    function renderPathView(container) {
      const activeId = getActiveLessonId();
      const totalLessons = getAllLessonsFlat().length;
      const doneCount = getAllLessonsFlat().filter(x => state.progression.completedLessons[x.lesson.id]).length;
      const pct = Math.round((doneCount / totalLessons) * 100);

      const unitsHtml = UNITS.map((unit) => {
        const unitUnlocked = state.profile.sandboxUnlockAll || state.progression.unlockedUnitIds.includes(unit.id);
        const unitDoneCount = unit.lessons.filter(l => state.progression.completedLessons[l.id]).length;

        const nodesHtml = unit.lessons.map((lesson, idx) => {
          const unlocked = isLessonUnlocked(unit, idx);
          const comp = state.progression.completedLessons[lesson.id];
          const isActive = lesson.id === activeId;
          const isBoss = lesson.type === 'boss';

          // Sine-wave winding offset
          const offsetPx = Math.round(Math.sin(idx * 1.15) * 58);

          let circleClasses = '';
          let statusLabel = '';
          if (comp) {
            const tierColor = comp.masteryTier === 3 ? 'bg-amber-500 border-amber-400 border-b-amber-700 text-amber-950' : 'bg-emerald-500 border-emerald-400 border-b-emerald-700 text-emerald-950';
            circleClasses = `btn-3d ${tierColor}`;
            statusLabel = comp.masteryTier === 3 ? '★ MASTERED' : `${Math.round(comp.bestScore * 100)}%`;
          } else if (unlocked) {
            circleClasses = `btn-3d ${isActive ? 'node-active-halo' : ''} ${isBoss ? 'bg-amber-400 border-amber-300 border-b-amber-600 text-amber-950' : 'bg-emerald-500 border-emerald-400 border-b-emerald-700 text-emerald-950'}`;
          } else {
            circleClasses = 'bg-[#1C2331] border-2 border-[#262F40] text-gray-400 cursor-not-allowed';
          }

          const sizeClass = isBoss ? 'w-20 h-20 text-3xl' : 'w-16 h-16 text-2xl';

          return html`
            <div class="relative flex flex-col items-center my-4" data-shift-x="${offsetPx}">
              ${isActive ? html`<div class="float-pill mb-2 px-3 py-1 rounded-full bg-[#131822] border border-emerald-400 text-emerald-300 text-[11px] font-extrabold tracking-wider uppercase shadow-lg">START</div>` : ''}
              <button
                type="button"
                data-lesson-id="${lesson.id}"
                class="lesson-node-btn ${sizeClass} rounded-full flex items-center justify-center shadow-lg transition ${circleClasses}"
                ${!unlocked ? raw('aria-disabled="true"') : ''}
                title="${lesson.title}"
              >
                <span>${unlocked ? (comp ? (comp.masteryTier === 3 ? '👑' : '✓') : lesson.icon) : '🔒'}</span>
              </button>
              <div class="mt-2 text-center max-w-[190px]">
                <div class="text-xs sm:text-sm font-bold ${unlocked ? 'text-gray-100' : 'text-gray-400'}">${lesson.title}</div>
                ${statusLabel ? html`<div class="text-[10px] font-mono font-bold ${comp.masteryTier === 3 ? 'text-amber-400' : 'text-emerald-400'} mt-0.5">${statusLabel}</div>` : html`<div class="text-[10px] font-mono text-gray-400 mt-0.5">+${lesson.xpReward} XP</div>`}
              </div>
            </div>
          `;
        });

        return html`
          <section class="mb-10">
            <div class="sticky top-16 z-20 mb-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r ${unit.bannerBg} bg-[#131822]/95 backdrop-blur border shadow-lg">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-[11px] font-mono font-bold uppercase tracking-wider ${unit.badgeColor}">
                    Unit ${unit.number} · ${unit.level} ${!unitUnlocked ? '· 🔒 Locked' : ''}
                  </div>
                  <h2 class="text-lg sm:text-xl font-extrabold text-white mt-0.5">${unit.title}</h2>
                </div>
                <div class="font-mono text-xs font-bold px-3 py-1 rounded-lg bg-[#0B0E14]/70 border border-[#262F40] text-gray-300 tabular-nums">
                  ${unitDoneCount} / ${unit.lessons.length} Lessons
                </div>
              </div>
              <p class="text-xs sm:text-sm text-gray-300 mt-2 leading-relaxed">${unit.description}</p>
            </div>
            <div class="flex flex-col items-center py-2 overflow-hidden">
              ${nodesHtml}
            </div>
          </section>
        `;
      });

      // Right-hand stats rail
      const unlockedBadges = BADGES.filter(b => state.badges.includes(b.id));
      const railHtml = html`
        <aside class="space-y-4 lg:sticky lg:top-24">
          <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-mono uppercase tracking-wider text-gray-400">Academy Mastery</span>
              <span class="text-xs font-mono font-bold text-emerald-400 tabular-nums">${pct}%</span>
            </div>
            <div class="h-3 bg-[#0B0E14] rounded-full overflow-hidden border border-[#262F40]">
              <div class="h-full bg-emerald-500 rounded-full transition-all" data-width-pct="${pct}"></div>
            </div>
            <p class="text-xs text-gray-400 mt-3">${doneCount} of ${totalLessons} modules mastered from Liquidity to 2022 Execution.</p>
          </div>

          <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
            <div class="flex items-center justify-between mb-3">
              <h3 class="font-bold text-sm text-white">Practice &amp; Settings</h3>
            </div>
            <div class="space-y-2.5">
              <button id="rail-refill-btn" type="button" class="btn-3d btn-neutral w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between">
                <span>❤️ Practice Drill (+1 Heart)</span>
                <span class="font-mono text-rose-400">${state.profile.hearts}/${state.profile.maxHearts}</span>
              </button>
              <label class="flex items-center justify-between p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] cursor-pointer text-xs">
                <span class="text-gray-300 font-medium">Unlock All Units (Explore)</span>
                <input id="sandbox-unlock-toggle" type="checkbox" class="accent-emerald-500 w-4 h-4" ${state.profile.sandboxUnlockAll ? 'checked' : ''} />
              </label>
              <label class="flex items-center justify-between p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] cursor-pointer text-xs">
                <span class="text-gray-300 font-medium">Colorblind Hollow Bear Candles</span>
                <input id="colorblind-toggle" type="checkbox" class="accent-emerald-500 w-4 h-4" ${state.profile.colorblindCandles ? 'checked' : ''} />
              </label>
            </div>
          </div>

          <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
            <div class="flex items-center justify-between mb-3">
              <h3 class="font-bold text-sm text-white">Badges (${unlockedBadges.length}/${BADGES.length})</h3>
              <button id="rail-view-badges" type="button" class="text-xs text-sky-400 hover:underline font-semibold">View All</button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              ${BADGES.map(b => {
                const has = state.badges.includes(b.id);
                return html`<div class="p-2 rounded-xl border text-center ${has ? 'bg-amber-500/10 border-amber-500/40' : 'bg-[#0B0E14] border-[#262F40]'}" title="${b.title}: ${b.desc}">
                  <div class="text-xl ${has ? '' : 'grayscale'}" aria-hidden="true">${b.icon}</div>
                  <div class="text-[10px] font-semibold ${has ? 'text-gray-300' : 'text-gray-400'} truncate mt-1">${b.title}${has ? '' : html`<span class="sr-only">, not earned yet</span>`}</div>
                </div>`;
              })}
            </div>
          </div>
        </aside>
      `;

      setHtml(container, html`
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div class="lg:col-span-8">${unitsHtml}</div>
          <div class="lg:col-span-4">${railHtml}</div>
        </div>
      `);
      applyLayoutStyles(container);

      // Attach listeners
      container.querySelectorAll('.lesson-node-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          if (session) return; // a lesson is already open (CA-B2a)
          const lid = btn.dataset.lessonId;
          const found = getAllLessonsFlat().find(x => x.lesson.id === lid);
          if (!found) return;
          const idx = found.unit.lessons.indexOf(found.lesson);
          if (!isLessonUnlocked(found.unit, idx)) {
            showToast('Complete the previous lesson first (or enable Explore mode on the right).', 'error');
            playTone('wrong');
            return;
          }
          startLesson(found.unit, found.lesson);
        });
      });

      document.getElementById('rail-refill-btn')?.addEventListener('click', openPracticeRefill);
      document.getElementById('rail-view-badges')?.addEventListener('click', () => setTab('badges'));
      document.getElementById('sandbox-unlock-toggle')?.addEventListener('change', (e) => {
        state.profile.sandboxUnlockAll = e.target.checked;
        saveState();
        renderMain();
        showToast(e.target.checked ? `Explore Mode: All ${UNITS.length} Units unlocked!` : 'Standard progression restored.');
      });
      document.getElementById('colorblind-toggle')?.addEventListener('change', (e) => {
        state.profile.colorblindCandles = e.target.checked;
        saveState();
        renderMain();   // re-draw the view with the new setting (CA-m2)
      });
    }

    // =========================================================================
    // 5A. CHART DETECTIVE (CRYPTO MARKET FEED + CSV + INTERACTIVE ICT Q&A)
    // =========================================================================
    // The default bars are hand-made (CU-25, CA-M9): they are labelled as illustrative.
    const DETECTIVE_DEFAULT_LABEL = `ES-style 15m bars · ${ILLUSTRATIVE_LABEL}`;
    let detectiveState = {
      bars: [
        { t: '08:00', o: 7308.00, h: 7315.00, l: 7304.00, c: 7312.00 },
        { t: '08:15', o: 7312.00, h: 7318.50, l: 7309.00, c: 7317.00 },
        { t: '08:30', o: 7317.00, h: 7319.00, l: 7302.00, c: 7304.00 },
        { t: '08:45', o: 7304.00, h: 7306.00, l: 7288.25, c: 7295.00 },
        { t: '09:00', o: 7295.00, h: 7311.00, l: 7294.00, c: 7309.50 },
        { t: '09:15', o: 7309.50, h: 7325.00, l: 7308.00, c: 7322.00 },
        { t: '09:30', o: 7322.00, h: 7326.00, l: 7313.00, c: 7316.00 },
        { t: '09:45', o: 7316.00, h: 7320.00, l: 7309.50, c: 7318.50 },
        { t: '10:00', o: 7318.50, h: 7331.00, l: 7317.50, c: 7328.50 },
        { t: '10:15', o: 7328.50, h: 7330.00, l: 7318.00, c: 7319.00 }
      ],
      sourceLabel: DETECTIVE_DEFAULT_LABEL,
      illustrative: true,
      barSource: 'demo',      // where the bars came from: part of the quiz ledger key (CA-M2)
      symbol: 'BTCUSDT',      // what "Fetch Live" will load; not the symbol of the default bars
      interval: '15m',
      loading: false,
      errorMsg: '',
      selectedIdx: 7,
      xray: true,
      challengeMode: false,
      justAnsweredKey: null,  // the question answered in this view (others show "already answered")
      qaResponse: ''
    };
    const detectiveQuizLedger = createQuizLedger();
    const detectiveFeedGate = createRequestGate();

    function loadDetectiveBars(bars, label, { illustrative = false, source = 'demo' } = {}) {
      detectiveState.bars = bars;
      detectiveState.sourceLabel = label;
      detectiveState.illustrative = illustrative;
      detectiveState.barSource = source;
      detectiveState.selectedIdx = bars.length - 1;
      detectiveState.qaResponse = '';
      detectiveState.justAnsweredKey = null;
    }

    // Quiz question key of one bar: derived from the bar's content, so re-loading the same
    // bars (Fetch Live, CSV) finds the answers already given (CA-M2).
    function detectiveQuizKey(idx) {
      return quizKey(detectiveState.barSource, detectiveState.bars[idx]);
    }

    function diagnoseCandle(bars, idx) {
      if (!bars.length || idx < 0 || idx >= bars.length) return [];
      const b = bars[idx];
      const prior = bars.slice(0, idx);
      const findings = [];

      // 1. Range Discount / Premium
      const rangeHigh = Math.max(...bars.slice(0, idx + 1).map(x => x.h));
      const rangeLow = Math.min(...bars.slice(0, idx + 1).map(x => x.l));
      const eq = (rangeHigh + rangeLow) / 2;
      const inDiscount = b.c < eq;
      findings.push({
        tag: inDiscount ? 'DISCOUNT (<50%)' : 'PREMIUM (>50%)',
        color: inDiscount ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' : 'text-rose-400 border-rose-500/40 bg-rose-500/10',
        text: `Close (${b.c.toFixed(2)}) sits in ${inDiscount ? 'Discount' : 'Premium'} relative to the visible Equilibrium (${eq.toFixed(2)}).`
      });

      // 2. Liquidity Sweep Check against prior bars
      if (prior.length >= 2) {
        const priorHigh = Math.max(...prior.map(x => x.h));
        const priorLow = Math.min(...prior.map(x => x.l));
        if (b.h > priorHigh && b.c < priorHigh) {
          findings.push({
            tag: 'BSL SWEEP',
            color: 'text-amber-300 border-amber-500/40 bg-amber-500/10',
            text: `Wicked above prior Buy-Side Liquidity (${priorHigh.toFixed(2)}) to ${b.h.toFixed(2)}, then closed back inside at ${b.c.toFixed(2)} — classic stop-run.`
          });
        } else if (b.l < priorLow && b.c > priorLow) {
          findings.push({
            tag: 'SSL SWEEP',
            color: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
            text: `Wicked below prior Sell-Side Liquidity (${priorLow.toFixed(2)}) to ${b.l.toFixed(2)}, then closed back inside at ${b.c.toFixed(2)} — sell-stops absorbed.`
          });
        } else if (b.c > priorHigh) {
          findings.push({
            tag: 'BULLISH BOS / MSS',
            color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
            text: `Candle body closed above prior Swing High (${priorHigh.toFixed(2)}), confirming structural displacement.`
          });
        } else if (b.c < priorLow) {
          findings.push({
            tag: 'BEARISH BOS / MSS',
            color: 'text-rose-300 border-rose-500/40 bg-rose-500/10',
            text: `Candle body closed below prior Swing Low (${priorLow.toFixed(2)}), confirming bearish displacement.`
          });
        }
      }

      // 3. FVG Tap Check (detectors read bars up to this one only: no lookahead)
      const patterns = detectLabPatterns(prior);
      patterns.fvgs.forEach(f => {
        if (b.l <= f.top && b.h >= f.bottom) {
          const ce = (f.top + f.bottom) / 2;
          findings.push({
            tag: `${f.type} TAP`,
            color: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
            text: `Price retraced into the ${f.type} Fair Value Gap (${f.bottom.toFixed(2)} – ${f.top.toFixed(2)}, 50% CE: ${ce.toFixed(2)}) and reacted. Mitigation state at this bar: ${String(f.state || 'unknown').replace(/_/g, ' ')}.`
          });
        }
      });

      // 4. Order Block Creation Check
      if (idx + 1 < bars.length) {
        const nextB = bars[idx + 1];
        const isBear = b.c < b.o;
        const nextStrongBull = nextB.c > nextB.o && (nextB.c - nextB.o) > Math.abs(b.c - b.o) * 1.4;
        if (isBear && nextStrongBull) {
          findings.push({
            tag: 'BULLISH ORDER BLOCK',
            color: 'text-violet-300 border-violet-500/40 bg-violet-500/10',
            text: `Last down-close candle (${b.o.toFixed(2)} → ${b.c.toFixed(2)}) immediately preceding strong bullish displacement. This uses the next bar, so it is only visible in hindsight.`
          });
        }
      }

      if (findings.length === 1) {
        findings.push({
          tag: 'CONSOLIDATION / INTERNAL',
          color: 'text-gray-300 border-[#262F40] bg-[#0B0E14]',
          text: 'Internal range candle—no direct liquidity sweep or FVG tap detected on this bar. Check neighboring swings.'
        });
      }
      return findings;
    }

    function renderDetectiveSVG(bars, patterns) {
      const W = 680, H = 330;
      const padL = 16, padR = 76, padT = 22, padB = 34;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      let minP = Math.min(...bars.map(b => b.l));
      let maxP = Math.max(...bars.map(b => b.h));
      const pad = (maxP - minP) * 0.14 || 1;
      minP -= pad; maxP += pad;
      const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;
      const pitch = plotW / Math.max(1, bars.length);
      const bodyW = Math.min(28, Math.max(7, pitch * 0.52));

      const grid = [];
      for (let i = 0; i <= 4; i++) {
        const p = minP + (i / 4) * (maxP - minP);
        const y = yOf(p);
        grid.push(html`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" />`);
        grid.push(html`<text x="${W - padR + 6}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="10" font-family="JetBrains Mono, monospace">${p < 10 ? p.toFixed(4) : p.toFixed(2)}</text>`);
      }

      const overlays = [];
      if (detectiveState.xray && !detectiveState.challengeMode) {
        const eq = (Math.max(...bars.map(b => b.h)) + Math.min(...bars.map(b => b.l))) / 2;
        overlays.push(html`<line x1="${padL}" y1="${yOf(eq).toFixed(1)}" x2="${W - padR}" y2="${yOf(eq).toFixed(1)}" stroke="#6B7280" stroke-dasharray="6 4" stroke-width="1" />`);
        overlays.push(html`<text x="${padL + 6}" y="${(yOf(eq) - 4).toFixed(1)}" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">50% EQ (${eq.toFixed(2)})</text>`);

        patterns.fvgs.forEach(f => {
          // CA-m16: only live zones are drawn. Filled/inverted gaps are noise; a mitigated zone
          // is drawn faintly and labelled with its state instead of looking equally fresh.
          if (f.state === 'filled' || f.state === 'inverted') return;
          const mitigated = f.state === 'partially_filled' || f.state === 'ce_reached';
          const x1 = padL + f.startIdx * pitch + pitch * 0.3;
          const yTop = yOf(f.top), yBot = yOf(f.bottom);
          const col = f.type === 'BISI' ? '#10B981' : '#F43F5E';
          overlays.push(html`<rect x="${x1.toFixed(1)}" y="${yTop.toFixed(1)}" width="${(W - padR - x1).toFixed(1)}" height="${Math.max(2, yBot - yTop).toFixed(1)}" fill="${col}" fill-opacity="${mitigated ? '0.06' : '0.15'}" stroke="${col}" stroke-opacity="${mitigated ? '0.25' : '0.45'}" stroke-dasharray="${mitigated ? '4 3' : 'none'}" />`);
          overlays.push(html`<text x="${(x1 + 4).toFixed(1)}" y="${(yTop + 10).toFixed(1)}" fill="${col}" font-size="9" font-weight="700" font-family="JetBrains Mono, monospace">${f.type}${mitigated ? ' · mitigated' : ''}</text>`);
        });

        // Only the most recent confirmed swings: older ones are context, not liquidity to watch.
        patterns.swings.slice(-6).forEach(sw => {
          const x1 = padL + sw.idx * pitch + pitch / 2;
          const y = yOf(sw.price);
          const col = sw.type === 'BSL' ? '#F59E0B' : '#38BDF8';
          overlays.push(html`<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-dasharray="4 3" stroke-width="1" opacity="0.7" />`);
        });
      }

      const candlesSvg = bars.map((b, idx) => {
        const cx = padL + idx * pitch + pitch / 2;
        const isBull = b.c >= b.o;
        const col = isBull ? '#10B981' : '#F43F5E';
        const hollow = !isBull && state.profile.colorblindCandles;   // CA-m2: shape, not only colour
        const yH = yOf(b.h), yL = yOf(b.l);
        const yT = yOf(Math.max(b.o, b.c)), yB = yOf(Math.min(b.o, b.c));
        const isSel = detectiveState.selectedIdx === idx;
        return html`
          <g class="det-candle" data-idx="${idx}" cursor="pointer">
            ${isSel ? html`<rect x="${(cx - pitch * 0.45).toFixed(1)}" y="${padT}" width="${(pitch * 0.9).toFixed(1)}" height="${plotH}" rx="4" fill="#38BDF8" fill-opacity="0.16" stroke="#38BDF8" stroke-width="1.5" />` : ''}
            <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1.8" />
            <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yT.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(2.5, yB - yT).toFixed(1)}" rx="1.5" fill="${hollow ? '#0B0E14' : col}" stroke="${col}" stroke-width="${hollow ? 2 : 0}" />
            ${bars.length <= 14 || idx % Math.ceil(bars.length / 7) === 0 ? html`<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">${b.t}</text>` : ''}
            <rect x="${(cx - pitch / 2).toFixed(1)}" y="${padT}" width="${pitch.toFixed(1)}" height="${plotH}" fill="transparent" />
          </g>
        `;
      });

      return html`<svg id="detective-svg" viewBox="0 0 ${W} ${H}" class="w-full h-auto rounded-xl bg-[#0B0E14] border border-[#262F40]">${grid}${overlays}${candlesSvg}</svg>`;
    }

    // Only the newest request may update the view, and only while the Detective tab is
    // open (CA-M6). Failures keep the current bars (CA-B5).
    async function fetchLiveCryptoCandles() {
      const token = detectiveFeedGate.next();
      const { symbol, interval } = detectiveState;
      detectiveState.loading = true;
      detectiveState.errorMsg = '';
      if (currentTab === 'detective') renderDetectiveView(document.getElementById('app-main'));
      try {
        const res = await fetchKlines({
          symbol, interval, limit: MARKET_FEED.limit, nowMs: Date.now(), signal: token.signal,
        });
        if (!detectiveFeedGate.isCurrent(token)) return;
        const bars = res.bars.map(k => ({ t: formatNyTime(k.openTime), openTime: k.openTime, o: k.o, h: k.h, l: k.l, c: k.c }));
        const host = new URL(res.host).hostname;
        loadDetectiveBars(bars,
          `Binance public market data (${host}) · ${symbol} · ${interval} · times in ${NY_TIME_LABEL}` +
          (res.droppedForming ? ' · still-forming candle left out' : ''),
          { source: `live:${symbol}:${interval}` });
        if (currentTab === 'detective') showToast(`Loaded ${bars.length} ${symbol} candles from the public feed.`, 'success');
      } catch (err) {
        if (!detectiveFeedGate.isCurrent(token)) return;
        detectiveState.errorMsg = `Live feed unavailable (${err && err.message ? err.message : 'unknown error'}). ` +
          'The chart keeps its current bars. You can also import any Yahoo Finance / TradingView CSV.';
        if (currentTab === 'detective') showToast('Live feed blocked or offline; keeping the current bars.', 'error');
      } finally {
        if (detectiveFeedGate.isCurrent(token)) {
          detectiveState.loading = false;
          if (currentTab === 'detective') renderDetectiveView(document.getElementById('app-main'));
        }
      }
    }

    function renderDetectiveView(container) {
      const bars = detectiveState.bars;
      const hasBars = bars.length > 0;
      const patterns = detectLabPatterns(bars);
      const selIdx = Math.max(0, Math.min(detectiveState.selectedIdx, bars.length - 1));
      const selBar = hasBars ? bars[selIdx] : null;
      const findings = hasBars ? diagnoseCandle(bars, selIdx) : [];
      // One answer per question (CA-M2): an answered bar always shows its locked result.
      const quizKeyNow = hasBars ? detectiveQuizKey(selIdx) : null;
      const answered = hasBars ? detectiveQuizLedger.get(quizKeyNow) : null;
      const challengeResult = answered && {
        ok: answered.ok,
        msg: quizKeyNow === detectiveState.justAnsweredKey ? answered.msg : `Already answered: ${answered.msg}`,
      };
      const quizLocked = Boolean(challengeResult);

      const chartBlock = hasBars ? html`
              ${renderDetectiveSVG(bars, patterns)}

              <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-gray-400 tabular-nums">
                <span>Selected Bar #${selIdx + 1} (${selBar.t}): O ${selBar.o.toFixed(2)} · H ${selBar.h.toFixed(2)} · L ${selBar.l.toFixed(2)} · C ${selBar.c.toFixed(2)}</span>
                <span class="text-sky-400">Tap any candle to diagnose</span>
              </div>
      ` : html`<div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40] text-xs text-gray-300">No candles loaded. Fetch the feed again or import a CSV.</div>`;

      const sidePanel = !hasBars ? '' : detectiveState.challengeMode ? html`
                <div class="p-4 rounded-2xl bg-[#131822] border border-amber-500/40 space-y-3">
                  <div class="text-xs font-mono uppercase text-amber-400 font-bold">Spot-the-Concept Challenge</div>
                  <p class="text-sm font-bold text-white">Look at Bar #${selIdx + 1} (${selBar.t}). What ICT event occurred here?</p>
                  <div class="space-y-2">
                    ${QUIZ_OPTIONS.map(opt => html`
                      <button type="button" data-ans="${opt}" class="det-quiz-opt w-full text-left p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] hover:border-amber-400 text-xs font-semibold transition ${quizLocked ? 'text-gray-400' : 'text-gray-200'}" ${quizLocked ? 'disabled' : ''}>${opt}</button>
                    `)}
                  </div>
                  ${challengeResult ? html`
                    <div class="p-2.5 rounded-xl text-xs font-semibold ${challengeResult.ok ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : 'bg-rose-500/15 text-rose-300 border border-rose-500/40'}">${challengeResult.msg}</div>
                    <button id="det-quiz-next" type="button" class="btn-3d btn-neutral w-full px-3 py-1.5 rounded-xl text-xs font-bold">Next Bar ▶</button>
                  ` : ''}
                </div>
              ` : html`
                <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
                  <div class="flex items-center justify-between">
                    <h3 class="font-bold text-sm text-white">Why Did Price React Here?</h3>
                    <span class="font-mono text-xs text-sky-400">Bar #${selIdx + 1}</span>
                  </div>
                  <div class="space-y-2.5">
                    ${findings.map(f => html`
                      <div class="p-3 rounded-xl border ${f.color}">
                        <div class="font-mono text-[10px] font-extrabold uppercase tracking-wider">${f.tag}</div>
                        <p class="text-xs text-gray-200 mt-1 leading-relaxed">${f.text}</p>
                      </div>
                    `)}
                  </div>
                </div>
              `;

      setHtml(container, html`
        <div class="space-y-5">
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Chart Detective · Crypto Feed &amp; Yahoo CSV Q&amp;A</h1>
              <p class="text-sm text-gray-400 mt-1">Click any candle to ask <em>"Why did price react or reverse here?"</em>, toggle X-Ray overlays, or load live crypto / Yahoo Finance CSV data.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span class="text-gray-400">Live feed:</span>
              <select id="det-symbol" aria-label="Live feed symbol" class="p-2 rounded-xl bg-[#131822] border border-[#6B7280] text-white">
                <option value="BTCUSDT" ${detectiveState.symbol === 'BTCUSDT' ? 'selected' : ''}>BTC/USDT (Live)</option>
                <option value="ETHUSDT" ${detectiveState.symbol === 'ETHUSDT' ? 'selected' : ''}>ETH/USDT (Live)</option>
                <option value="SOLUSDT" ${detectiveState.symbol === 'SOLUSDT' ? 'selected' : ''}>SOL/USDT (Live)</option>
              </select>
              <select id="det-interval" aria-label="Live feed interval" class="p-2 rounded-xl bg-[#131822] border border-[#6B7280] text-white">
                <option value="5m" ${detectiveState.interval === '5m' ? 'selected' : ''}>5m</option>
                <option value="15m" ${detectiveState.interval === '15m' ? 'selected' : ''}>15m</option>
                <option value="1h" ${detectiveState.interval === '1h' ? 'selected' : ''}>1h</option>
              </select>
              <button id="det-fetch-live" type="button" class="btn-3d btn-primary px-3.5 py-2 rounded-xl font-bold" ${detectiveState.loading ? 'disabled' : ''}>
                ${detectiveState.loading ? 'Loading...' : '⚡ Fetch Live'}
              </button>
              <label class="btn-3d btn-sky px-3.5 py-2 rounded-xl font-bold cursor-pointer">
                📂 Yahoo / TV CSV
                <input id="det-csv-input" type="file" accept=".csv,.txt" class="hidden" />
              </label>
            </div>
          </div>

          ${detectiveState.errorMsg ? html`<div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs">${detectiveState.errorMsg}</div>` : ''}

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div class="lg:col-span-8 p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span id="det-source-label" class="text-xs font-mono ${detectiveState.illustrative ? 'text-amber-300' : 'text-emerald-400'} font-bold">${detectiveState.sourceLabel}</span>
                <div class="flex items-center gap-3 text-xs">
                  <label class="flex items-center gap-1.5 cursor-pointer text-gray-300">
                    <input id="det-xray-toggle" type="checkbox" class="accent-sky-400" ${detectiveState.xray ? 'checked' : ''} /> X-Ray Overlays
                  </label>
                  <button id="det-challenge-btn" type="button" class="px-2.5 py-1 rounded-lg border text-xs font-bold transition ${detectiveState.challengeMode ? 'bg-amber-500/20 border-amber-400 text-amber-300' : 'bg-[#0B0E14] border-[#262F40] text-gray-300 hover:text-white'}">
                    ${detectiveState.challengeMode ? '🎯 Challenge Active' : `🎯 Quiz Me (+${DETECTIVE_QUIZ_XP} XP)`}
                  </button>
                </div>
              </div>

              ${chartBlock}

              <!-- Quick-Ask Concept Buttons -->
              <div class="flex flex-wrap gap-2 pt-2 border-t border-[#262F40]">
                <button type="button" data-qa="fvgs" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">📊 Show All FVGs</button>
                <button type="button" data-qa="dol" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">💧 Draw on Liquidity?</button>
                <button type="button" data-qa="model2022" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">🏆 2022 Model Check</button>
              </div>
              ${detectiveState.qaResponse ? html`<div class="p-3 rounded-xl bg-[#0B0E14] border border-sky-500/40 text-xs sm:text-sm text-sky-100 leading-relaxed">${detectiveState.qaResponse}</div>` : ''}
            </div>

            <!-- Right-Hand ICT Diagnostic Panel -->
            <div class="lg:col-span-4 space-y-4">
              ${sidePanel}

              <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-2 text-xs text-gray-300">
                <div class="font-bold text-white">Want real Yahoo Finance ES=F / NQ=F bars?</div>
                <p class="leading-relaxed text-gray-400">Run the companion <code class="text-sky-300">fetch_yahoo_ict.py</code> script on your computer to export recent Yahoo Finance futures CSVs, then load them with <strong>📂 Yahoo / TV CSV</strong> above.</p>
              </div>
            </div>
          </div>
        </div>
      `);

      document.getElementById('det-symbol').addEventListener('change', (e) => { detectiveState.symbol = e.target.value; });
      document.getElementById('det-interval').addEventListener('change', (e) => { detectiveState.interval = e.target.value; });
      document.getElementById('det-fetch-live').addEventListener('click', () => fetchLiveCryptoCandles());
      document.getElementById('det-xray-toggle').addEventListener('change', (e) => { detectiveState.xray = e.target.checked; renderDetectiveView(container); });
      // Prefer bars that have not been answered yet; when all are answered, any bar (locked).
      const pickChallengeBar = () => {
        if (bars.length <= 3) return;
        const candidates = [];
        for (let i = 2; i < bars.length; i++) candidates.push(i);
        const open = candidates.filter(i => !detectiveQuizLedger.has(detectiveQuizKey(i)));
        const pool = open.length ? open : candidates;
        detectiveState.selectedIdx = pool[Math.floor(Math.random() * pool.length)];
      };
      document.getElementById('det-challenge-btn').addEventListener('click', () => {
        detectiveState.challengeMode = !detectiveState.challengeMode;
        detectiveState.justAnsweredKey = null;
        if (detectiveState.challengeMode) pickChallengeBar();
        renderDetectiveView(container);
      });
      document.getElementById('det-quiz-next')?.addEventListener('click', () => {
        detectiveState.justAnsweredKey = null;
        pickChallengeBar();
        renderDetectiveView(container);
      });

      container.querySelectorAll('.det-candle').forEach(g => {
        g.addEventListener('click', () => {
          playTone('tap');
          detectiveState.selectedIdx = Number(g.dataset.idx);
          detectiveState.justAnsweredKey = null;
          renderDetectiveView(container);
        });
      });

      container.querySelectorAll('.det-qa-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          if (!hasBars) return;
          const q = btn.dataset.qa;
          if (q === 'fvgs') {
            detectiveState.qaResponse = patterns.fvgs.length
              ? `Detected ${patterns.fvgs.length} Fair Value Gap(s): ` + patterns.fvgs.map(f => `${f.type} (${f.bottom.toFixed(2)}–${f.top.toFixed(2)})`).join(', ') + '.'
              : 'No 3-candle Fair Value Gaps detected in the current window.';
          } else if (q === 'dol') {
            const hi = Math.max(...bars.map(b => b.h));
            const lo = Math.min(...bars.map(b => b.l));
            const eq = (hi + lo) / 2;
            const last = bars[bars.length - 1];
            detectiveState.qaResponse = last.c < eq
              ? `Price (${last.c.toFixed(2)}) is in Discount below Equilibrium (${eq.toFixed(2)}). If bullish MSS confirms, Draw on Liquidity targets Buy-Side Liquidity at ${hi.toFixed(2)}.`
              : `Price (${last.c.toFixed(2)}) is in Premium above Equilibrium (${eq.toFixed(2)}). Watch for BSL sweep at ${hi.toFixed(2)} or delivery toward SSL at ${lo.toFixed(2)}.`;
          } else {
            const hasSweep = findings.some(f => f.tag.includes('SWEEP'));
            const hasFvg = patterns.fvgs.length > 0;
            detectiveState.qaResponse = `2022 Model Confluence Check: ${hasFvg ? '✓ FVG present' : '✕ No FVG yet'} · ${hasSweep ? '✓ Liquidity Sweep detected on selected bar' : '• Select a swing high/low bar to check for BSL/SSL sweep'} · Always verify Killzone timing in ${NY_TIME_LABEL}.`;
          }
          renderDetectiveView(container);
        });
      });

      // One answer per question (CA-M2): the first answer, right or wrong, is recorded and
      // locks the question (also when its bar is re-selected or the same bars are re-loaded).
      // XP is paid only when that first answer is right.
      container.querySelectorAll('.det-quiz-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          if (quizLocked || !hasBars) return;
          const ok = gradeConceptAnswer(btn.dataset.ans, findings.map(f => f.tag));
          const msg = ok
            ? `Exact read! +${DETECTIVE_QUIZ_XP} XP earned. ` + (findings[1]?.text || findings[0].text)
            : `Not quite—this bar shows: ${findings.map(f => f.tag).join(' + ')}.`;
          const result = answerQuizQuestion(detectiveQuizLedger, quizKeyNow, ok, msg);
          if (!result.accepted) return;
          detectiveState.justAnsweredKey = quizKeyNow;
          if (result.payXp) {
            state.profile.xp += DETECTIVE_QUIZ_XP;
            saveState();
            updateHud();
          }
          playTone(ok ? 'correct' : 'wrong');
          renderDetectiveView(container);
        });
      });

      document.getElementById('det-csv-input').addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const parsed = parseFuturesCSV(String(reader.result || ''));
          if (parsed.length < 4) {
            showToast('Invalid CSV. Expected Date,Open,High,Low,Close columns.', 'error');
            return;
          }
          loadDetectiveBars(parsed.slice(-45), `Imported CSV: ${file.name}`, { source: 'csv' });
          showToast(`Loaded ${detectiveState.bars.length} bars from ${file.name}!`, 'success');
          renderDetectiveView(container);
        };
        reader.readAsText(file);
      });
    }

    // =========================================================================
    // 5B. VALIDATION LAB (BAR-BY-BAR CSV REPLAY)
    // =========================================================================
    const LAB_DEMO_BARS = [
      { t: '08:30', o: 7305.00, h: 7312.00, l: 7298.00, c: 7301.00 },
      { t: '08:35', o: 7301.00, h: 7303.00, l: 7288.25, c: 7294.00 },
      { t: '08:40', o: 7294.00, h: 7310.50, l: 7293.00, c: 7309.00 },
      { t: '08:45', o: 7309.00, h: 7324.00, l: 7308.00, c: 7321.50 },
      { t: '08:50', o: 7321.50, h: 7326.00, l: 7314.00, c: 7317.00 },
      { t: '08:55', o: 7317.00, h: 7320.00, l: 7306.00, c: 7315.50 },
      { t: '09:00', o: 7315.50, h: 7331.00, l: 7314.50, c: 7328.00 },
      { t: '09:05', o: 7328.00, h: 7330.00, l: 7316.00, c: 7319.00 },
    ];

    // The replay model (fills, exits, journal, dataset tagging) is src/analysis/backtest.js
    // (P3-08). The view owns only the controls and the labels.
    let labState = {
      allBars: LAB_DEMO_BARS,
      replay: createReplay({ bars: LAB_DEMO_BARS, datasetId: datasetIdFor(LAB_DEMO_BARS, 'demo'), startIndex: 3 }),
      // Hand-made bars (CA-M9): labelled as illustrative.
      dataLabel: `ES-style 5m replay bars · ${ILLUSTRATIVE_LABEL}`,
      showFvg: true,
      showSwings: true,
    };

    function labVisibleBars() {
      return labState.allBars.slice(0, labState.replay.cursor + 1);
    }

    function loadLabBars(bars, label, name) {
      labState.allBars = bars;
      labState.replay = createReplay({
        bars,
        datasetId: datasetIdFor(bars, name),
        startIndex: Math.min(3, bars.length - 1),
      });
      labState.dataLabel = label;
    }

    // The pattern detectors are pure and lookahead-free (P3-09): they only see bars up to
    // `asOf`, which is always the last visible bar here.
    function detectLabPatterns(bars, asOf = bars.length - 1) {
      const fvgs = detectFVGs(bars, { asOf }).map((f) => ({
        type: f.direction === 'bullish' ? 'BISI' : 'SIBI',
        startIdx: f.indices[0],
        endIdx: f.indices[2],
        top: f.top,
        bottom: f.bottom,
        state: f.state,          // untouched | partially_filled | ce_reached | filled | inverted
      }));
      const swings = detectSwings(bars, { asOf, n: 3 }).map((s) => ({
        type: s.kind === 'high' ? 'BSL' : 'SSL',
        idx: s.index,
        price: s.price,
      }));
      return { fvgs, swings };
    }

    // CSV parsing is src/analysis/csv.js (P3-07): header mapping, ISO/unix times, sorting,
    // OHLC sanity and precision inference. Times are shown in ET (New York), never the raw
    // offset text (CA-M7).
    function parseFuturesCSV(text) {
      let parsed;
      try {
        parsed = parseOHLC(text);
      } catch (err) {
        return [];
      }
      return parsed.bars.map((b) => ({
        t: formatNyTime(b.t),
        o: b.o, h: b.h, l: b.l, c: b.c,
      }));
    }

    function renderLabChartSVG(bars, patterns) {
      const W = 680, H = 320;
      const padL = 16, padR = 76, padT = 22, padB = 34;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      let minP = Math.min(...bars.map(b => b.l));
      let maxP = Math.max(...bars.map(b => b.h));
      const bracket = labState.replay.position || labState.replay.working;
      if (bracket) {
        minP = Math.min(minP, bracket.stop, bracket.target);
        maxP = Math.max(maxP, bracket.stop, bracket.target);
      }
      const pad = (maxP - minP) * 0.14 || 1;
      minP -= pad; maxP += pad;
      const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;
      const pitch = plotW / Math.max(1, bars.length);
      const bodyW = Math.min(30, Math.max(8, pitch * 0.52));

      const grid = [];
      for (let i = 0; i <= 4; i++) {
        const p = minP + (i / 4) * (maxP - minP);
        const y = yOf(p);
        grid.push(html`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" />`);
        grid.push(html`<text x="${W - padR + 6}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="10" font-family="JetBrains Mono, monospace">${p.toFixed(2)}</text>`);
      }

      const fvgSvg = [];
      if (labState.showFvg) {
        patterns.fvgs.forEach(f => {
          const x1 = padL + f.startIdx * pitch + pitch * 0.3;
          const yTop = yOf(f.top), yBot = yOf(f.bottom);
          const col = f.type === 'BISI' ? '#10B981' : '#F43F5E';
          fvgSvg.push(html`<rect x="${x1.toFixed(1)}" y="${yTop.toFixed(1)}" width="${(W - padR - x1).toFixed(1)}" height="${Math.max(2, yBot - yTop).toFixed(1)}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-opacity="0.45" stroke-width="1" />`);
          fvgSvg.push(html`<text x="${(x1 + 4).toFixed(1)}" y="${(yTop + 10).toFixed(1)}" fill="${col}" font-size="9" font-weight="700" font-family="JetBrains Mono, monospace">${f.type}</text>`);
        });
      }

      const swingSvg = [];
      if (labState.showSwings) {
        patterns.swings.forEach(sw => {
          const x1 = padL + sw.idx * pitch + pitch / 2;
          const y = yOf(sw.price);
          const col = sw.type === 'BSL' ? '#F59E0B' : '#38BDF8';
          swingSvg.push(html`<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-dasharray="4 3" stroke-width="1" opacity="0.7" />`);
        });
      }

      const candlesSvg = bars.map((b, idx) => {
        const cx = padL + idx * pitch + pitch / 2;
        const isBull = b.c >= b.o;
        const col = isBull ? '#10B981' : '#F43F5E';
        const hollow = !isBull && state.profile.colorblindCandles;   // CA-m2
        const yH = yOf(b.h), yL = yOf(b.l);
        const yT = yOf(Math.max(b.o, b.c)), yB = yOf(Math.min(b.o, b.c));
        return html`
          <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1.8" />
          <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yT.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(2.5, yB - yT).toFixed(1)}" rx="1.5" fill="${hollow ? '#0B0E14' : col}" stroke="${col}" stroke-width="${hollow ? 2 : 0}" />
          ${bars.length <= 16 || idx % Math.ceil(bars.length / 8) === 0 ? html`<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">${b.t}</text>` : ''}
        `;
      });

      let tradeSvg = '';
      if (bracket) {
        const entry = labState.replay.working ? bracket.entry : bracket.fillPrice;
        const drawL = (p, lbl, col) => html`<line x1="${padL}" y1="${yOf(p).toFixed(1)}" x2="${W - padR}" y2="${yOf(p).toFixed(1)}" stroke="${col}" stroke-width="1.8" /><text x="${W - padR - 4}" y="${(yOf(p) - 4).toFixed(1)}" text-anchor="end" fill="${col}" font-size="10" font-weight="700" font-family="JetBrains Mono, monospace">${lbl} ${p.toFixed(2)}</text>`;
        tradeSvg = [drawL(entry, 'ENTRY', '#38BDF8'), drawL(bracket.stop, 'SL', '#EF4444'), drawL(bracket.target, 'TP', '#10B981')];
      }

      return html`<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto rounded-xl bg-[#0B0E14] border border-[#262F40]">${grid}${fvgSvg}${swingSvg}${candlesSvg}${tradeSvg}</svg>`;
    }

    function renderLabView(container) {
      const visibleBars = labVisibleBars();
      const patterns = detectLabPatterns(visibleBars);
      const lastBar = visibleBars[visibleBars.length - 1];
      const summary = summarize(labState.replay.journal, { datasetId: labState.replay.datasetId });
      const totalTrades = summary.trades;
      const winRate = summary.winRate === null ? '0.0' : (summary.winRate * 100).toFixed(1);
      const expectancy = summary.expectancyR === null ? '0.00' : summary.expectancyR.toFixed(2);
      const pending = labState.replay.working;

      setHtml(container, html`
        <div class="space-y-6">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Validation Lab &amp; Futures CSV Replay</h1>
              <p class="text-sm text-gray-400 mt-1">Test ICT concepts without hindsight bias: step bar-by-bar, inspect auto-detected FVGs/Swings, or import your own CME futures CSV.</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <label class="btn-3d btn-sky px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer">
                📂 Import Futures CSV
                <input id="lab-csv-file" type="file" accept=".csv,.txt" class="hidden" />
              </label>
              <button id="lab-reset-btn" type="button" class="btn-3d btn-neutral px-3.5 py-2 rounded-xl text-xs font-bold">↺ Reset Replay</button>
            </div>
          </div>

          <!-- Frozen CME futures snapshot (CA-M9): frozen values, NOT live data. Open, high and
               prior close match the Dec 7, 2026 session; low and last are intraday values. -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] flex items-center justify-between gap-3">
              <div>
                <div class="text-[11px] font-mono text-emerald-400 font-bold uppercase">Frozen Snapshot, Not Live · ESZ6 (Dec '26 E-mini S&amp;P 500)</div>
                <div class="text-xs text-gray-400 mt-1 font-mono tabular-nums">Dec 6–7, 2026 Globex · Open: <span class="text-white">7,300.00</span> · High: <span class="text-emerald-400">7,331.00</span> · Low: <span class="text-rose-400">7,288.25</span></div>
                <div class="text-[10px] text-gray-400 mt-1">Static intraday values (low and last are not the final session values). Not a quote.</div>
              </div>
              <div class="text-right font-mono tabular-nums shrink-0">
                <div class="text-lg font-extrabold text-white">7,319.00</div>
                <div class="text-[11px] text-emerald-400">+14.00 (+0.19%)</div>
              </div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] flex items-center justify-between gap-3">
              <div>
                <div class="text-[11px] font-mono text-sky-400 font-bold uppercase">Frozen Snapshot, Not Live · NQZ26 (Dec '26 E-mini Nasdaq-100)</div>
                <div class="text-xs text-gray-400 mt-1 font-mono tabular-nums">Dec 6–7, 2026 Session · High: <span class="text-emerald-400">27,120.00</span> · Low: <span class="text-rose-400">26,621.50</span> · Prior: <span class="text-white">26,937.75</span></div>
                <div class="text-[10px] text-gray-400 mt-1">Static intraday values (low and last are not the final session values). Not a quote.</div>
              </div>
              <div class="text-right font-mono tabular-nums shrink-0">
                <div class="text-lg font-extrabold text-white">26,823.25</div>
                <div class="text-[11px] text-rose-400">-114.50 (-0.43%)</div>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Chart & Replay Controls -->
            <div class="lg:col-span-8 p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span id="lab-data-label" class="text-xs font-mono text-gray-300">${labState.dataLabel} (${visibleBars.length}/${labState.allBars.length} bars)</span>
                <div class="flex items-center gap-3 text-xs">
                  <label class="flex items-center gap-1.5 cursor-pointer text-gray-300"><input id="lab-toggle-fvg" type="checkbox" class="accent-emerald-500" ${labState.showFvg ? 'checked' : ''} /> Auto-FVG (${patterns.fvgs.length})</label>
                  <label class="flex items-center gap-1.5 cursor-pointer text-gray-300"><input id="lab-toggle-swings" type="checkbox" class="accent-amber-500" ${labState.showSwings ? 'checked' : ''} /> BSL/SSL (${patterns.swings.length})</label>
                </div>
              </div>

              ${renderLabChartSVG(visibleBars, patterns)}

              <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div class="font-mono text-xs text-gray-400 tabular-nums">
                  Current Bar (${lastBar.t}): O <span class="text-white">${lastBar.o.toFixed(2)}</span> · H <span class="text-emerald-400">${lastBar.h.toFixed(2)}</span> · L <span class="text-rose-400">${lastBar.l.toFixed(2)}</span> · C <span class="text-white">${lastBar.c.toFixed(2)}</span>
                </div>
                <button id="lab-step-btn" type="button" class="btn-3d btn-primary px-5 py-2 rounded-xl text-xs font-extrabold uppercase" ${atEnd(labState.replay) ? 'disabled' : ''}>
                  Step +1 Bar ▶
                </button>
              </div>
              ${pending ? html`<p class="text-[11px] font-mono text-amber-300">Pending limit order at ${pending.entry.toFixed(2)}: it fills only if a later bar trades through it.</p>` : ''}
            </div>

            <!-- Paper Execution & Expectancy Scorecard -->
            <div class="lg:col-span-4 space-y-4">
              <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
                <h3 class="font-bold text-sm text-white">Paper Trade &amp; Validation Logger</h3>
                <div class="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                  <div>
                    <label for="lab-dir" class="text-[10px] text-gray-400 uppercase">Direction</label>
                    <select id="lab-dir" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#6B7280] text-white">
                      <option value="long">LONG</option>
                      <option value="short">SHORT</option>
                    </select>
                  </div>
                  <div>
                    <label for="lab-entry" class="text-[10px] text-gray-400 uppercase">Entry (limit)</label>
                    <input id="lab-entry" type="number" step="0.25" value="${lastBar.c.toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#6B7280] text-white" />
                  </div>
                  <div>
                    <label for="lab-sl" class="text-[10px] text-gray-400 uppercase">Stop Loss</label>
                    <input id="lab-sl" type="number" step="0.25" value="${(lastBar.c - 10).toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#6B7280] text-white" />
                  </div>
                  <div>
                    <label for="lab-tp" class="text-[10px] text-gray-400 uppercase">Take Profit</label>
                    <input id="lab-tp" type="number" step="0.25" value="${(lastBar.c + 20).toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#6B7280] text-white" />
                  </div>
                </div>
                <button id="lab-place-trade" type="button" class="btn-3d btn-sky w-full py-2.5 rounded-xl text-xs font-extrabold uppercase">
                  Place Paper Order
                </button>
              </div>

              <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
                <div class="flex items-center justify-between">
                  <h3 class="font-bold text-sm text-white">Expectancy Scorecard</h3>
                  <span class="font-mono text-xs text-gray-400">${totalTrades} Trades</span>
                </div>
                <div class="grid grid-cols-2 gap-2 font-mono tabular-nums">
                  <div class="p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40]">
                    <div class="text-[10px] text-gray-400">Win Rate</div>
                    <div class="text-base font-bold text-emerald-400">${winRate}%</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40]">
                    <div class="text-[10px] text-gray-400">Expectancy</div>
                    <div class="text-base font-bold ${Number(expectancy) >= 0 ? 'text-sky-400' : 'text-rose-400'}">${expectancy}R</div>
                  </div>
                </div>
                <p class="text-[10px] text-gray-400 leading-relaxed">Unfilled limit orders and trades opened on already-seen bars are not scored (dataset ${labState.replay.datasetId.slice(0, 18)}…).</p>
              </div>
            </div>
          </div>
        </div>
      `);

      document.getElementById('lab-toggle-fvg').addEventListener('change', (e) => { labState.showFvg = e.target.checked; renderLabView(container); });
      document.getElementById('lab-toggle-swings').addEventListener('change', (e) => { labState.showSwings = e.target.checked; renderLabView(container); });
      document.getElementById('lab-reset-btn').addEventListener('click', () => {
        labState.replay = replayReset(labState.replay, { startIndex: Math.min(3, labState.allBars.length - 1) });
        renderLabView(container);
      });
      document.getElementById('lab-step-btn').addEventListener('click', () => {
        if (atEnd(labState.replay)) return;
        const { state: next, events } = replayStep(labState.replay);
        labState.replay = next;
        for (const ev of events) {
          if (ev.type === 'filled') {
            showToast(`Limit filled at ${ev.fill.price.toFixed(2)}`, 'info');
            playTone('tap');
          } else if (ev.type === 'closed') {
            const r = ev.record.r;
            showToast(`Paper trade closed (${ev.record.outcome.replace(/_/g, ' ')}): ${r > 0 ? '+' : ''}${r.toFixed(2)}R`, r > 0 ? 'success' : 'error');
            playTone(r > 0 ? 'correct' : 'wrong');
          } else if (ev.type === 'unfilled') {
            showToast('The limit order never traded through: 0 trades.', 'info');
          }
        }
        renderLabView(container);
      });
      document.getElementById('lab-place-trade').addEventListener('click', () => {
        const side = document.getElementById('lab-dir').value;
        const entry = parseFloat(document.getElementById('lab-entry').value);
        const stop = parseFloat(document.getElementById('lab-sl').value);
        const target = parseFloat(document.getElementById('lab-tp').value);
        if ([entry, stop, target].some(Number.isNaN)) return;
        try {
          labState.replay = placeOrder(labState.replay, { side, type: 'limit', entry, stop, target });
        } catch (err) {
          showToast(`Invalid ${side.toUpperCase()} levels: check Entry, SL, and TP order.`, 'error');
          return;
        }
        showToast(`Paper ${side.toUpperCase()} limit placed @ ${entry.toFixed(2)}`, 'info');
        renderLabView(container);
      });
      document.getElementById('lab-csv-file').addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const parsed = parseFuturesCSV(String(reader.result || ''));
          if (parsed.length < 4) {
            showToast('Could not parse CSV. Expected Date,Open,High,Low,Close rows.', 'error');
            return;
          }
          loadLabBars(parsed.slice(-60), `Imported CSV: ${file.name}`, file.name);
          showToast(`Loaded ${labState.allBars.length} bars from ${file.name}!`, 'success');
          renderLabView(container);
        };
        reader.readAsText(file);
      });
    }

    // Source ids as short references with the source's publisher and title on hover.
    // No links here: content/sources.json cited_by_app tracks the URLs the app links.
    function sourceRefs(ids) {
      return ids.map((id, i) => {
        const s = SOURCES_BY_ID.get(id);
        return html`${i ? ', ' : ''}<abbr title="${s ? `${s.publisher}: ${s.title}` : 'unregistered source'}">${id}</abbr>`;
      });
    }

    // Window display name by id (killzone convention list), for the variants line.
    function killzoneName(id) {
      const w = WINDOWS.killzones.convention.find(x => x.id === id);
      return w ? w.name : id;
    }

    function renderVaultView(container) {
      const KZ = WINDOWS.killzones;
      const macroVariantSources = [...new Set(WINDOWS.macros.variant_lists.flatMap(v => v.sources))];
      // The OTE band is a policy value (content/curriculum.json policy.ote, CU-14), not a
      // number typed into the view. The fallback keeps the legacy content adapter working.
      const OTE = POLICY.ote || { low: 0.62, high: 0.79, sweetSpot: 0.705 };
      setHtml(container, html`
        <div class="max-w-4xl mx-auto space-y-6">
          <div>
            <h1 class="text-2xl font-extrabold text-white">ICT &amp; Smart Money Reference Vault</h1>
            <p class="text-sm text-gray-400 mt-1">${NOTICES.vault_subtitle.text}</p>
            <div role="note" data-notice="vault_banner" class="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs leading-relaxed">
              <strong>${NOTICES.vault_banner.title}.</strong> ${NOTICES.vault_banner.text}
              <span class="text-gray-400">(Source: ${sourceRefs(NOTICES.vault_banner.sources)})</span>
              <button id="vault-about-btn" type="button" class="font-bold text-amber-300 hover:underline">About this app</button>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]" data-windows="killzones">
              <div class="text-xs font-mono text-emerald-400 uppercase font-bold mb-2">Killzones · ${TIME_LABEL} · ${KZ.label}</div>
              <div class="space-y-2 text-xs sm:text-sm font-mono tabular-nums">
                ${KZ.convention.map(w => html`<div class="flex justify-between py-1 border-b border-[#262F40]/60"><span class="text-gray-300">${w.name}</span><span class="text-white font-bold">${w.start} – ${w.end}</span></div>`)}
                ${KZ.unsourced_legacy_windows.map(w => html`<div class="flex justify-between py-1"><span class="text-gray-300">NY Lunch (some educators avoid it; no source located)</span><span class="text-rose-400 font-bold">${w.start} – ${w.end}</span></div>`)}
              </div>
              <p class="text-[11px] text-gray-400 pt-2">Variants: ${KZ.variants.map((v, i) => html`${i ? '; ' : ''}${killzoneName(v.window_id)} ${v.start}–${v.end} (${sourceRefs(v.sources)})`)}.</p>
              <p class="text-[11px] text-gray-400 pt-1">${NOTICES.time_label.text}</p>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]" data-windows="silver_bullet_macros">
              <div class="text-xs font-mono text-sky-400 uppercase font-bold mb-2">Silver Bullet &amp; Macro Windows · ${TIME_LABEL}</div>
              <div class="space-y-2 text-xs sm:text-sm">
                ${WINDOWS.silver_bullet.list.map(w => html`<p class="text-gray-300"><strong class="text-white">${w.name}:</strong> <span class="font-mono text-sky-300">${w.start} – ${w.end}</span></p>`)}
                <p class="text-gray-400 text-xs pt-2 border-t border-[#262F40]/60">
                  <strong>Macros (${WINDOWS.macros.label}, ${sourceRefs([...new Set(WINDOWS.macros.list.flatMap(w => w.sources))])}; other sources differ, ${sourceRefs(macroVariantSources)}):</strong>
                  <span class="font-mono text-amber-300">${WINDOWS.macros.list.map(w => `${w.start}–${w.end}`).join(', ')}</span>.
                </p>
              </div>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-amber-400 uppercase font-bold mb-2">PD Arrays &amp; Fibonacci OTE</div>
              <ul class="space-y-2 text-xs sm:text-sm text-gray-300">
                <li>• <strong>BISI / SIBI (FVG):</strong> 3-candle gap where C1 &amp; C3 wicks do not overlap. <strong>50% CE</strong> is the key validation midpoint.</li>
                <li>• <strong>Order Block (OB):</strong> Last opposing close candle before displacement + BOS/MSS.</li>
                <li>• <strong>Breaker vs. Mitigation:</strong> In this app's definition a Breaker forms after a liquidity sweep; a Mitigation Block does not. That naming difference is a convention, not a proven probability ranking.</li>
                <li>• <strong>OTE Zone:</strong> <span class="font-mono text-amber-300">${OTE.low} – ${OTE.high}</span> retracement (sweet spot <span class="font-mono text-amber-300">${OTE.sweetSpot}</span>) inside Discount (&lt;50%) for longs or Premium (&gt;50%) for shorts. A convention, not a tested edge.</li>
              </ul>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-violet-400 uppercase font-bold mb-2">ICT 2022 Model Checklist</div>
              <ol class="space-y-2 text-xs sm:text-sm text-gray-300 list-decimal list-inside">
                <li>Wait for an active <strong>Killzone</strong> or Macro window.</li>
                <li>Spot an HTF <strong>Liquidity Sweep</strong> (BSL or SSL).</li>
                <li>Confirm <strong>Displacement + MSS</strong> (body close beyond swing).</li>
                <li>Enter on retracement into the <strong>FVG / OTE</strong> in Premium/Discount.</li>
                <li>Target opposing <strong>External Range Liquidity</strong> (${POLICY.risk.min_rr_label}+ R:R, 0.5%–1% risk).</li>
              </ol>
            </div>
          </div>

          <!-- Interactive Futures Risk & Drawdown Calculator -->
          <div class="p-5 sm:p-6 rounded-2xl bg-[#131822] border border-rose-500/35 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="text-xs font-mono text-rose-400 uppercase font-bold">${NOTICES.risk_calculator.kicker}</div>
                <h2 class="text-lg font-extrabold text-white">Futures Position Size &amp; Drawdown Calculator</h2>
              </div>
              <span class="text-xs font-mono text-gray-400">Fixed Fractional Model</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs tabular-nums">
              <div>
                <label for="calc-equity" class="text-[10px] text-gray-400 uppercase">Account Equity ($)</label>
                <input id="calc-equity" type="number" value="50000" step="1000" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white" />
              </div>
              <div>
                <label for="calc-risk-pct" class="text-[10px] text-gray-400 uppercase">Risk % / Trade</label>
                <input id="calc-risk-pct" type="number" value="1.0" step="0.25" min="0.1" max="10" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white" />
              </div>
              <div>
                <label for="calc-inst" class="text-[10px] text-gray-400 uppercase">Futures Contract</label>
                <select id="calc-inst" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white">
                  <option value="50">ES ($50/pt)</option>
                  <option value="5">MES ($5/pt)</option>
                  <option value="20">NQ ($20/pt)</option>
                  <option value="2">MNQ ($2/pt)</option>
                </select>
              </div>
              <div>
                <label for="calc-sl-pts" class="text-[10px] text-gray-400 uppercase">Stop Loss (Pts)</label>
                <input id="calc-sl-pts" type="number" value="5" step="0.5" min="0.5" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white" />
              </div>
            </div>
            <div id="calc-output" class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 font-mono tabular-nums"></div>
            <p class="text-[11px] text-amber-200" data-notice="risk_calculator">${NOTICES.risk_calculator.warning}</p>
          </div>
        </div>
      `);

      const updateRiskCalc = () => {
        // 0 means 0 (CA-m3): no silent floors that turn a 0% risk into a trade.
        const eq = Math.max(0, parseFloat(document.getElementById('calc-equity').value) || 0);
        const rPct = Math.max(0, parseFloat(document.getElementById('calc-risk-pct').value) || 0);
        const ptVal = Math.max(0, parseFloat(document.getElementById('calc-inst').value) || 0);
        const slPts = Math.max(0, parseFloat(document.getElementById('calc-sl-pts').value) || 0);
        // src/analysis/risk.js owns the maths (P3-02).
        const sizing = positionSize({ equity: eq, riskPct: rPct, pointValue: ptVal, stopPoints: slPts });
        const { drawdownPct: dd10, recoveryPct: rec10 } = streakDrawdown(rPct, 10);
        setHtml(document.getElementById('calc-output'), html`
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Max Risk ($)</div>
            <div class="text-base font-bold text-rose-400 mt-0.5">$${sizing.maxRiskUsd.toLocaleString('en-US', {maximumFractionDigits: 2})}</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Contracts (Floor)</div>
            <div class="text-base font-bold text-emerald-400 mt-0.5">${sizing.contracts}</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">10-Loss Streak DD</div>
            <div class="text-base font-bold text-amber-400 mt-0.5">-${dd10.toFixed(1)}%</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Gain to Recover</div>
            <div class="text-base font-bold text-sky-400 mt-0.5">+${rec10.toFixed(1)}%</div>
          </div>
        `);
        const output = document.getElementById('calc-output');
        const actual = document.createElement('p');
        actual.className = 'col-span-2 sm:col-span-4 text-[11px] font-mono text-gray-300';
        actual.dataset.riskDetail = 'actual';
        actual.textContent = sizing.contracts > 0
          ? `Actual planned risk: $${sizing.plannedRiskUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} `
            + `(${((sizing.plannedRiskUsd / (eq || 1)) * 100).toFixed(2)}% of equity); unused budget $${sizing.unusedUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}.`
          : '0 contracts: your risk budget is smaller than the risk of one contract at this stop.';
        if (sizing.contracts === 0) actual.className += ' text-rose-300';
        output.appendChild(actual);
      };
      document.getElementById('vault-about-btn')?.addEventListener('click', () => showHonestyNotice());
      ['calc-equity', 'calc-risk-pct', 'calc-inst', 'calc-sl-pts'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updateRiskCalc);
      });
      updateRiskCalc();
    }

    function cloudStatusText(s) {
      if (s.error) return s.error;
      if (s.notice) return s.notice;
      switch (s.status) {
        case 'unconfigured': return 'Cloud sync is not configured in this build. Your progress is saved in this browser.';
        case 'signed-out': return 'Sign in to keep your progress in your account and sync it to your other devices.';
        case 'confirm-email': return `Check ${s.email || 'your inbox'} to confirm the account, then sign in.`;
        case 'syncing': return 'Syncing your progress…';
        case 'synced': return s.lastSyncAt ? `Last synced ${new Date(s.lastSyncAt).toLocaleString()}` : 'Your progress is synced.';
        case 'error': return 'Cloud sync failed. Your progress is still saved in this browser.';
        default: return 'Your progress is saved in this browser.';
      }
    }

    function renderCloudCard() {
      const s = cloud.getState();
      const signedIn = Boolean(s.email) && s.status !== 'signed-out' && s.status !== 'confirm-email';
      const isError = s.status === 'error' || Boolean(s.error);
      const isNotice = !isError && Boolean(s.notice);
      const tone = isError ? 'border-rose-500/40' : s.status === 'synced' ? 'border-emerald-500/40' : 'border-[#262F40]';
      const message = html`<p id="cloud-status" role="status" aria-live="polite" class="text-xs ${isError ? 'text-rose-300' : isNotice ? 'text-emerald-300' : 'text-gray-300'}">${cloudStatusText(s)}</p>`;
      const body = s.status === 'unconfigured' ? html`
        <p class="text-xs text-gray-400 leading-relaxed">An account is optional. To turn it on, fill <code class="text-sky-300">src/auth-config.js</code> (see <code class="text-sky-300">docs/CLOUD_SYNC.md</code>). Everything else in the app already works without it.</p>
      ` : signedIn ? html`
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-sm font-bold text-white">Signed in</div>
            <div id="cloud-email-shown" class="text-xs font-mono text-emerald-300 break-all">${s.email}</div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="cloud-sync-now" type="button" class="btn-3d btn-sky px-3 py-2 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Sync now</button>
            <button id="cloud-signout" type="button" class="btn-3d btn-neutral px-3 py-2 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Sign out</button>
          </div>
        </div>
        ${message}
        <p class="text-[11px] text-gray-400 leading-relaxed">Every sync merges both saves: completed lessons, badges, XP and stats are kept, never overwritten by a device that synced later.</p>
        <button id="cloud-delete" type="button" class="text-[11px] font-semibold text-rose-300 hover:underline" ${s.busy ? 'disabled' : ''}>Delete account and cloud save</button>
      ` : html`
        <form id="cloud-form" class="space-y-3" novalidate>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label class="block">
              <span class="text-[10px] font-mono uppercase text-gray-400">Email</span>
              <input id="cloud-email" type="email" inputmode="email" autocomplete="email" required
                     class="mt-1 w-full p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white text-sm" />
            </label>
            <label class="block">
              <span class="text-[10px] font-mono uppercase text-gray-400">Password (6+ characters)</span>
              <input id="cloud-password" type="password" autocomplete="current-password" required minlength="6"
                     class="mt-1 w-full p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white text-sm" />
            </label>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="cloud-signin-btn" type="submit" class="btn-3d btn-primary px-4 py-2.5 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Sign in</button>
            <button id="cloud-signup-btn" type="button" class="btn-3d btn-neutral px-4 py-2.5 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Create account</button>
            <button id="cloud-forgot" type="button" class="btn-3d btn-neutral px-4 py-2.5 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Forgot password?</button>
            ${s.status === 'confirm-email' && s.email ? html`
              <button id="cloud-resend" type="button" class="btn-3d btn-neutral px-4 py-2.5 rounded-xl text-xs font-bold" ${s.busy ? 'disabled' : ''}>Resend confirmation</button>
            ` : ''}
          </div>
          ${message}
          <p class="text-[11px] text-gray-400 leading-relaxed">The password goes only to the account service; this app stores a session token in your browser. You can keep using the app without an account.</p>
        </form>
      `;
      return html`
        <section id="cloud-card" data-cloud-status="${s.status}" class="p-5 rounded-2xl bg-[#131822] border ${tone} space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-white">Account &amp; cloud sync</h2>
            <span class="text-[10px] font-mono uppercase ${isError ? 'text-rose-400' : s.status === 'synced' ? 'text-emerald-400' : 'text-gray-400'}">${s.status}</span>
          </div>
          ${body}
          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#262F40]">
            <button id="cloud-privacy" type="button" class="text-[11px] font-semibold text-sky-300 hover:underline">Privacy and your data</button>
            <a id="feedback-link" href="${FEEDBACK_URL}" target="_blank" rel="noopener noreferrer"
               class="text-[11px] font-semibold text-sky-300 hover:underline">Send feedback</a>
          </div>
        </section>
      `;
    }

    function renderProfileView(container) {
      const doneCount = getAllLessonsFlat().filter(x => state.progression.completedLessons[x.lesson.id]).length;
      const totalLessons = getAllLessonsFlat().length;
      setHtml(container, html`
        <div class="max-w-4xl mx-auto space-y-6">
          <div class="p-6 rounded-2xl bg-[#131822] border border-[#262F40] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Trader Profile &amp; Achievements</h1>
              <p class="text-sm text-gray-400 mt-1">${cloud.getState().email ? 'Progress is saved to your account and this browser.' : 'Progress is saved automatically in your browser.'}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button id="export-save-btn" type="button" class="btn-3d btn-sky px-3.5 py-2 rounded-xl text-xs font-bold">
                ⬇ Export Save (.json)
              </button>
              <label class="btn-3d btn-neutral px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer">
                ⬆ Import Save
                <input id="import-save-input" type="file" accept=".json" class="hidden" />
              </label>
              <button id="reset-progress-btn" type="button" class="px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/40 text-rose-300 hover:bg-rose-500/20 text-xs font-bold transition">
                Reset Progress
              </button>
            </div>
          </div>

          ${renderCloudCard()}

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums">
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Total XP</div>
              <div class="text-2xl font-bold text-sky-400 mt-1">⚡ ${state.profile.xp}</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Daily Streak</div>
              <div class="text-2xl font-bold text-orange-400 mt-1">🔥 ${displayedStreak()}d</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Lessons Done</div>
              <div class="text-2xl font-bold text-emerald-400 mt-1">${doneCount}/${totalLessons}</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Best Sim R:R</div>
              <div class="text-2xl font-bold text-amber-400 mt-1">${state.stats.bestSetupRR ? '1:' + state.stats.bestSetupRR.toFixed(1) : '—'}</div>
            </div>
          </div>

          <div class="p-6 rounded-2xl bg-[#131822] border border-[#262F40]">
            <h2 class="text-lg font-bold text-white mb-4">Achievement Badges</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              ${BADGES.map(b => {
                const unlocked = state.badges.includes(b.id);
                return html`
                  <div class="p-4 rounded-xl border ${unlocked ? 'bg-amber-500/10 border-amber-500/40' : 'bg-[#0B0E14] border-[#262F40]'}">
                    <div class="flex items-center gap-3">
                      <div class="text-2xl ${unlocked ? '' : 'grayscale'}" aria-hidden="true">${b.icon}</div>
                      <div>
                        <div class="font-bold text-sm ${unlocked ? 'text-white' : 'text-gray-300'}">${b.title}${unlocked ? '' : html`<span class="sr-only">, not earned yet</span>`}</div>
                        <div class="text-xs text-gray-400 mt-0.5">${b.desc}</div>
                      </div>
                    </div>
                  </div>
                `;
              })}
            </div>
          </div>
        </div>
      `);

      document.getElementById('export-save-btn')?.addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ict-lingo-save-${getTodayISO()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Save file exported! Keep it to restore progress anytime.', 'success');
      });

      // Import goes through the same validation as boot (CA-B3), with a size limit.
      document.getElementById('import-save-input')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!checkSaveFileSize(file.size)) {
          showToast(`Save file is too large (${(file.size / 1024).toFixed(0)} KB). ICT Lingo saves are under ${Math.round(MAX_SAVE_BYTES / 1024)} KB.`, 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const result = parseImportedSave(String(reader.result || ''), CURRICULUM_INDEX);
          if (!result.ok) {
            showToast('Could not read save file. Please select a valid ICT Lingo .json backup.', 'error');
            return;
          }
          state = result.state;
          dropUnearnedBadges(state);
          saveState();
          renderMain();
          showToast('Progress restored successfully!', 'success');
        };
        reader.onerror = () => showToast('Could not read save file. Please select a valid ICT Lingo .json backup.', 'error');
        reader.readAsText(file);
      });

      document.getElementById('reset-progress-btn')?.addEventListener('click', () => {        showModal(html`
          <h3 class="text-lg font-extrabold text-white">Reset All Progress?</h3>
          <p class="text-sm text-gray-300 mt-2">This will clear your XP, streak, badges, and completed lessons.</p>
          <div class="flex gap-3 mt-5">
            <button id="modal-cancel" data-dialog-dismiss type="button" class="btn-3d btn-neutral flex-1 py-2.5 rounded-xl font-bold text-sm">Cancel</button>
            <button id="modal-confirm-reset" type="button" class="btn-3d btn-danger flex-1 py-2.5 rounded-xl font-bold text-sm">Reset</button>
          </div>
        `);
        document.getElementById('modal-cancel').onclick = closeModal;
        document.getElementById('modal-confirm-reset').onclick = () => {
          // A fresh copy of the (frozen) defaults, never a shared reference (CA-M4).
          state = createDefaultState(CURRICULUM_INDEX);
          saveState();
          closeModal();
          renderMain();
          showToast('Progress reset.', 'info');
        };
      });

      // Account card (PLAN D10). Values are read before any await because a status change
      // re-renders this view (and replaces these nodes).
      const cloudEmail = () => document.getElementById('cloud-email')?.value.trim() || '';
      const cloudPassword = () => document.getElementById('cloud-password')?.value || '';
      const credentials = () => ({ email: cloudEmail(), password: cloudPassword() });

      document.getElementById('cloud-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const { email, password } = credentials();
        if (!email || password.length < 6) {
          showToast('Enter your email and a password of at least 6 characters.', 'error');
          return;
        }
        const result = await cloud.signIn(email, password);
        if (result.ok) showToast('Signed in. Your progress is synced.', 'success');
      });

      document.getElementById('cloud-signup-btn')?.addEventListener('click', async () => {
        const { email, password } = credentials();
        if (!email || password.length < 6) {
          showToast('Enter your email and a password of at least 6 characters.', 'error');
          return;
        }
        // Help password managers treat this as a new secret, not the current one.
        document.getElementById('cloud-password')?.setAttribute('autocomplete', 'new-password');
        const result = await cloud.signUp(email, password);
        if (result.ok && result.needsConfirmation) {
          showToast('Account created. Check your email to confirm it, then sign in.', 'info');
        } else if (result.ok) {
          showToast('Account created. Your progress is synced.', 'success');
        }
      });

      document.getElementById('cloud-forgot')?.addEventListener('click', async () => {
        const email = cloudEmail();
        if (!email) {
          showToast('Enter your email address first, then choose Forgot password.', 'error');
          return;
        }
        await cloud.requestPasswordReset(email);
      });

      document.getElementById('cloud-resend')?.addEventListener('click', async () => {
        const email = cloud.getState().email;
        if (email) await cloud.resendConfirmation(email);
      });

      document.getElementById('cloud-sync-now')?.addEventListener('click', async () => {
        const result = await cloud.syncNow();
        if (result.ok) showToast('Progress synced.', 'success');
      });

      document.getElementById('cloud-signout')?.addEventListener('click', async () => {
        await cloud.signOut();
        showToast('Signed out. Progress stays on this device.', 'info');
      });

      document.getElementById('cloud-delete')?.addEventListener('click', () => {
        showModal(html`
          <div class="text-center">
            <h3 class="text-xl font-extrabold text-white">Delete your account?</h3>
            <p class="text-sm text-gray-300 mt-2">This deletes the account and the cloud save. Progress on this device stays until you also choose Reset Progress.</p>
            <div class="flex flex-col gap-2.5 mt-5">
              <button id="modal-delete-cancel" data-dialog-dismiss type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm">Keep my account</button>
              <button id="modal-delete-account" type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm text-rose-300">Delete account</button>
            </div>
          </div>
        `);
        document.getElementById('modal-delete-cancel').onclick = closeModal;
        document.getElementById('modal-delete-account').onclick = async () => {
          closeModal();
          const result = await cloud.deleteAccount();
          if (result.ok) showToast('Account deleted.', 'success');
        };
      });

      document.getElementById('cloud-privacy')?.addEventListener('click', showPrivacyNotice);
    }

    // =========================================================================
    // 6. LESSON PLAYER ENGINE
    // =========================================================================
    let session = null;
    let lessonReturnFocus = null;

    function randomSeed() {
      try {
        return crypto.getRandomValues(new Uint32Array(1))[0];
      } catch (e) {
        return Math.floor(Math.random() * 4294967296);
      }
    }

    function startLesson(unit, lesson, isPracticeRefill = false) {
      if (state.profile.hearts <= 0 && !isPracticeRefill) {
        openPracticeRefill();
        return;
      }
      if (!session) lessonReturnFocus = document.activeElement;
      session = engine.createSession({
        unit,
        lesson,
        isPracticeRefill,
        seed: randomSeed(),   // option order for this attempt (CA-M3)
        hearts: isPracticeRefill ? REFILL_DRILL.sessionHearts : state.profile.hearts,
      });

      shell.showLessonOverlay();
      renderExercise();
      focusLessonStage();
      // Record a curriculum lesson in the URL/history (P3-01): Back closes it, the URL
      // deep-links to it. A no-op when the route already says so (deep link, Back/Forward).
      if (!isPracticeRefill) navigate({ name: 'lesson', params: { id: lesson.id } });
    }

    // fromRoute: the router is already on the new route (Back button, deep link, nav), so
    // only the player closes. Otherwise (close button, Escape, a dialog button) the lesson
    // route is left too.
    function closeLesson({ fromRoute = false } = {}) {
      session = null;
      shell.hideLessonOverlay();
      if (!fromRoute) leaveLessonRoute();
      renderMain();
      restoreFocusAfterLesson();
    }

    // Close button / Escape (ux_spec dialog_semantics): before any answer was checked the
    // lesson closes at once; afterwards a confirm dialog asks first ("Keep learning" is the
    // default and the Escape action).
    function requestCloseLesson() {
      if (!session || isModalOpen()) return;
      const answered = session.index > 0 || session.checked;
      if (!answered || session.finished) {
        closeLesson();
        return;
      }
      showModal(html`
        <div class="text-center">
          <h3 class="text-xl font-extrabold text-white">Quit this lesson?</h3>
          <p class="text-sm text-gray-300 mt-2">Your answers in this attempt will not be saved.</p>
          <div class="flex flex-col gap-2.5 mt-5">
            <button id="modal-keep-learning" type="button" data-dialog-dismiss class="btn-3d btn-primary w-full py-3 min-h-[48px] rounded-xl font-bold text-sm">Keep learning</button>
            <button id="modal-quit-lesson" type="button" class="btn-3d btn-neutral w-full py-2.5 min-h-[48px] rounded-xl font-bold text-sm">Quit lesson</button>
          </div>
        </div>
      `);
      document.getElementById('modal-keep-learning').onclick = closeModal;
      document.getElementById('modal-quit-lesson').onclick = () => {
        closeModal();
        closeLesson();
      };
    }

    function focusLessonStage() {
      const scroller = document.getElementById('lesson-scroll');
      if (scroller) scroller.scrollTop = 0;   // each exercise starts at the top (small screens)
      document.getElementById('lesson-stage')?.focus({ preventScroll: true });
    }

    // The element that opened the lesson was re-rendered by renderMain(); find its twin.
    function restoreFocusAfterLesson() {
      const prev = lessonReturnFocus;
      lessonReturnFocus = null;
      let target = null;
      if (prev && prev.dataset && prev.dataset.lessonId) {
        target = document.querySelector(`[data-lesson-id="${CSS.escape(prev.dataset.lessonId)}"]`);
      } else if (prev && prev.id) {
        target = document.getElementById(prev.id);
      }
      if (!target || target.getClientRects().length === 0) target = shell.fallbackFocus();   // never <body>
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }

    function getComboMultiplier(combo) {
      return comboMultiplier(combo);
    }

    function currentExercise() {
      return session ? session.lesson.exercises[session.index] : undefined;
    }

    // Options in this attempt's shuffled order (same order on every re-render).
    function displayedOptions(ex) {
      return engine.displayedOptions(session, ex);
    }

    function renderExercise({ focusCandle = null } = {}) {
      const ex = currentExercise();
      if (!ex) return;
      const total = session.lesson.exercises.length;
      const pct = Math.round((session.index / total) * 100);

      document.getElementById('lesson-progress-bar').style.width = `${pct}%`;
      document.getElementById('lesson-progress')?.setAttribute('aria-valuenow', String(pct));
      document.getElementById('lesson-progress')?.setAttribute('aria-valuetext', `Question ${session.index + 1} of ${total}`);
      document.getElementById('lesson-dialog-title').textContent = `${session.lesson.title}, question ${session.index + 1} of ${total}`;
      document.getElementById('lesson-hearts').textContent = session.hearts;

      const mult = getComboMultiplier(session.combo);
      const comboPill = document.getElementById('lesson-combo-pill');
      if (mult > 1) {
        comboPill.classList.remove('hidden');
        comboPill.textContent = `${mult}x COMBO`;
      } else {
        comboPill.classList.add('hidden');
      }

      // Reset footer
      document.getElementById('lesson-feedback-content').classList.add('hidden');
      document.getElementById('lesson-submit-btn').classList.remove('hidden');
      document.getElementById('lesson-continue-btn').classList.add('hidden');

      const stage = document.getElementById('lesson-stage');
      const guide = LESSON_GUIDES[session.lesson.id];
      const guideHtml = guide ? html`
        <div class="mb-3">
          <button id="toggle-concept-guide-btn" type="button" class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#131822] border border-sky-500/40 hover:bg-[#1C2331] text-sky-300 text-xs font-bold transition">
            <span>📖</span>
            <span>${session.showGuide ? 'Hide Concept Guide' : 'Learn Concept Before Answering'}</span>
          </button>
          ${session.showGuide ? html`
            <div class="mt-2.5 p-4 rounded-2xl bg-[#131822] border border-sky-500/40 space-y-2.5 text-xs sm:text-sm animate-slide-up">
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono text-[11px] uppercase tracking-wider text-sky-400 font-bold">Concept Briefing · ${session.lesson.title}</span>
                <a href="${safeUrl(guide.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="text-[11px] text-emerald-400 hover:underline font-semibold">Source: ${guide.sourceLabel} ↗</a>
              </div>
              <p class="text-gray-200 leading-relaxed">${guide.summary}</p>
              <ul class="space-y-1 text-gray-300 list-disc list-inside">
                ${guide.rules.map(r => html`<li>${r}</li>`)}
              </ul>
              <div class="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
                <strong>Invalidation:</strong> ${guide.invalidation}
              </div>
            </div>
          ` : ''}
        </div>
      ` : '';

      if (ex.type === 'multiple_choice') {
        const optsHtml = displayedOptions(ex).map((opt, i) => {
          const isSel = session.selectedOption === opt.id;
          let cls = 'bg-[#131822] border-[#262F40] hover:bg-[#1C2331] text-gray-200';
          if (session.checked) {
            if (opt.isCorrect) cls = 'bg-emerald-500/15 border-emerald-500 text-emerald-200';
            else if (isSel && !opt.isCorrect) cls = 'bg-rose-500/15 border-rose-500 text-rose-200';
            else cls = 'bg-[#131822] border-[#262F40] text-gray-400';
          } else if (isSel) {
            cls = 'bg-sky-500/15 border-sky-400 text-white';
          }

          return html`
            <button type="button" data-opt-id="${opt.id}" class="mc-opt-btn w-full text-left p-4 rounded-xl border-2 transition flex items-start gap-3 ${cls}" ${session.checked ? 'disabled' : ''}>
              <span class="w-7 h-7 rounded-lg bg-[#0B0E14] border border-[#262F40] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">${i + 1}</span>
              <span class="text-sm sm:text-base font-medium leading-snug">${opt.text}</span>
            </button>
          `;
        });

        setHtml(stage, html`${guideHtml}
          <div class="py-4 space-y-5">
            <div class="text-xs font-mono uppercase tracking-wider text-sky-400 font-bold">${session.lesson.title} · Question ${session.index + 1}/${total}</div>
            <h2 class="text-lg sm:text-2xl font-extrabold text-white leading-snug">${ex.prompt}</h2>
            <div class="grid grid-cols-1 gap-3">${optsHtml}</div>
          </div>
        `);

        stage.querySelectorAll('.mc-opt-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session = engine.selectOption(session, btn.dataset.optId);
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = !session.selectedOption;
      }

      else if (ex.type === 'chart_spotter') {
        const { svg } = renderChart(ex, {
          selectedCandle: session.selectedCandle,
          revealTarget: session.revealTarget,
          wrongCandle: session.wrongCandle
        });
        const sel = session.selectedCandle !== null ? ex.candles[session.selectedCandle] : null;

        setHtml(stage, html`${guideHtml}
          <div class="py-3 space-y-4">
            <div class="flex items-center justify-between">
              <span class="text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold">Chart Spotter · ${ex.symbol}</span>
              <span class="text-xs font-mono text-gray-400">Question ${session.index + 1}/${total}</span>
            </div>
            <h2 class="text-base sm:text-xl font-extrabold text-white leading-snug">${ex.prompt}</h2>
            <div class="p-2 sm:p-3 rounded-2xl bg-[#131822] border border-[#262F40]">
              ${chartNote(ex)}
              ${svg}
              <div id="chart-hover-readout" class="mt-2 px-2 text-xs font-mono text-gray-400 flex flex-wrap justify-between gap-2">
                <span>${sel ? `Selected: ${sel.t} (O:${sel.o} H:${sel.h} L:${sel.l} C:${sel.c})` : 'Tap any candle on the chart to select it.'}</span>
              </div>
            </div>
          </div>
        `);

        stage.querySelectorAll('.candle-group').forEach(g => {
          g.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session = engine.selectCandle(session, Number(g.dataset.idx));
            renderExercise();
          });
        });

        // Keyboard path (CA-M10): Tab reaches the chart, arrows move between candles,
        // Enter/Space picks one. Focus is restored to the same candle after the re-render.
        attachCandleKeyboard(document.getElementById('exercise-chart-svg'), {
          count: ex.candles.length,
          selected: session.selectedCandle,
          onSelect: (idx) => {
            if (session.checked) return;
            playTone('tap');
            session = engine.selectCandle(session, idx);
            renderExercise({ focusCandle: idx });
          },
        });
        if (focusCandle !== null) {
          document.querySelector(`#exercise-chart-svg .candle-group[data-idx="${focusCandle}"]`)
            ?.focus({ preventScroll: true });
        }

        document.getElementById('lesson-submit-btn').disabled = session.selectedCandle === null;
      }

      else if (ex.type === 'sequence') {
        if (!session.shuffledSeq) {
          // Seeded Fisher–Yates (CA-m5): stable while this exercise is on screen, unbiased, and
          // different per attempt. Slots adapt to the exercise length instead of a fixed 4.
          session.shuffledSeq = shuffle([...ex.correctOrder],
            mulberry32(hashSeed(`${session.seed}:${session.index}:${ex.id}:seq`)));
        }
        const remaining = session.shuffledSeq.filter(item => !session.seqChosen.includes(item));

        setHtml(stage, html`${guideHtml}
          <div class="py-4 space-y-5">
            <div class="text-xs font-mono uppercase tracking-wider text-amber-400 font-bold">Sequence Builder · Question ${session.index + 1}/${total}</div>
            <h2 class="text-lg sm:text-2xl font-extrabold text-white leading-snug">${ex.prompt}</h2>

            <div class="space-y-2 p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-gray-400 mb-2">Your Order (tap to remove):</div>
              ${Array.from({ length: ex.correctOrder.length }, (_, i) => i).map(slotIdx => {
                const val = session.seqChosen[slotIdx];
                return val
                  ? html`<button type="button" data-remove-idx="${slotIdx}" class="seq-remove-btn w-full text-left p-3 rounded-xl bg-sky-500/15 border border-sky-400/60 text-white text-sm font-medium flex items-center gap-3">
                      <span class="w-6 h-6 rounded-md bg-sky-500 text-sky-950 font-mono text-xs font-bold flex items-center justify-center shrink-0">${slotIdx + 1}</span>
                      <span>${val}</span>
                    </button>`
                  : html`<div class="p-3 rounded-xl border border-dashed border-[#262F40] text-gray-400 text-xs font-mono flex items-center gap-3">
                      <span class="w-6 h-6 rounded-md bg-[#0B0E14] text-gray-400 font-mono text-xs font-bold flex items-center justify-center">${slotIdx + 1}</span>
                      <span>Select step ${slotIdx + 1} below...</span>
                    </div>`;
              })}
            </div>

            <div class="flex flex-wrap gap-2">
              ${remaining.map(item => html`
                <button type="button" data-seq-val="${item}" class="seq-add-btn btn-3d btn-neutral px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-left">
                  ${item}
                </button>
              `)}
            </div>
          </div>
        `);

        stage.querySelectorAll('.seq-add-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session = engine.addSequenceItem(session, btn.dataset.seqVal);
            renderExercise();
          });
        });

        stage.querySelectorAll('.seq-remove-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session = engine.removeSequenceItem(session, Number(btn.dataset.removeIdx));
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = session.seqChosen.length !== ex.correctOrder.length;
      }

      else if (ex.type === 'trade_setup') {
        const { svg, meta } = renderChart(ex, { levels: session.levels, interactive: false });
        const { entry, sl, tp } = session.levels;

        let rrText = '—';
        if (entry !== null && sl !== null && tp !== null) {
          const risk = Math.abs(entry - sl);
          const reward = Math.abs(tp - entry);
          if (risk > 0) rrText = `1 : ${(reward / risk).toFixed(2)}`;
        }

        const pillCls = (step) => session.setupStep === step
          ? 'bg-sky-500/20 border-sky-400 text-white'
          : 'bg-[#0B0E14] border-[#262F40] text-gray-400 hover:text-white';

        setHtml(stage, html`${guideHtml}
          <div class="py-3 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-mono uppercase tracking-wider text-violet-400 font-bold">Trade Setup Simulator · ${ex.symbol} (${String(ex.direction).toUpperCase()})</span>
              <span class="px-2.5 py-1 rounded-lg bg-[#131822] border border-[#262F40] font-mono text-xs font-bold text-amber-300 tabular-nums">R:R ${rrText}</span>
            </div>
            <h2 class="text-sm sm:text-lg font-extrabold text-white leading-snug">${ex.prompt}</h2>

            <div class="grid grid-cols-3 gap-2">
              <button type="button" data-step="entry" class="setup-step-btn p-2.5 rounded-xl border text-left transition ${pillCls('entry')}">
                <div class="text-[10px] font-mono uppercase text-sky-400 font-bold">1. Entry</div>
                <div class="font-mono text-xs sm:text-sm font-bold tabular-nums">${entry !== null ? formatPrice(entry, ex.candles) : 'Tap chart'}</div>
              </button>
              <button type="button" data-step="sl" class="setup-step-btn p-2.5 rounded-xl border text-left transition ${pillCls('sl')}">
                <div class="text-[10px] font-mono uppercase text-rose-400 font-bold">2. Stop Loss</div>
                <div class="font-mono text-xs sm:text-sm font-bold tabular-nums">${sl !== null ? formatPrice(sl, ex.candles) : 'Tap chart'}</div>
              </button>
              <button type="button" data-step="tp" class="setup-step-btn p-2.5 rounded-xl border text-left transition ${pillCls('tp')}">
                <div class="text-[10px] font-mono uppercase text-emerald-400 font-bold">3. Take Profit</div>
                <div class="font-mono text-xs sm:text-sm font-bold tabular-nums">${tp !== null ? formatPrice(tp, ex.candles) : 'Tap chart'}</div>
              </button>
            </div>

            <div class="grid grid-cols-3 gap-2" aria-label="Type the three levels, or tap the chart">
              ${[['entry', 'Entry', 'text-sky-400'], ['sl', 'Stop Loss', 'text-rose-400'], ['tp', 'Take Profit', 'text-emerald-400']].map(([step, label, tone]) => html`
                <label class="block">
                  <span class="text-[10px] font-mono uppercase ${tone} font-bold">${label}</span>
                  <input id="setup-${step}" type="number" inputmode="decimal" step="${ex.tickSize || 0.25}"
                         aria-label="${label} price"
                         value="${session.levels[step] !== null ? session.levels[step] : ''}"
                         class="mt-1 w-full p-2 rounded-lg bg-[#0B0E14] border border-[#6B7280] text-white font-mono text-xs tabular-nums"
                         ${session.checked ? 'disabled' : ''} />
                </label>
              `)}
            </div>

            <div class="p-2 rounded-2xl bg-[#131822] border border-[#262F40]">
              ${chartNote(ex)}
              ${svg}
            </div>
          </div>
        `);

        stage.querySelectorAll('.setup-step-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            session = engine.setSetupStep(session, btn.dataset.step);
            renderExercise();
          });
        });

        const svgEl = document.getElementById('exercise-chart-svg');
        svgEl.addEventListener('click', (evt) => {
          if (session.checked) return;
          const rect = svgEl.getBoundingClientRect();
          const relY = ((evt.clientY - rect.top) / rect.height) * meta.H;
          let price = meta.pOf(relY);
          const tick = ex.tickSize || 1;
          price = Math.round(price / tick) * tick;
          playTone('tap');
          session = engine.setLevel(session, session.setupStep, price);
          renderExercise();
        });

        // Keyboard entry for the same three levels (P3-04): the chart click is a pointer shortcut.
        ['entry', 'sl', 'tp'].forEach((step) => {
          document.getElementById(`setup-${step}`)?.addEventListener('change', (e) => {
            const value = parseFloat(e.target.value);
            if (!Number.isFinite(value) || session.checked) return;
            session = engine.setLevel(session, step, value);
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = (entry === null || sl === null || tp === null);
      }

      document.getElementById('toggle-concept-guide-btn')?.addEventListener('click', () => {
        playTone('tap');
        session = engine.toggleGuide(session);
        renderExercise();
      });
    }

    function submitExercise() {
      if (!session || session.checked || session.finished) return;
      const ex = currentExercise();
      if (!ex) return;

      // Grading lives in the pure engine (src/lesson/engine.js + lesson/exercises).
      const submitted = engine.submitSession(session);
      if (!submitted.graded) return;
      session = submitted.session;
      const isCorrect = submitted.correct;
      const whyText = submitted.why;

      session = engine.scoreAnswer(session, {
        correct: isCorrect,
        rr: submitted.rr,
        statKey: submitted.statKey,
      }, { xpForCombo: exerciseXp });

      if (isCorrect) {
        playTone('correct');
      } else {
        session = { ...session, hearts: loseHeart(session.hearts) };
        if (!session.isPracticeRefill) {
          state.profile.hearts = loseHeart(state.profile.hearts);
          saveState();
        }
        playTone('wrong');
      }

      // Re-render exercise to show visual highlights, then show feedback bar
      renderExercise();
      document.getElementById('lesson-submit-btn').classList.add('hidden');
      const continueBtn = document.getElementById('lesson-continue-btn');
      continueBtn.classList.remove('hidden');

      const fbBox = document.getElementById('lesson-feedback-content');
      const fbIcon = document.getElementById('feedback-icon');
      const fbTitle = document.getElementById('feedback-title');
      const fbWhy = document.getElementById('feedback-why');

      fbBox.classList.remove('hidden');
      if (isCorrect) {
        fbIcon.className = 'w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 mt-0.5 bg-emerald-500 text-emerald-950';
        fbIcon.textContent = '✓';
        fbTitle.className = 'font-bold text-sm sm:text-base text-emerald-400';
        fbTitle.textContent = session.combo >= 3 ? `Exact Read! (${getComboMultiplier(session.combo)}x Combo)` : 'Exact Read!';
        document.getElementById('feedback-verdict').textContent = 'Correct.';
      } else {
        fbIcon.className = 'w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 mt-0.5 bg-rose-500 text-white';
        fbIcon.textContent = '✕';
        fbTitle.className = 'font-bold text-sm sm:text-base text-rose-400';
        fbTitle.textContent = 'Not Quite — -1 Heart';
        document.getElementById('feedback-verdict').textContent = 'Incorrect.';
      }
      fbWhy.textContent = whyText;
      updateHud();
      // Keyboard users continue with Enter on the focused button (native activation, CA-B2).
      continueBtn.focus({ preventScroll: true });

      if (session.hearts <= 0) {
        const outOfHeartsSession = session;
        setTimeout(() => {
          if (session !== outOfHeartsSession || isModalOpen()) return;
          showModal(html`
            <div class="text-center">
              <div class="text-4xl mb-2">💔</div>
              <h3 class="text-xl font-extrabold text-white">Out of Hearts!</h3>
              <p class="text-sm text-gray-300 mt-2">Take a quick 2-question practice drill to restore +1 Heart, or restart this lesson.</p>
              <div class="flex flex-col gap-2.5 mt-5">
                <button id="modal-practice-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm">❤️ Practice to Refill (+1 Heart)</button>
                <button id="modal-exit-lesson" data-dialog-dismiss type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm">Back to Path</button>
              </div>
            </div>
          `);
          document.getElementById('modal-practice-btn').onclick = () => {
            closeModal();
            openPracticeRefill();
          };
          document.getElementById('modal-exit-lesson').onclick = () => {
            closeModal();
            closeLesson();
          };
        }, 450);
      }
    }

    function continueExercise() {
      // Only after an answer was checked, and never after the lesson finished (CA-B2b).
      if (!session || !session.checked || session.finished) return;
      if (session.hearts <= 0) return;

      const advanced = engine.advanceSession(session);
      session = advanced.session;
      if (advanced.done) {
        finishLesson();
      } else {
        renderExercise();
        focusLessonStage();
      }
    }

    // "Not Passed Yet" requirement in answers, not only in percent (QA Fixes Gate, P2-12):
    // with 2 questions a 60% mark means both must be right.
    function passRequirementText(total, lesson, threshold) {
      const what = lesson.type === 'boss' ? 'boss lesson' : 'lesson';
      const pct = Math.round(threshold * 100);
      const need = correctNeededToPass(total, lesson);
      if (need >= total) return `To pass this ${what} you need all ${total} answers correct (pass mark ${pct}%).`;
      return `To pass this ${what} you need ${need} of ${total} answers correct (pass mark ${pct}%).`;
    }

    function finishLesson() {
      if (!session || session.finished) return; // idempotent (CA-B2b)
      session.finished = true;
      // The attempt is over: leave the lesson URL now, so a reload or a shared link does not
      // restart a finished lesson behind its result dialog. The player stays open for the
      // result dialog, so this route change must not close it.
      quietRouteChange = true;
      try {
        leaveLessonRoute();
      } finally {
        quietRouteChange = false;
      }
      document.getElementById('lesson-progress-bar').style.width = '100%';
      document.getElementById('lesson-progress')?.setAttribute('aria-valuenow', '100');
      const total = session.lesson.exercises.length;

      if (session.isPracticeRefill) {
        finishRefillDrill(total);
        return;
      }

      const { state: nextState, outcome } = applyLessonResult(state, {
        units: UNITS,
        unitId: session.unit.id,
        lesson: session.lesson,
        correctCount: session.correctCount,
        total,
        wrongCount: session.wrongCount,
        exerciseXpEarned: session.xpEarned,
        statsDelta: session.stats,
        todayISO: getTodayISO(),
      });
      state = nextState;
      saveState();

      const accuracyPct = Math.round(outcome.accuracy * 100);
      if (!outcome.passed) {
        // Below the pass threshold (CA-B1): nothing is completed or unlocked.
        playTone('wrong');
        updateHud();
        showModal(html`
          <div class="text-center">
            <div class="text-4xl mb-2">🔁</div>
            <h3 class="text-2xl font-extrabold text-white">Not Passed Yet</h3>
            <p class="text-sm text-gray-400 mt-1">${session.lesson.title}</p>
            <p class="text-sm text-gray-300 mt-2">${passRequirementText(total, session.lesson, outcome.threshold)} Review the concept guide and try again.</p>
            <div class="grid grid-cols-2 gap-3 my-5 font-mono tabular-nums">
              <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
                <div class="text-[11px] text-gray-400 uppercase">XP Earned</div>
                <div class="text-xl font-bold text-sky-400 mt-0.5">+${outcome.xp.total}</div>
              </div>
              <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
                <div class="text-[11px] text-gray-400 uppercase">Accuracy</div>
                <div class="text-xl font-bold text-rose-400 mt-0.5">${accuracyPct}%</div>
              </div>
            </div>
            <div class="flex flex-col gap-2.5">
              <button id="modal-retry-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm uppercase">Try Again</button>
              <button id="modal-finish-btn" data-dialog-dismiss type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm uppercase">Back to Learning Path</button>
            </div>
          </div>
        `);
        const { unit, lesson } = session;
        document.getElementById('modal-retry-btn').onclick = () => {
          closeModal();
          startLesson(unit, lesson);
        };
        document.getElementById('modal-finish-btn').onclick = () => {
          closeModal();
          closeLesson();
        };
        return;
      }

      playTone('complete');
      fireConfetti();
      evaluateBadges();

      showModal(html`
        <div class="text-center">
          <div class="text-4xl mb-2">${outcome.tier === 3 ? '👑' : '🎉'}</div>
          <h3 class="text-2xl font-extrabold text-white">Lesson Complete!</h3>
          <p class="text-sm text-gray-400 mt-1">${session.lesson.title}</p>
          <div class="grid grid-cols-2 gap-3 my-5 font-mono tabular-nums">
            <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
              <div class="text-[11px] text-gray-400 uppercase">XP Earned</div>
              <div class="text-xl font-bold text-sky-400 mt-0.5">+${outcome.xp.total}</div>
            </div>
            <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
              <div class="text-[11px] text-gray-400 uppercase">Accuracy</div>
              <div class="text-xl font-bold text-emerald-400 mt-0.5">${accuracyPct}%</div>
            </div>
          </div>
          <button id="modal-finish-btn" data-dialog-dismiss type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm uppercase">Back to Learning Path</button>
        </div>
      `);
      document.getElementById('modal-finish-btn').onclick = () => {
        closeModal();
        closeLesson();
      };
    }

    // Heart-refill drill result (CA-M1): every answer must be right, and a drill played at
    // full hearts is practice only (no heart, no XP).
    function finishRefillDrill(total) {
      const { state: nextState, outcome } = applyRefillResult(state, { correctCount: session.correctCount, total });
      state = nextState;
      saveState();
      updateHud();

      if (outcome.reason === 'failed') {
        playTone('wrong');
        showModal(html`
          <div class="text-center">
            <div class="text-4xl mb-2">💔</div>
            <h3 class="text-xl font-extrabold text-white">Drill Not Passed</h3>
            <p class="text-sm text-gray-300 mt-2">You answered ${session.correctCount} of ${total} correctly. The drill restores a heart only when every answer is right.</p>
            <div class="flex flex-col gap-2.5 mt-5">
              <button id="modal-retry-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm">Try the Drill Again</button>
              <button id="modal-done-btn" data-dialog-dismiss type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm">Back to Path</button>
            </div>
          </div>
        `);
        document.getElementById('modal-retry-btn').onclick = () => {
          closeModal();
          openPracticeRefill();
        };
      } else if (outcome.reason === 'full') {
        playTone('complete');
        showModal(html`
          <div class="text-center">
            <div class="text-4xl mb-2">✅</div>
            <h3 class="text-xl font-extrabold text-white">Practice Complete</h3>
            <p class="text-sm text-gray-300 mt-2">Your hearts are already full, so this drill was practice only: no heart and no XP.</p>
            <button id="modal-done-btn" data-dialog-dismiss type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm mt-5">Continue</button>
          </div>
        `);
      } else {
        playTone('complete');
        fireConfetti();
        showModal(html`
          <div class="text-center">
            <div class="text-4xl mb-2">❤️</div>
            <h3 class="text-xl font-extrabold text-white">Heart Restored!</h3>
            <p class="text-sm text-gray-300 mt-2">You earned +${outcome.heartsRestored} Heart and +${outcome.xpGained} XP from your review drill.</p>
            <button id="modal-done-btn" data-dialog-dismiss type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm mt-5">Continue</button>
          </div>
        `);
      }
      document.getElementById('modal-done-btn').onclick = () => {
        closeModal();
        closeLesson();
      };
    }

    function openPracticeRefill() {
      const drillLesson = {
        id: 'practice_refill',
        title: 'Heart Refill Drill',
        type: 'standard',
        xpReward: REFILL_DRILL.xpReward,
        exercises: [
          UNITS[0].lessons[0].exercises[0],
          UNITS[1].lessons[0].exercises[0]
        ]
      };
      startLesson(UNITS[0], drillLesson, true);
    }

    // =========================================================================
    // 7. MODAL, FOCUS & GLOBAL EVENT WIRING
    // =========================================================================
    // Dialogs are the shell's native <dialog> (ui/dialog.js, P3-05): focus trap, focus return,
    // Escape runs the button marked data-dialog-dismiss. The shell keeps the background inert.
    function isModalOpen() {
      return shell.modal.isOpen();
    }

    function showModal(content, opts) {
      shell.modal.open(content, opts);
    }

    function closeModal() {
      shell.modal.close();
    }

    // -------------------------------------------------------------------------
    // Honesty notice (P2-19): content/legacy/notices.json onboarding_honesty, shown once on
    // first run (before the learning path can be used) and again from the Vault's "About
    // this app" button. Every string is content, rendered as escaped text.
    // -------------------------------------------------------------------------
    function honestyAcknowledged() {
      try {
        return Number(STORAGE.getItem(HONESTY_NOTICE.storageKey)) >= HONESTY_NOTICE.version;
      } catch (e) {
        return false;
      }
    }

    function sourceCitation(id) {
      const s = SOURCES_BY_ID.get(id);
      if (!s) return id;
      return `${s.title} (${s.publisher})${s.peer_review === 'preprint' ? ', preprint, not peer-reviewed' : ''}`;
    }

    function showHonestyNotice() {
      const n = NOTICES.onboarding_honesty;
      showModal(html`
        <div class="text-left flex flex-col flex-1 min-h-0" data-notice="onboarding_honesty" role="document" aria-labelledby="honesty-title">
          <h3 id="honesty-title" tabindex="-1" data-autofocus class="shrink-0 text-xl font-extrabold text-white leading-snug focus:outline-none">${n.title}</h3>
          <div class="modal-body flex-1 min-h-0 overflow-y-auto overscroll-contain mt-3 pr-1 space-y-3 text-sm" tabindex="0" role="region" aria-labelledby="honesty-title">
            ${n.points.map(pt => html`
              <section data-point="${pt.id}">
                <h4 class="font-bold text-amber-200">${pt.heading}</h4>
                <p class="text-gray-300 leading-relaxed mt-0.5">${pt.text}</p>
                ${pt.sources.length ? html`<p class="text-xs text-gray-400 mt-1">Source: ${pt.sources.map(sourceCitation).join('; ')}</p>` : ''}
              </section>
            `)}
          </div>
          <div class="modal-actions shrink-0 pt-4">
            <button id="honesty-ack-btn" type="button" class="btn-3d btn-primary w-full py-3 min-h-[48px] rounded-xl font-bold text-sm">${n.acknowledge_button}</button>
          </div>
        </div>
      `, { persistent: !honestyAcknowledged() });
      // The notice is taller than small screens: its body scrolls inside the dialog (max-height is
      // the visual viewport) while the button stays pinned and visible; focus starts on the title
      // so it is read from the top. Escape closes it only once it was acknowledged.
      if (honestyAcknowledged()) document.getElementById('honesty-ack-btn').setAttribute('data-dialog-dismiss', '');
      document.getElementById('honesty-ack-btn').onclick = () => {
        try { STORAGE.setItem(HONESTY_NOTICE.storageKey, String(HONESTY_NOTICE.version)); } catch (e) { /* still close */ }
        closeModal();
      };
    }

    // Privacy notice (D10): short, specific, and reachable from the account card.
    function showPrivacyNotice() {
      const n = PRIVACY_NOTICE;
      showModal(html`
        <div class="text-left flex flex-col flex-1 min-h-0" data-notice="privacy" aria-labelledby="privacy-title">
          <h3 id="privacy-title" tabindex="-1" data-autofocus class="shrink-0 text-xl font-extrabold text-white leading-snug focus:outline-none">${n.title}</h3>
          <p class="text-xs text-gray-400 mt-1">Last updated ${n.updated}</p>
          <div class="modal-body flex-1 min-h-0 overflow-y-auto overscroll-contain mt-3 pr-1 space-y-2 text-sm" tabindex="0" role="region" aria-labelledby="privacy-title">
            <p class="text-gray-300 leading-relaxed">${n.intro}</p>
            ${n.sections.map((section) => html`
              <section>
                <h4 class="font-bold text-amber-200 mt-3">${section.heading}</h4>
                <p class="text-gray-300 leading-relaxed mt-0.5">${section.body}</p>
              </section>
            `)}
            <p class="text-xs text-gray-400 mt-3">${n.contact}</p>
          </div>
          <div class="modal-actions shrink-0 pt-4">
            <button id="privacy-close" type="button" data-dialog-dismiss class="btn-3d btn-primary w-full py-3 min-h-[48px] rounded-xl font-bold text-sm">Close</button>
          </div>
        </div>
      `);
      document.getElementById('privacy-close').onclick = closeModal;
    }

    // Password recovery: the Supabase email link lands here with recovery tokens. The learner
    // sets a new password, then the normal sync resumes.
    function showRecoveryModal() {
      showModal(html`
        <div class="text-left" aria-labelledby="recovery-title">
          <h3 id="recovery-title" tabindex="-1" data-autofocus class="text-xl font-extrabold text-white focus:outline-none">Set a new password</h3>
          <p class="text-sm text-gray-300 mt-2">Choose a new password of at least 6 characters.</p>
          <label class="block mt-4">
            <span class="text-[10px] font-mono uppercase text-gray-400">New password</span>
            <input id="recovery-password" type="password" autocomplete="new-password" minlength="6" required
                   class="mt-1 w-full p-2.5 rounded-xl bg-[#0B0E14] border border-[#6B7280] text-white text-sm" />
          </label>
          <div class="modal-actions pt-4 flex flex-col gap-2.5">
            <button id="recovery-save" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm">Save password</button>
            <button data-dialog-dismiss type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm">Cancel</button>
          </div>
        </div>
      `);
      document.getElementById('recovery-save').onclick = async () => {
        const password = document.getElementById('recovery-password').value;
        if (password.length < 6) {
          showToast('Use at least 6 characters.', 'error');
          return;
        }
        try {
          await cloudAuth.updatePassword(password);
          closeModal();
          showToast('Password updated. Syncing your progress…', 'success');
          await cloud.syncNow();
        } catch (err) {
          showToast(err && err.message ? err.message : 'Could not update the password.', 'error');
        }
      };
    }
    document.getElementById('hud-hearts-btn').addEventListener('click', openPracticeRefill);
    document.getElementById('sound-toggle-btn').addEventListener('click', () => {
      state.profile.soundEnabled = !state.profile.soundEnabled;
      saveState();
      updateHud();
    });

    document.getElementById('lesson-close-btn').addEventListener('click', requestCloseLesson);
    document.getElementById('lesson-submit-btn').addEventListener('click', submitExercise);
    document.getElementById('lesson-continue-btn').addEventListener('click', continueExercise);

    // Keyboard shortcuts inside the Lesson Player: 1-4 pick a multiple-choice option (in the
    // order shown), Enter submits or continues. Ignored while a modal is open, after the
    // lesson finished, on key repeat, and when a form control has focus. Enter on a focused
    // button or link is left to the browser's own activation, so it never runs twice (CA-B2).
    document.addEventListener('keydown', (e) => {
      // Escape leaves the lesson, like the close button (CA-M10). Dialogs handle their own Escape.
      if (e.key === 'Escape' && session && !isModalOpen() && !e.repeat) {
        e.preventDefault();
        requestCloseLesson();
        return;
      }
      if (!session || session.finished || isModalOpen()) return;
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target instanceof Element ? e.target : null;
      const tag = target ? target.tagName : '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (target && target.isContentEditable)) return;
      const ex = currentExercise();
      if (!ex) return;
      if (!session.checked && ex.type === 'multiple_choice' && ['1', '2', '3', '4'].includes(e.key)) {
        const opt = displayedOptions(ex)[Number(e.key) - 1];
        if (opt) {
          e.preventDefault();
          playTone('tap');
          session.selectedOption = opt.id;
          renderExercise();
        }
      } else if (e.key === 'Enter') {
        if (tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault();
        if (session.checked) continueExercise();
        else if (!document.getElementById('lesson-submit-btn').disabled) submitExercise();
      }
    });

    // Boot (P3-01): the router renders the first route through showRoute(), then main.js
    // calls afterFirstRender().
    let firstRenderDone = false;
    return {
      showRoute,
      afterFirstRender() {
        if (firstRenderDone) return;
        firstRenderDone = true;
        shell.setFooterText(NOTICES.footer.text);
        if (!honestyAcknowledged() && !(BOOT_RECOVERY && BOOT_RECOVERY.session)) showHonestyNotice();
        if (BOOT_LOAD.recovered) {
          showToast('Saved progress could not be read, so the app started fresh. A copy of the old save was kept in this browser.', 'error');
        }
        if (BOOT_RECOVERY && BOOT_RECOVERY.error) {
          showToast(`The password reset link did not work: ${BOOT_RECOVERY.error}`, 'error');
        } else if (BOOT_RECOVERY && BOOT_RECOVERY.session) {
          cloudAuth.loadUser().catch(() => {});
          showRecoveryModal();
        }
        // Restore the account session and pull the cloud save (no-op when unconfigured or
        // signed out). Never blocks the first render: the local save is already on screen.
        cloud.init().catch(() => {});
        window.addEventListener('online', () => {
          cloud.refresh().then(() => cloud.flush()).catch(() => {});
        });
        // Coming back to the tab: merge anything the other device saved while we were away.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') cloud.refresh().catch(() => {});
        });
        // A newer service worker is installed and waiting; reloading picks it up.
        window.addEventListener('ictlingo:update-ready', () => {
          showToast('A new version is ready. Reload to update.', 'info');
        });
      },
    };
}

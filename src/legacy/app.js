// ICT Lingo legacy app.
// P2-07: the IIFE below is the main <script> element of index.html at tag v0-legacy, lifted
// verbatim. Loaded with <script type="module">, so this file is deferred and has its own
// module scope; the IIFE was already 'use strict' and defined no globals, and the page has
// no on* handler attributes, so nothing relied on window.
// P2-08: UNITS / LESSON_GUIDES / BADGES come from content/legacy/*.json, fetched (top-level
// await) before the IIFE runs, i.e. before the first render.
// Wrapper changes only: this header, the imports, the content fetch with its error message,
// and the data-app-boot attribute on <html> ("done" once the boot code has run, "error" if the
// content could not be loaded), which tests wait for because boot is now asynchronous.
import confetti from '../../vendor/canvas-confetti-1.9.3.mjs';
import { loadLegacyContent } from './content.js';

let LEGACY_CONTENT;
try {
  LEGACY_CONTENT = await loadLegacyContent();
} catch (err) {
  const main = document.getElementById('app-main');
  if (main) {
    main.textContent = `Could not load the lesson content (${err && err.message ? err.message : err}). ` +
      'Check your connection and reload the page.';
  }
  document.documentElement.dataset.appBoot = 'error';
  throw err;
}

try {
  (() => {
    'use strict';

    // =========================================================================
    // 1. PERSISTENCE & AUDIO ENGINE
    // =========================================================================
    const STORAGE_KEY = 'ict_lingo_v1';

    function getTodayISO() {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    const DEFAULT_STATE = {
      schemaVersion: 1,
      profile: {
        xp: 0,
        streakDays: 1,
        lastActiveDate: getTodayISO(),
        hearts: 5,
        maxHearts: 5,
        soundEnabled: true,
        colorblindCandles: false,
        sandboxUnlockAll: false,
      },
      progression: {
        unlockedUnitIds: ['unit_1'],
        completedLessons: {}, // { lessonId: { bestScore: 0..1, attempts: n, masteryTier: 1..3 } }
        bossClearedUnitIds: [],
      },
      stats: {
        liquiditySpotted: 0,
        fvgsSpotted: 0,
        setupsCompleted: 0,
        bestSetupRR: 0,
      },
      badges: []
    };

    function loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return structuredClone(DEFAULT_STATE);
        const parsed = JSON.parse(raw);
        return {
          ...structuredClone(DEFAULT_STATE),
          ...parsed,
          profile: { ...DEFAULT_STATE.profile, ...(parsed.profile || {}) },
          progression: { ...DEFAULT_STATE.progression, ...(parsed.progression || {}) },
          stats: { ...DEFAULT_STATE.stats, ...(parsed.stats || {}) },
        };
      } catch (e) {
        return structuredClone(DEFAULT_STATE);
      }
    }

    function saveState() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (e) {
        // Ignore storage quota / sandbox errors
      }
    }

    let state = loadState();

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

    // =========================================================================
    // 2. CURRICULUM DATA (AUTHENTIC ICT & SMC FROM BEGINNER TO PRO)
    // =========================================================================
    // P2-08: curriculum data now lives in content/legacy/*.json (extracted mechanically
    // from the v0-legacy literals by tools/extract_content.py) and is fetched before boot.
    const UNITS = LEGACY_CONTENT.units;

    const LESSON_GUIDES = LEGACY_CONTENT.guides;

    // Badge conditions are code, so they stay here (copied verbatim from the legacy
    // BADGES literal); badges.json holds the id/icon/title/desc of each badge.
    const BADGE_CHECKS = {
      first_lesson: (s) => Object.keys(s.progression.completedLessons).length >= 1,
      liquidity_hunter: (s) => s.stats.liquiditySpotted >= 3,
      fvg_sniper: (s) => s.stats.fvgsSpotted >= 2,
      precision_rr: (s) => s.stats.setupsCompleted >= 1 && s.stats.bestSetupRR >= 1.5,
      boss_slayer: (s) => s.progression.bossClearedUnitIds.length >= 1,
      xp_250: (s) => s.profile.xp >= 250,
    };
    const BADGES = LEGACY_CONTENT.badges.map(b => ({ ...b, check: BADGE_CHECKS[b.id] }));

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
      if (state.profile.sandboxUnlockAll) return true;
      if (!state.progression.unlockedUnitIds.includes(unit.id)) return false;
      if (lessonIndex === 0) return true;
      const prevLesson = unit.lessons[lessonIndex - 1];
      return Boolean(state.progression.completedLessons[prevLesson.id]);
    }

    function getActiveLessonId() {
      for (const u of UNITS) {
        if (!state.profile.sandboxUnlockAll && !state.progression.unlockedUnitIds.includes(u.id)) continue;
        for (let i = 0; i < u.lessons.length; i++) {
          const l = u.lessons[i];
          if (!state.progression.completedLessons[l.id] && isLessonUnlocked(u, i)) {
            return l.id;
          }
        }
      }
      return null;
    }

    function showToast(msg, tone = 'info') {
      const container = document.getElementById('toast-container');
      const el = document.createElement('div');
      const colors = tone === 'success'
        ? 'bg-emerald-950/95 border-emerald-500/60 text-emerald-200'
        : tone === 'error'
        ? 'bg-rose-950/95 border-rose-500/60 text-rose-200'
        : 'bg-[#1C2331]/95 border-[#38BDF8]/50 text-sky-100';
      el.className = `px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold shadow-xl animate-slide-up ${colors}`;
      el.textContent = msg;
      container.appendChild(el);
      setTimeout(() => { el.remove(); }, 3200);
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

    function updateStreakOnCompletion() {
      const today = getTodayISO();
      const last = state.profile.lastActiveDate;
      if (!last) {
        state.profile.streakDays = 1;
      } else if (last !== today) {
        const d1 = new Date(last + 'T00:00:00');
        const d2 = new Date(today + 'T00:00:00');
        const diffDays = Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
        if (diffDays === 1) state.profile.streakDays += 1;
        else if (diffDays > 1) state.profile.streakDays = 1;
      }
      state.profile.lastActiveDate = today;
    }

    function updateHud() {
      document.getElementById('hud-streak').textContent = state.profile.streakDays;
      document.getElementById('hud-xp').textContent = state.profile.xp;
      document.getElementById('hud-hearts').textContent = state.profile.hearts;
      const soundBtn = document.getElementById('sound-toggle-btn');
      if (soundBtn) soundBtn.textContent = state.profile.soundEnabled ? '🔊' : '🔇';
    }

    // =========================================================================
    // 4. INTERACTIVE SVG CANDLESTICK CHART ENGINE
    // =========================================================================
    function formatPrice(val, candles) {
      const sample = candles[0]?.h || 1;
      if (sample < 10) return Number(val).toFixed(4);
      if (sample < 10000) return Number(val).toFixed(2);
      return Math.round(val).toLocaleString('en-US');
    }

    function renderCandlestickSVG(ex, interactiveOpts = {}) {
      const candles = ex.candles;
      const W = 640, H = 310;
      const padL = 16, padR = 74, padT = 22, padB = 34;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      let minP = Math.min(...candles.map(c => c.l));
      let maxP = Math.max(...candles.map(c => c.h));
      if (ex.overlays) {
        ex.overlays.forEach(o => {
          minP = Math.min(minP, o.price);
          maxP = Math.max(maxP, o.price);
        });
      }
      if (ex.validRanges) {
        minP = Math.min(minP, ex.validRanges.sl[0], ex.validRanges.tp[0]);
        maxP = Math.max(maxP, ex.validRanges.sl[1], ex.validRanges.tp[1]);
      }
      const padRange = (maxP - minP) * 0.14 || 0.001;
      minP -= padRange;
      maxP += padRange;

      const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;
      const pOf = (y) => maxP - ((y - padT) / plotH) * (maxP - minP);

      const pitch = plotW / candles.length;
      const bodyW = Math.min(34, Math.max(16, pitch * 0.48));

      // Grid lines (4 horizontal)
      let gridSvg = '';
      for (let i = 0; i <= 4; i++) {
        const p = minP + (i / 4) * (maxP - minP);
        const y = yOf(p);
        gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" stroke-width="1" />`;
        gridSvg += `<text x="${W - padR + 8}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="11" font-family="JetBrains Mono, monospace">${formatPrice(p, candles)}</text>`;
      }

      // Overlays (BSL, SSL, FVG, OB)
      let overlaysSvg = '';
      if (ex.overlays) {
        ex.overlays.forEach(ov => {
          const y = yOf(ov.price);
          const colorMap = {
            bsl: '#F43F5E',
            ssl: '#10B981',
            fvg: '#38BDF8',
            ob: '#A855F7',
            eqh: '#F59E0B'
          };
          const col = colorMap[ov.style] || '#9CA3AF';
          overlaysSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.85" />`;
          overlaysSvg += `<rect x="${padL + 4}" y="${(y - 16).toFixed(1)}" width="${Math.max(96, ov.label.length * 6.5)}" height="15" rx="4" fill="#0B0E14" fill-opacity="0.85" stroke="${col}" stroke-width="0.8" />`;
          overlaysSvg += `<text x="${padL + 9}" y="${(y - 5).toFixed(1)}" fill="${col}" font-size="10" font-weight="700" font-family="JetBrains Mono, monospace">${ov.label}</text>`;
        });
      }

      // Candles
      let candlesSvg = '';
      candles.forEach((c, idx) => {
        const cx = padL + pitch * idx + pitch / 2;
        const isBull = c.c >= c.o;
        const col = isBull ? '#10B981' : '#F43F5E';
        const yH = yOf(c.h);
        const yL = yOf(c.l);
        const yTop = yOf(Math.max(c.o, c.c));
        const yBot = yOf(Math.min(c.o, c.c));
        const bH = Math.max(3, yBot - yTop);

        const isSelected = interactiveOpts.selectedCandle === idx;
        const isTargetReveal = interactiveOpts.revealTarget === idx;
        const isWrongReveal = interactiveOpts.wrongCandle === idx;

        let highlightRect = '';
        if (isTargetReveal) {
          highlightRect = `<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#22C55E" fill-opacity="0.18" stroke="#22C55E" stroke-width="2" />`;
        } else if (isWrongReveal) {
          highlightRect = `<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-width="2" />`;
        } else if (isSelected) {
          highlightRect = `<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#38BDF8" fill-opacity="0.18" stroke="#38BDF8" stroke-width="2" />`;
        }

        const fillAttr = (!isBull && state.profile.colorblindCandles) ? '#0B0E14' : col;
        const strokeWidthAttr = (!isBull && state.profile.colorblindCandles) ? '2' : '1';

        candlesSvg += `
          <g class="candle-group" data-idx="${idx}" style="cursor: ${ex.type === 'chart_spotter' ? 'pointer' : 'crosshair'}">
            ${highlightRect}
            <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="2" />
            <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bH.toFixed(1)}" rx="2" fill="${fillAttr}" stroke="${col}" stroke-width="${strokeWidthAttr}" />
            <text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9CA3AF" font-size="11" font-family="JetBrains Mono, monospace">${c.t}</text>
            <rect x="${(cx - pitch / 2).toFixed(1)}" y="${padT}" width="${pitch.toFixed(1)}" height="${plotH}" fill="transparent" />
          </g>
        `;
      });

      // Trade setup lines (Entry, SL, TP)
      let setupSvg = '';
      if (ex.type === 'trade_setup' && interactiveOpts.levels) {
        const { entry, sl, tp } = interactiveOpts.levels;
        if (entry !== null && sl !== null) {
          const yE = yOf(entry), yS = yOf(sl);
          setupSvg += `<rect x="${padL}" y="${Math.min(yE, yS).toFixed(1)}" width="${plotW}" height="${Math.abs(yS - yE).toFixed(1)}" fill="#EF4444" fill-opacity="0.12" />`;
        }
        if (entry !== null && tp !== null) {
          const yE = yOf(entry), yT = yOf(tp);
          setupSvg += `<rect x="${padL}" y="${Math.min(yE, yT).toFixed(1)}" width="${plotW}" height="${Math.abs(yT - yE).toFixed(1)}" fill="#10B981" fill-opacity="0.12" />`;
        }
        const drawLine = (val, label, col) => {
          if (val === null) return '';
          const y = yOf(val);
          return `
            <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="2" />
            <rect x="${W - padR + 2}" y="${(y - 9).toFixed(1)}" width="68" height="18" rx="4" fill="${col}" />
            <text x="${W - padR + 36}" y="${(y + 4).toFixed(1)}" text-anchor="middle" fill="#0B0E14" font-size="10" font-weight="700" font-family="JetBrains Mono, monospace">${formatPrice(val, candles)}</text>
            <text x="${W - padR - 6}" y="${(y - 5).toFixed(1)}" text-anchor="end" fill="${col}" font-size="10" font-weight="700" font-family="JetBrains Mono, monospace">${label}</text>
          `;
        };
        setupSvg += drawLine(entry, 'ENTRY', '#38BDF8');
        setupSvg += drawLine(sl, 'STOP LOSS', '#EF4444');
        setupSvg += drawLine(tp, 'TAKE PROFIT', '#10B981');
      }

      return {
        svg: `
          <svg id="exercise-chart-svg" viewBox="0 0 ${W} ${H}" class="w-full h-auto select-none rounded-xl bg-[#0B0E14] border border-[#262F40]">
            ${gridSvg}
            ${overlaysSvg}
            ${setupSvg}
            ${candlesSvg}
          </svg>
        `,
        meta: { W, H, padT, plotH, minP, maxP, pOf }
      };
    }

    // =========================================================================
    // 5. MAIN VIEWS (LEARN PATH, ICT VAULT, PROFILE/BADGES)
    // =========================================================================
    let currentTab = 'path';

    function setTab(tab) {
      currentTab = tab;
      document.querySelectorAll('.nav-tab').forEach(btn => {
        const active = btn.id === `nav-${tab}`;
        btn.className = `nav-tab px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
          active ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'text-gray-400 hover:text-white'
        }`;
      });
      renderMain();
    }

    function renderMain() {
      updateHud();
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
      const doneCount = Object.keys(state.progression.completedLessons).length;
      const pct = Math.round((doneCount / totalLessons) * 100);

      let unitsHtml = '';
      UNITS.forEach((unit) => {
        const unitUnlocked = state.profile.sandboxUnlockAll || state.progression.unlockedUnitIds.includes(unit.id);
        const unitDoneCount = unit.lessons.filter(l => state.progression.completedLessons[l.id]).length;

        let nodesHtml = '';
        unit.lessons.forEach((lesson, idx) => {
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
            circleClasses = 'bg-[#1C2331] border-2 border-[#262F40] text-gray-500 cursor-not-allowed';
          }

          const sizeClass = isBoss ? 'w-20 h-20 text-3xl' : 'w-16 h-16 text-2xl';

          nodesHtml += `
            <div class="relative flex flex-col items-center my-4" style="transform: translateX(${offsetPx}px)">
              ${isActive ? `<div class="float-pill mb-2 px-3 py-1 rounded-full bg-[#131822] border border-emerald-400 text-emerald-300 text-[11px] font-extrabold tracking-wider uppercase shadow-lg">START</div>` : ''}
              <button
                type="button"
                data-lesson-id="${lesson.id}"
                class="lesson-node-btn ${sizeClass} rounded-full flex items-center justify-center shadow-lg transition ${circleClasses}"
                ${!unlocked ? 'aria-disabled="true"' : ''}
                title="${lesson.title}"
              >
                <span>${unlocked ? (comp ? (comp.masteryTier === 3 ? '👑' : '✓') : lesson.icon) : '🔒'}</span>
              </button>
              <div class="mt-2 text-center max-w-[190px]">
                <div class="text-xs sm:text-sm font-bold ${unlocked ? 'text-gray-100' : 'text-gray-500'}">${lesson.title}</div>
                ${statusLabel ? `<div class="text-[10px] font-mono font-bold ${comp.masteryTier === 3 ? 'text-amber-400' : 'text-emerald-400'} mt-0.5">${statusLabel}</div>` : `<div class="text-[10px] font-mono text-gray-500 mt-0.5">+${lesson.xpReward} XP</div>`}
              </div>
            </div>
          `;
        });

        unitsHtml += `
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
      const railHtml = `
        <aside class="space-y-4 lg:sticky lg:top-24">
          <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-mono uppercase tracking-wider text-gray-400">Academy Mastery</span>
              <span class="text-xs font-mono font-bold text-emerald-400 tabular-nums">${pct}%</span>
            </div>
            <div class="h-3 bg-[#0B0E14] rounded-full overflow-hidden border border-[#262F40]">
              <div class="h-full bg-emerald-500 rounded-full transition-all" style="width: ${pct}%"></div>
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
                return `<div class="p-2 rounded-xl border text-center ${has ? 'bg-amber-500/10 border-amber-500/40' : 'bg-[#0B0E14] border-[#262F40] opacity-40'}" title="${b.title}: ${b.desc}">
                  <div class="text-xl">${b.icon}</div>
                  <div class="text-[10px] font-semibold text-gray-300 truncate mt-1">${b.title}</div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </aside>
      `;

      container.innerHTML = `
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div class="lg:col-span-8">${unitsHtml}</div>
          <div class="lg:col-span-4">${railHtml}</div>
        </div>
      `;

      // Attach listeners
      container.querySelectorAll('.lesson-node-btn').forEach(btn => {
        btn.addEventListener('click', () => {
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
        showToast(e.target.checked ? 'Explore Mode: All 4 Units unlocked!' : 'Standard progression restored.');
      });
      document.getElementById('colorblind-toggle')?.addEventListener('change', (e) => {
        state.profile.colorblindCandles = e.target.checked;
        saveState();
      });
    }

    // =========================================================================
    // 5A. CHART DETECTIVE (LIVE CRYPTO FEED + CSV + INTERACTIVE ICT Q&A)
    // =========================================================================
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
      sourceLabel: 'ESZ6 Reference Session (Dec 6–7, 2026 Range)',
      symbol: 'BTCUSDT',
      interval: '15m',
      loading: false,
      errorMsg: '',
      selectedIdx: 7,
      xray: true,
      challengeMode: false,
      challengeResult: null,
      qaResponse: ''
    };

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

      // 3. FVG Tap Check
      const patterns = detectLabPatterns(prior);
      patterns.fvgs.forEach(f => {
        if (b.l <= f.top && b.h >= f.bottom) {
          const ce = (f.top + f.bottom) / 2;
          findings.push({
            tag: `${f.type} TAP`,
            color: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
            text: `Price retraced into the ${f.type} Fair Value Gap (${f.bottom.toFixed(2)} – ${f.top.toFixed(2)}, 50% CE: ${ce.toFixed(2)}) and reacted.`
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
            text: `Last down-close candle (${b.o.toFixed(2)} → ${b.c.toFixed(2)}) immediately preceding strong bullish displacement.`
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

      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const p = minP + (i / 4) * (maxP - minP);
        const y = yOf(p);
        grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" />`;
        grid += `<text x="${W - padR + 6}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="10" font-family="JetBrains Mono, monospace">${p < 10 ? p.toFixed(4) : p.toFixed(2)}</text>`;
      }

      let overlays = '';
      if (detectiveState.xray && !detectiveState.challengeMode) {
        const eq = (Math.max(...bars.map(b => b.h)) + Math.min(...bars.map(b => b.l))) / 2;
        overlays += `<line x1="${padL}" y1="${yOf(eq).toFixed(1)}" x2="${W - padR}" y2="${yOf(eq).toFixed(1)}" stroke="#6B7280" stroke-dasharray="6 4" stroke-width="1" />`;
        overlays += `<text x="${padL + 6}" y="${(yOf(eq) - 4).toFixed(1)}" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">50% EQ (${eq.toFixed(2)})</text>`;

        patterns.fvgs.forEach(f => {
          const x1 = padL + f.startIdx * pitch + pitch * 0.3;
          const yTop = yOf(f.top), yBot = yOf(f.bottom);
          const col = f.type === 'BISI' ? '#10B981' : '#F43F5E';
          overlays += `<rect x="${x1.toFixed(1)}" y="${yTop.toFixed(1)}" width="${(W - padR - x1).toFixed(1)}" height="${Math.max(2, yBot - yTop).toFixed(1)}" fill="${col}" fill-opacity="0.15" stroke="${col}" stroke-opacity="0.45" />`;
          overlays += `<text x="${(x1 + 4).toFixed(1)}" y="${(yTop + 10).toFixed(1)}" fill="${col}" font-size="9" font-weight="700" font-family="JetBrains Mono, monospace">${f.type}</text>`;
        });

        patterns.swings.forEach(sw => {
          const x1 = padL + sw.idx * pitch + pitch / 2;
          const y = yOf(sw.price);
          const col = sw.type === 'BSL' ? '#F59E0B' : '#38BDF8';
          overlays += `<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-dasharray="4 3" stroke-width="1" opacity="0.7" />`;
        });
      }

      let candlesSvg = '';
      bars.forEach((b, idx) => {
        const cx = padL + idx * pitch + pitch / 2;
        const isBull = b.c >= b.o;
        const col = isBull ? '#10B981' : '#F43F5E';
        const yH = yOf(b.h), yL = yOf(b.l);
        const yT = yOf(Math.max(b.o, b.c)), yB = yOf(Math.min(b.o, b.c));
        const isSel = detectiveState.selectedIdx === idx;
        candlesSvg += `
          <g class="det-candle" data-idx="${idx}" style="cursor: pointer">
            ${isSel ? `<rect x="${(cx - pitch * 0.45).toFixed(1)}" y="${padT}" width="${(pitch * 0.9).toFixed(1)}" height="${plotH}" rx="4" fill="#38BDF8" fill-opacity="0.16" stroke="#38BDF8" stroke-width="1.5" />` : ''}
            <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1.8" />
            <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yT.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(2.5, yB - yT).toFixed(1)}" rx="1.5" fill="${col}" />
            ${bars.length <= 14 || idx % Math.ceil(bars.length / 7) === 0 ? `<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">${b.t}</text>` : ''}
            <rect x="${(cx - pitch / 2).toFixed(1)}" y="${padT}" width="${pitch.toFixed(1)}" height="${plotH}" fill="transparent" />
          </g>
        `;
      });

      return `<svg id="detective-svg" viewBox="0 0 ${W} ${H}" class="w-full h-auto rounded-xl bg-[#0B0E14] border border-[#262F40]">${grid}${overlays}${candlesSvg}</svg>`;
    }

    async function fetchLiveCryptoCandles(container) {
      detectiveState.loading = true;
      detectiveState.errorMsg = '';
      renderDetectiveView(container);
      try {
        const url = `https://api.binance.com/api/v3/klines?symbol=${detectiveState.symbol}&interval=${detectiveState.interval}&limit=32`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        detectiveState.bars = raw.map(k => {
          const d = new Date(k[0]);
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          return { t: `${hh}:${mm}`, o: parseFloat(k[1]), h: parseFloat(k[2]), l: parseFloat(k[3]), c: parseFloat(k[4]) };
        });
        detectiveState.sourceLabel = `LIVE ${detectiveState.symbol} · ${detectiveState.interval} (Binance Public Feed)`;
        detectiveState.selectedIdx = detectiveState.bars.length - 1;
        detectiveState.qaResponse = '';
        showToast(`Loaded ${detectiveState.bars.length} live ${detectiveState.symbol} candles!`, 'success');
      } catch (err) {
        detectiveState.errorMsg = `Live feed unavailable (${err.message}). Using local session bars—or import any Yahoo Finance / TradingView CSV.`;
        showToast('Live feed blocked or offline; using fallback bars.', 'error');
      } finally {
        detectiveState.loading = false;
        renderDetectiveView(container);
      }
    }

    function renderDetectiveView(container) {
      const bars = detectiveState.bars;
      const patterns = detectLabPatterns(bars);
      const selIdx = Math.min(detectiveState.selectedIdx, bars.length - 1);
      const selBar = bars[selIdx];
      const findings = diagnoseCandle(bars, selIdx);

      container.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Chart Detective · Live &amp; Yahoo CSV Q&amp;A</h1>
              <p class="text-sm text-gray-400 mt-1">Click any candle to ask <em>"Why did price react or reverse here?"</em>, toggle X-Ray overlays, or load live / Yahoo Finance CSV data.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 font-mono text-xs">
              <select id="det-symbol" class="p-2 rounded-xl bg-[#131822] border border-[#262F40] text-white">
                <option value="BTCUSDT" ${detectiveState.symbol === 'BTCUSDT' ? 'selected' : ''}>BTC/USDT (Live)</option>
                <option value="ETHUSDT" ${detectiveState.symbol === 'ETHUSDT' ? 'selected' : ''}>ETH/USDT (Live)</option>
                <option value="SOLUSDT" ${detectiveState.symbol === 'SOLUSDT' ? 'selected' : ''}>SOL/USDT (Live)</option>
              </select>
              <select id="det-interval" class="p-2 rounded-xl bg-[#131822] border border-[#262F40] text-white">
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

          ${detectiveState.errorMsg ? `<div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs">${detectiveState.errorMsg}</div>` : ''}

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div class="lg:col-span-8 p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-mono text-emerald-400 font-bold">${detectiveState.sourceLabel}</span>
                <div class="flex items-center gap-3 text-xs">
                  <label class="flex items-center gap-1.5 cursor-pointer text-gray-300">
                    <input id="det-xray-toggle" type="checkbox" class="accent-sky-400" ${detectiveState.xray ? 'checked' : ''} /> X-Ray Overlays
                  </label>
                  <button id="det-challenge-btn" type="button" class="px-2.5 py-1 rounded-lg border text-xs font-bold transition ${detectiveState.challengeMode ? 'bg-amber-500/20 border-amber-400 text-amber-300' : 'bg-[#0B0E14] border-[#262F40] text-gray-300 hover:text-white'}">
                    ${detectiveState.challengeMode ? '🎯 Challenge Active' : '🎯 Quiz Me (+15 XP)'}
                  </button>
                </div>
              </div>

              ${renderDetectiveSVG(bars, patterns)}

              <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-gray-400 tabular-nums">
                <span>Selected Bar #${selIdx + 1} (${selBar.t}): O ${selBar.o.toFixed(2)} · H ${selBar.h.toFixed(2)} · L ${selBar.l.toFixed(2)} · C ${selBar.c.toFixed(2)}</span>
                <span class="text-sky-400">Tap any candle to diagnose</span>
              </div>

              <!-- Quick-Ask Concept Buttons -->
              <div class="flex flex-wrap gap-2 pt-2 border-t border-[#262F40]">
                <button type="button" data-qa="fvgs" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">📊 Show All FVGs</button>
                <button type="button" data-qa="dol" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">💧 Draw on Liquidity?</button>
                <button type="button" data-qa="model2022" class="det-qa-btn btn-3d btn-neutral px-3 py-1.5 rounded-xl text-xs font-bold">🏆 2022 Model Check</button>
              </div>
              ${detectiveState.qaResponse ? `<div class="p-3 rounded-xl bg-[#0B0E14] border border-sky-500/40 text-xs sm:text-sm text-sky-100 leading-relaxed">${detectiveState.qaResponse}</div>` : ''}
            </div>

            <!-- Right-Hand ICT Diagnostic Panel -->
            <div class="lg:col-span-4 space-y-4">
              ${detectiveState.challengeMode ? `
                <div class="p-4 rounded-2xl bg-[#131822] border border-amber-500/40 space-y-3">
                  <div class="text-xs font-mono uppercase text-amber-400 font-bold">Spot-the-Concept Challenge</div>
                  <p class="text-sm font-bold text-white">Look at Bar #${selIdx + 1} (${selBar.t}). What ICT event occurred here?</p>
                  <div class="space-y-2">
                    ${['Liquidity Sweep (BSL/SSL)', 'FVG / 50% CE Retest', 'Structural BOS / MSS', 'Internal Consolidation'].map(opt => `
                      <button type="button" data-ans="${opt}" class="det-quiz-opt w-full text-left p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] hover:border-amber-400 text-xs font-semibold text-gray-200 transition">${opt}</button>
                    `).join('')}
                  </div>
                  ${detectiveState.challengeResult ? `<div class="p-2.5 rounded-xl text-xs font-semibold ${detectiveState.challengeResult.ok ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : 'bg-rose-500/15 text-rose-300 border border-rose-500/40'}">${detectiveState.challengeResult.msg}</div>` : ''}
                </div>
              ` : `
                <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
                  <div class="flex items-center justify-between">
                    <h3 class="font-bold text-sm text-white">Why Did Price React Here?</h3>
                    <span class="font-mono text-xs text-sky-400">Bar #${selIdx + 1}</span>
                  </div>
                  <div class="space-y-2.5">
                    ${findings.map(f => `
                      <div class="p-3 rounded-xl border ${f.color}">
                        <div class="font-mono text-[10px] font-extrabold uppercase tracking-wider">${f.tag}</div>
                        <p class="text-xs text-gray-200 mt-1 leading-relaxed">${f.text}</p>
                      </div>
                    `).join('')}
                  </div>
                </div>
              `}

              <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-2 text-xs text-gray-300">
                <div class="font-bold text-white">Want Live Yahoo Finance ES=F / NQ=F?</div>
                <p class="leading-relaxed text-gray-400">Run the companion <code class="text-sky-300">fetch_yahoo_ict.py</code> script on your computer to export live Yahoo Finance futures CSVs, then load them with <strong>📂 Yahoo / TV CSV</strong> above.</p>
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('det-symbol').addEventListener('change', (e) => { detectiveState.symbol = e.target.value; });
      document.getElementById('det-interval').addEventListener('change', (e) => { detectiveState.interval = e.target.value; });
      document.getElementById('det-fetch-live').addEventListener('click', () => fetchLiveCryptoCandles(container));
      document.getElementById('det-xray-toggle').addEventListener('change', (e) => { detectiveState.xray = e.target.checked; renderDetectiveView(container); });
      document.getElementById('det-challenge-btn').addEventListener('click', () => {
        detectiveState.challengeMode = !detectiveState.challengeMode;
        detectiveState.challengeResult = null;
        if (detectiveState.challengeMode && bars.length > 3) {
          detectiveState.selectedIdx = Math.floor(Math.random() * (bars.length - 2)) + 2;
        }
        renderDetectiveView(container);
      });

      container.querySelectorAll('.det-candle').forEach(g => {
        g.addEventListener('click', () => {
          playTone('tap');
          detectiveState.selectedIdx = Number(g.dataset.idx);
          detectiveState.challengeResult = null;
          renderDetectiveView(container);
        });
      });

      container.querySelectorAll('.det-qa-btn').forEach(btn => {
        btn.addEventListener('click', () => {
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
            detectiveState.qaResponse = `2022 Model Confluence Check: ${hasFvg ? '✓ FVG present' : '✕ No FVG yet'} · ${hasSweep ? '✓ Liquidity Sweep detected on selected bar' : '• Select a swing high/low bar to check for BSL/SSL sweep'} · Always verify Killzone EST timing.`;
          }
          renderDetectiveView(container);
        });
      });

      container.querySelectorAll('.det-quiz-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const ans = btn.dataset.ans;
          const tags = findings.map(f => f.tag).join(' ');
          const isSweep = tags.includes('SWEEP');
          const isFvg = tags.includes('TAP');
          const isBos = tags.includes('BOS');
          let ok = false;
          if (ans.includes('Sweep') && isSweep) ok = true;
          else if (ans.includes('FVG') && isFvg) ok = true;
          else if (ans.includes('BOS') && isBos) ok = true;
          else if (ans.includes('Consolidation') && !isSweep && !isFvg && !isBos) ok = true;

          if (ok) {
            state.profile.xp += 15;
            saveState();
            updateHud();
            playTone('correct');
            detectiveState.challengeResult = { ok: true, msg: 'Exact read! +15 XP earned. ' + (findings[1]?.text || findings[0].text) };
          } else {
            playTone('wrong');
            detectiveState.challengeResult = { ok: false, msg: `Not quite—this bar shows: ${findings.map(f => f.tag).join(' + ')}.` };
          }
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
          detectiveState.bars = parsed.slice(-45);
          detectiveState.sourceLabel = `Imported CSV: ${file.name}`;
          detectiveState.selectedIdx = detectiveState.bars.length - 1;
          detectiveState.qaResponse = '';
          showToast(`Loaded ${detectiveState.bars.length} bars from ${file.name}!`, 'success');
          renderDetectiveView(container);
        };
        reader.readAsText(file);
      });
    }

    // =========================================================================
    // 5B. VALIDATION LAB (REAL FUTURES REFERENCE + BAR-BY-BAR CSV REPLAY)
    // =========================================================================
    let labState = {
      allBars: [
        { t: '08:30', o: 7305.00, h: 7312.00, l: 7298.00, c: 7301.00 },
        { t: '08:35', o: 7301.00, h: 7303.00, l: 7288.25, c: 7294.00 },
        { t: '08:40', o: 7294.00, h: 7310.50, l: 7293.00, c: 7309.00 },
        { t: '08:45', o: 7309.00, h: 7324.00, l: 7308.00, c: 7321.50 },
        { t: '08:50', o: 7321.50, h: 7326.00, l: 7314.00, c: 7317.00 },
        { t: '08:55', o: 7317.00, h: 7320.00, l: 7306.00, c: 7315.50 },
        { t: '09:00', o: 7315.50, h: 7331.00, l: 7314.50, c: 7328.00 },
        { t: '09:05', o: 7328.00, h: 7330.00, l: 7316.00, c: 7319.00 }
      ],
      visibleCount: 4,
      dataLabel: 'Simulated 5m Replay (anchored to Dec 6-7, 2026 ESZ6 range 7,288.25–7,331.00)',
      showFvg: true,
      showSwings: true,
      openTrade: null, // { dir: 'long'|'short', entry, sl, tp }
      closedTrades: [] // { dir, entry, sl, tp, rResult, outcome }
    };

    function detectLabPatterns(bars) {
      const fvgs = [];
      const swings = [];
      for (let i = 2; i < bars.length; i++) {
        const c1 = bars[i - 2], c2 = bars[i - 1], c3 = bars[i];
        if (c1.h < c3.l) {
          fvgs.push({ type: 'BISI', startIdx: i - 2, endIdx: i, top: c3.l, bottom: c1.h });
        } else if (c1.l > c3.h) {
          fvgs.push({ type: 'SIBI', startIdx: i - 2, endIdx: i, top: c1.l, bottom: c3.h });
        }
        if (c2.h > c1.h && c2.h > c3.h) {
          swings.push({ type: 'BSL', idx: i - 1, price: c2.h });
        }
        if (c2.l < c1.l && c2.l < c3.l) {
          swings.push({ type: 'SSL', idx: i - 1, price: c2.l });
        }
      }
      return { fvgs, swings };
    }

    function parseFuturesCSV(text) {
      const lines = text.trim().split(/\r?\n/).filter(Boolean);
      const bars = [];
      for (const line of lines) {
        const parts = line.split(',').map(x => x.trim());
        if (parts.length < 5) continue;
        const o = parseFloat(parts[1]), h = parseFloat(parts[2]), l = parseFloat(parts[3]), c = parseFloat(parts[4]);
        if ([o, h, l, c].some(v => Number.isNaN(v))) continue;
        bars.push({ t: parts[0].slice(-8), o, h, l, c });
      }
      return bars;
    }

    function renderLabChartSVG(bars, patterns) {
      const W = 680, H = 320;
      const padL = 16, padR = 76, padT = 22, padB = 34;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      let minP = Math.min(...bars.map(b => b.l));
      let maxP = Math.max(...bars.map(b => b.h));
      if (labState.openTrade) {
        minP = Math.min(minP, labState.openTrade.sl, labState.openTrade.tp);
        maxP = Math.max(maxP, labState.openTrade.sl, labState.openTrade.tp);
      }
      const pad = (maxP - minP) * 0.14 || 1;
      minP -= pad; maxP += pad;
      const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;
      const pitch = plotW / Math.max(1, bars.length);
      const bodyW = Math.min(30, Math.max(8, pitch * 0.52));

      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const p = minP + (i / 4) * (maxP - minP);
        const y = yOf(p);
        grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" />`;
        grid += `<text x="${W - padR + 6}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="10" font-family="JetBrains Mono, monospace">${p.toFixed(2)}</text>`;
      }

      let fvgSvg = '';
      if (labState.showFvg) {
        patterns.fvgs.forEach(f => {
          const x1 = padL + f.startIdx * pitch + pitch * 0.3;
          const yTop = yOf(f.top), yBot = yOf(f.bottom);
          const col = f.type === 'BISI' ? '#10B981' : '#F43F5E';
          fvgSvg += `<rect x="${x1.toFixed(1)}" y="${yTop.toFixed(1)}" width="${(W - padR - x1).toFixed(1)}" height="${Math.max(2, yBot - yTop).toFixed(1)}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-opacity="0.45" stroke-width="1" />`;
          fvgSvg += `<text x="${(x1 + 4).toFixed(1)}" y="${(yTop + 10).toFixed(1)}" fill="${col}" font-size="9" font-weight="700" font-family="JetBrains Mono, monospace">${f.type}</text>`;
        });
      }

      let swingSvg = '';
      if (labState.showSwings) {
        patterns.swings.forEach(sw => {
          const x1 = padL + sw.idx * pitch + pitch / 2;
          const y = yOf(sw.price);
          const col = sw.type === 'BSL' ? '#F59E0B' : '#38BDF8';
          swingSvg += `<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-dasharray="4 3" stroke-width="1" opacity="0.7" />`;
        });
      }

      let candlesSvg = '';
      bars.forEach((b, idx) => {
        const cx = padL + idx * pitch + pitch / 2;
        const isBull = b.c >= b.o;
        const col = isBull ? '#10B981' : '#F43F5E';
        const yH = yOf(b.h), yL = yOf(b.l);
        const yT = yOf(Math.max(b.o, b.c)), yB = yOf(Math.min(b.o, b.c));
        candlesSvg += `
          <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1.8" />
          <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yT.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(2.5, yB - yT).toFixed(1)}" rx="1.5" fill="${col}" />
          ${bars.length <= 16 || idx % Math.ceil(bars.length / 8) === 0 ? `<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9CA3AF" font-size="9" font-family="JetBrains Mono, monospace">${b.t}</text>` : ''}
        `;
      });

      let tradeSvg = '';
      if (labState.openTrade) {
        const tr = labState.openTrade;
        const drawL = (p, lbl, col) => `<line x1="${padL}" y1="${yOf(p).toFixed(1)}" x2="${W - padR}" y2="${yOf(p).toFixed(1)}" stroke="${col}" stroke-width="1.8" /><text x="${W - padR - 4}" y="${(yOf(p) - 4).toFixed(1)}" text-anchor="end" fill="${col}" font-size="10" font-weight="700" font-family="JetBrains Mono, monospace">${lbl} ${p.toFixed(2)}</text>`;
        tradeSvg += drawL(tr.entry, 'ENTRY', '#38BDF8') + drawL(tr.sl, 'SL', '#EF4444') + drawL(tr.tp, 'TP', '#10B981');
      }

      return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto rounded-xl bg-[#0B0E14] border border-[#262F40]">${grid}${fvgSvg}${swingSvg}${candlesSvg}${tradeSvg}</svg>`;
    }

    function renderLabView(container) {
      const visibleBars = labState.allBars.slice(0, labState.visibleCount);
      const patterns = detectLabPatterns(visibleBars);
      const lastBar = visibleBars[visibleBars.length - 1];

      const totalTrades = labState.closedTrades.length;
      const wins = labState.closedTrades.filter(t => t.rResult > 0).length;
      const winRate = totalTrades ? ((wins / totalTrades) * 100).toFixed(1) : '0.0';
      const expectancy = totalTrades ? (labState.closedTrades.reduce((a, b) => a + b.rResult, 0) / totalTrades).toFixed(2) : '0.00';

      container.innerHTML = `
        <div class="space-y-6">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Validation Lab &amp; Real Futures Replay</h1>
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

          <!-- Real CME Futures Reference Snapshot (Dec 6-7, 2026) -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] flex items-center justify-between gap-3">
              <div>
                <div class="text-[11px] font-mono text-emerald-400 font-bold uppercase">CME Live Reference · ESZ6 (Dec '26 E-mini S&amp;P 500)</div>
                <div class="text-xs text-gray-400 mt-1 font-mono tabular-nums">Dec 6–7, 2026 Globex · Open: <span class="text-white">7,300.00</span> · High: <span class="text-emerald-400">7,331.00</span> · Low: <span class="text-rose-400">7,288.25</span></div>
              </div>
              <div class="text-right font-mono tabular-nums shrink-0">
                <div class="text-lg font-extrabold text-white">7,319.00</div>
                <div class="text-[11px] text-emerald-400">+14.00 (+0.19%)</div>
              </div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] flex items-center justify-between gap-3">
              <div>
                <div class="text-[11px] font-mono text-sky-400 font-bold uppercase">CME Live Reference · NQZ26 (Dec '26 E-mini Nasdaq-100)</div>
                <div class="text-xs text-gray-400 mt-1 font-mono tabular-nums">Dec 6–7, 2026 Session · High: <span class="text-emerald-400">27,120.00</span> · Low: <span class="text-rose-400">26,621.50</span> · Prior: <span class="text-white">26,937.75</span></div>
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
                <span class="text-xs font-mono text-gray-300">${labState.dataLabel} (${labState.visibleCount}/${labState.allBars.length} bars)</span>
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
                <button id="lab-step-btn" type="button" class="btn-3d btn-primary px-5 py-2 rounded-xl text-xs font-extrabold uppercase" ${labState.visibleCount >= labState.allBars.length ? 'disabled' : ''}>
                  Step +1 Bar ▶
                </button>
              </div>
            </div>

            <!-- Paper Execution & Expectancy Scorecard -->
            <div class="lg:col-span-4 space-y-4">
              <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40] space-y-3">
                <h3 class="font-bold text-sm text-white">Paper Trade &amp; Validation Logger</h3>
                <div class="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                  <div>
                    <label class="text-[10px] text-gray-400 uppercase">Direction</label>
                    <select id="lab-dir" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#262F40] text-white">
                      <option value="long">LONG</option>
                      <option value="short">SHORT</option>
                    </select>
                  </div>
                  <div>
                    <label class="text-[10px] text-gray-400 uppercase">Entry</label>
                    <input id="lab-entry" type="number" step="0.25" value="${lastBar.c.toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#262F40] text-white" />
                  </div>
                  <div>
                    <label class="text-[10px] text-gray-400 uppercase">Stop Loss</label>
                    <input id="lab-sl" type="number" step="0.25" value="${(lastBar.c - 10).toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#262F40] text-white" />
                  </div>
                  <div>
                    <label class="text-[10px] text-gray-400 uppercase">Take Profit</label>
                    <input id="lab-tp" type="number" step="0.25" value="${(lastBar.c + 20).toFixed(2)}" class="w-full mt-1 p-2 rounded-lg bg-[#0B0E14] border border-[#262F40] text-white" />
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
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('lab-toggle-fvg').addEventListener('change', (e) => { labState.showFvg = e.target.checked; renderLabView(container); });
      document.getElementById('lab-toggle-swings').addEventListener('change', (e) => { labState.showSwings = e.target.checked; renderLabView(container); });
      document.getElementById('lab-reset-btn').addEventListener('click', () => {
        labState.visibleCount = Math.min(4, labState.allBars.length);
        labState.openTrade = null;
        renderLabView(container);
      });
      document.getElementById('lab-step-btn').addEventListener('click', () => {
        if (labState.visibleCount >= labState.allBars.length) return;
        labState.visibleCount += 1;
        const bar = labState.allBars[labState.visibleCount - 1];
        if (labState.openTrade) {
          const tr = labState.openTrade;
          const risk = Math.abs(tr.entry - tr.sl) || 1;
          const rr = Math.abs(tr.tp - tr.entry) / risk;
          const hitSL = tr.dir === 'long' ? bar.l <= tr.sl : bar.h >= tr.sl;
          const hitTP = tr.dir === 'long' ? bar.h >= tr.tp : bar.l <= tr.tp;
          if (hitSL) {
            labState.closedTrades.push({ ...tr, rResult: -1, outcome: 'SL' });
            labState.openTrade = null;
            showToast('Paper Stop-Loss hit (-1.0R)', 'error');
            playTone('wrong');
          } else if (hitTP) {
            labState.closedTrades.push({ ...tr, rResult: rr, outcome: 'TP' });
            labState.openTrade = null;
            showToast(`Paper Take-Profit hit (+${rr.toFixed(2)}R)!`, 'success');
            playTone('correct');
          }
        }
        renderLabView(container);
      });
      document.getElementById('lab-place-trade').addEventListener('click', () => {
        const dir = document.getElementById('lab-dir').value;
        const entry = parseFloat(document.getElementById('lab-entry').value);
        const sl = parseFloat(document.getElementById('lab-sl').value);
        const tp = parseFloat(document.getElementById('lab-tp').value);
        if ([entry, sl, tp].some(Number.isNaN)) return;
        const valid = dir === 'long' ? (tp > entry && entry > sl) : (tp < entry && entry < sl);
        if (!valid) {
          showToast(`Invalid ${dir.toUpperCase()} levels: check Entry, SL, and TP order.`, 'error');
          return;
        }
        labState.openTrade = { dir, entry, sl, tp };
        showToast(`Paper ${dir.toUpperCase()} placed @ ${entry.toFixed(2)}`, 'info');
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
          labState.allBars = parsed.slice(-60);
          labState.visibleCount = Math.min(6, labState.allBars.length);
          labState.dataLabel = `Imported CSV: ${file.name}`;
          labState.openTrade = null;
          showToast(`Loaded ${labState.allBars.length} bars from ${file.name}!`, 'success');
          renderLabView(container);
        };
        reader.readAsText(file);
      });
    }

    function renderVaultView(container) {
      container.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-6">
          <div>
            <h1 class="text-2xl font-extrabold text-white">ICT &amp; Smart Money Reference Vault</h1>
            <p class="text-sm text-gray-400 mt-1">Verified institutional definitions, New York EST Killzones, and PD Array rules.</p>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-emerald-400 uppercase font-bold mb-2">New York EST Killzones</div>
              <div class="space-y-2 text-xs sm:text-sm font-mono tabular-nums">
                <div class="flex justify-between py-1 border-b border-[#262F40]/60"><span class="text-gray-300">Asian Range</span><span class="text-white font-bold">20:00 – 00:00</span></div>
                <div class="flex justify-between py-1 border-b border-[#262F40]/60"><span class="text-gray-300">London Open</span><span class="text-emerald-400 font-bold">02:00 – 05:00</span></div>
                <div class="flex justify-between py-1 border-b border-[#262F40]/60"><span class="text-gray-300">NY AM Killzone</span><span class="text-sky-400 font-bold">07:00 – 11:00</span></div>
                <div class="flex justify-between py-1 border-b border-[#262F40]/60"><span class="text-gray-300">NY Lunch (Avoid)</span><span class="text-rose-400 font-bold">12:00 – 13:30</span></div>
                <div class="flex justify-between py-1"><span class="text-gray-300">NY PM Killzone</span><span class="text-amber-400 font-bold">13:30 – 16:00</span></div>
              </div>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-sky-400 uppercase font-bold mb-2">Silver Bullet &amp; Macro Windows (EST)</div>
              <div class="space-y-2 text-xs sm:text-sm">
                <p class="text-gray-300"><strong class="text-white">London Silver Bullet:</strong> <span class="font-mono text-sky-300">03:00 – 04:00 EST</span></p>
                <p class="text-gray-300"><strong class="text-white">NY AM Silver Bullet:</strong> <span class="font-mono text-sky-300">10:00 – 11:00 EST</span></p>
                <p class="text-gray-300"><strong class="text-white">NY PM Silver Bullet:</strong> <span class="font-mono text-sky-300">14:00 – 15:00 EST</span></p>
                <p class="text-gray-400 text-xs pt-2 border-t border-[#262F40]/60">
                  <strong>Hourly Macros:</strong> 20-minute algorithmic repricing windows spanning <span class="font-mono text-amber-300">XX:50 – XX:10</span> (e.g., 09:50–10:10 EST).
                </p>
              </div>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-amber-400 uppercase font-bold mb-2">PD Arrays &amp; Fibonacci OTE</div>
              <ul class="space-y-2 text-xs sm:text-sm text-gray-300">
                <li>• <strong>BISI / SIBI (FVG):</strong> 3-candle gap where C1 &amp; C3 wicks do not overlap. <strong>50% CE</strong> is the key validation midpoint.</li>
                <li>• <strong>Order Block (OB):</strong> Last opposing close candle before displacement + BOS/MSS.</li>
                <li>• <strong>Breaker vs. Mitigation:</strong> Breaker sweeps liquidity first (higher probability); Mitigation fails without a sweep.</li>
                <li>• <strong>OTE Zone:</strong> <span class="font-mono text-amber-300">0.618 – 0.786</span> retracement (sweet spot <span class="font-mono text-amber-300">0.705</span>) inside Discount (&lt;50%) for longs or Premium (&gt;50%) for shorts.</li>
              </ul>
            </div>

            <div class="p-5 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-violet-400 uppercase font-bold mb-2">ICT 2022 Model Checklist</div>
              <ol class="space-y-2 text-xs sm:text-sm text-gray-300 list-decimal list-inside">
                <li>Wait for an active <strong>Killzone</strong> or Macro window.</li>
                <li>Spot an HTF <strong>Liquidity Sweep</strong> (BSL or SSL).</li>
                <li>Confirm <strong>Displacement + MSS</strong> (body close beyond swing).</li>
                <li>Enter on retracement into the <strong>FVG / OTE</strong> in Premium/Discount.</li>
                <li>Target opposing <strong>External Range Liquidity</strong> (1:2+ R:R, 0.5%–1% risk).</li>
              </ol>
            </div>
          </div>

          <!-- Interactive Futures Risk & Drawdown Calculator -->
          <div class="p-5 sm:p-6 rounded-2xl bg-[#131822] border border-rose-500/35 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="text-xs font-mono text-rose-400 uppercase font-bold">Trusted Risk Tool</div>
                <h2 class="text-lg font-extrabold text-white">Futures Position Size &amp; Drawdown Calculator</h2>
              </div>
              <span class="text-xs font-mono text-gray-400">Fixed Fractional Model</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs tabular-nums">
              <div>
                <label class="text-[10px] text-gray-400 uppercase">Account Equity ($)</label>
                <input id="calc-equity" type="number" value="50000" step="1000" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] text-white" />
              </div>
              <div>
                <label class="text-[10px] text-gray-400 uppercase">Risk % / Trade</label>
                <input id="calc-risk-pct" type="number" value="1.0" step="0.25" min="0.1" max="10" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] text-white" />
              </div>
              <div>
                <label class="text-[10px] text-gray-400 uppercase">Futures Contract</label>
                <select id="calc-inst" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] text-white">
                  <option value="50">ES ($50/pt)</option>
                  <option value="5">MES ($5/pt)</option>
                  <option value="20">NQ ($20/pt)</option>
                  <option value="2">MNQ ($2/pt)</option>
                </select>
              </div>
              <div>
                <label class="text-[10px] text-gray-400 uppercase">Stop Loss (Pts)</label>
                <input id="calc-sl-pts" type="number" value="5" step="0.5" min="0.5" class="w-full mt-1 p-2.5 rounded-xl bg-[#0B0E14] border border-[#262F40] text-white" />
              </div>
            </div>
            <div id="calc-output" class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 font-mono tabular-nums"></div>
          </div>
        </div>
      `;

      const updateRiskCalc = () => {
        const eq = Math.max(0, parseFloat(document.getElementById('calc-equity').value) || 0);
        const rPct = Math.max(0.05, parseFloat(document.getElementById('calc-risk-pct').value) || 1);
        const ptVal = parseFloat(document.getElementById('calc-inst').value) || 50;
        const slPts = Math.max(0.25, parseFloat(document.getElementById('calc-sl-pts').value) || 1);
        const maxDollarRisk = eq * (rPct / 100);
        const riskPerContract = slPts * ptVal;
        const contracts = Math.floor(maxDollarRisk / riskPerContract);
        const dd10 = (1 - Math.pow(1 - rPct / 100, 10)) * 100;
        const rec10 = (dd10 / (100 - dd10)) * 100;
        document.getElementById('calc-output').innerHTML = `
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Max Risk ($)</div>
            <div class="text-base font-bold text-rose-400 mt-0.5">$${maxDollarRisk.toLocaleString('en-US', {maximumFractionDigits: 2})}</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Contracts (Floor)</div>
            <div class="text-base font-bold text-emerald-400 mt-0.5">${contracts}</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">10-Loss Streak DD</div>
            <div class="text-base font-bold text-amber-400 mt-0.5">-${dd10.toFixed(1)}%</div>
          </div>
          <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
            <div class="text-[10px] text-gray-400 uppercase">Gain to Recover</div>
            <div class="text-base font-bold text-sky-400 mt-0.5">+${rec10.toFixed(1)}%</div>
          </div>
        `;
      };
      ['calc-equity', 'calc-risk-pct', 'calc-inst', 'calc-sl-pts'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updateRiskCalc);
      });
      updateRiskCalc();
    }

    function renderProfileView(container) {
      const doneCount = Object.keys(state.progression.completedLessons).length;
      const totalLessons = getAllLessonsFlat().length;
      container.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-6">
          <div class="p-6 rounded-2xl bg-[#131822] border border-[#262F40] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h1 class="text-2xl font-extrabold text-white">Trader Profile &amp; Achievements</h1>
              <p class="text-sm text-gray-400 mt-1">Progress is saved automatically in your browser.</p>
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

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums">
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Total XP</div>
              <div class="text-2xl font-bold text-sky-400 mt-1">⚡ ${state.profile.xp}</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs text-gray-400">Daily Streak</div>
              <div class="text-2xl font-bold text-orange-400 mt-1">🔥 ${state.profile.streakDays}d</div>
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
                return `
                  <div class="p-4 rounded-xl border ${unlocked ? 'bg-amber-500/10 border-amber-500/40' : 'bg-[#0B0E14] border-[#262F40] opacity-55'}">
                    <div class="flex items-center gap-3">
                      <div class="text-2xl">${b.icon}</div>
                      <div>
                        <div class="font-bold text-sm text-white">${b.title}</div>
                        <div class="text-xs text-gray-400 mt-0.5">${b.desc}</div>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;

      document.getElementById('export-save-btn')?.addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ict-lingo-save-${getTodayISO()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Save file exported! Keep it to restore progress anytime.', 'success');
      });

      document.getElementById('import-save-input')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result || '{}'));
            if (!parsed.profile || !parsed.progression) throw new Error('Invalid save format');
            state = {
              ...structuredClone(DEFAULT_STATE),
              ...parsed,
              profile: { ...DEFAULT_STATE.profile, ...parsed.profile },
              progression: { ...DEFAULT_STATE.progression, ...parsed.progression },
              stats: { ...DEFAULT_STATE.stats, ...(parsed.stats || {}) }
            };
            saveState();
            renderMain();
            showToast('Progress restored successfully!', 'success');
          } catch (err) {
            showToast('Could not read save file. Please select a valid ICT Lingo .json backup.', 'error');
          }
        };
        reader.readAsText(file);
      });

      document.getElementById('reset-progress-btn')?.addEventListener('click', () => {
        showModal(`
          <h3 class="text-lg font-extrabold text-white">Reset All Progress?</h3>
          <p class="text-sm text-gray-300 mt-2">This will clear your XP, streak, badges, and completed lessons.</p>
          <div class="flex gap-3 mt-5">
            <button id="modal-cancel" type="button" class="btn-3d btn-neutral flex-1 py-2.5 rounded-xl font-bold text-sm">Cancel</button>
            <button id="modal-confirm-reset" type="button" class="btn-3d btn-danger flex-1 py-2.5 rounded-xl font-bold text-sm">Reset</button>
          </div>
        `);
        document.getElementById('modal-cancel').onclick = closeModal;
        document.getElementById('modal-confirm-reset').onclick = () => {
          state = structuredClone(DEFAULT_STATE);
          saveState();
          closeModal();
          renderMain();
          showToast('Progress reset.', 'info');
        };
      });
    }

    // =========================================================================
    // 6. LESSON PLAYER ENGINE
    // =========================================================================
    let session = null;

    function startLesson(unit, lesson, isPracticeRefill = false) {
      if (state.profile.hearts <= 0 && !isPracticeRefill) {
        openPracticeRefill();
        return;
      }
      session = {
        unit,
        lesson,
        isPracticeRefill,
        index: 0,
        correctCount: 0,
        wrongCount: 0,
        combo: 0,
        xpEarned: 0,
        hearts: isPracticeRefill ? 3 : state.profile.hearts,
        checked: false,
        showGuide: false,
        // Per-exercise transient state
        selectedOption: null,
        selectedCandle: null,
        revealTarget: null,
        wrongCandle: null,
        seqChosen: [],
        setupStep: 'entry', // 'entry' | 'sl' | 'tp'
        levels: { entry: null, sl: null, tp: null }
      };

      document.getElementById('lesson-overlay').classList.remove('hidden');
      renderExercise();
    }

    function closeLesson() {
      session = null;
      document.getElementById('lesson-overlay').classList.add('hidden');
      renderMain();
    }

    function getComboMultiplier(combo) {
      if (combo >= 7) return 3.0;
      if (combo >= 5) return 2.0;
      if (combo >= 3) return 1.5;
      return 1.0;
    }

    function renderExercise() {
      const ex = session.lesson.exercises[session.index];
      const total = session.lesson.exercises.length;
      const pct = Math.round((session.index / total) * 100);

      document.getElementById('lesson-progress-bar').style.width = `${pct}%`;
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
      document.getElementById('lesson-feedback-box').classList.add('hidden');
      document.getElementById('lesson-submit-btn').classList.remove('hidden');
      document.getElementById('lesson-continue-btn').classList.add('hidden');

      const stage = document.getElementById('lesson-stage');
      const guide = LESSON_GUIDES[session.lesson.id];
      const guideHtml = guide ? `
        <div class="mb-3">
          <button id="toggle-concept-guide-btn" type="button" class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#131822] border border-sky-500/40 hover:bg-[#1C2331] text-sky-300 text-xs font-bold transition">
            <span>📖</span>
            <span>${session.showGuide ? 'Hide Concept Guide' : 'Learn Concept Before Answering'}</span>
          </button>
          ${session.showGuide ? `
            <div class="mt-2.5 p-4 rounded-2xl bg-[#131822] border border-sky-500/40 space-y-2.5 text-xs sm:text-sm animate-slide-up">
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono text-[11px] uppercase tracking-wider text-sky-400 font-bold">Concept Briefing · ${session.lesson.title}</span>
                <a href="${guide.sourceUrl}" target="_blank" rel="noopener noreferrer" class="text-[11px] text-emerald-400 hover:underline font-semibold">Source: ${guide.sourceLabel} ↗</a>
              </div>
              <p class="text-gray-200 leading-relaxed">${guide.summary}</p>
              <ul class="space-y-1 text-gray-300 list-disc list-inside">
                ${guide.rules.map(r => `<li>${r}</li>`).join('')}
              </ul>
              <div class="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
                <strong>Invalidation:</strong> ${guide.invalidation}
              </div>
            </div>
          ` : ''}
        </div>
      ` : '';

      if (ex.type === 'multiple_choice') {
        const optsHtml = ex.options.map((opt, i) => {
          const isSel = session.selectedOption === opt.id;
          let cls = 'bg-[#131822] border-[#262F40] hover:bg-[#1C2331] text-gray-200';
          if (session.checked) {
            if (opt.isCorrect) cls = 'bg-emerald-500/15 border-emerald-500 text-emerald-200';
            else if (isSel && !opt.isCorrect) cls = 'bg-rose-500/15 border-rose-500 text-rose-200';
            else cls = 'bg-[#131822] border-[#262F40] opacity-50';
          } else if (isSel) {
            cls = 'bg-sky-500/15 border-sky-400 text-white';
          }

          return `
            <button type="button" data-opt-id="${opt.id}" class="mc-opt-btn w-full text-left p-4 rounded-xl border-2 transition flex items-start gap-3 ${cls}" ${session.checked ? 'disabled' : ''}>
              <span class="w-7 h-7 rounded-lg bg-[#0B0E14] border border-[#262F40] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">${i + 1}</span>
              <span class="text-sm sm:text-base font-medium leading-snug">${opt.text}</span>
            </button>
          `;
        }).join('');

        stage.innerHTML = guideHtml + `
          <div class="py-4 space-y-5">
            <div class="text-xs font-mono uppercase tracking-wider text-sky-400 font-bold">${session.lesson.title} · Question ${session.index + 1}/${total}</div>
            <h2 class="text-lg sm:text-2xl font-extrabold text-white leading-snug">${ex.prompt}</h2>
            <div class="grid grid-cols-1 gap-3">${optsHtml}</div>
          </div>
        `;

        stage.querySelectorAll('.mc-opt-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session.selectedOption = btn.dataset.optId;
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = !session.selectedOption;
      }

      else if (ex.type === 'chart_spotter') {
        const { svg } = renderCandlestickSVG(ex, {
          selectedCandle: session.selectedCandle,
          revealTarget: session.revealTarget,
          wrongCandle: session.wrongCandle
        });

        stage.innerHTML = guideHtml + `
          <div class="py-3 space-y-4">
            <div class="flex items-center justify-between">
              <span class="text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold">Chart Spotter · ${ex.symbol}</span>
              <span class="text-xs font-mono text-gray-400">Question ${session.index + 1}/${total}</span>
            </div>
            <h2 class="text-base sm:text-xl font-extrabold text-white leading-snug">${ex.prompt}</h2>
            <div class="p-2 sm:p-3 rounded-2xl bg-[#131822] border border-[#262F40]">
              ${svg}
              <div id="chart-hover-readout" class="mt-2 px-2 text-xs font-mono text-gray-400 flex flex-wrap justify-between gap-2">
                <span>${session.selectedCandle !== null ? `Selected: ${ex.candles[session.selectedCandle].t} (O:${ex.candles[session.selectedCandle].o} H:${ex.candles[session.selectedCandle].h} L:${ex.candles[session.selectedCandle].l} C:${ex.candles[session.selectedCandle].c})` : 'Tap any candle on the chart to select it.'}</span>
              </div>
            </div>
          </div>
        `;

        stage.querySelectorAll('.candle-group').forEach(g => {
          g.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session.selectedCandle = Number(g.dataset.idx);
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = session.selectedCandle === null;
      }

      else if (ex.type === 'sequence') {
        if (!session.shuffledSeq) {
          session.shuffledSeq = [...ex.correctOrder].sort(() => Math.random() - 0.5);
        }
        const remaining = session.shuffledSeq.filter(item => !session.seqChosen.includes(item));

        stage.innerHTML = guideHtml + `
          <div class="py-4 space-y-5">
            <div class="text-xs font-mono uppercase tracking-wider text-amber-400 font-bold">Sequence Builder · Question ${session.index + 1}/${total}</div>
            <h2 class="text-lg sm:text-2xl font-extrabold text-white leading-snug">${ex.prompt}</h2>

            <div class="space-y-2 p-4 rounded-2xl bg-[#131822] border border-[#262F40]">
              <div class="text-xs font-mono text-gray-400 mb-2">Your Order (tap to remove):</div>
              ${[0, 1, 2, 3].slice(0, ex.correctOrder.length).map(slotIdx => {
                const val = session.seqChosen[slotIdx];
                return val
                  ? `<button type="button" data-remove-idx="${slotIdx}" class="seq-remove-btn w-full text-left p-3 rounded-xl bg-sky-500/15 border border-sky-400/60 text-white text-sm font-medium flex items-center gap-3">
                      <span class="w-6 h-6 rounded-md bg-sky-500 text-sky-950 font-mono text-xs font-bold flex items-center justify-center shrink-0">${slotIdx + 1}</span>
                      <span>${val}</span>
                    </button>`
                  : `<div class="p-3 rounded-xl border border-dashed border-[#262F40] text-gray-500 text-xs font-mono flex items-center gap-3">
                      <span class="w-6 h-6 rounded-md bg-[#0B0E14] text-gray-500 font-mono text-xs font-bold flex items-center justify-center">${slotIdx + 1}</span>
                      <span>Select step ${slotIdx + 1} below...</span>
                    </div>`;
              }).join('')}
            </div>

            <div class="flex flex-wrap gap-2">
              ${remaining.map(item => `
                <button type="button" data-seq-val="${item.replace(/"/g, '&quot;')}" class="seq-add-btn btn-3d btn-neutral px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-left">
                  ${item}
                </button>
              `).join('')}
            </div>
          </div>
        `;

        stage.querySelectorAll('.seq-add-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session.seqChosen.push(btn.dataset.seqVal);
            renderExercise();
          });
        });

        stage.querySelectorAll('.seq-remove-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            playTone('tap');
            session.seqChosen.splice(Number(btn.dataset.removeIdx), 1);
            renderExercise();
          });
        });

        document.getElementById('lesson-submit-btn').disabled = session.seqChosen.length !== ex.correctOrder.length;
      }

      else if (ex.type === 'trade_setup') {
        const { svg, meta } = renderCandlestickSVG(ex, { levels: session.levels });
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

        stage.innerHTML = guideHtml + `
          <div class="py-3 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-mono uppercase tracking-wider text-violet-400 font-bold">Trade Setup Simulator · ${ex.symbol} (${ex.direction.toUpperCase()})</span>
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

            <div class="p-2 rounded-2xl bg-[#131822] border border-[#262F40]">
              ${svg}
            </div>
          </div>
        `;

        stage.querySelectorAll('.setup-step-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (session.checked) return;
            session.setupStep = btn.dataset.step;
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
          session.levels[session.setupStep] = price;
          if (session.setupStep === 'entry' && session.levels.sl === null) session.setupStep = 'sl';
          else if (session.setupStep === 'sl' && session.levels.tp === null) session.setupStep = 'tp';
          renderExercise();
        });

        document.getElementById('lesson-submit-btn').disabled = (entry === null || sl === null || tp === null);
      }

      document.getElementById('toggle-concept-guide-btn')?.addEventListener('click', () => {
        playTone('tap');
        session.showGuide = !session.showGuide;
        renderExercise();
      });
    }

    function submitExercise() {
      if (!session || session.checked) return;
      const ex = session.lesson.exercises[session.index];
      let isCorrect = false;
      let whyText = '';

      if (ex.type === 'multiple_choice') {
        const chosen = ex.options.find(o => o.id === session.selectedOption);
        isCorrect = Boolean(chosen && chosen.isCorrect);
        whyText = chosen ? chosen.why : '';
      } else if (ex.type === 'chart_spotter') {
        isCorrect = session.selectedCandle === ex.target.index;
        session.revealTarget = ex.target.index;
        if (!isCorrect) session.wrongCandle = session.selectedCandle;
        whyText = ex.explanation;
        if (isCorrect && ex.statKey) state.stats[ex.statKey] += 1;
      } else if (ex.type === 'sequence') {
        isCorrect = session.seqChosen.every((val, idx) => val === ex.correctOrder[idx]);
        whyText = ex.explanation;
      } else if (ex.type === 'trade_setup') {
        const { entry, sl, tp } = session.levels;
        const vr = ex.validRanges;
        const dirOk = ex.direction === 'long' ? (tp > entry && entry > sl) : (tp < entry && entry < sl);
        const entryOk = entry >= vr.entry[0] && entry <= vr.entry[1];
        const slOk = sl >= vr.sl[0] && sl <= vr.sl[1];
        const tpOk = tp >= vr.tp[0] && tp <= vr.tp[1];
        const rr = Math.abs(tp - entry) / Math.max(0.0001, Math.abs(entry - sl));
        const rrOk = rr >= vr.minRR;

        isCorrect = dirOk && entryOk && slOk && tpOk && rrOk;
        if (!dirOk) {
          whyText = `Invalid ${ex.direction.toUpperCase()} direction: check Entry, Stop-Loss, and Take Profit ordering.`;
        } else if (!entryOk || !slOk || !tpOk) {
          whyText = `One or more levels missed the institutional zone. ${ex.explanation}`;
        } else if (!rrOk) {
          whyText = `R:R of 1:${rr.toFixed(2)} is below the required 1:${vr.minRR}. ${ex.explanation}`;
        } else {
          whyText = `1:${rr.toFixed(2)} R:R! ${ex.explanation}`;
          state.stats.setupsCompleted += 1;
          if (rr > state.stats.bestSetupRR) state.stats.bestSetupRR = rr;
        }
      }

      session.checked = true;

      if (isCorrect) {
        session.correctCount += 1;
        session.combo += 1;
        const mult = getComboMultiplier(session.combo);
        const gained = Math.round(10 * mult);
        session.xpEarned += gained;
        playTone('correct');
      } else {
        session.wrongCount += 1;
        session.combo = 0;
        session.hearts = Math.max(0, session.hearts - 1);
        if (!session.isPracticeRefill) {
          state.profile.hearts = Math.max(0, state.profile.hearts - 1);
          saveState();
        }
        playTone('wrong');
      }

      // Re-render exercise to show visual highlights, then show feedback bar
      renderExercise();
      document.getElementById('lesson-submit-btn').classList.add('hidden');
      document.getElementById('lesson-continue-btn').classList.remove('hidden');

      const fbBox = document.getElementById('lesson-feedback-box');
      const fbIcon = document.getElementById('feedback-icon');
      const fbTitle = document.getElementById('feedback-title');
      const fbWhy = document.getElementById('feedback-why');

      fbBox.classList.remove('hidden');
      if (isCorrect) {
        fbIcon.className = 'w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 mt-0.5 bg-emerald-500 text-emerald-950';
        fbIcon.textContent = '✓';
        fbTitle.className = 'font-bold text-sm sm:text-base text-emerald-400';
        fbTitle.textContent = session.combo >= 3 ? `Exact Read! (${getComboMultiplier(session.combo)}x Combo)` : 'Exact Read!';
      } else {
        fbIcon.className = 'w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 mt-0.5 bg-rose-500 text-white';
        fbIcon.textContent = '✕';
        fbTitle.className = 'font-bold text-sm sm:text-base text-rose-400';
        fbTitle.textContent = 'Not Quite — -1 Heart';
      }
      fbWhy.textContent = whyText;
      updateHud();

      if (session.hearts <= 0) {
        setTimeout(() => {
          showModal(`
            <div class="text-center">
              <div class="text-4xl mb-2">💔</div>
              <h3 class="text-xl font-extrabold text-white">Out of Hearts!</h3>
              <p class="text-sm text-gray-300 mt-2">Take a quick 2-question practice drill to restore +1 Heart, or restart this lesson.</p>
              <div class="flex flex-col gap-2.5 mt-5">
                <button id="modal-practice-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm">❤️ Practice to Refill (+1 Heart)</button>
                <button id="modal-exit-lesson" type="button" class="btn-3d btn-neutral w-full py-2.5 rounded-xl font-bold text-sm">Back to Path</button>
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
      if (!session) return;
      if (session.hearts <= 0) return;

      session.index += 1;
      session.checked = false;
      session.selectedOption = null;
      session.selectedCandle = null;
      session.revealTarget = null;
      session.wrongCandle = null;
      session.seqChosen = [];
      session.shuffledSeq = null;
      session.setupStep = 'entry';
      session.levels = { entry: null, sl: null, tp: null };

      if (session.index >= session.lesson.exercises.length) {
        finishLesson();
      } else {
        renderExercise();
      }
    }

    function finishLesson() {
      document.getElementById('lesson-progress-bar').style.width = '100%';
      playTone('complete');
      try { confetti({ particleCount: 70, spread: 65, origin: { y: 0.65 } }); } catch (e) {}

      if (session.isPracticeRefill) {
        state.profile.hearts = Math.min(state.profile.maxHearts, state.profile.hearts + 1);
        state.profile.xp += 15;
        saveState();
        showModal(`
          <div class="text-center">
            <div class="text-4xl mb-2">❤️</div>
            <h3 class="text-xl font-extrabold text-white">Heart Restored!</h3>
            <p class="text-sm text-gray-300 mt-2">You earned +1 Heart and +15 XP from your review drill.</p>
            <button id="modal-done-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm mt-5">Continue</button>
          </div>
        `);
        document.getElementById('modal-done-btn').onclick = () => {
          closeModal();
          closeLesson();
        };
        return;
      }

      const total = session.lesson.exercises.length;
      const accuracy = session.correctCount / total;
      const tier = accuracy === 1 ? 3 : accuracy >= 0.75 ? 2 : 1;
      const flawlessBonus = session.wrongCount === 0 ? 10 : 0;
      const totalXp = session.xpEarned + session.lesson.xpReward + flawlessBonus;

      state.profile.xp += totalXp;
      updateStreakOnCompletion();

      const prev = state.progression.completedLessons[session.lesson.id];
      state.progression.completedLessons[session.lesson.id] = {
        bestScore: prev ? Math.max(prev.bestScore, accuracy) : accuracy,
        attempts: prev ? prev.attempts + 1 : 1,
        masteryTier: prev ? Math.max(prev.masteryTier, tier) : tier
      };

      // Unlock next unit if boss cleared
      if (session.lesson.type === 'boss') {
        if (!state.progression.bossClearedUnitIds.includes(session.unit.id)) {
          state.progression.bossClearedUnitIds.push(session.unit.id);
        }
        const uIdx = UNITS.findIndex(u => u.id === session.unit.id);
        if (uIdx >= 0 && uIdx + 1 < UNITS.length) {
          const nextUnitId = UNITS[uIdx + 1].id;
          if (!state.progression.unlockedUnitIds.includes(nextUnitId)) {
            state.progression.unlockedUnitIds.push(nextUnitId);
          }
        }
      }

      saveState();
      evaluateBadges();

      showModal(`
        <div class="text-center">
          <div class="text-4xl mb-2">${tier === 3 ? '👑' : '🎉'}</div>
          <h3 class="text-2xl font-extrabold text-white">Lesson Complete!</h3>
          <p class="text-sm text-gray-400 mt-1">${session.lesson.title}</p>
          <div class="grid grid-cols-2 gap-3 my-5 font-mono tabular-nums">
            <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
              <div class="text-[11px] text-gray-400 uppercase">XP Earned</div>
              <div class="text-xl font-bold text-sky-400 mt-0.5">+${totalXp}</div>
            </div>
            <div class="p-3 rounded-xl bg-[#0B0E14] border border-[#262F40]">
              <div class="text-[11px] text-gray-400 uppercase">Accuracy</div>
              <div class="text-xl font-bold text-emerald-400 mt-0.5">${Math.round(accuracy * 100)}%</div>
            </div>
          </div>
          <button id="modal-finish-btn" type="button" class="btn-3d btn-primary w-full py-3 rounded-xl font-bold text-sm uppercase">Back to Learning Path</button>
        </div>
      `);
      document.getElementById('modal-finish-btn').onclick = () => {
        closeModal();
        closeLesson();
      };
    }

    function openPracticeRefill() {
      const drillLesson = {
        id: 'practice_refill',
        title: 'Heart Refill Drill',
        type: 'standard',
        xpReward: 15,
        exercises: [
          UNITS[0].lessons[0].exercises[0],
          UNITS[1].lessons[0].exercises[0]
        ]
      };
      startLesson(UNITS[0], drillLesson, true);
    }

    // =========================================================================
    // 7. MODAL & GLOBAL EVENT WIRING
    // =========================================================================
    function showModal(html) {
      document.getElementById('modal-card').innerHTML = html;
      document.getElementById('modal-backdrop').classList.remove('hidden');
    }
    function closeModal() {
      document.getElementById('modal-backdrop').classList.add('hidden');
    }

    document.getElementById('nav-path').addEventListener('click', () => setTab('path'));
    document.getElementById('nav-vault').addEventListener('click', () => setTab('vault'));
    document.getElementById('nav-lab').addEventListener('click', () => setTab('lab'));
    document.getElementById('nav-detective').addEventListener('click', () => setTab('detective'));
    document.getElementById('nav-badges').addEventListener('click', () => setTab('badges'));
    document.getElementById('hud-hearts-btn').addEventListener('click', openPracticeRefill);
    document.getElementById('sound-toggle-btn').addEventListener('click', () => {
      state.profile.soundEnabled = !state.profile.soundEnabled;
      saveState();
      updateHud();
    });

    document.getElementById('lesson-close-btn').addEventListener('click', closeLesson);
    document.getElementById('lesson-submit-btn').addEventListener('click', submitExercise);
    document.getElementById('lesson-continue-btn').addEventListener('click', continueExercise);

    // Keyboard shortcuts inside Lesson Player (1-4 for MC, Enter to submit/continue)
    document.addEventListener('keydown', (e) => {
      if (!session) return;
      const ex = session.lesson.exercises[session.index];
      if (!session.checked && ex.type === 'multiple_choice' && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (ex.options[idx]) {
          playTone('tap');
          session.selectedOption = ex.options[idx].id;
          renderExercise();
        }
      } else if (e.key === 'Enter') {
        if (session.checked) continueExercise();
        else if (!document.getElementById('lesson-submit-btn').disabled) submitExercise();
      }
    });

    // Boot
    setTab('path');
  })();
} finally {
  document.documentElement.dataset.appBoot = 'done';
}

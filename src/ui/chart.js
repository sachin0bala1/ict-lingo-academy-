// Shared candlestick renderer (PLAN P3-04). One implementation for lesson exercises, the
// Validation Lab and the Chart Detective.
//
// Accessibility contract:
//  * the SVG carries <title>/<desc> and an aria-label;
//  * when the chart is a question (interactive), the candles are a role="radiogroup" of
//    role="radio" buttons with a roving tabindex, so keyboard users can reach and pick one
//    with Tab + arrow keys (CA-M10);
//  * an unchecked chart still has one focusable candle, so the group is never unreachable;
//  * the colour-blind option draws bear candles hollow instead of red-only.
import { escapeHtml, html, raw } from '../core/dom.js';

const BULL = '#10B981';
const BEAR = '#F43F5E';
const OVERLAY_COLORS = {
  bsl: '#F43F5E', ssl: '#10B981', fvg: '#38BDF8', ob: '#A855F7', eqh: '#F59E0B',
};

export function formatPrice(val, candles) {
  const sample = candles[0]?.h ?? 1;
  if (sample >= 10000) return Math.round(val).toLocaleString('en-US');
  // Precision comes from the data, not the first candle (CA-m10): EUR/USD keeps 4-5 dp and
  // JPY pairs keep 3, while ES/NQ stay at 2.
  let decimals = 2;
  for (const c of candles) {
    for (const key of ['o', 'h', 'l', 'c']) {
      const text = String(c[key]);
      const dot = text.indexOf('.');
      if (dot !== -1) decimals = Math.max(decimals, Math.min(5, text.length - dot - 1));
    }
  }
  return Number(val).toFixed(decimals);
}

export function chartProvenance(ex, illustrativeLabel) {
  const prov = ex ? (ex.dataProvenance ?? ex.provenance) : null;
  if (prov && typeof prov === 'object' && prov.kind === 'real') {
    return { kind: 'real', label: `Real market data: ${prov.source || 'source not recorded'}` };
  }
  if (prov === 'real') return { kind: 'real', label: 'Real market data' };
  return { kind: 'illustrative', label: illustrativeLabel };
}

export function chartProvenanceNote(ex, illustrativeLabel) {
  const { kind, label } = chartProvenance(ex, illustrativeLabel);
  return html`<p class="chart-provenance px-2 mb-2 text-[11px] font-mono ${kind === 'real' ? 'text-emerald-400' : 'text-amber-300'}" data-provenance="${kind}">${label}</p>`;
}

function candleLabel(c, idx, total) {
  return `Candle ${idx + 1} of ${total}, ${c.t}, open ${c.o}, high ${c.h}, low ${c.l}, close ${c.c}`;
}

/**
 * @param {object} ex lesson exercise ({candles, overlays, validRanges, type, symbol})
 * @param {{selectedCandle?:number|null, revealTarget?:number|null, wrongCandle?:number|null,
 *          levels?:{entry:number|null, sl:number|null, tp:number|null},
 *          colorblind?:boolean, illustrativeLabel?:string, interactive?:boolean,
 *          compact?:boolean, chartLabel?:string}} [opts]
 */
export function renderCandlestickSVG(ex, opts = {}) {
  const candles = ex.candles;
  const compact = Boolean(opts.compact);
  const W = compact ? 360 : 640;
  const H = compact ? 270 : 310;
  const padL = compact ? 8 : 16;
  const padR = compact ? 58 : 74;
  const padT = compact ? 18 : 22;
  const padB = compact ? 28 : 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const interactive = opts.interactive !== false;

  let minP = Math.min(...candles.map((c) => c.l));
  let maxP = Math.max(...candles.map((c) => c.h));
  if (ex.overlays) ex.overlays.forEach((o) => { minP = Math.min(minP, o.price); maxP = Math.max(maxP, o.price); });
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
  const bodyW = Math.min(compact ? 22 : 34, Math.max(compact ? 8 : 16, pitch * 0.48));
  const axisFont = compact ? 8 : 11;

  const gridSvg = [];
  for (let i = 0; i <= 4; i++) {
    const p = minP + (i / 4) * (maxP - minP);
    const y = yOf(p);
    gridSvg.push(html`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1F2937" stroke-dasharray="3 3" stroke-width="1" />`);
    gridSvg.push(html`<text x="${W - padR + 6}" y="${(y + 4).toFixed(1)}" fill="#9CA3AF" font-size="${axisFont}" font-family="JetBrains Mono, monospace">${formatPrice(p, candles)}</text>`);
  }

  const overlaysSvg = [];
  (ex.overlays || []).forEach((ov) => {
    const y = yOf(ov.price);
    const col = OVERLAY_COLORS[ov.style] || '#9CA3AF';
    const label = String(ov.label);
    overlaysSvg.push(html`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.85" />`);
    overlaysSvg.push(html`<rect x="${padL + 4}" y="${(y - 15).toFixed(1)}" width="${Math.max(compact ? 72 : 96, label.length * (compact ? 4.6 : 6.5))}" height="14" rx="4" fill="#0B0E14" fill-opacity="0.85" stroke="${col}" stroke-width="0.8" />`);
    overlaysSvg.push(html`<text x="${padL + 8}" y="${(y - 5).toFixed(1)}" fill="${col}" font-size="${compact ? 8 : 10}" font-weight="700" font-family="JetBrains Mono, monospace">${label}</text>`);
  });

  const selected = opts.selectedCandle ?? null;
  const rovingIndex = selected !== null && selected >= 0 && selected < candles.length ? selected : 0;
  const candlesSvg = candles.map((c, idx) => {
    const cx = padL + pitch * idx + pitch / 2;
    const isBull = c.c >= c.o;
    const col = isBull ? BULL : BEAR;
    const yH = yOf(c.h);
    const yL = yOf(c.l);
    const yTop = yOf(Math.max(c.o, c.c));
    const yBot = yOf(Math.min(c.o, c.c));
    const bH = Math.max(3, yBot - yTop);

    const isSelected = opts.selectedCandle === idx;
    const isTargetReveal = opts.revealTarget === idx;
    const isWrongReveal = opts.wrongCandle === idx;

    let highlightRect = '';
    if (isTargetReveal) {
      highlightRect = html`<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#22C55E" fill-opacity="0.18" stroke="#22C55E" stroke-width="2" />`;
    } else if (isWrongReveal) {
      highlightRect = html`<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-width="2" />`;
    } else if (isSelected) {
      highlightRect = html`<rect x="${(cx - pitch * 0.42).toFixed(1)}" y="${padT}" width="${(pitch * 0.84).toFixed(1)}" height="${plotH}" rx="6" fill="#38BDF8" fill-opacity="0.18" stroke="#38BDF8" stroke-width="2" />`;
    }

    const hollowBear = !isBull && opts.colorblind;
    const fillAttr = hollowBear ? '#0B0E14' : col;
    const strokeWidthAttr = hollowBear ? '2' : '1';

    const a11y = interactive
      ? rawAttrs({
        role: 'radio',
        tabindex: idx === rovingIndex ? '0' : '-1',
        'aria-checked': isSelected ? 'true' : 'false',
        'aria-label': candleLabel(c, idx, candles.length),
      })
      : rawAttrs({ role: 'img', 'aria-label': candleLabel(c, idx, candles.length) });

    return html`
      <g class="candle-group" data-idx="${idx}" ${a11y} cursor="${interactive ? 'pointer' : 'crosshair'}">
        ${highlightRect}
        <line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="2" />
        <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bH.toFixed(1)}" rx="2" fill="${fillAttr}" stroke="${col}" stroke-width="${strokeWidthAttr}" />
        <text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#9CA3AF" font-size="${axisFont}" font-family="JetBrains Mono, monospace">${c.t}</text>
        <rect x="${(cx - pitch / 2).toFixed(1)}" y="${padT}" width="${pitch.toFixed(1)}" height="${plotH}" fill="transparent" />
      </g>
    `;
  });

  const setupSvg = [];
  if (ex.type === 'trade_setup' && opts.levels) {
    const { entry, sl, tp } = opts.levels;
    if (entry !== null && sl !== null) {
      const yE = yOf(entry); const yS = yOf(sl);
      setupSvg.push(html`<rect x="${padL}" y="${Math.min(yE, yS).toFixed(1)}" width="${plotW}" height="${Math.abs(yS - yE).toFixed(1)}" fill="#EF4444" fill-opacity="0.12" />`);
    }
    if (entry !== null && tp !== null) {
      const yE = yOf(entry); const yT = yOf(tp);
      setupSvg.push(html`<rect x="${padL}" y="${Math.min(yE, yT).toFixed(1)}" width="${plotW}" height="${Math.abs(yT - yE).toFixed(1)}" fill="#10B981" fill-opacity="0.12" />`);
    }
    const drawLine = (val, label, col) => {
      if (val === null) return '';
      const y = yOf(val);
      return html`
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="2" />
        <rect x="${W - padR + 2}" y="${(y - 9).toFixed(1)}" width="${compact ? 54 : 68}" height="18" rx="4" fill="${col}" />
        <text x="${W - padR + (compact ? 29 : 36)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" fill="#0B0E14" font-size="${compact ? 8 : 10}" font-weight="700" font-family="JetBrains Mono, monospace">${formatPrice(val, candles)}</text>
        <text x="${W - padR - 6}" y="${(y - 5).toFixed(1)}" text-anchor="end" fill="${col}" font-size="${compact ? 8 : 10}" font-weight="700" font-family="JetBrains Mono, monospace">${label}</text>
      `;
    };
    setupSvg.push(drawLine(entry, 'ENTRY', '#38BDF8'));
    setupSvg.push(drawLine(sl, 'STOP LOSS', '#EF4444'));
    setupSvg.push(drawLine(tp, 'TAKE PROFIT', '#10B981'));
  }

  const symbol = ex.symbol || 'Chart';
  const label = opts.chartLabel || `${symbol} candlestick chart`;
  const desc = `${candles.length} candles${ex.overlays && ex.overlays.length ? ` with ${ex.overlays.length} price overlays` : ''}.`;

  return {
    svg: html`
      <svg id="exercise-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet"
           role="group" aria-labelledby="chart-a11y-title chart-a11y-desc"
           class="w-full h-auto select-none rounded-xl bg-[#0B0E14] border border-[#262F40]">
        <title id="chart-a11y-title">${label}</title>
        <desc id="chart-a11y-desc">${desc}</desc>
        ${gridSvg}
        ${overlaysSvg}
        ${setupSvg}
        ${interactive ? html`<g role="radiogroup" aria-label="Candles">${candlesSvg}</g>` : candlesSvg}
      </svg>
    `,
    meta: { W, H, padT, padB, padL, padR, plotH, minP, maxP, pOf },
  };
}

// Arrow/Home/End keys inside a candle radiogroup. The caller re-renders on select, so it is
// also responsible for restoring focus to the new node (see renderExercise's focusCandle).
export function attachCandleKeyboard(svgEl, { count, selected, onSelect }) {
  if (!svgEl || count <= 0) return;
  const groups = Array.from(svgEl.querySelectorAll('.candle-group'));
  if (!groups.length) return;
  const current = (typeof selected === 'number' && selected >= 0 && selected < count) ? selected : 0;
  groups.forEach((g, idx) => {
    g.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % count;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + count) % count;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = count - 1;
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onSelect(idx);
        return;
      }
      if (next !== null) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(next);
      }
    });
  });
}

// Build a trusted attribute string for dynamic ARIA/role attributes. Values are escaped, so
// the XSS guard and the CSP's "no inline handlers" rule still hold.
function rawAttrs(attrs) {
  return raw(Object.entries(attrs)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
    .join(' '));
}

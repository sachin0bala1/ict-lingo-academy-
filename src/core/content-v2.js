// schemaVersion 2 -> the bundle shape the views already consume (PLAN P3-10).
//
// The v2 files are the source of truth: `content/curriculum.json` holds the index, policy,
// badges (rules as data) and notices; `content/units/unit_N.json` holds lessons, embedded
// guides and exercises. The views still speak the v0.2 shape (lesson.type, exercise.candles,
// option.isCorrect, ...), so this adapter maps v2 onto it. The mapping mirrors
// tools/convert_content_v2.py `to_legacy()`; tests/content/test_convert_v2.py proves the two
// directions are inverse, and tests/content/test_v2_fixes.py checks the fixes are present.
//
// Keeping the mapping here (not in the views) means the UI never learns which file format
// won: a later schema change touches this file only.
const CONTENT_ROOT = new URL('../../content/', import.meta.url);

const LESSON_TYPE = { standard: 'standard', checkpoint: 'boss' };

async function fetchJson(rel) {
  const res = await fetch(new URL(rel, CONTENT_ROOT));
  if (!res.ok) throw new Error(`content/${rel}: HTTP ${res.status}`);
  return res.json();
}

function unitClasses(token) {
  return {
    bannerBg: `from-${token}-600/25 to-${token}-900/10 border-${token}-500/40`,
    badgeColor: `text-${token}-400`,
  };
}

function exercise(ex, minRR) {
  const out = { id: ex.id, type: ex.type, prompt: ex.prompt };
  if (ex.type === 'multiple_choice') {
    out.options = ex.options.map((o) => ({
      id: o.id, text: o.text, why: o.why, isCorrect: o.id === ex.correct,
    }));
  } else if (ex.type === 'sequence') {
    out.correctOrder = [...ex.correctOrder];
    out.explanation = ex.explanation;
  } else {
    const chart = ex.chart;
    if (ex.type === 'trade_setup') out.direction = ex.direction;
    out.symbol = chart.symbol;
    out.candles = chart.candles.map((c) => ({ ...c }));
    out.overlays = chart.overlays.map((o) => ({ ...o }));
    if (ex.type === 'chart_spotter') {
      out.target = { ...ex.target };
    } else {
      out.tickSize = ex.uiStep;
      out.validRanges = {
        entry: [...ex.validRanges.entry],
        sl: [...ex.validRanges.sl],
        tp: [...ex.validRanges.tp],
        minRR,
      };
    }
    if (ex.statKey) out.statKey = ex.statKey;
    out.explanation = ex.explanation;
    out.dataProvenance = chart.dataProvenance && chart.dataProvenance.kind
      ? chart.dataProvenance.kind
      : 'illustrative';
  }
  return out;
}

function guide(g, sourceById) {
  const linked = sourceById.get(g.link.source);
  return {
    summary: g.summary,
    rules: [...g.rules],
    invalidation: g.invalidation.join(' '),
    sourceLabel: g.link.label,
    sourceUrl: linked ? linked.url : '',
    sources: [...g.sources],
  };
}

export async function loadV2Content() {
  const [index, sourcesDoc, windows] = await Promise.all([
    fetchJson('curriculum.json'),
    fetchJson('sources.json'),
    fetchJson('windows.json'),
  ]);
  const units = await Promise.all(index.units.map((u) => fetchJson(u.file)));
  const sourceById = new Map(sourcesDoc.sources.map((s) => [s.id, s]));
  const minRR = index.policy.risk.minRR;

  const guides = {};
  const legacyUnits = units.map((doc) => {
    const u = doc.unit;
    const lessons = doc.lessons.map((lesson) => {
      guides[lesson.id] = guide(lesson.guide, sourceById);
      return {
        id: lesson.id,
        title: lesson.title,
        icon: lesson.icon,
        type: LESSON_TYPE[lesson.kind] || 'standard',
        xpReward: lesson.xpReward,
        exercises: lesson.exercises.map((ex) => exercise(ex, minRR)),
      };
    });
    return {
      id: u.id,
      number: u.number,
      title: u.title,
      level: u.level,
      color: u.color,
      ...unitClasses(u.color),
      description: u.description,
      lessons,
    };
  });

  const policy = {
    risk: {
      min_rr: minRR,
      min_rr_label: index.policy.risk.minRRLabel,
      applies_to: [...index.policy.risk.appliesTo],
      notes: index.policy.risk.notes,
    },
    instruments: index.policy.instruments,
    ote: index.policy.ote,
    pass: index.policy.pass,
  };

  return {
    units: legacyUnits,
    guides,
    badges: index.badges.map((b) => ({ id: b.id, icon: b.icon, title: b.title, desc: b.desc })),
    notices: { notices: index.notices.items },
    policy,
    windows,
    sources: sourcesDoc,
  };
}

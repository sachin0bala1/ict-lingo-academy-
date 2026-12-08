// Loads the legacy curriculum JSON (P2-08). The files were extracted mechanically
// from the v0-legacy literals by tools/extract_content.py.
//   units.json  -> UNITS, guides.json -> LESSON_GUIDES, badges.json -> BADGES (without check functions)
// Integration of P2-16 / P2-18 / P2-19 adds the copy and data the UI must not hard-code:
//   legacy/notices.json  honesty notice, Vault banner/subtitle, calculator warning, footer,
//                        illustrative-chart label, time label
//   legacy/policy.json   one app-wide minimum R:R
//   windows.json         killzones / Silver Bullet / macro windows, ET (New York)
//   sources.json         source titles and peer-review status for the honesty notice

const CONTENT_BASE = new URL('../../content/legacy/', import.meta.url);
const CONTENT_ROOT = new URL('../../content/', import.meta.url);

async function fetchJson(name, base = CONTENT_BASE, label = `content/legacy/${name}`) {
  const url = new URL(name, base);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  return res.json();
}

export async function loadLegacyContent() {
  const [units, guides, badges, notices, policy, windows, sources] = await Promise.all([
    ...['units.json', 'guides.json', 'badges.json', 'notices.json', 'policy.json'].map((n) => fetchJson(n)),
    fetchJson('windows.json', CONTENT_ROOT, 'content/windows.json'),
    fetchJson('sources.json', CONTENT_ROOT, 'content/sources.json'),
  ]);
  return { units, guides, badges, notices, policy, windows, sources };
}

// Loads the legacy curriculum JSON (P2-08). The files were extracted mechanically
// from the v0-legacy literals by tools/extract_content.py.
//   units.json  -> UNITS, guides.json -> LESSON_GUIDES, badges.json -> BADGES (without check functions)

const CONTENT_BASE = new URL('../../content/legacy/', import.meta.url);

async function fetchJson(name) {
  const url = new URL(name, CONTENT_BASE);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`content/legacy/${name}: HTTP ${res.status}`);
  return res.json();
}

export async function loadLegacyContent() {
  const [units, guides, badges] = await Promise.all(
    ['units.json', 'guides.json', 'badges.json'].map(fetchJson)
  );
  return { units, guides, badges };
}

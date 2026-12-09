// Content loader interface (PLAN P3-01, D4: content is fetched, never imported as JSON modules).
//
//   const content = await loadContent();            // the format configured below
//   const content = await loadContent({ format: 'legacy' });
//
// Every adapter resolves to the same bundle shape, so views never know which files were read:
//   { format, units, guides, badges, notices, policy, windows, sources }
// Since P3-10 the running app reads schemaVersion 2 (content/curriculum.json +
// content/units/*.json) through the 'v2' adapter. The legacy adapter stays available for
// tests and for the converter's round-trip proof.
import { loadLegacyContent } from './legacy-content.js';
import { loadV2Content } from './content-v2.js';

export const CONTENT_FORMAT = 'v2';

const ADAPTERS = {
  v2: loadV2Content,
  legacy: loadLegacyContent,
};

export const CONTENT_KEYS = Object.freeze(['units', 'guides', 'badges', 'notices', 'policy', 'windows', 'sources']);

export function availableContentFormats() {
  return Object.keys(ADAPTERS);
}

/** Throws a readable error when an adapter returns an incomplete bundle. */
export function checkContentBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') throw new TypeError('content bundle missing');
  const missing = CONTENT_KEYS.filter((k) => bundle[k] === undefined || bundle[k] === null);
  if (missing.length) throw new TypeError(`content bundle is missing: ${missing.join(', ')}`);
  if (!Array.isArray(bundle.units) || bundle.units.length === 0) throw new TypeError('content bundle has no units');
  return bundle;
}

export async function loadContent({ format = CONTENT_FORMAT } = {}) {
  const adapter = ADAPTERS[format];
  if (!adapter) throw new RangeError(`unknown content format "${format}" (known: ${availableContentFormats().join(', ')})`);
  const bundle = checkContentBundle(await adapter());
  return { ...bundle, format };
}

// PLAN §3.1 module rules: src/analysis/* is PURE (no document, window, localStorage, Date.now,
// Math.random, fetch). Reads the module sources and checks them, comments stripped.
import { test, assert } from './harness.js';

const MODULES = ['csv.js', 'backtest.js', 'patterns.js'];
const FORBIDDEN = [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /\bDate\.now\b/, /\bnew Date\(\s*\)/,
  /\bMath\.random\b/, /\bfetch\s*\(/, /\bperformance\.now\b/, /\bimport\s*\(/];

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

for (const name of MODULES) {
  test(`src/analysis/${name} is pure (no DOM, storage, clock, randomness or network)`, async () => {
    const res = await fetch(new URL(`../../src/analysis/${name}`, import.meta.url), { cache: 'no-store' });
    assert.ok(res.ok, `HTTP ${res.status}`);
    const code = stripComments(await res.text());
    for (const re of FORBIDDEN) assert.ok(!re.test(code), `${name} matches ${re}`);
    const imports = [...code.matchAll(/^\s*import\s[^;]*from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    assert.ok(imports.every((p) => p.startsWith('./')), `${name} may only import sibling analysis modules: ${imports}`);
  });
}

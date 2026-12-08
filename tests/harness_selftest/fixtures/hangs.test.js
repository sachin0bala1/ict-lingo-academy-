// Self-test fixture: a test that never settles must time out, not hang the runner.
import { test } from '../../unit/harness.js';
test('never resolves', () => new Promise(() => {}), { timeout: 300 });

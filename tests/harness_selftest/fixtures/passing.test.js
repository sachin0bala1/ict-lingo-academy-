// Self-test fixture: everything passes.
import { test, assert } from '../../unit/harness.js';
test('one', () => assert.ok(true));
test('two', async () => assert.deepEq(await Promise.resolve([1, { a: 2 }]), [1, { a: 2 }]));

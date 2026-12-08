// Self-test fixture: one passing and one deliberately failing test.
import { test, assert } from '../../unit/harness.js';
test('passes', () => assert.eq(2 + 2, 4));
test('deliberately fails', () => assert.eq(2 + 2, 5, 'deliberate'));

// Self-test fixture: imports a module that does not exist.
import { test } from '../../unit/harness.js';
import { nothing } from './does-not-exist.js';
test('never registered', () => nothing());

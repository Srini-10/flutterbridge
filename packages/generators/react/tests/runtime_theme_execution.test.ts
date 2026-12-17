// @vitest-environment jsdom

import { defineOracleSuite } from './oracle.js';

defineOracleSuite({ fixture: 'runtime_theme', providers: true });

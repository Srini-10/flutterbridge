// @vitest-environment jsdom

import { defineOracleSuite } from './oracle.js';

defineOracleSuite({ fixture: 'material_controls', providers: true });

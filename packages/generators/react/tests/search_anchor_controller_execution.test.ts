// @vitest-environment jsdom

import { defineOracleSuite } from './oracle.js';

defineOracleSuite({ fixture: 'search_anchor_controller', providers: true });

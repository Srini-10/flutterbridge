// @vitest-environment jsdom

import { defineOracleSuite } from './oracle.js';

defineOracleSuite({ fixture: 'popup_menu_anchor', providers: true });

// @vitest-environment jsdom

import { defineOracleSuite } from './oracle.js';

defineOracleSuite({ fixture: 'dialog_focus_controls', providers: true });

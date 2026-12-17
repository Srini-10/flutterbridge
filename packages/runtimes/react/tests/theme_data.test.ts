import { describe, expect, it } from 'vitest';

import { Brightness, createTheme, Theme, ThemeMode, type ThemeDescriptor } from '../src/index.js';

const DESCRIPTOR: ThemeDescriptor = {
  tokens: [
    { name: 'primary', group: 'color', role: 'primary', light: '#FF6750A4', dark: '#FFD0BCFF' },
    { name: 'onSurface', group: 'color', role: 'onSurface', light: '#FF1C1B1F', dark: '#FFE6E1E5' },
    { name: 'outline', group: 'color', role: 'outline', light: '#FF79747E', dark: '#FF938F99' },
  ],
};

describe('Theme.of, Brightness, ThemeMode, and TextTheme.apply runtime', () => {
  it('resolves brightness, colorScheme roles, and textTheme.apply reactively', () => {
    const theme = createTheme(DESCRIPTOR, { brightness: Brightness.light });
    const data = Theme.of(theme);

    expect(ThemeMode.system).toBe('system');
    expect(data.useMaterial3).toBe(true);
    expect(data.brightness).toBe(Brightness.light);
    expect(data.colorScheme.primary).toBe('#FF6750A4');
    expect(data.colorScheme.outline).toBe('#FF79747E');

    const styled = data.textTheme.apply({
      bodyColor: data.colorScheme.onSurface,
      displayColor: data.colorScheme.primary,
    });
    expect(styled.bodyMedium.color).toBe('#FF1C1B1F');
    expect(styled.displayLarge.color).toBe('#FF6750A4');

    theme.brightness.set(Brightness.dark);
    expect(data.brightness).toBe(Brightness.dark);
    expect(data.colorScheme.primary).toBe('#FFD0BCFF');
  });
});

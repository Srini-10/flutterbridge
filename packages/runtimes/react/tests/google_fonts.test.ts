import { describe, expect, it } from 'vitest';

import { GoogleFonts, TextStyle } from '../src/index.js';

describe('P2-3: GoogleFonts in @flutterbridge/runtime-react', () => {
  it('returns TextStyle with converted fontFamily and style options', () => {
    const style = GoogleFonts.openSans!({ fontSize: 18, fontWeight: 600 });
    expect(style).toBeInstanceOf(TextStyle);
    expect(style.fontFamily).toBe('Open Sans');
    expect(style.fontSize).toBe(18);
    expect(style.fontWeight).toBe(600);
  });

  it('handles numbered font families and preserves fontFamily in copyWith', () => {
    const style = GoogleFonts.sourceSans3!({ fontSize: 14 });
    expect(style.fontFamily).toBe('Source Sans 3');

    const copied = style.copyWith({ fontWeight: 700 });
    expect(copied.fontFamily).toBe('Source Sans 3');
    expect(copied.fontSize).toBe(14);
    expect(copied.fontWeight).toBe(700);
  });

  it('supports explicit getFont lookup and avoids Promise/JSON trap props', () => {
    const style = GoogleFonts.getFont('JetBrains Mono', { fontSize: 13 });
    expect(style.fontFamily).toBe('JetBrains Mono');
    expect(style.fontSize).toBe(13);
    expect((GoogleFonts as Record<string, unknown>)['then']).toBeUndefined();
    expect((GoogleFonts as Record<string, unknown>)['toJSON']).toBeUndefined();
  });
});

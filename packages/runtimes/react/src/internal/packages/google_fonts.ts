// `package:google_fonts` adapter returning `TextStyle` with `fontFamily` set (P2-3).

import { TextStyle, type TextStyleOptions } from '../theme/theme_data.js';

/** Convert a `GoogleFonts` Dart method name (e.g. `openSans`, `sourceSans3`) to a CSS family name. */
function fontFamilyFromMethod(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const IGNORED_PROPS = new Set(['then', 'toJSON', 'prototype', 'constructor']);

type GoogleFontsFactory = (options?: TextStyleOptions) => TextStyle;

const base = {
  getFont(fontFamily: string, options: TextStyleOptions = {}): TextStyle {
    return new TextStyle({ ...options, fontFamily });
  },
};

type GoogleFontsNamespace = {
  getFont(fontFamily: string, options?: TextStyleOptions): TextStyle;
} & {
  readonly [font: string]: GoogleFontsFactory;
};

/**
 * Browser-backed mirror of `package:google_fonts`'s `GoogleFonts` namespace.
 *
 * Returns a {@link TextStyle} carrying `fontFamily` and any supplied style options without injecting
 * external network requests at runtime.
 */
export const GoogleFonts: GoogleFontsNamespace = new Proxy(base, {
  get(target, prop) {
    if (typeof prop !== 'string' || IGNORED_PROPS.has(prop)) return undefined;
    if (Object.hasOwn(target, prop)) return target[prop as keyof typeof target];
    return (options: TextStyleOptions = {}): TextStyle =>
      target.getFont(fontFamilyFromMethod(prop), options);
  },
}) as unknown as GoogleFontsNamespace;

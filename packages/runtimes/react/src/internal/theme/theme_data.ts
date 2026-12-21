// Runtime `Theme.of(context)` data model — `ThemeData`, `ColorScheme`, `TextTheme`, and `TextStyle`.

import type { ColorToken } from '../layout/decoration.js';
import type { Brightness, ThemeInstance } from './theme.js';

/** Options for {@link TextStyle}. */
export interface TextStyleOptions {
  readonly color?: ColorToken;
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly fontWeight?: number;
  readonly letterSpacing?: number;
  readonly height?: number;
}

/** Flutter's `TextStyle` — typography styling for text widgets. */
export class TextStyle implements TextStyleOptions {
  public readonly color?: ColorToken;
  public readonly fontFamily?: string;
  public readonly fontSize?: number;
  public readonly fontWeight?: number;
  public readonly letterSpacing?: number;
  public readonly height?: number;

  public constructor(options: TextStyleOptions = {}) {
    if (options.color !== undefined) this.color = options.color;
    if (options.fontFamily !== undefined) this.fontFamily = options.fontFamily;
    if (options.fontSize !== undefined) this.fontSize = options.fontSize;
    if (options.fontWeight !== undefined) this.fontWeight = options.fontWeight;
    if (options.letterSpacing !== undefined) this.letterSpacing = options.letterSpacing;
    if (options.height !== undefined) this.height = options.height;
  }

  public copyWith(options: TextStyleOptions = {}): TextStyle {
    return new TextStyle({
      ...(options.color !== undefined ? { color: options.color } : this.color !== undefined ? { color: this.color } : {}),
      ...(options.fontFamily !== undefined
        ? { fontFamily: options.fontFamily }
        : this.fontFamily !== undefined
          ? { fontFamily: this.fontFamily }
          : {}),
      ...(options.fontSize !== undefined
        ? { fontSize: options.fontSize }
        : this.fontSize !== undefined
          ? { fontSize: this.fontSize }
          : {}),
      ...(options.fontWeight !== undefined
        ? { fontWeight: options.fontWeight }
        : this.fontWeight !== undefined
          ? { fontWeight: this.fontWeight }
          : {}),
      ...(options.letterSpacing !== undefined
        ? { letterSpacing: options.letterSpacing }
        : this.letterSpacing !== undefined
          ? { letterSpacing: this.letterSpacing }
          : {}),
      ...(options.height !== undefined ? { height: options.height } : this.height !== undefined ? { height: this.height } : {}),
    });
  }
}

/** Material 3 `TextTheme` backed by standard M3 type-scale sizes. */
export class TextTheme {
  public readonly displayLarge: TextStyle;
  public readonly displayMedium: TextStyle;
  public readonly displaySmall: TextStyle;
  public readonly headlineLarge: TextStyle;
  public readonly headlineMedium: TextStyle;
  public readonly headlineSmall: TextStyle;
  public readonly titleLarge: TextStyle;
  public readonly titleMedium: TextStyle;
  public readonly titleSmall: TextStyle;
  public readonly bodyLarge: TextStyle;
  public readonly bodyMedium: TextStyle;
  public readonly bodySmall: TextStyle;
  public readonly labelLarge: TextStyle;
  public readonly labelMedium: TextStyle;
  public readonly labelSmall: TextStyle;

  public constructor(styles: Partial<Record<keyof Omit<TextTheme, 'apply'>, TextStyle>> = {}) {
    this.displayLarge = styles.displayLarge ?? new TextStyle({ fontSize: 57, fontWeight: 400 });
    this.displayMedium = styles.displayMedium ?? new TextStyle({ fontSize: 45, fontWeight: 400 });
    this.displaySmall = styles.displaySmall ?? new TextStyle({ fontSize: 36, fontWeight: 400 });
    this.headlineLarge = styles.headlineLarge ?? new TextStyle({ fontSize: 32, fontWeight: 400 });
    this.headlineMedium = styles.headlineMedium ?? new TextStyle({ fontSize: 28, fontWeight: 400 });
    this.headlineSmall = styles.headlineSmall ?? new TextStyle({ fontSize: 24, fontWeight: 400 });
    this.titleLarge = styles.titleLarge ?? new TextStyle({ fontSize: 22, fontWeight: 400 });
    this.titleMedium = styles.titleMedium ?? new TextStyle({ fontSize: 16, fontWeight: 500 });
    this.titleSmall = styles.titleSmall ?? new TextStyle({ fontSize: 14, fontWeight: 500 });
    this.bodyLarge = styles.bodyLarge ?? new TextStyle({ fontSize: 16, fontWeight: 400 });
    this.bodyMedium = styles.bodyMedium ?? new TextStyle({ fontSize: 14, fontWeight: 400 });
    this.bodySmall = styles.bodySmall ?? new TextStyle({ fontSize: 12, fontWeight: 400 });
    this.labelLarge = styles.labelLarge ?? new TextStyle({ fontSize: 14, fontWeight: 500 });
    this.labelMedium = styles.labelMedium ?? new TextStyle({ fontSize: 12, fontWeight: 500 });
    this.labelSmall = styles.labelSmall ?? new TextStyle({ fontSize: 11, fontWeight: 500 });
  }

  /** Returns a copy of this `TextTheme` with `bodyColor` and `displayColor` applied. */
  public apply(options: { readonly bodyColor?: ColorToken; readonly displayColor?: ColorToken } = {}): TextTheme {
    const withDisplay = (s: TextStyle) =>
      options.displayColor === undefined ? s : s.copyWith({ color: options.displayColor });
    const withBody = (s: TextStyle) =>
      options.bodyColor === undefined ? s : s.copyWith({ color: options.bodyColor });
    return new TextTheme({
      displayLarge: withDisplay(this.displayLarge),
      displayMedium: withDisplay(this.displayMedium),
      displaySmall: withDisplay(this.displaySmall),
      headlineLarge: withDisplay(this.headlineLarge),
      headlineMedium: withDisplay(this.headlineMedium),
      headlineSmall: withDisplay(this.headlineSmall),
      titleLarge: withBody(this.titleLarge),
      titleMedium: withBody(this.titleMedium),
      titleSmall: withBody(this.titleSmall),
      bodyLarge: withBody(this.bodyLarge),
      bodyMedium: withBody(this.bodyMedium),
      bodySmall: withBody(this.bodySmall),
      labelLarge: withBody(this.labelLarge),
      labelMedium: withBody(this.labelMedium),
      labelSmall: withBody(this.labelSmall),
    });
  }
}

/** Material 3 `ColorScheme` resolving Material color roles from a {@link ThemeInstance}. */
export class ColorScheme {
  public constructor(private readonly theme: ThemeInstance) {}

  private role(name: string): ColorToken {
    return this.theme.has(name) ? String(this.theme.token(name)) : name;
  }

  public get brightness(): Brightness {
    return this.theme.brightness.get();
  }
  public get primary(): ColorToken { return this.role('primary'); }
  public get onPrimary(): ColorToken { return this.role('onPrimary'); }
  public get primaryContainer(): ColorToken { return this.role('primaryContainer'); }
  public get onPrimaryContainer(): ColorToken { return this.role('onPrimaryContainer'); }
  public get secondary(): ColorToken { return this.role('secondary'); }
  public get onSecondary(): ColorToken { return this.role('onSecondary'); }
  public get secondaryContainer(): ColorToken { return this.role('secondaryContainer'); }
  public get onSecondaryContainer(): ColorToken { return this.role('onSecondaryContainer'); }
  public get tertiary(): ColorToken { return this.role('tertiary'); }
  public get onTertiary(): ColorToken { return this.role('onTertiary'); }
  public get tertiaryContainer(): ColorToken { return this.role('tertiaryContainer'); }
  public get onTertiaryContainer(): ColorToken { return this.role('onTertiaryContainer'); }
  public get error(): ColorToken { return this.role('error'); }
  public get onError(): ColorToken { return this.role('onError'); }
  public get errorContainer(): ColorToken { return this.role('errorContainer'); }
  public get onErrorContainer(): ColorToken { return this.role('onErrorContainer'); }
  public get surface(): ColorToken { return this.role('surface'); }
  public get onSurface(): ColorToken { return this.role('onSurface'); }
  public get surfaceContainerLowest(): ColorToken { return this.role('surfaceContainerLowest'); }
  public get surfaceContainerLow(): ColorToken { return this.role('surfaceContainerLow'); }
  public get surfaceContainer(): ColorToken { return this.role('surfaceContainer'); }
  public get surfaceContainerHigh(): ColorToken { return this.role('surfaceContainerHigh'); }
  public get surfaceContainerHighest(): ColorToken { return this.role('surfaceContainerHighest'); }
  public get onSurfaceVariant(): ColorToken { return this.role('onSurfaceVariant'); }
  public get outline(): ColorToken { return this.role('outline'); }
  public get outlineVariant(): ColorToken { return this.role('outlineVariant'); }
  public get shadow(): ColorToken { return this.role('shadow'); }
  public get scrim(): ColorToken { return this.role('scrim'); }
  public get inverseSurface(): ColorToken { return this.role('inverseSurface'); }
  public get onInverseSurface(): ColorToken { return this.role('onInverseSurface'); }
  public get inversePrimary(): ColorToken { return this.role('inversePrimary'); }
}

/** Flutter's `ThemeData`, backed by a live {@link ThemeInstance}. */
export class ThemeData {
  public readonly useMaterial3 = true;
  public readonly colorScheme: ColorScheme;
  public readonly textTheme: TextTheme;

  public constructor(private readonly theme: ThemeInstance) {
    this.colorScheme = new ColorScheme(theme);
    this.textTheme = new TextTheme();
  }

  public get brightness(): Brightness {
    return this.theme.brightness.get();
  }

  public get primaryColor(): ColorToken {
    return this.colorScheme.primary;
  }
}

/** Flutter's `Theme` — `Theme.of(themeInstance)` returns a {@link ThemeData}. */
export class Theme {
  public static of(theme: ThemeInstance): ThemeData {
    return new ThemeData(theme);
  }
}

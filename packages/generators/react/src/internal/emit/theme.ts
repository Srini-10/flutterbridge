// The theme emitter — `app.Token` → a `ThemeDescriptor`.
//
// ## The projection ADR-19 asks for
//
// > `app.Token` carries `id`, `span`, `anchor` and `ext` — content-addressed identity and source provenance,
// > which exist so the compiler can attribute diagnostics and dedupe nodes. A runtime resolving `surface` for
// > a hovered button needs `name → value`. The kit's input is the *projection*, and projecting is the
// > generator's job.
//
// This is that projection, and it is the whole emitter: `{ name, group, light, dark }`, sorted by name.
//
// ## What it must not do
//
// **Not derive anything.** ADR-13 is explicit that the palette is compile-time work, done by N10 with
// `material_color_utilities` — the same package Flutter uses — because *"deriving at runtime would mean
// re-implementing Material's algorithm inside every kit"*. It would be no better here: a second derivation in
// the generator is a second answer, and ADR-13 measured what guessed colours cost (up to 15/255 per channel).
// If N10 emitted three tokens, three tokens are emitted.
//
// **Not reformat a colour.** The values pass through verbatim. An eight-digit value is ARGB and a six-digit
// one is RGB (ADR-21); the kit knows that, and re-encoding here would be a third place that has to.

import { GeneratorDiagnosticCode } from '../diagnostics/codes.js';
import type { EmitScope } from './expression.js';
import { cssVarName, stringLiteral } from './expression.js';
export { cssVarName };
import type { ModuleBuilder } from './module.js';

type Node = Record<string, unknown>;

const RUNTIME = '@flutterbridge/runtime-react';

/**
 * Emits the theme descriptor.
 *
 * @param tokens - every `app.Token` in the program.
 * @param module - the file to write into.
 * @param scope - reporting.
 * @returns the exported descriptor's name.
 */
export function emitTheme(tokens: readonly Node[], module: ModuleBuilder, scope: EmitScope): string {
  const typeName = module.use(RUNTIME, 'ThemeDescriptor', { typeOnly: true });
  const exported = module.declare('theme', 'theme');

  // Sorted by name. The program's node order is canonical (kind, then id), and id order is hash order — so
  // emitting in program order would put tokens in an order that looks random and changes when a value does.
  const sorted = [...tokens].sort((a, b) => (String(a['name']) < String(b['name']) ? -1 : 1));

  if (sorted.length === 0) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'warning',
      'the program declares no design tokens, so the generated theme is empty. Every colour a mapped ' +
        'widget paints must resolve to a token (INV-20), so any themed component will fail to resolve one.',
    );
  }

  module.line('/** The design tokens, projected from the program\'s `app.Token` nodes (ADR-19). */');
  module.line(`export const ${exported}: ${typeName} = {`);
  module.block(() => {
    module.line('tokens: [');
    module.block(() => {
      for (const token of sorted) {
        module.line(`{ ${tokenFields(token).join(', ')} },`);
      }
    });
    module.line('],');
  });
  module.line('};');
  module.line();
  return exported;
}

/**
 * Converts a single `app.Token` value into a safe CSS custom property value, or `undefined` if the
 * group/value combination cannot be represented without guessing.
 *
 * - `color`: converts Dart `#AARRGGBB` ARGB hex to standard CSS `#rrggbb` (when opaque) or
 *   `rgb(r g b / a)` (when translucent). Accepts `#RGB` and `#RRGGBB` verbatim (lowercased).
 * - `space` / `radius`: emits finite numbers verbatim as bare CSS numbers (does NOT guess `px`
 *   units because Phase 4A-2 `ThemeExtension` stores both counts and lengths under `space`).
 * - `typography`: emits strings as safely quoted CSS strings via `JSON.stringify`.
 * - Everything else returns `undefined` so no invalid or guessed CSS is ever emitted.
 */
export function cssTokenValue(group: string, value: unknown): string | undefined {
  if (group === 'color') {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed) || /^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) {
      const a = Number.parseInt(trimmed.slice(1, 3), 16);
      const r = Number.parseInt(trimmed.slice(3, 5), 16);
      const g = Number.parseInt(trimmed.slice(5, 7), 16);
      const b = Number.parseInt(trimmed.slice(7, 9), 16);
      if (a === 0xff) {
        return `#${trimmed.slice(3, 9).toLowerCase()}`;
      }
      const alpha = Number((a / 255).toFixed(4));
      return `rgb(${r} ${g} ${b} / ${alpha})`;
    }
    return undefined;
  }

  if (group === 'space' || group === 'radius') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    return String(value);
  }

  if (group === 'typography') {
    if (typeof value !== 'string') return undefined;
    return JSON.stringify(value);
  }

  return undefined;
}

/**
 * Emits deterministic CSS custom properties (`app/theme.css`) for supported `app.Token` nodes.
 *
 * Returns `undefined` when no valid CSS custom properties can be emitted. Unsupported token values
 * are reported via `scope.report` as warnings rather than emitted as invalid or guessed CSS.
 */
export function emitThemeCss(
  tokens: readonly Node[],
  scope?: Pick<EmitScope, 'report'>,
): string | undefined {
  const sorted = [...tokens].sort((a, b) => {
    const an = String(a['name'] ?? '');
    const bn = String(b['name'] ?? '');
    if (an !== bn) return an < bn ? -1 : 1;
    const ag = String(a['group'] ?? '');
    const bg = String(b['group'] ?? '');
    if (ag !== bg) return ag < bg ? -1 : 1;
    const al = JSON.stringify(a['light'] ?? null);
    const bl = JSON.stringify(b['light'] ?? null);
    if (al !== bl) return al < bl ? -1 : 1;
    const ad = JSON.stringify(a['dark'] ?? null);
    const bd = JSON.stringify(b['dark'] ?? null);
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });

  const lightDecls = new Map<string, string>();
  const darkDecls = new Map<string, string>();

  for (const token of sorted) {
    const name = String(token['name'] ?? '');
    if (name === '') continue;
    const group = String(token['group'] ?? 'color');
    const varName = cssVarName(name);

    const lightCss = cssTokenValue(group, token['light']);
    if (lightCss === undefined) {
      scope?.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'warning',
        `token \`${name}\` (group \`${group}\`) has no safe CSS custom-property representation and is omitted from \`app/theme.css\`.`,
      );
      continue;
    }
    if (!lightDecls.has(varName)) {
      lightDecls.set(varName, lightCss);
    }

    if (token['dark'] !== undefined) {
      const darkCss = cssTokenValue(group, token['dark']);
      if (darkCss === undefined) {
        scope?.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'warning',
          `dark value for token \`${name}\` (group \`${group}\`) has no safe CSS custom-property representation and is omitted from \`[data-theme="dark"]\`.`,
        );
      } else if (!darkDecls.has(varName)) {
        darkDecls.set(varName, darkCss);
      }
    }
  }

  if (lightDecls.size === 0) return undefined;

  const lines: string[] = [
    '/* GENERATED CODE — DO NOT EDIT. */',
    '/* Emitted by @flutterbridge/gen-react from app.Token nodes (Phase 4A-3). */',
    '',
    ':root,',
    '[data-theme="light"] {',
    ...[...lightDecls.entries()].map(([k, v]) => `  ${k}: ${v};`),
    '}',
  ];

  if (darkDecls.size > 0) {
    lines.push(
      '',
      '[data-theme="dark"] {',
      ...[...darkDecls.entries()].map(([k, v]) => `  ${k}: ${v};`),
      '}',
    );
  }

  lines.push('');
  return lines.join('\n');
}

/** One token's fields, in a fixed order. */
function tokenFields(token: Node): string[] {
  const fields = [
    `name: ${stringLiteral(String(token['name'] ?? ''))}`,
    `group: ${stringLiteral(String(token['group'] ?? 'color'))}`,
  ];
  // `role` is what a component actually asks for. It was dropped here until M4-B, and the omission was
  // invisible because N10 sets `name` and `role` to the same string for every role it derives — so a lookup
  // by name found them and nothing appeared to be missing. The case it loses is the other producer: a theme
  // that states `ColorScheme(primary: …)` extracts under whatever name the parameter had, carrying `role:
  // 'primary'`, and a component asking for `primary` would not have found it.
  if (typeof token['role'] === 'string') fields.push(`role: ${stringLiteral(token['role'])}`);
  fields.push(`light: ${jsonValue(token['light'])}`);
  // Absent `dark` means the token does not vary by brightness — not that dark is missing. Emitting
  // `dark: undefined` would be the same to the runtime but would say something different to a reader.
  if (token['dark'] !== undefined) fields.push(`dark: ${jsonValue(token['dark'])}`);
  return fields;
}

/**
 * Emits a token value.
 *
 * `light`/`dark` are `unknown` in the schema (`x-uir-json: true`) — the shape varies by group, and a colour is
 * a string while a spacing is a number. They are emitted as they arrived.
 */
function jsonValue(value: unknown): string {
  if (typeof value === 'string') return stringLiteral(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return 'null';
  // A structured value (a shadow, a motion curve). `JSON.stringify` is deterministic for a value that came
  // from JSON, because its key order is the order the loader parsed.
  return JSON.stringify(value);
}

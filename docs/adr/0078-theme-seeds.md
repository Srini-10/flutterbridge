# ADR-0078 — What a theme seed declares

- **Status:** Accepted (2026-12-17). Extends ADR-13.

## Evidence

Compared with `ThemeData`/`ColorScheme.fromSeed` on Flutter 3.47.0:

- `ThemeData(colorSchemeSeed:)` declared a token named `colorSchemeSeed`, so N10 derived nothing and every
  widget painting a role was refused.
- N10 derived the dark palette from the light seed even when `darkTheme:` stated its own.
- Roles written inside `ColorScheme.fromSeed(...)` were dropped and derived from the seed instead.

The last two produced wrong colours with no diagnostic.

## Decision

- `colorSchemeSeed:` declares the same `seed` token as `fromSeed(seedColor:)`.
- N10 derives each brightness from its own seed; a role written only for light takes the derived dark value
  when dark has its own seed.
- A role written beside `fromSeed` is an `app.Token` with that role.
- What would change the palette in a way N10 does not derive (a non-constant written role, another
  `dynamicSchemeVariant`, a non-default `contrastLevel`) declares **no seed** and warns (`BRG1302`).

No schema or interface change.

## Not covered

A seed chosen at run time. ADR-13 derives at compile time; supporting a run-time choice among constant seeds
(for example an enum of colours) needs an amendment and its own decision.

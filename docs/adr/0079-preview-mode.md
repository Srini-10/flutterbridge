# ADR-0079 — Preview Mode (`bridge build --preview`)

**Status:** Accepted (Decision D3)

## Context
Normal `bridge build` and `bridge generate` enforce "writes nothing on error": if any diagnostic has `severity === 'error'`, the generator returns `{ files: [] }` so an incomplete or guessed application can never be shipped silently. However, on real-world Flutter apps with dozens of unsupported widgets or theme helpers, developers want to see the translated parts of their UI immediately alongside the list of remaining gaps.

## Decision
Add an opt-in `--preview` flag to `bridge build` and `bridge generate`:
1. Normal `bridge build` / `bridge generate` behavior is **unchanged** — writes nothing on error.
2. When `--preview` is passed:
   - Each refused UI node (`ui.Element`, `ui.Opaque`, `ui.OverrideRef`, `ui.SlotRef`, incomplete `ui.Async`) emits `<BridgePreviewPlaceholder label="..." code="BRG3xxx" />`, rendering a clearly striped box saying `"Not translated: <name> (BRG3xxx)"`.
   - The generator still returns the emitted files even when errors were recorded, and the CLI writes them to a separate `bridge-preview/` directory (never `build/bridge/`).
   - The CLI prints the override gap report (`--report` summary) listing every item that needs an override or support.

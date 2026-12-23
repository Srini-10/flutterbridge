# Configuration

FlutterBridge reads **`bridge.json`**, found by searching upward from the working directory — so commands
work from a subdirectory.

`bridge init` writes one with every default spelled out. A missing file is not an error: the defaults are
chosen so that a Flutter project with no configuration compiles.

## Reference

| Key | Default | Read by | Meaning |
| --- | --- | --- | --- |
| `source` | `"."` | `analyze` | the directory holding `pubspec.yaml` |
| `out` | `"build/bridge"` | `generate`, `build`, `clean` | where the emitted project is written |
| `work` | `".bridge"` | all stages | where intermediate documents go — the input to every inspection command |
| `generator` | `"@flutterbridge/gen-react"` | `generate` | the plugin whose generator emits the project |
| `plugins` | `["@flutterbridge/widgets-material"]` | all stages | widget catalogs. A package's catalog is how the compiler learns its widgets (ADR-18) |
| `diagnostics.level` | `"warning"` | `generate`, `build` | the lowest severity to **print** |
| `build.typecheck` | `true` | `build` | whether to typecheck the emitted project |
| `env` | — | `generate`, `build` | explicit `public` (`NEXT_PUBLIC_*`) and `server` variable lists (see [environment.md](environment.md)) |
| `packages` | — | `packages`, `generate`, `build` | explicit user decisions (`approved` / `rejected`) for unsupported Flutter/Dart packages |

Paths are relative to the configuration file. Absolute paths are used as given.

## `diagnostics.level` does not suppress failures

It changes what is **shown**, and nothing else. An `error` still fails the build at every level. A filter
that could hide an error would be a filter that makes a broken build look clean.

## Plugin resolution

Specifiers resolve from **your project first**, then from the CLI's own directory. So a generator you
install wins over the bundled one, and the first-party generator works with nothing installed.

## Why JSON and not YAML

- The workspace has no YAML parser and needs none. Every authored configuration here is already JSON — the
  widget catalogs, `tsconfig`, `package.json`, the UIR schemas.
- `$schema` gives completion and validation in any editor with no plugin.

A `bridge.yaml` in your project is **not silently ignored**: `bridge doctor` reports it and says which
format is read.

## Unknown keys are reported

A typo is the common case, and being told that `outDir` is not a key — when `out` is — is the whole value
of noticing. Every problem in the file is collected and reported at once, not one per run.

## Unsupported package approvals (`packages`)

FlutterBridge never silently substitutes an unsupported package. Run `bridge packages` interactively to
review detected symbols, source locations, proposed manual replacement targets, and compatibility limits,
then persist your decision in `bridge.json`:

> **Important:** `"status": "approved"` records your acceptance of a proposed plan or manual replacement
> target. It does **not** mean FlutterBridge has implemented or generated that replacement, and it does
> **not** bypass generator refusals (`BRG3006` / `BRG3013`). Any newly introduced symbol outside `symbols`
> triggers `BRG3032` and requires explicit re-approval; missing or empty `symbols` does not grant blanket
> approval.

```json
{
  "packages": {
    "file_picker": {
      "status": "approved",
      "replacement": "html-file-input",
      "limitations": "Uses browser <input type=\"file\">; arbitrary filesystem paths are unavailable.",
      "symbols": ["FilePicker"]
    },
    "path_provider": {
      "status": "rejected",
      "reason": "No direct browser filesystem equivalent."
    }
  }
}
```

In CI or non-interactive runs (`--non-interactive`, `--json`, `--quiet`, or non-TTY), `bridge` never waits
for input and never assumes approval: existing approved symbol scopes are recognized (as manual plans),
new or unscoped symbols report `BRG3032`, rejected mappings fail with `BRG3033`, and unused mappings warn
with `BRG3034`. `--preview` never writes `bridge.json`.

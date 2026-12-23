# Environment variables & `--dart-define`

FlutterBridge uses **explicit classification** — never automatic guessing — to keep private values out of generated browser bundles.

> **Important:** FlutterBridge does **not** perform automatic secret detection and never presents pattern matching as a security guarantee. Security comes from explicit `env.public` / `env.server` classification in `bridge.json`.

## Configuration in `bridge.json`

```json
{
  "env": {
    "public": ["API_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY"],
    "server": ["API_SECRET", "DATABASE_URL"]
  }
}
```

- **`env.public`**: Explicitly approved for browser code. Generated code reads them from `process.env.NEXT_PUBLIC_<NAME>` via `src/config/env.ts` (`clientEnv`).
- **`env.server`**: Explicitly server-only. Never emitted into `src/config/env.ts` or browser code. If any emitted `"use client"` file references a server-only variable (`process.env.<NAME>` or `process.env['<NAME>']`), `bridge generate` / `bridge build` fails with **`BRG3030`** and writes nothing.
- **Overlap**: Listing the same variable in both `public` and `server` is rejected during config validation.
- **Unclassified variables**: Any variable discovered in `.env`, `.env.local`, or `--dart-define KEY=VALUE` that is not in `env.public` or `env.server` emits warning **`BRG3031`** and is **never** automatically exposed to the browser.

## Generated `.env.example`

When environment variables are configured or discovered, FlutterBridge writes `<outDir>/.env.example` containing **variable names only** — never actual values or credentials.

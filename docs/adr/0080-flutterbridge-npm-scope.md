# ADR-0080: Publish packages under `@flutterbridge/*`

- **Status:** Accepted
- **Date:** 2026-12-18
- **Decision:** D1 / P0-3 (`docs/plan/completion-and-launch-plan.md`)

## Context

The workspace packages were originally named `@bridge/*` (`@bridge/cli`, `@bridge/runtime-react`, `@bridge/gen-react`, `@bridge/compiler`, `@bridge/core`, `@bridge/plugin-sdk`, `@bridge/uir`, `@bridge/widgets-material`). The `@bridge` scope on npm is not available to this project.

## Decision

Rename all workspace packages from `@bridge/*` to `@flutterbridge/*` (including internal workspace tooling and E2E packages) across `package.json` manifests, TypeScript imports, generator output, `.dependency-cruiser.cjs`, release packing (`tools/pack-release.mjs`), CI/release workflows, and documentation.

Spec and historical ADR prose that mentions `@bridge/*` refers to the same package boundaries; those historical documents are left unchanged as records of their time.

## Consequences

- Generated React/Next.js projects depend on `@flutterbridge/runtime-react` instead of `@bridge/runtime-react`.
- Publishing requires creating the `@flutterbridge` npm organization and configuring `NPM_TOKEN` before running `npm publish --provenance`.

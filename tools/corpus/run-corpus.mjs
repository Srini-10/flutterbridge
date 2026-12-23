#!/usr/bin/env node
// Deterministic full-corpus verification runner (`just corpus`).
//
// Discovers Flutter apps under `fixtures/apps/*` and `examples/*`, runs the real compiler pipeline
// (normalizer N1–N11 + `@flutterbridge/gen-react`, and `bridge analyze` in `--mode=live`), and emits a
// deterministic, machine-readable summary without ever modifying fixture source files.
//
// Note: This verifies analyzer/normalizer/generator stages only — NOT `next build` or browser execution.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

function parseFlags(argv) {
  const opts = {
    root: repoRoot,
    mode: 'uir',
    json: false,
    failOnError: false,
    out: undefined,
    filter: new Set(),
    exclude: new Set(),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--fail-on-error') opts.failOnError = true;
    else if (arg === '--live') opts.mode = 'live';
    else if (arg === '--mode=live') opts.mode = 'live';
    else if (arg === '--mode=uir') opts.mode = 'uir';
    else if (arg === '--root' && argv[i + 1]) opts.root = resolve(argv[++i]);
    else if (arg.startsWith('--root=')) opts.root = resolve(arg.slice('--root='.length));
    else if (arg === '--out' && argv[i + 1]) opts.out = resolve(argv[++i]);
    else if (arg.startsWith('--out=')) opts.out = resolve(arg.slice('--out='.length));
    else if (arg === '--filter' && argv[i + 1]) {
      for (const n of argv[++i].split(',').map((s) => s.trim()).filter(Boolean)) opts.filter.add(n);
    } else if (arg.startsWith('--filter=')) {
      for (const n of arg.slice('--filter='.length).split(',').map((s) => s.trim()).filter(Boolean)) opts.filter.add(n);
    } else if (arg === '--exclude' && argv[i + 1]) {
      for (const n of argv[++i].split(',').map((s) => s.trim()).filter(Boolean)) opts.exclude.add(n);
    } else if (arg.startsWith('--exclude=')) {
      for (const n of arg.slice('--exclude='.length).split(',').map((s) => s.trim()).filter(Boolean)) opts.exclude.add(n);
    }
  }
  return opts;
}

export function discoverApps(root) {
  const apps = [];
  for (const container of ['fixtures/apps', 'examples']) {
    const base = join(root, container);
    if (!existsSync(base) || !statSync(base).isDirectory()) continue;
    for (const entry of readdirSync(base).sort()) {
      const dir = join(base, entry);
      if (!statSync(dir).isDirectory()) continue;
      apps.push({ name: entry, dir, source: relative(root, dir).replace(/\\/g, '/') });
    }
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
}

function findPrebuiltUir(root, app) {
  const candidates = [
    join(app.dir, '.bridge', 'normalized.ndjson'),
    join(app.dir, '.bridge', 'uir.ndjson'),
    join(root, 'fixtures', 'uir', `${app.name}.ndjson`),
  ];
  return candidates.find((p) => existsSync(p));
}

function sortCounts(map) {
  const out = {};
  for (const key of Object.keys(map).sort()) out[key] = map[key];
  return out;
}

function addDiagCounts(counts, diagnostics) {
  let errors = 0;
  let warnings = 0;
  let info = 0;
  for (const d of diagnostics) {
    if (d.severity === 'error') errors += 1;
    else if (d.severity === 'warning') warnings += 1;
    else info += 1;
    const code = d.code ?? 'UNKNOWN';
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return { errors, warnings, info };
}

function evaluateUirText(text, compiler, uir, genReact, widgetsCatalog) {
  const program = compiler.load(text);
  const norm = new compiler.PassManager(compiler.normalizationPipeline()).run(program, {
    uirVersion: uir.UIR_VERSION,
    schemaHash: uir.UIR_SCHEMA_HASH,
    widgets: compiler.WidgetRegistry.from([{ name: widgetsCatalog.name ?? 'material', widgets: widgetsCatalog }]),
  });

  const codeCounts = {};
  const normCounts = addDiagCounts(codeCounts, norm.diagnostics);
  if (normCounts.errors > 0) {
    return {
      status: 'normalize_failed',
      emittedFiles: 0,
      ...normCounts,
      codes: sortCounts(codeCounts),
    };
  }

  const reported = [];
  const view = {
    nodes: norm.program.nodes,
    get: (id) => norm.program.get(id),
    ofKind: (kind) => norm.program.ofKind(kind),
  };
  const { files } = genReact.reactGenerator.generate({
    program: view,
    widgets: widgetsCatalog,
    diagnostics: norm.diagnostics,
    report: (d) => reported.push(d),
  });
  const genCounts = addDiagCounts(codeCounts, reported);
  return {
    status: genCounts.errors > 0 ? 'generate_failed' : 'passed',
    emittedFiles: files.length,
    errors: normCounts.errors + genCounts.errors,
    warnings: normCounts.warnings + genCounts.warnings,
    info: normCounts.info + genCounts.info,
    codes: sortCounts(codeCounts),
  };
}

function runLiveAnalyze(app, tempRoot) {
  const copyDir = join(tempRoot, app.name);
  cpSync(join(app.dir, 'lib'), join(copyDir, 'lib'), { recursive: true });
  cpSync(join(app.dir, 'pubspec.yaml'), join(copyDir, 'pubspec.yaml'));
  if (existsSync(join(app.dir, 'pubspec.lock'))) {
    cpSync(join(app.dir, 'pubspec.lock'), join(copyDir, 'pubspec.lock'));
  }
  const cli = join(repoRoot, 'packages/cli/bin/bridge.mjs');
  execFileSync(process.execPath, [cli, 'analyze'], {
    cwd: copyDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  const uirPath = join(copyDir, '.bridge', 'uir.ndjson');
  if (!existsSync(uirPath)) throw new Error('analyzer produced no .bridge/uir.ndjson');
  return readFileSync(uirPath, 'utf8');
}

export async function runCorpus(opts, deps) {
  const compiler = deps?.compiler ?? (await import(join(repoRoot, 'packages/compiler/dist/index.js')));
  const uir = deps?.uir ?? (await import(join(repoRoot, 'packages/uir/dist/index.js')));
  const genReact = deps?.genReact ?? (await import(join(repoRoot, 'packages/generators/react/dist/index.js')));
  const material = deps?.material ?? (await import(join(repoRoot, 'packages/adapters/widgets-material/dist/index.js')));
  const widgetsCatalog =
    material.materialCatalog ??
    material.default?.widgets ??
    material.materialWidgets ??
    { name: 'material', priority: 0, widgets: [] };

  const discovered = discoverApps(opts.root);
  const selected = opts.filter.size > 0 ? discovered.filter((a) => opts.filter.has(a.name)) : discovered;

  const tempRoot = opts.mode === 'live' ? mkdtempSync(join(tmpdir(), 'fb-corpus-')) : undefined;
  const results = [];
  const totalCodes = {};
  const totalSeverity = { error: 0, warning: 0, info: 0 };

  try {
    for (const app of selected) {
      if (opts.exclude.has(app.name)) {
        results.push({
          name: app.name,
          source: app.source,
          status: 'excluded',
          emittedFiles: 0,
          errors: 0,
          warnings: 0,
          info: 0,
          codes: {},
          reason: 'explicitly excluded via --exclude',
        });
        continue;
      }

      if (!existsSync(join(app.dir, 'pubspec.yaml')) || !existsSync(join(app.dir, 'lib'))) {
        results.push({
          name: app.name,
          source: app.source,
          status: 'excluded',
          emittedFiles: 0,
          errors: 0,
          warnings: 0,
          info: 0,
          codes: {},
          reason: 'missing pubspec.yaml or lib/',
        });
        continue;
      }

      let uirText;
      try {
        if (opts.mode === 'live') {
          uirText = runLiveAnalyze(app, tempRoot);
        } else {
          const uirPath = findPrebuiltUir(opts.root, app);
          if (uirPath === undefined) {
            results.push({
              name: app.name,
              source: app.source,
              status: 'excluded',
              emittedFiles: 0,
              errors: 0,
              warnings: 0,
              info: 0,
              codes: {},
              reason: 'no pre-built UIR found — run with --live to analyze from Flutter source',
            });
            continue;
          }
          uirText = readFileSync(uirPath, 'utf8');
        }
      } catch (err) {
        results.push({
          name: app.name,
          source: app.source,
          status: 'analyze_failed',
          emittedFiles: 0,
          errors: 1,
          warnings: 0,
          info: 0,
          codes: { ANALYZE_ERROR: 1 },
          reason: err instanceof Error ? err.message.split('\n')[0] : String(err),
        });
        totalSeverity.error += 1;
        totalCodes.ANALYZE_ERROR = (totalCodes.ANALYZE_ERROR ?? 0) + 1;
        continue;
      }

      try {
        const outcome = evaluateUirText(uirText, compiler, uir, genReact, widgetsCatalog);
        results.push({
          name: app.name,
          source: app.source,
          ...outcome,
        });
        totalSeverity.error += outcome.errors;
        totalSeverity.warning += outcome.warnings;
        totalSeverity.info += outcome.info;
        for (const [code, count] of Object.entries(outcome.codes)) {
          totalCodes[code] = (totalCodes[code] ?? 0) + count;
        }
      } catch (err) {
        results.push({
          name: app.name,
          source: app.source,
          status: 'generate_failed',
          emittedFiles: 0,
          errors: 1,
          warnings: 0,
          info: 0,
          codes: { RUNNER_ERROR: 1 },
          reason: err instanceof Error ? err.message.split('\n')[0] : String(err),
        });
        totalSeverity.error += 1;
        totalCodes.RUNNER_ERROR = (totalCodes.RUNNER_ERROR ?? 0) + 1;
      }
    }
  } finally {
    if (tempRoot !== undefined) rmSync(tempRoot, { recursive: true, force: true });
  }

  const passed = results.filter((r) => r.status === 'passed').length;
  const analyzeFailed = results.filter((r) => r.status === 'analyze_failed').length;
  const normalizeFailed = results.filter((r) => r.status === 'normalize_failed').length;
  const generateFailed = results.filter((r) => r.status === 'generate_failed').length;
  const excluded = results.filter((r) => r.status === 'excluded').length;
  const processed = results.length - excluded;

  return {
    verificationLevel: opts.mode === 'live' ? 'live-analyze-normalize-generate' : 'uir-normalize-generate',
    note: 'Verifies analyzer/normalizer/generator only — NOT Next.js production builds or browser execution (run `just e2e` for that).',
    summary: {
      discovered: selected.length,
      processed,
      passed,
      analyzeFailed,
      normalizeFailed,
      generateFailed,
      excluded,
      successRate: processed === 0 ? 0 : Number(((passed / processed) * 100).toFixed(1)),
      diagnosticsBySeverity: totalSeverity,
      diagnosticsByCode: sortCounts(totalCodes),
    },
    apps: results,
  };
}

function formatSummary(report) {
  const s = report.summary;
  const lines = [
    `FlutterBridge corpus report (${report.verificationLevel})`,
    `  discovered:       ${s.discovered}`,
    `  processed:        ${s.processed}`,
    `  passed:           ${s.passed} (${s.successRate}%)`,
    `  analyze_failed:   ${s.analyzeFailed}`,
    `  normalize_failed: ${s.normalizeFailed}`,
    `  generate_failed:  ${s.generateFailed}`,
    `  excluded:         ${s.excluded}`,
    `  diagnostics:      ${s.diagnosticsBySeverity.error} error(s), ${s.diagnosticsBySeverity.warning} warning(s), ${s.diagnosticsBySeverity.info} info`,
  ];
  const topCodes = Object.entries(s.diagnosticsByCode)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10);
  if (topCodes.length > 0) {
    lines.push('  top codes:');
    for (const [code, count] of topCodes) {
      lines.push(`    ${String(count).padStart(5)}  ${code}`);
    }
  }
  lines.push(`  note: ${report.note}`);
  return lines.join('\n');
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseFlags(process.argv.slice(2));
  const report = await runCorpus(opts);
  const renderedJson = `${JSON.stringify(report, null, 2)}\n`;
  if (opts.out !== undefined) writeFileSync(opts.out, renderedJson);
  if (opts.json) process.stdout.write(renderedJson);
  else process.stdout.write(`${formatSummary(report)}\n`);
  if (opts.failOnError && report.summary.passed < report.summary.processed) {
    process.exit(1);
  }
}

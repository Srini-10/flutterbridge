#!/usr/bin/env node
// Deterministic full-corpus verification runner (`just corpus`).
//
// Modes:
// - `--mode=uir` (default): reads pre-built UIR (`.bridge/` or `fixtures/uir/`) and runs normalizer N1–N11 +
//   `@flutterbridge/gen-react`. Does NOT execute the Dart analyzer (`stageFailures.analyzer` is `null`).
// - `--mode=live`: copies each eligible app into an isolated temporary directory, runs `flutter pub get`
//   (offline first, fallback online) and the real `bridge analyze` Dart analyzer, then normalizes and generates.
//
// Note: Neither mode runs `next build` or Chromium browser checks (those live in `just e2e`).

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
const defaultExpectationsPath = join(here, 'expectations.json');

function parseFlags(argv) {
  const opts = {
    root: repoRoot,
    mode: 'uir',
    json: false,
    failOnError: false,
    out: undefined,
    expectationsPath: defaultExpectationsPath,
    filter: new Set(),
    exclude: new Set(),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--fail-on-error') opts.failOnError = true;
    else if (arg === '--live' || arg === '--mode=live') opts.mode = 'live';
    else if (arg === '--mode=uir') opts.mode = 'uir';
    else if (arg === '--root' && argv[i + 1]) opts.root = resolve(argv[++i]);
    else if (arg.startsWith('--root=')) opts.root = resolve(arg.slice('--root='.length));
    else if (arg === '--out' && argv[i + 1]) opts.out = resolve(argv[++i]);
    else if (arg.startsWith('--out=')) opts.out = resolve(arg.slice('--out='.length));
    else if (arg === '--expectations' && argv[i + 1]) opts.expectationsPath = resolve(argv[++i]);
    else if (arg.startsWith('--expectations=')) opts.expectationsPath = resolve(arg.slice('--expectations='.length));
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

function loadExpectations(expectationsPath) {
  if (!expectationsPath || !existsSync(expectationsPath)) return {};
  return JSON.parse(readFileSync(expectationsPath, 'utf8'));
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
      phase: 'normalize',
      ok: false,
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
    phase: 'generate',
    ok: genCounts.errors === 0,
    emittedFiles: files.length,
    errors: normCounts.errors + genCounts.errors,
    warnings: normCounts.warnings + genCounts.warnings,
    info: normCounts.info + genCounts.info,
    codes: sortCounts(codeCounts),
  };
}

function parseLocalPathDeps(pubspecYaml) {
  const deps = [];
  for (const rawLine of pubspecYaml.split(/\r?\n/)) {
    const stripped = rawLine.replace(/\s+#.*$/, '');
    const match = /^\s*path:\s*(.+?)\s*$/.exec(stripped);
    if (!match) continue;
    const value = match[1].replace(/^(['"])(.*)\1$/, '$2').trim();
    if (value !== '') deps.push(value);
  }
  return deps;
}

function copyProjectWithPathDeps(projectDir, root, tempRoot, visited = new Set()) {
  const absProject = resolve(projectDir);
  if (visited.has(absProject)) return join(tempRoot, relative(root, absProject));
  visited.add(absProject);

  const relFromRoot = relative(root, absProject);
  if (relFromRoot.startsWith('..')) {
    throw new Error(`local path dependency escapes corpus root: ${absProject}`);
  }
  const destDir = join(tempRoot, relFromRoot);
  if (existsSync(join(absProject, 'lib'))) {
    cpSync(join(absProject, 'lib'), join(destDir, 'lib'), { recursive: true });
  }
  const pubspecPath = join(absProject, 'pubspec.yaml');
  if (existsSync(pubspecPath)) {
    const yaml = readFileSync(pubspecPath, 'utf8');
    cpSync(pubspecPath, join(destDir, 'pubspec.yaml'));
    for (const relDep of parseLocalPathDeps(yaml)) {
      const depAbs = resolve(absProject, relDep);
      if (!existsSync(depAbs)) {
        throw new Error(`missing local path dependency ${relDep} (resolved to ${depAbs})`);
      }
      copyProjectWithPathDeps(depAbs, root, tempRoot, visited);
    }
  }
  if (existsSync(join(absProject, 'pubspec.lock'))) {
    cpSync(join(absProject, 'pubspec.lock'), join(destDir, 'pubspec.lock'));
  }
  if (existsSync(join(absProject, 'analysis_options.yaml'))) {
    cpSync(join(absProject, 'analysis_options.yaml'), join(destDir, 'analysis_options.yaml'));
  }
  return destDir;
}

function runLiveAnalyze(app, root, tempRoot) {
  const copyDir = copyProjectWithPathDeps(app.dir, root, tempRoot);
  try {
    execFileSync('flutter', ['pub', 'get', '--offline'], {
      cwd: copyDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
  } catch {
    execFileSync('flutter', ['pub', 'get'], {
      cwd: copyDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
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

function extractErrorReason(err) {
  if (err && typeof err === 'object') {
    const stderr = typeof err.stderr === 'string' ? err.stderr.trim() : '';
    if (stderr !== '') return stderr.split('\n').slice(0, 3).join(' | ');
    const stdout = typeof err.stdout === 'string' ? err.stdout.trim() : '';
    if (stdout !== '') return stdout.split('\n').slice(0, 3).join(' | ');
    if (err instanceof Error) return err.message.split('\n')[0];
  }
  return String(err);
}

function classifyOutcome(outcome, expectation) {
  if (expectation?.expectedStatus === 'expected_refusal') {
    if (outcome.ok) {
      return {
        status: 'unexpected_success',
        reason: `expected refusal (${expectation.expectedCodes.join(', ')}) in ${expectation.phase} phase, but generation succeeded`,
      };
    }
    const missingCodes = (expectation.expectedCodes ?? []).filter((c) => !Object.hasOwn(outcome.codes, c));
    if (outcome.phase !== expectation.phase || missingCodes.length > 0 || outcome.emittedFiles !== 0) {
      const reasons = [];
      if (outcome.phase !== expectation.phase) {
        reasons.push(`expected phase ${expectation.phase}, got ${outcome.phase}`);
      }
      if (missingCodes.length > 0) {
        reasons.push(`missing expected diagnostic code(s): ${missingCodes.join(', ')}`);
      }
      if (outcome.emittedFiles !== 0) {
        reasons.push(`expected 0 emitted files on refusal, got ${outcome.emittedFiles}`);
      }
      return { status: 'unexpected_failure', reason: reasons.join('; ') };
    }
    return {
      status: 'expected_refusal',
      reason: `verified expected refusal (${expectation.expectedCodes.join(', ')}) per ${expectation.testSource}`,
    };
  }

  return outcome.ok
    ? { status: 'passed' }
    : { status: 'unexpected_failure', reason: outcome.reason ?? `${outcome.phase} failed` };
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

  const expectations = loadExpectations(opts.expectationsPath);
  const discovered = discoverApps(opts.root);
  const selected = opts.filter.size > 0 ? discovered.filter((a) => opts.filter.has(a.name)) : discovered;

  const tempRoot = opts.mode === 'live' ? mkdtempSync(join(tmpdir(), 'fb-corpus-')) : undefined;
  const results = [];
  const totalCodes = {};
  const totalSeverity = { error: 0, warning: 0, info: 0 };
  const stageFailures = {
    analyzer: opts.mode === 'live' ? 0 : null,
    normalizer: 0,
    generator: 0,
  };

  try {
    for (const app of selected) {
      if (opts.exclude.has(app.name)) {
        results.push({
          name: app.name,
          source: app.source,
          status: 'not_eligible',
          phase: null,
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
          status: 'not_eligible',
          phase: null,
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
          uirText = runLiveAnalyze(app, opts.root, tempRoot);
        } else {
          const uirPath = findPrebuiltUir(opts.root, app);
          if (uirPath === undefined) {
            results.push({
              name: app.name,
              source: app.source,
              status: 'not_eligible',
              phase: null,
              emittedFiles: 0,
              errors: 0,
              warnings: 0,
              info: 0,
              codes: {},
              reason: 'no pre-built UIR found — run with --mode=live to analyze from Flutter source',
            });
            continue;
          }
          uirText = readFileSync(uirPath, 'utf8');
        }
      } catch (err) {
        const outcome = {
          phase: 'analyze',
          ok: false,
          emittedFiles: 0,
          errors: 1,
          warnings: 0,
          info: 0,
          codes: { ANALYZE_ERROR: 1 },
          reason: extractErrorReason(err),
        };
        const classification = classifyOutcome(outcome, expectations[app.name]);
        if (opts.mode === 'live') stageFailures.analyzer += 1;
        totalSeverity.error += 1;
        totalCodes.ANALYZE_ERROR = (totalCodes.ANALYZE_ERROR ?? 0) + 1;
        results.push({ name: app.name, source: app.source, ...outcome, ...classification });
        continue;
      }

      try {
        const outcome = evaluateUirText(uirText, compiler, uir, genReact, widgetsCatalog);
        const classification = classifyOutcome(outcome, expectations[app.name]);
        if (!outcome.ok && outcome.phase === 'normalize') stageFailures.normalizer += 1;
        if (!outcome.ok && outcome.phase === 'generate') stageFailures.generator += 1;
        totalSeverity.error += outcome.errors;
        totalSeverity.warning += outcome.warnings;
        totalSeverity.info += outcome.info;
        for (const [code, count] of Object.entries(outcome.codes)) {
          totalCodes[code] = (totalCodes[code] ?? 0) + count;
        }
        results.push({
          name: app.name,
          source: app.source,
          phase: outcome.phase,
          status: classification.status,
          emittedFiles: outcome.emittedFiles,
          errors: outcome.errors,
          warnings: outcome.warnings,
          info: outcome.info,
          codes: outcome.codes,
          ...(classification.reason !== undefined ? { reason: classification.reason } : {}),
        });
      } catch (err) {
        stageFailures.generator += 1;
        totalSeverity.error += 1;
        totalCodes.RUNNER_ERROR = (totalCodes.RUNNER_ERROR ?? 0) + 1;
        results.push({
          name: app.name,
          source: app.source,
          phase: 'generate',
          status: 'unexpected_failure',
          emittedFiles: 0,
          errors: 1,
          warnings: 0,
          info: 0,
          codes: { RUNNER_ERROR: 1 },
          reason: extractErrorReason(err),
        });
      }
    }
  } finally {
    if (tempRoot !== undefined) rmSync(tempRoot, { recursive: true, force: true });
  }

  const positivePassed = results.filter((r) => r.status === 'passed').length;
  const expectedRefusalsVerified = results.filter((r) => r.status === 'expected_refusal').length;
  const unexpectedFailures = results.filter((r) => r.status === 'unexpected_failure').length;
  const unexpectedSuccesses = results.filter((r) => r.status === 'unexpected_success').length;
  const ineligible = results.filter((r) => r.status === 'not_eligible').length;
  const processed = results.length - ineligible;
  const positiveTotal = results.filter((r) => r.status !== 'not_eligible' && !expectations[r.name]).length;

  return {
    verificationLevel: opts.mode === 'live' ? 'live-analyze-normalize-generate' : 'uir-normalize-generate',
    stagesExecuted:
      opts.mode === 'live'
        ? ['dart_analyzer', 'normalizer', 'react_generator']
        : ['normalizer', 'react_generator'],
    note:
      opts.mode === 'live'
        ? 'Executes Dart analyzer + normalizer + React generator in isolated temp copies. Does NOT run `next build` or Chromium checks (see `just e2e`).'
        : 'Uses pre-built UIR artifacts — Dart analyzer did NOT run. Runs normalizer + React generator only; does NOT run `next build` or Chromium checks (see `just e2e`).',
    summary: {
      discovered: selected.length,
      eligible: processed,
      ineligible,
      processed,
      positivePassed,
      expectedRefusalsVerified,
      unexpectedFailures,
      unexpectedSuccesses,
      stageFailures,
      positiveSuccessRate:
        positiveTotal === 0 ? 0 : Number(((positivePassed / positiveTotal) * 100).toFixed(1)),
      contractPassRate:
        processed === 0 ? 0 : Number((((positivePassed + expectedRefusalsVerified) / processed) * 100).toFixed(1)),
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
    `  stages executed:            ${report.stagesExecuted.join(' → ')}`,
    `  discovered:                 ${s.discovered}`,
    `  eligible / processed:       ${s.processed}`,
    `  ineligible:                 ${s.ineligible}`,
    `  positive passed:            ${s.positivePassed} (${s.positiveSuccessRate}% of positive apps)`,
    `  expected refusals verified: ${s.expectedRefusalsVerified}`,
    `  unexpected failures:        ${s.unexpectedFailures}`,
    `  unexpected successes:       ${s.unexpectedSuccesses}`,
    `  contract pass rate:         ${s.contractPassRate}% ((positive passed + expected refusals) / processed)`,
    `  stage failures:             analyzer=${s.stageFailures.analyzer ?? 'not-run'}, normalizer=${s.stageFailures.normalizer}, generator=${s.stageFailures.generator}`,
    `  diagnostics:                ${s.diagnosticsBySeverity.error} error(s), ${s.diagnosticsBySeverity.warning} warning(s), ${s.diagnosticsBySeverity.info} info`,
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
  if (report.summary.unexpectedSuccesses > 0) {
    process.exit(1);
  }
  if (opts.failOnError && report.summary.unexpectedFailures > 0) {
    process.exit(1);
  }
}

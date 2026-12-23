import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseConfig } from '@flutterbridge/core';
import { parseArgs } from '../src/internal/args.js';
import { generate, writeManifest } from '../src/internal/commands/project.js';
import {
  detectUnsupportedPackages,
  evaluatePackageApprovals,
  formatPackageReport,
  persistPackageMappings,
  promptForPackageApprovals,
} from '../src/internal/package_workflow.js';

describe('Phase 2: interactive unsupported-package approval workflow', () => {
  const dirs: string[] = [];
  const makeDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-pkg-workflow-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const sampleNodes = [
    {
      kind: 'logic.Ref',
      name: 'FilePicker',
      library: 'package:file_picker/file_picker.dart',
      span: { file: 'lib/upload.dart', line: 12 },
    },
    {
      kind: 'logic.Ref',
      name: 'getApplicationDocumentsDirectory',
      library: 'package:path_provider/path_provider.dart',
      span: { file: 'lib/storage.dart', line: 8 },
    },
    // Supported symbols in partial adapters must NOT trigger approval prompts:
    {
      kind: 'logic.Ref',
      name: 'SupabaseClient',
      library: 'package:supabase_flutter/supabase_flutter.dart',
      span: { file: 'lib/main.dart', line: 5 },
    },
    {
      kind: 'logic.Ref',
      name: 'Provider<int>',
      library: 'package:riverpod/src/provider.dart',
      span: { file: 'lib/state.dart', line: 3 },
    },
    // Unimplemented symbol in partial adapter MUST be detected:
    {
      kind: 'logic.Ref',
      name: 'RealtimeChannel',
      library: 'package:realtime_client/realtime_client.dart',
      span: { file: 'lib/live.dart', line: 20 },
    },
  ];

  it('detects unsupported packages/symbols/locations with truthful wording distinguishing plan from implementation', () => {
    const detected = detectUnsupportedPackages(sampleNodes);
    expect(detected.map((d) => d.packageName)).toEqual(['file_picker', 'path_provider', 'realtime_client']);

    const filePicker = detected[0]!;
    expect(filePicker.symbols).toEqual(['FilePicker']);
    expect(filePicker.locations).toEqual(['lib/upload.dart:12']);
    expect(filePicker.alternative?.id).toBe('html-file-input');
    const fpReport = formatPackageReport(filePicker);
    expect(fpReport).toContain('NOT implemented in FlutterBridge');
    expect(fpReport).toContain('Suggested plan:');

    const pathProvider = detected[1]!;
    expect(pathProvider.alternative).toBeUndefined();
    expect(formatPackageReport(pathProvider)).toContain('no direct browser equivalent');

    const realtime = detected[2]!;
    expect(realtime.alternative?.requiresDependency).toBe('@supabase/supabase-js');
    expect(formatPackageReport(realtime)).toContain('NOT auto-installed');
  });

  it('reports actionable BRG3032 stating approval records a planning decision only', () => {
    const evalResult = evaluatePackageApprovals(sampleNodes, undefined);
    expect(evalResult.unapproved.map((p) => p.packageName)).toEqual([
      'file_picker',
      'path_provider',
      'realtime_client',
    ]);
    expect(evalResult.diagnostics.every((d) => d.code === 'BRG3032')).toBe(true);
    expect(evalResult.diagnostics[0]?.message).toContain('planning decision only');
    expect(evalResult.diagnostics[0]?.message).toContain('does NOT mean FlutterBridge implements');
  });

  it('enforces approved symbol scope and flags newly introduced symbols with BRG3032', async () => {
    const dir = makeDir();
    const configPath = join(dir, 'bridge.json');
    const dioNodes = [
      {
        kind: 'logic.Ref',
        name: 'FormData',
        library: 'package:dio/src/form_data.dart',
        span: { file: 'lib/api.dart', line: 10 },
      },
      {
        kind: 'logic.Ref',
        name: 'CancelToken',
        library: 'package:dio/src/cancel_token.dart',
        span: { file: 'lib/api.dart', line: 15 },
      },
    ];

    const initialMapping = {
      dio: {
        status: 'approved' as const,
        replacement: 'fetch-extended',
        limitations: 'Manual override required.',
        symbols: ['FormData'],
      },
    };
    writeFileSync(configPath, `${JSON.stringify({ source: '.', packages: initialMapping }, null, 2)}\n`);

    const evalResult = evaluatePackageApprovals(dioNodes, initialMapping);
    expect(evalResult.approved.map((p) => p.symbols)).toEqual([['FormData']]);
    expect(evalResult.unapproved.map((p) => p.symbols)).toEqual([['CancelToken']]);
    expect(evalResult.diagnostics.map((d) => d.code)).toEqual(['BRG3032']);
    expect(evalResult.diagnostics[0]?.message).toContain('CancelToken');
    expect(evalResult.diagnostics[0]?.message).toContain('previously approved: FormData');

    const promptLines: string[] = [];
    const updated = await promptForPackageApprovals(evalResult.unapproved, {
      interactive: true,
      preview: false,
      configPath,
      existingMappings: initialMapping,
      prompt: async (q) => {
        promptLines.push(q);
        return 'y';
      },
      write: (line) => promptLines.push(line),
    });

    expect(promptLines.join('\n')).toContain('does NOT mean FlutterBridge implements or generates this replacement');
    expect(updated['dio']?.symbols).toEqual(['CancelToken', 'FormData']);

    const after = evaluatePackageApprovals(dioNodes, updated);
    expect(after.unapproved).toEqual([]);
    expect(after.approved[0]?.symbols).toEqual(['CancelToken', 'FormData']);
  });

  it('does NOT allow missing or empty symbols lists to grant blanket approval', () => {
    const filePickerOnly = [sampleNodes[0]!];

    const missingSymbols = evaluatePackageApprovals(filePickerOnly, {
      file_picker: { status: 'approved', replacement: 'html-file-input' },
    });
    expect(missingSymbols.unapproved).toHaveLength(1);
    expect(missingSymbols.diagnostics[0]?.code).toBe('BRG3032');
    expect(missingSymbols.diagnostics[0]?.message).toContain('no explicit `symbols` scope');

    const emptySymbols = evaluatePackageApprovals(filePickerOnly, {
      file_picker: { status: 'approved', replacement: 'html-file-input', symbols: [] },
    });
    expect(emptySymbols.unapproved).toHaveLength(1);
    expect(emptySymbols.diagnostics[0]?.code).toBe('BRG3032');
  });

  it('persists explicit approvals and rejections deterministically and reuses them without reprompting', async () => {
    const dir = makeDir();
    const configPath = join(dir, 'bridge.json');
    writeFileSync(configPath, `${JSON.stringify({ source: '.' }, null, 2)}\n`);

    const initial = evaluatePackageApprovals(sampleNodes, undefined);
    const answers = ['y', 'r', 'n'];
    let idx = 0;

    const recorded = await promptForPackageApprovals(initial.unapproved, {
      interactive: true,
      preview: false,
      configPath,
      prompt: async () => answers[idx++] ?? 's',
      write: () => {},
    });

    expect(recorded['file_picker']?.status).toBe('approved');
    expect(recorded['file_picker']?.replacement).toBe('html-file-input');
    expect(recorded['file_picker']?.symbols).toEqual(['FilePicker']);
    expect(recorded['path_provider']?.status).toBe('rejected');
    expect(recorded['realtime_client']?.status).toBe('rejected');

    const saved = JSON.parse(readFileSync(configPath, 'utf8')) as {
      source: string;
      packages: Record<string, unknown>;
    };
    expect(saved.source).toBe('.');
    expect(Object.keys(saved.packages)).toEqual(['file_picker', 'path_provider', 'realtime_client']);

    const parsed = parseConfig(saved);
    expect(parsed.problems).toEqual([]);

    const second = evaluatePackageApprovals(sampleNodes, parsed.config.packages);
    expect(second.approved.map((p) => p.packageName)).toEqual(['file_picker']);
    expect(second.rejected.map((p) => p.packageName)).toEqual(['path_provider', 'realtime_client']);
    expect(second.unapproved).toEqual([]);
    expect(second.diagnostics.some((d) => d.code === 'BRG3033')).toBe(true);
  });

  it('never writes bridge.json in preview mode or non-interactive mode', async () => {
    const dir = makeDir();
    const configPath = join(dir, 'bridge.json');
    const initial = evaluatePackageApprovals(sampleNodes, undefined);

    const previewDecisions = await promptForPackageApprovals(initial.unapproved, {
      interactive: true,
      preview: true,
      configPath,
      prompt: async () => 'y',
      write: () => {},
    });
    expect(previewDecisions).toEqual({});
    expect(existsSync(configPath)).toBe(false);

    const ciDecisions = await promptForPackageApprovals(initial.unapproved, {
      interactive: false,
      preview: false,
      configPath,
      prompt: async () => {
        throw new Error('prompt must never be called in non-interactive mode');
      },
      write: () => {},
    });
    expect(ciDecisions).toEqual({});
    expect(existsSync(configPath)).toBe(false);
  });

  it('warns on stale mappings and validates invalid bridge.json package entries', () => {
    const evalResult = evaluatePackageApprovals([], {
      file_picker: { status: 'approved', replacement: 'html-file-input', symbols: ['FilePicker'] },
    });
    expect(evalResult.stale).toEqual(['file_picker']);
    expect(evalResult.diagnostics.map((d) => d.code)).toEqual(['BRG3034']);

    const bad = parseConfig({
      packages: {
        BadName: { status: 'approved', replacement: 'x' },
        file_picker: { status: 'approved' },
        dio: { status: 'maybe', extra: true },
      },
    });
    expect(bad.problems.length).toBeGreaterThanOrEqual(3);
  });

  it('merges persisted mappings deterministically across sorted keys', () => {
    const dir = makeDir();
    const configPath = join(dir, 'bridge.json');
    persistPackageMappings(configPath, {
      record: { status: 'approved', replacement: 'media-recorder', symbols: ['AudioRecorder'] },
    });
    persistPackageMappings(configPath, {
      file_picker: { status: 'approved', replacement: 'html-file-input', symbols: ['FilePicker'] },
    });
    const raw = JSON.parse(readFileSync(configPath, 'utf8')) as { packages: Record<string, unknown> };
    expect(Object.keys(raw.packages)).toEqual(['file_picker', 'record']);
  });

  it('integration: approved mapping for unimplemented file_picker does NOT bypass generator refusal or write files', async () => {
    const dir = makeDir();
    const work = join(dir, '.bridge');
    const out = join(dir, 'build', 'bridge');
    mkdirSync(work, { recursive: true });

    writeFileSync(
      join(dir, 'bridge.json'),
      `${JSON.stringify(
        {
          source: '.',
          out: 'build/bridge',
          work: '.bridge',
          packages: {
            file_picker: {
              status: 'approved',
              replacement: 'html-file-input',
              limitations: 'Manual override required.',
              symbols: ['FilePicker'],
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    const nodes = [
      {
        kind: 'ui.Component',
        id: 'comp-upload',
        span: { file: 'lib/main.dart', line: 1, column: 1 },
        name: 'UploadScreen',
        anchor: 'package:demo/main.dart#UploadScreen',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-btn',
          span: { file: 'lib/main.dart', line: 2, column: 1 },
          component: {
            name: 'ElevatedButton',
            library: 'package:flutter/src/material/elevated_button.dart',
            userDefined: false,
          },
          props: {
            onPressed: {
              kind: 'bind.Expr',
              id: 'bind-1',
              span: { file: 'lib/main.dart', line: 2, column: 10 },
              expr: {
                kind: 'logic.Lambda',
                id: 'lam-1',
                span: { file: 'lib/main.dart', line: 2, column: 20 },
                type: { name: 'void Function()' },
                params: [],
                isAsync: false,
                body: [
                  {
                    kind: 'logic.ExprStmt',
                    id: 'stmt-1',
                    span: { file: 'lib/main.dart', line: 2, column: 26 },
                    expr: {
                      kind: 'logic.MethodCall',
                      id: 'call-1',
                      span: { file: 'lib/main.dart', line: 2, column: 26 },
                      method: 'pickFiles',
                      receiver: {
                        kind: 'logic.Ref',
                        id: 'ref-1',
                        span: { file: 'lib/main.dart', line: 2, column: 26 },
                        name: 'FilePicker',
                        type: { name: 'FilePicker', library: 'package:file_picker/file_picker.dart' },
                      },
                      type: { name: 'dynamic' },
                      args: [],
                      namedArgs: {},
                    },
                  },
                ],
              },
            },
          },
          slots: {
            child: {
              kind: 'ui.Text',
              id: 'txt-1',
              span: { file: 'lib/main.dart', line: 3, column: 1 },
              value: { kind: 'bind.Const', id: 'bind-2', span: { file: 'lib/main.dart', line: 3, column: 1 }, value: 'Pick' },
            },
          },
          children: [],
        },
      },
    ];

    const uirPath = join(work, 'normalized.ndjson');
    writeFileSync(uirPath, `${nodes.map((n) => JSON.stringify(n)).join('\n')}\n`);
    writeManifest(uirPath, nodes as never, 0);

    const res = await generate(dir, parseArgs(['generate', '--non-interactive', '--json']));
    expect(res.exitCode).toBe(1);
    expect(res.output).toContain('file_picker');
    expect(existsSync(out)).toBe(false);
  });
});

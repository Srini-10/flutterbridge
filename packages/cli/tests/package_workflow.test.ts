import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseConfig } from '@flutterbridge/core';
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

  it('detects unsupported packages/symbols/locations while respecting supported Supabase & Riverpod symbols', () => {
    const detected = detectUnsupportedPackages(sampleNodes);
    expect(detected.map((d) => d.packageName)).toEqual(['file_picker', 'path_provider', 'realtime_client']);

    const filePicker = detected[0]!;
    expect(filePicker.symbols).toEqual(['FilePicker']);
    expect(filePicker.locations).toEqual(['lib/upload.dart:12']);
    expect(filePicker.alternative?.id).toBe('html-file-input');

    const pathProvider = detected[1]!;
    expect(pathProvider.alternative).toBeUndefined();
    expect(formatPackageReport(pathProvider)).toContain('no direct browser equivalent');

    const realtime = detected[2]!;
    expect(realtime.alternative?.requiresDependency).toBe('@supabase/supabase-js');
    expect(formatPackageReport(realtime)).toContain('NOT auto-installed');
  });

  it('reports actionable BRG3032 for unapproved packages in non-interactive mode', () => {
    const evalResult = evaluatePackageApprovals(sampleNodes, undefined);
    expect(evalResult.unapproved.map((p) => p.packageName)).toEqual([
      'file_picker',
      'path_provider',
      'realtime_client',
    ]);
    expect(evalResult.diagnostics.every((d) => d.code === 'BRG3032')).toBe(true);
    expect(evalResult.diagnostics[0]?.message).toContain('bridge packages');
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
      file_picker: { status: 'approved', replacement: 'html-file-input' },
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
      record: { status: 'approved', replacement: 'media-recorder' },
    });
    persistPackageMappings(configPath, {
      file_picker: { status: 'approved', replacement: 'html-file-input' },
    });
    const raw = JSON.parse(readFileSync(configPath, 'utf8')) as { packages: Record<string, unknown> };
    expect(Object.keys(raw.packages)).toEqual(['file_picker', 'record']);
  });
});

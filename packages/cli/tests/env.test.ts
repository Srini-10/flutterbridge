import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseConfig } from '@flutterbridge/core';
import { parseArgs, values } from '../src/internal/args.js';
import {
  auditEnv,
  findServerEnvLeaks,
  parseDartDefineNames,
  parseDotEnvNames,
} from '../src/internal/env.js';

describe('Phase 1: secure environment & --dart-define handling', () => {
  const dirs: string[] = [];
  const makeDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-env-test-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('parses repeatable --dart-define flags without losing earlier values', () => {
    const args = parseArgs(['build', '--dart-define', 'API_URL=https://a.test', '--dart-define=FLAG=true']);
    expect(values(args, 'dart-define')).toEqual(['API_URL=https://a.test', 'FLAG=true']);
  });

  it('extracts variable names only and never exposes secret values in .env.example or client env module', () => {
    const dir = makeDir();
    const secretValue = 'SUPER_SECRET_TOKEN_98765';
    const publicValue = 'https://api.example.com';
    writeFileSync(
      join(dir, '.env'),
      [
        `# comment`,
        `API_URL=${publicValue}`,
        `export API_SECRET=${secretValue}`,
        `UNCLASSIFIED_KEY=do_not_expose_me`,
      ].join('\n'),
    );

    const parsed = parseConfig({
      env: { public: ['API_URL'], server: ['API_SECRET'] },
    });
    expect(parsed.problems).toEqual([]);

    const result = auditEnv(dir, ['EXTRA_DEFINE=hidden_value'], parsed.config.env, []);
    expect(result.unclassified).toEqual(['EXTRA_DEFINE', 'UNCLASSIFIED_KEY']);
    expect(result.serverLeaks).toEqual([]);

    // `.env.example` lists names only — never real values.
    expect(result.envExample).toContain('NEXT_PUBLIC_API_URL=');
    expect(result.envExample).toContain('# API_SECRET=');
    expect(result.envExample).toContain('# UNCLASSIFIED_KEY=');
    expect(result.envExample).toContain('# EXTRA_DEFINE=');
    expect(result.envExample).not.toContain(secretValue);
    expect(result.envExample).not.toContain(publicValue);
    expect(result.envExample).not.toContain('do_not_expose_me');
    expect(result.envExample).not.toContain('hidden_value');

    // `clientEnvModule` exposes ONLY `env.public` via NEXT_PUBLIC_*.
    expect(result.clientEnvModule).toContain('NEXT_PUBLIC_API_URL');
    expect(result.clientEnvModule).not.toContain('API_SECRET');
    expect(result.clientEnvModule).not.toContain('UNCLASSIFIED_KEY');
    expect(result.clientEnvModule).not.toContain(secretValue);
  });

  it('refuses server-only env variables referenced inside "use client" modules (negative test)', () => {
    const files = [
      {
        path: 'src/components/bad-client.tsx',
        contents: "'use client';\nexport const leak = () => process.env.API_SECRET;\n",
      },
      {
        path: 'src/components/bad-bracket.tsx',
        contents: '"use client";\nexport const leak = () => process.env[\'DB_PASSWORD\'];\n',
      },
      {
        path: 'src/server/ok-server.ts',
        contents: 'export const ok = () => process.env.API_SECRET;\n',
      },
    ];
    expect(findServerEnvLeaks(files, ['API_SECRET', 'DB_PASSWORD'])).toEqual([
      { file: 'src/components/bad-client.tsx', name: 'API_SECRET' },
      { file: 'src/components/bad-bracket.tsx', name: 'DB_PASSWORD' },
    ]);
  });

  it('rejects overlapping public and server env declarations in bridge.json', () => {
    const parsed = parseConfig({
      env: { public: ['SHARED_KEY'], server: ['SHARED_KEY'] },
    });
    expect(parsed.problems.length).toBe(1);
    expect(parsed.problems[0]?.message).toContain('SHARED_KEY');
  });

  it('handles dot-env and dart-define parsing edge cases cleanly', () => {
    expect(parseDotEnvNames('FOO=1\nBAR=a=b\nexport BAZ="quoted"\n# NOPE=1\n')).toEqual(['BAR', 'BAZ', 'FOO']);
    expect(parseDartDefineNames(['A=1', 'B=x=y', '123INVALID=z'])).toEqual(['A', 'B']);
  });
});

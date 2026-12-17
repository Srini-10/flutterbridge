import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('preview mode (Decision D3, ADR-0079)', () => {
  const nodes: AnyUirNode[] = [
    {
      kind: 'ui.Component',
      id: 'comp-preview',
      span: span('lib/main.dart', 1),
      name: 'PreviewDemo',
      anchor: 'package:demo/main.dart#PreviewDemo',
      params: [],
      render: {
        kind: 'ui.Element',
        id: 'el-col',
        span: span('lib/main.dart', 2),
        component: { name: 'Column', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
        props: {},
        slots: {},
        children: [
          {
            kind: 'ui.Element',
            id: 'el-map',
            span: span('lib/main.dart', 3),
            component: { name: 'MapView', library: 'package:google_maps_flutter/google_maps_flutter.dart', userDefined: false },
            props: {},
            slots: {},
            children: [],
          },
          {
            kind: 'ui.Opaque',
            id: 'op-platform',
            span: span('lib/main.dart', 4),
            dartSource: 'PlatformViewLink(...)',
            reason: 'platform view',
          },
        ],
      },
    } as unknown as AnyUirNode,
  ];

  it('writes nothing on error when preview is false', () => {
    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.some((d) => d.severity === 'error')).toBe(true);
    expect(files).toEqual([]);
  });

  it('emits striped BridgePreviewPlaceholder boxes and typechecks cleanly when preview is true', () => {
    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate({ ...context, preview: true });
    expect(reported.some((d) => d.severity === 'error')).toBe(true);
    expect(files.length).toBeGreaterThan(0);

    const demo = fileAt(files, 'src/components/preview-demo.tsx') ?? '';
    expect(demo).toContain('BridgePreviewPlaceholder');
    expect(demo).toContain("label={'MapView'} code={'BRG3001'}");
    expect(demo).toContain("label={'PlatformViewLink(...)'} code={'BRG3004'}");

    typecheckEmitted(files);
  }, 20_000);
});

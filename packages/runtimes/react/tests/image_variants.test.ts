import { describe, expect, it } from 'vitest';

import { AssetImage, resolveImage, type AssetManifest } from '../src/index.js';

describe('Phase 3B: image density variants in resolveImage', () => {
  it('emits sorted srcSet when variants exist in manifest', () => {
    const manifest: AssetManifest = {
      assets: { 'images/logo.png': '/assets/images/logo.png' },
      variants: {
        'images/logo.png': {
          '3x': '/assets/images/3.0x/logo.png',
          '1x': '/assets/images/logo.png',
          '2x': '/assets/images/2.0x/logo.png',
        },
      },
    };
    const resolved = resolveImage(new AssetImage('images/logo.png'), manifest);
    expect(resolved.src).toBe('/assets/images/logo.png');
    expect(resolved.srcSet).toBe(
      '/assets/images/logo.png 1x, /assets/images/2.0x/logo.png 2x, /assets/images/3.0x/logo.png 3x',
    );
  });

  it('omits srcSet when no density variants are declared', () => {
    const manifest: AssetManifest = {
      assets: { 'images/plain.png': '/assets/images/plain.png' },
    };
    const resolved = resolveImage(new AssetImage('images/plain.png'), manifest);
    expect(resolved.src).toBe('/assets/images/plain.png');
    expect(resolved.srcSet).toBeUndefined();
  });
});

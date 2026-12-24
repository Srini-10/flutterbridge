import { describe, expect, it } from 'vitest';

import { kitPackageClass, kitSuperclassMembers } from '../src/internal/emit/package_kit.js';
import { RIVERPOD_VALUE_CLASS, riverpodBuilderShapeOf } from '../src/internal/emit/riverpod_family.js';

describe('Phase 4B-2: StreamNotifier generator recognition tables', () => {
  it('maps StreamNotifier, AutoDisposeStreamNotifier, and Riverpod 2.6.1 Impl provider types', () => {
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'StreamNotifier')).toBe('StreamNotifier');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'AutoDisposeStreamNotifier')).toBe('AutoDisposeStreamNotifier');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'StreamNotifierProvider')).toBe('StreamNotifierProvider');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'StreamNotifierProviderImpl')).toBe('StreamNotifierProvider');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'AutoDisposeStreamNotifierProviderImpl')).toBe('StreamNotifierProvider');
    expect(kitSuperclassMembers('StreamNotifier')).toEqual(['ref', 'state', 'mounted']);
    expect(kitSuperclassMembers('AutoDisposeStreamNotifier')).toEqual(['ref', 'state', 'mounted']);
  });

  it('recognizes StreamNotifierProvider.autoDispose and .family builder shapes', () => {
    expect(
      riverpodBuilderShapeOf({
        library: 'package:riverpod/src/builders.dart',
        name: 'AutoDisposeStreamNotifierProviderBuilder',
      }),
    ).toEqual({ kind: 'streamNotifier', autoDispose: true, family: false });

    expect(
      riverpodBuilderShapeOf({
        library: 'package:riverpod/src/builders.dart',
        name: 'StreamNotifierProviderFamilyBuilder',
      }),
    ).toEqual({ kind: 'streamNotifier', autoDispose: false, family: true });

    expect(RIVERPOD_VALUE_CLASS['streamNotifier']).toBe('StreamNotifierProvider');
  });
});

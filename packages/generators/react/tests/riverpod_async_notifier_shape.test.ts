import { describe, expect, it } from 'vitest';

import { kitPackageClass, kitSuperclassMembers } from '../src/internal/emit/package_kit.js';
import { RIVERPOD_VALUE_CLASS, riverpodBuilderShapeOf } from '../src/internal/emit/riverpod_family.js';

describe('Phase 4B-1: AsyncNotifier generator recognition tables', () => {
  it('maps AsyncNotifier, AutoDisposeAsyncNotifier, and AsyncNotifierProvider in package_kit', () => {
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'AsyncNotifier')).toBe('AsyncNotifier');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'AutoDisposeAsyncNotifier')).toBe('AutoDisposeAsyncNotifier');
    expect(kitPackageClass('package:riverpod/src/async_notifier.dart', 'AsyncNotifierProvider')).toBe('AsyncNotifierProvider');
    expect(kitSuperclassMembers('AsyncNotifier')).toEqual(['ref', 'state', 'mounted']);
    expect(kitSuperclassMembers('AutoDisposeAsyncNotifier')).toEqual(['ref', 'state', 'mounted']);
  });

  it('recognizes AsyncNotifierProvider.autoDispose and .family builder shapes', () => {
    expect(
      riverpodBuilderShapeOf({
        library: 'package:riverpod/src/builders.dart',
        name: 'AutoDisposeAsyncNotifierProviderBuilder',
      }),
    ).toEqual({ kind: 'asyncNotifier', autoDispose: true, family: false });

    expect(
      riverpodBuilderShapeOf({
        library: 'package:riverpod/src/builders.dart',
        name: 'AsyncNotifierProviderFamilyBuilder',
      }),
    ).toEqual({ kind: 'asyncNotifier', autoDispose: false, family: true });

    expect(RIVERPOD_VALUE_CLASS['asyncNotifier']).toBe('AsyncNotifierProvider');
  });
});

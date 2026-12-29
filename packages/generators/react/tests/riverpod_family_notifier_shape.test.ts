import { describe, expect, it } from 'vitest';

import { isGeneratedName } from '../src/internal/emit/module.js';
import { kitPackageClass, kitSuperclassMembers } from '../src/internal/emit/package_kit.js';
import { isRiverpodFamilyValue, riverpodBuilderShapeOf } from '../src/internal/emit/riverpod_family.js';

// Family notifiers: `NotifierProvider.family<N, S, A>(N.new)` / `.autoDispose.family`, and the
// async/stream siblings, where `N extends FamilyNotifier<S, A>` (or an `AutoDispose…` flavour).
// These are the recognition tables the lowering (`expression.ts`'s `lowerRiverpodBuilderConstruction`)
// and the class emitter (`dart_classes.ts`, via `package_kit.ts`) consult; the runtime behaviour
// itself is covered in `packages/runtimes/react/tests/riverpod_family_notifiers.test.ts`. A real
// analyzer build-proof fixture still needs recording on a Dart/Flutter machine — see the Riverpod
// usage matrix — so this file deliberately claims recognition only, not end-to-end generation.

const BUILDERS_LIBRARY = 'package:riverpod/src/builders.dart';

describe('family notifier generator recognition', () => {
  it('registers every family notifier base class in package_kit, with arg among its members', () => {
    for (const name of [
      'FamilyNotifier',
      'AutoDisposeFamilyNotifier',
      'FamilyAsyncNotifier',
      'AutoDisposeFamilyAsyncNotifier',
      'FamilyStreamNotifier',
      'AutoDisposeFamilyStreamNotifier',
    ]) {
      expect(kitPackageClass('package:riverpod/src/notifier.dart', name)).toBe(name);
      expect(kitSuperclassMembers(name)).toEqual(['ref', 'state', 'mounted', 'arg']);
    }
  });

  it('does not register a project class that merely shares a family base name', () => {
    expect(kitPackageClass('package:app/notifiers.dart', 'FamilyNotifier')).toBeUndefined();
  });

  it('recognizes every family notifier builder shape, plain and autoDispose', () => {
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'NotifierProviderFamilyBuilder' })).toEqual({
      kind: 'notifier',
      family: true,
      autoDispose: false,
    });
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'AutoDisposeNotifierProviderFamilyBuilder' })).toEqual({
      kind: 'notifier',
      family: true,
      autoDispose: true,
    });
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'AsyncNotifierProviderFamilyBuilder' })).toEqual({
      kind: 'asyncNotifier',
      family: true,
      autoDispose: false,
    });
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'AutoDisposeAsyncNotifierProviderFamilyBuilder' })).toEqual({
      kind: 'asyncNotifier',
      family: true,
      autoDispose: true,
    });
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'StreamNotifierProviderFamilyBuilder' })).toEqual({
      kind: 'streamNotifier',
      family: true,
      autoDispose: false,
    });
    expect(riverpodBuilderShapeOf({ library: BUILDERS_LIBRARY, name: 'AutoDisposeStreamNotifierProviderFamilyBuilder' })).toEqual({
      kind: 'streamNotifier',
      family: true,
      autoDispose: true,
    });
  });

  it('recognizes family notifier provider values as family values', () => {
    expect(
      isRiverpodFamilyValue({ library: 'package:riverpod/src/notifier.dart', name: 'NotifierProviderFamily<Counter, int, String>' }),
    ).toBe(true);
    expect(
      isRiverpodFamilyValue({
        library: 'package:riverpod/src/async_notifier.dart',
        name: 'AutoDisposeAsyncNotifierProviderFamily<Loader, int, String>',
      }),
    ).toBe(true);
  });

  it('registers the define*Family runtime functions as generated names', () => {
    expect(isGeneratedName('defineNotifierFamily')).toBe(true);
    expect(isGeneratedName('defineAsyncNotifierFamily')).toBe(true);
    expect(isGeneratedName('defineStreamNotifierFamily')).toBe(true);
  });
});

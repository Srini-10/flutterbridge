// `package:provider` adapter (`ChangeNotifier`, `ChangeNotifierProvider`, `Consumer`) (Task 5).

import {
  createContext,
  createElement,
  useContext,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

import { useSignal } from '../react/hooks.js';
import { signal, type WritableSignal } from '../state/graph.js';

/** Flutter's `ChangeNotifier` — `notifyListeners()` bumps a reactive signal. */
export class ChangeNotifier {
  public readonly versionSignal: WritableSignal<number> = signal(0);

  public notifyListeners(): void {
    this.versionSignal.set(this.versionSignal.peek() + 1);
  }

  public dispose(): void {
    // Nothing to release.
  }
}

const ProviderValueContext = createContext<unknown>(null);

/** Props for {@link ChangeNotifierProvider}. */
export interface ChangeNotifierProviderProps<T extends ChangeNotifier> {
  readonly create: (context: undefined) => T;
  readonly child?: ReactNode;
  readonly children?: ReactNode;
}

/** Provides a {@link ChangeNotifier} instance to descendants. */
export function ChangeNotifierProvider<T extends ChangeNotifier>(
  props: ChangeNotifierProviderProps<T>,
): ReactElement {
  const [instance] = useState<T>(() => props.create(undefined));
  return createElement(ProviderValueContext.Provider, { value: instance }, props.child ?? props.children);
}

/** Reads the nearest provided {@link ChangeNotifier} and subscribes to `notifyListeners()`. */
export function useProviderWatch<T extends ChangeNotifier>(): T {
  const instance = useContext(ProviderValueContext) as T | null;
  if (instance === null) {
    throw new Error('No ChangeNotifierProvider found in context.');
  }
  useSignal(instance.versionSignal);
  return instance;
}

/** Props for {@link Consumer}. */
export interface ConsumerProps<T extends ChangeNotifier> {
  readonly builder: (context: undefined, value: T, child?: ReactNode) => ReactNode;
  readonly child?: ReactNode;
}

/** Subscribes to the nearest {@link ChangeNotifierProvider} and calls `builder`. */
export function Consumer<T extends ChangeNotifier>(props: ConsumerProps<T>): ReactElement {
  const value = useProviderWatch<T>();
  return createElement('span', { style: { display: 'contents' } }, props.builder(undefined, value, props.child));
}

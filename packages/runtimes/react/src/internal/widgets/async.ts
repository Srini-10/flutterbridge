// FutureBuilder, AsyncSnapshot, ConnectionState — Flutter's async future widget (P2-4).

import { useEffect, useState, type ReactNode } from 'react';

/** Flutter's `ConnectionState` enum for `AsyncSnapshot`. */
export const ConnectionState = Object.freeze({
  none: 'none',
  waiting: 'waiting',
  active: 'active',
  done: 'done',
} as const);

export type ConnectionState = (typeof ConnectionState)[keyof typeof ConnectionState];

/** Flutter's `AsyncSnapshot<T>` passed to `FutureBuilder` builders. */
export interface AsyncSnapshot<T = unknown> {
  readonly connectionState: ConnectionState;
  readonly data: T | null;
  readonly error: unknown;
  readonly hasData: boolean;
  readonly hasError: boolean;
}

/** Props for {@link FutureBuilder}. */
export interface FutureBuilderProps<T = unknown> {
  readonly future?: Promise<T> | null;
  readonly initialData?: T;
  readonly builder: (snapshot: AsyncSnapshot<T>) => ReactNode;
}

function initialSnapshot<T>(future: Promise<T> | null | undefined, initialData: T | undefined): AsyncSnapshot<T> {
  const hasInitial = initialData !== undefined;
  return {
    connectionState: future == null ? ConnectionState.none : ConnectionState.waiting,
    data: hasInitial ? initialData : null,
    error: null,
    hasData: hasInitial,
    hasError: false,
  };
}

/** Flutter's `FutureBuilder<T>` backed by React `useEffect` + `useState`. */
export function FutureBuilder<T = unknown>(props: FutureBuilderProps<T>): ReactNode {
  const { future, initialData, builder } = props;
  const [snapshot, setSnapshot] = useState<AsyncSnapshot<T>>(() =>
    initialSnapshot(future, initialData),
  );

  useEffect(() => {
    if (future == null) {
      setSnapshot(initialSnapshot(future, initialData));
      return;
    }

    let cancelled = false;
    setSnapshot(initialSnapshot(future, initialData));

    future.then(
      (value) => {
        if (cancelled) return;
        setSnapshot({
          connectionState: ConnectionState.done,
          data: value,
          error: null,
          hasData: value !== undefined && value !== null,
          hasError: false,
        });
      },
      (err: unknown) => {
        if (cancelled) return;
        setSnapshot({
          connectionState: ConnectionState.done,
          data: null,
          error: err ?? new Error('Future rejected'),
          hasData: false,
          hasError: true,
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [future]);

  return builder(snapshot);
}

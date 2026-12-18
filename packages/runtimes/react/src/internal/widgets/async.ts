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

/** Props for {@link StreamBuilder}. */
export interface StreamBuilderProps<T = unknown> {
  readonly stream?: AsyncIterable<T> | null;
  readonly initialData?: T;
  readonly builder: (snapshot: AsyncSnapshot<T>) => ReactNode;
}

/** Flutter's `StreamBuilder<T>` backed by React `useEffect` + `AsyncIterable<T>`. */
export function StreamBuilder<T = unknown>(props: StreamBuilderProps<T>): ReactNode {
  const { stream, initialData, builder } = props;
  const [snapshot, setSnapshot] = useState<AsyncSnapshot<T>>(() =>
    initialSnapshot(stream == null ? null : (Promise.resolve() as unknown as Promise<T>), initialData),
  );

  useEffect(() => {
    if (stream == null) {
      setSnapshot(initialSnapshot(null, initialData));
      return;
    }

    let cancelled = false;
    setSnapshot(initialSnapshot(Promise.resolve() as unknown as Promise<T>, initialData));

    (async () => {
      try {
        for await (const value of stream) {
          if (cancelled) return;
          setSnapshot({
            connectionState: ConnectionState.active,
            data: value,
            error: null,
            hasData: value !== undefined && value !== null,
            hasError: false,
          });
        }
        if (!cancelled) {
          setSnapshot((prev) => ({
            ...prev,
            connectionState: ConnectionState.done,
          }));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setSnapshot({
            connectionState: ConnectionState.done,
            data: null,
            error: err ?? new Error('Stream errored'),
            hasData: false,
            hasError: true,
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [stream]);

  return builder(snapshot);
}

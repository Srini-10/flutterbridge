// Bounded `dart:async` Stream factory helpers and pure transformations:
// - Factories: `empty()`, `value(v)`, `fromIterable(items)`, `error(err)` (microtask-based),
//   and `periodic(period, [computation])` (lazy, SSR-safe, interval-backed).
// - Transformations: `take(count)`, `map(fn)`, `where(test)`, `skip(count)`, `distinct([equals])`,
//   `takeWhile(test)`, `skipWhile(test)`, `expand(convert)`, `asyncMap(convert)`, and `handleError(onError, { test })`.
// - Terminal operations: `toList()`, `first`, `last`, `isEmpty`, `length`,
//   `any(test)`, `every(test)`, `contains(needle)`, `fold(initial, combine)`,
//   `reduce(combine)`, `forEach(action)`, and `drain([futureValue])`.
//
// Each returned stream implements both:
// - `AsyncIterable<T>` (the TypeScript type emitted for Dart `Stream<T>` in `types.ts`), and
// - `StreamLike<T>` (`listen(onData, onError, onDone)` consumed directly by Riverpod's `ProviderContainer`).
//
// Cancelling a subscription propagates upstream and prevents any further `onData`, `onError`, or `onDone` callbacks.

import { dartEquals } from '../riverpod/container.js';
import { DartRangeError, DartStateError } from './dart_exceptions.js';

const DISTINCT_SENTINEL = Symbol('distinct-sentinel');

/** Handle returned by {@link DartStreamValue.listen}. */
export interface DartStreamSubscription {
  cancel(): void;
}

/** Minimal Dart `Stream<T>` surface matching both `AsyncIterable<T>` and Riverpod's `StreamLike<T>`. */
export interface DartStreamValue<T> extends AsyncIterable<T> {
  listen(
    onData: (value: T) => void,
    onError?: (error: unknown) => void,
    onDone?: () => void,
  ): DartStreamSubscription;
  /** `Stream.take(count)` — forwards at most `count` data events, cancelling upstream on completion or early cancel. */
  take(count: number): DartStreamValue<T>;
  /** `Stream.map(convert)` — transforms each data event, forwarding callback throws as stream errors. */
  map<R>(convert: (event: T) => R): DartStreamValue<R>;
  /** `Stream.where(test)` — forwards only data events matching `test`, forwarding throws as stream errors. */
  where(test: (event: T) => boolean): DartStreamValue<T>;
  /** `Stream.skip(count)` — drops the first `count` data events; throws `DartRangeError` if `count < 0`. */
  skip(count: number): DartStreamValue<T>;
  /** `Stream.distinct([equals])` — suppresses consecutive equal data events using `equals` or `dartEquals`. */
  distinct(equals?: (previous: T, next: T) => boolean): DartStreamValue<T>;
  /** `Stream.takeWhile(test)` — forwards data events while `test` returns `true`, cancelling upstream on `false` or throw. */
  takeWhile(test: (event: T) => boolean): DartStreamValue<T>;
  /** `Stream.skipWhile(test)` — drops data events while `test` returns `true`, then forwards all remaining events. */
  skipWhile(test: (event: T) => boolean): DartStreamValue<T>;
  /** `Stream.expand(convert)` — flattens each data event into zero or more output events in order. */
  expand<R>(convert: (event: T) => Iterable<R>): DartStreamValue<R>;
  /**
   * `Stream.asyncMap(convert)` — like `map`, except `convert` may return a `Future`/`Promise`; the
   * stream waits for it before continuing with further events (Dart pauses the upstream subscription,
   * so data/error/done events arriving meanwhile keep their order behind the pending result).
   * Synchronous throws and rejected futures become error events and do not terminate the stream.
   */
  asyncMap<R>(convert: (event: T) => R | Promise<R>): DartStreamValue<R>;
  /** `Stream.handleError(onError, { test })` — intercepts matching upstream errors without terminating the stream. */
  handleError(
    onError: (error: unknown, stackTrace: unknown) => void,
    options?: { readonly test?: (error: unknown) => boolean },
  ): DartStreamValue<T>;
  /** `Stream.toList()` — collects all data events in order; rejects and cancels upstream on error. */
  toList(): Promise<T[]>;
  /** `Stream.first` — resolves with the first data event (cancelling upstream); rejects with `DartStateError` if empty. */
  readonly first: Promise<T>;
  /** `Stream.last` — resolves with the last data event after completion; rejects with `DartStateError` if empty. */
  readonly last: Promise<T>;
  /** `Stream.isEmpty` — resolves `false` on first data event (cancelling upstream) or `true` if empty. */
  readonly isEmpty: Promise<boolean>;
  /** `Stream.length` — resolves with the total number of data events after completion. */
  readonly length: Promise<number>;
  /** `Stream.any(test)` — resolves `true` on the first match (cancelling upstream); `false` if empty or none match. */
  any(test: (element: T) => boolean): Promise<boolean>;
  /** `Stream.every(test)` — resolves `false` on the first non-match (cancelling upstream); `true` if empty or all match. */
  every(test: (element: T) => boolean): Promise<boolean>;
  /** `Stream.contains(needle)` — resolves `true` on the first `dartEquals` match (cancelling upstream); `false` otherwise. */
  contains(needle: unknown): Promise<boolean>;
  /** `Stream.fold(initialValue, combine)` — accumulates all events starting from `initialValue`. */
  fold<S>(initialValue: S, combine: (previous: S, element: T) => S): Promise<S>;
  /** `Stream.reduce(combine)` — combines all events; rejects with `DartStateError('No element')` if empty. */
  reduce(combine: (previous: T, element: T) => T): Promise<T>;
  /** `Stream.forEach(action)` — invokes `action` for each event and resolves `void` on completion. */
  forEach(action: (element: T) => void): Promise<void>;
  /** `Stream.drain([futureValue])` — discards all events and resolves with `futureValue` (preserving omitted vs `null`). */
  drain(): Promise<void>;
  drain<E>(futureValue: E): Promise<E>;
}

/** Wraps a raw `{ listen, [Symbol.asyncIterator] }` stream source with supported chainable transformations. */
function withTake<T>(
  source: Pick<DartStreamValue<T>, 'listen' | typeof Symbol.asyncIterator>,
): DartStreamValue<T> {
  return {
    listen: (onData, onError, onDone) => source.listen(onData, onError, onDone),
    [Symbol.asyncIterator]: () => source[Symbol.asyncIterator](),
    take(count: number): DartStreamValue<T> {
      return withTake<T>({
        listen(onData, onError, onDone) {
          if (count === 0) {
            let cancelled = false;
            source.listen(() => undefined).cancel();
            queueMicrotask(() => {
              if (!cancelled) onDone?.();
            });
            return {
              cancel: () => {
                cancelled = true;
              },
            };
          }
          let cancelled = false;
          let remaining = count;
          let upstream: DartStreamSubscription | undefined;
          upstream = source.listen(
            (value) => {
              if (cancelled || remaining <= 0) return;
              onData(value);
              remaining -= 1;
              if (remaining === 0 && !cancelled) {
                cancelled = true;
                upstream?.cancel();
                onDone?.();
              }
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          if (cancelled) upstream.cancel();
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream?.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          if (count === 0) {
            const iter = source[Symbol.asyncIterator]();
            await iter.return?.(undefined);
            return;
          }
          let remaining = count;
          for await (const value of source) {
            if (remaining > 0) {
              yield value;
              remaining -= 1;
              if (remaining === 0) break;
            }
          }
        },
      });
    },
    map<R>(convert: (event: T) => R): DartStreamValue<R> {
      return withTake<R>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              let mapped: R;
              try {
                mapped = convert(value);
              } catch (error) {
                if (!cancelled) onError?.(error);
                return;
              }
              if (!cancelled) onData(mapped);
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<R> {
          for await (const value of source) {
            yield convert(value);
          }
        },
      });
    },
    where(test: (event: T) => boolean): DartStreamValue<T> {
      return withTake<T>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              let keep: boolean;
              try {
                keep = test(value);
              } catch (error) {
                if (!cancelled) onError?.(error);
                return;
              }
              if (keep && !cancelled) onData(value);
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          for await (const value of source) {
            if (test(value)) yield value;
          }
        },
      });
    },
    skip(count: number): DartStreamValue<T> {
      if (count < 0) {
        throw new DartRangeError(`Invalid value: Not in inclusive range 0..: ${count}`);
      }
      return withTake<T>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          let remaining = count;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              if (remaining > 0) {
                remaining -= 1;
                return;
              }
              onData(value);
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          let remaining = count;
          for await (const value of source) {
            if (remaining > 0) {
              remaining -= 1;
              continue;
            }
            yield value;
          }
        },
      });
    },
    distinct(equals?: (previous: T, next: T) => boolean): DartStreamValue<T> {
      const same = equals ?? dartEquals;
      return withTake<T>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          let previous: T | typeof DISTINCT_SENTINEL = DISTINCT_SENTINEL;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              if (previous === DISTINCT_SENTINEL) {
                previous = value;
                onData(value);
                return;
              }
              let equal: boolean;
              try {
                equal = same(previous, value);
              } catch (error) {
                if (!cancelled) onError?.(error);
                return;
              }
              if (!equal && !cancelled) {
                previous = value;
                onData(value);
              }
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          let previous: T | typeof DISTINCT_SENTINEL = DISTINCT_SENTINEL;
          for await (const value of source) {
            if (previous === DISTINCT_SENTINEL || !same(previous, value)) {
              previous = value;
              yield value;
            }
          }
        },
      });
    },
    takeWhile(test: (event: T) => boolean): DartStreamValue<T> {
      return withTake<T>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          let upstream: DartStreamSubscription | undefined;
          upstream = source.listen(
            (value) => {
              if (cancelled) return;
              let satisfies: boolean;
              try {
                satisfies = test(value);
              } catch (error) {
                if (!cancelled) {
                  cancelled = true;
                  upstream?.cancel();
                  onError?.(error);
                  onDone?.();
                }
                return;
              }
              if (cancelled) return;
              if (satisfies) {
                onData(value);
              } else {
                cancelled = true;
                upstream?.cancel();
                onDone?.();
              }
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          if (cancelled) upstream.cancel();
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream?.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          for await (const value of source) {
            if (!test(value)) break;
            yield value;
          }
        },
      });
    },
    skipWhile(test: (event: T) => boolean): DartStreamValue<T> {
      return withTake<T>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          let hasFailed = false;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              if (hasFailed) {
                onData(value);
                return;
              }
              let satisfies: boolean;
              try {
                satisfies = test(value);
              } catch (error) {
                hasFailed = true;
                if (!cancelled) onError?.(error);
                return;
              }
              if (!satisfies) {
                hasFailed = true;
                if (!cancelled) onData(value);
              }
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          let hasFailed = false;
          for await (const value of source) {
            if (hasFailed) {
              yield value;
              continue;
            }
            if (!test(value)) {
              hasFailed = true;
              yield value;
            }
          }
        },
      });
    },
    expand<R>(convert: (event: T) => Iterable<R>): DartStreamValue<R> {
      return withTake<R>({
        listen(onData, onError, onDone) {
          let cancelled = false;
          const upstream = source.listen(
            (value) => {
              if (cancelled) return;
              try {
                for (const item of convert(value)) {
                  if (cancelled) return;
                  onData(item);
                }
              } catch (error) {
                if (!cancelled) onError?.(error);
              }
            },
            (error) => {
              if (!cancelled) onError?.(error);
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<R> {
          for await (const value of source) {
            for (const item of convert(value)) {
              yield item;
            }
          }
        },
      });
    },
    asyncMap<R>(convert: (event: T) => R | Promise<R>): DartStreamValue<R> {
      return withTake<R>({
        listen(onData, onError, onDone) {
          type Item =
            | { readonly kind: 'data'; readonly value: T }
            | { readonly kind: 'error'; readonly error: unknown }
            | { readonly kind: 'done' };
          const queue: Item[] = [];
          let cancelled = false;
          let waiting = false;
          let upstream: DartStreamSubscription | undefined;
          const isThenable = (value: R | Promise<R>): value is Promise<R> =>
            value !== null &&
            (typeof value === 'object' || typeof value === 'function') &&
            typeof (value as { then?: unknown }).then === 'function';
          const processQueue = (): void => {
            while (!cancelled && !waiting && queue.length > 0) {
              const item = queue.shift()!;
              if (item.kind === 'done') {
                cancelled = true;
                onDone?.();
                return;
              }
              if (item.kind === 'error') {
                onError?.(item.error);
                continue;
              }
              let converted: R | Promise<R>;
              try {
                converted = convert(item.value);
              } catch (error) {
                if (!cancelled) onError?.(error);
                continue;
              }
              if (cancelled) return;
              if (isThenable(converted)) {
                waiting = true;
                // Handlers are attached immediately, so a rejection arriving after
                // cancellation is observed (never unhandled) and simply dropped,
                // matching a cancelled Dart subscription ignoring the late Future.
                Promise.resolve(converted).then(
                  (value) => {
                    waiting = false;
                    if (cancelled) return;
                    onData(value);
                    processQueue();
                  },
                  (error) => {
                    waiting = false;
                    if (cancelled) return;
                    onError?.(error);
                    processQueue();
                  },
                );
                return;
              }
              onData(converted);
            }
          };
          upstream = source.listen(
            (value) => {
              if (cancelled) return;
              queue.push({ kind: 'data', value });
              processQueue();
            },
            (error) => {
              if (cancelled) return;
              queue.push({ kind: 'error', error });
              processQueue();
            },
            () => {
              if (cancelled) return;
              queue.push({ kind: 'done' });
              processQueue();
            },
          );
          if (cancelled) upstream.cancel();
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              queue.length = 0;
              upstream?.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<R> {
          // Pull-based iteration is inherently sequential: the next upstream event is
          // not requested until the pending conversion settles. An error event (or a
          // throwing/rejecting conversion) throws here, matching Dart `await for`,
          // which cancels its subscription on the first error.
          for await (const value of source) {
            yield await convert(value);
          }
        },
      });
    },
    handleError(
      onError: (error: unknown, stackTrace: unknown) => void,
      options?: { readonly test?: (error: unknown) => boolean },
    ): DartStreamValue<T> {
      const test = options?.test;
      const invokeOnError = (error: unknown): void => {
        const stackTrace = error instanceof Error ? (error.stack ?? null) : null;
        if (onError.length >= 2) {
          (onError as (err: unknown, st: unknown) => void)(error, stackTrace);
        } else {
          (onError as (err: unknown) => void)(error);
        }
      };
      const handleUpstreamError = (error: unknown, emitError: (err: unknown) => void): void => {
        let matches = true;
        if (test !== undefined) {
          try {
            matches = test(error);
          } catch (thrown) {
            emitError(thrown);
            return;
          }
        }
        if (matches) {
          try {
            invokeOnError(error);
          } catch (thrown) {
            emitError(Object.is(thrown, error) ? error : thrown);
          }
        } else {
          emitError(error);
        }
      };
      return withTake<T>({
        listen(onData, onErrorDown, onDone) {
          let cancelled = false;
          const upstream = source.listen(
            (value) => {
              if (!cancelled) onData(value);
            },
            (error) => {
              if (cancelled) return;
              handleUpstreamError(error, (forwarded) => {
                if (!cancelled) onErrorDown?.(forwarded);
              });
            },
            () => {
              if (cancelled) return;
              cancelled = true;
              onDone?.();
            },
          );
          return {
            cancel: () => {
              if (cancelled) return;
              cancelled = true;
              upstream.cancel();
            },
          };
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<T> {
          // Use `listen()` rather than `for await` so handled errors do not abort iteration.
          type Item =
            | { readonly kind: 'data'; readonly value: T }
            | { readonly kind: 'error'; readonly error: unknown }
            | { readonly kind: 'done' };
          const queue: Item[] = [];
          let wake: (() => void) | undefined;
          const push = (item: Item): void => {
            queue.push(item);
            wake?.();
            wake = undefined;
          };
          const upstream = source.listen(
            (value) => push({ kind: 'data', value }),
            (error) => handleUpstreamError(error, (forwarded) => push({ kind: 'error', error: forwarded })),
            () => push({ kind: 'done' }),
          );
          try {
            while (true) {
              if (queue.length === 0) {
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
              }
              const item = queue.shift()!;
              if (item.kind === 'done') return;
              if (item.kind === 'error') throw item.error;
              yield item.value;
            }
          } finally {
            upstream.cancel();
          }
        },
      });
    },
    toList(): Promise<T[]> {
      return new Promise<T[]>((resolve, reject) => {
        const result: T[] = [];
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            result.push(value);
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(result);
          },
        );
        if (settled) sub.cancel();
      });
    },
    get first(): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            resolve(value);
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            reject(new DartStateError('No element'));
          },
        );
        if (settled) sub.cancel();
      });
    },
    get last(): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        let found = false;
        let latest!: T;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            found = true;
            latest = value;
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            if (found) resolve(latest);
            else reject(new DartStateError('No element'));
          },
        );
        if (settled) sub.cancel();
      });
    },
    get isEmpty(): Promise<boolean> {
      return new Promise<boolean>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          () => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            resolve(false);
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(true);
          },
        );
        if (settled) sub.cancel();
      });
    },
    get length(): Promise<number> {
      return new Promise<number>((resolve, reject) => {
        let settled = false;
        let count = 0;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          () => {
            if (settled) return;
            count += 1;
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(count);
          },
        );
        if (settled) sub.cancel();
      });
    },
    any(test: (element: T) => boolean): Promise<boolean> {
      return new Promise<boolean>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            let isMatch: boolean;
            try {
              isMatch = test(value);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
              return;
            }
            if (isMatch && !settled) {
              settled = true;
              sub?.cancel();
              resolve(true);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(false);
          },
        );
        if (settled) sub.cancel();
      });
    },
    every(test: (element: T) => boolean): Promise<boolean> {
      return new Promise<boolean>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            let isMatch: boolean;
            try {
              isMatch = test(value);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
              return;
            }
            if (!isMatch && !settled) {
              settled = true;
              sub?.cancel();
              resolve(false);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(true);
          },
        );
        if (settled) sub.cancel();
      });
    },
    contains(needle: unknown): Promise<boolean> {
      return new Promise<boolean>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            let isMatch: boolean;
            try {
              isMatch = dartEquals(value, needle);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
              return;
            }
            if (isMatch && !settled) {
              settled = true;
              sub?.cancel();
              resolve(true);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(false);
          },
        );
        if (settled) sub.cancel();
      });
    },
    fold<S>(initialValue: S, combine: (previous: S, element: T) => S): Promise<S> {
      return new Promise<S>((resolve, reject) => {
        let settled = false;
        let acc = initialValue;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            let next: S;
            try {
              next = combine(acc, value);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
              return;
            }
            if (!settled) acc = next;
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(acc);
          },
        );
        if (settled) sub.cancel();
      });
    },
    reduce(combine: (previous: T, element: T) => T): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        let seenFirst = false;
        let acc!: T;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            if (!seenFirst) {
              seenFirst = true;
              acc = value;
              return;
            }
            let next: T;
            try {
              next = combine(acc, value);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
              return;
            }
            if (!settled) acc = next;
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            if (!seenFirst) reject(new DartStateError('No element'));
            else resolve(acc);
          },
        );
        if (settled) sub.cancel();
      });
    },
    forEach(action: (element: T) => void): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          (value) => {
            if (settled) return;
            try {
              action(value);
            } catch (error) {
              if (settled) return;
              settled = true;
              sub?.cancel();
              reject(error);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(undefined);
          },
        );
        if (settled) sub.cancel();
      });
    },
    drain<E = void>(futureValue?: E): Promise<E> {
      return new Promise<E>((resolve, reject) => {
        let settled = false;
        let sub: DartStreamSubscription | undefined;
        sub = source.listen(
          () => {
            // Intentionally discard data events.
          },
          (error) => {
            if (settled) return;
            settled = true;
            sub?.cancel();
            reject(error);
          },
          () => {
            if (settled) return;
            settled = true;
            resolve(futureValue as E);
          },
        );
        if (settled) sub.cancel();
      });
    },
  };
}

/**
 * Static factories matching the bounded `dart:async` `Stream` constructor subset:
 * `Stream.empty()`, `Stream.value(value)`, `Stream.fromIterable(items)`, and `Stream.error(error)`.
 */
export class DartStream {
  /** `Stream.empty()` — completes asynchronously with zero data events. */
  static empty<T = never>(): DartStreamValue<T> {
    return withTake({
      listen(_onData, _onError, onDone) {
        let cancelled = false;
        queueMicrotask(() => {
          if (!cancelled) onDone?.();
        });
        return { cancel: () => { cancelled = true; } };
      },
      async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        await Promise.resolve();
      },
    });
  }

  /** `Stream.value(value)` — emits exactly one data event asynchronously and then completes. */
  static value<T>(value: T): DartStreamValue<T> {
    return withTake({
      listen(onData, _onError, onDone) {
        let cancelled = false;
        queueMicrotask(() => {
          if (cancelled) return;
          onData(value);
          if (!cancelled) onDone?.();
        });
        return { cancel: () => { cancelled = true; } };
      },
      async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        await Promise.resolve();
        yield value;
      },
    });
  }

  /** `Stream.fromIterable(items)` — emits each element in order on consecutive microtasks, then completes. */
  static fromIterable<T>(items: Iterable<T>): DartStreamValue<T> {
    return withTake({
      listen(onData, onError, onDone) {
        let cancelled = false;
        let iterator: Iterator<T>;
        try {
          iterator = items[Symbol.iterator]();
        } catch (err) {
          queueMicrotask(() => {
            if (cancelled) return;
            onError?.(err);
            if (!cancelled) onDone?.();
          });
          return { cancel: () => { cancelled = true; } };
        }
        const pump = (): void => {
          if (cancelled) return;
          let step: IteratorResult<T>;
          try {
            step = iterator.next();
          } catch (err) {
            if (cancelled) return;
            onError?.(err);
            if (!cancelled) onDone?.();
            return;
          }
          if (step.done) {
            if (!cancelled) onDone?.();
            return;
          }
          if (cancelled) return;
          onData(step.value);
          if (!cancelled) queueMicrotask(pump);
        };
        queueMicrotask(pump);
        return { cancel: () => { cancelled = true; } };
      },
      async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        for (const item of items) {
          await Promise.resolve();
          yield item;
        }
      },
    });
  }

  /** `Stream.error(error)` — emits a single error event asynchronously and then completes. */
  static error<T = never>(error: unknown): DartStreamValue<T> {
    return withTake({
      listen(_onData, onError, onDone) {
        let cancelled = false;
        queueMicrotask(() => {
          if (cancelled) return;
          onError?.(error);
          if (!cancelled) onDone?.();
        });
        return { cancel: () => { cancelled = true; } };
      },
      async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        await Promise.resolve();
        throw error;
      },
    });
  }

  /**
   * `Stream.periodic(period, [computation])` — lazy, subscription-owned periodic stream.
   *
   * - Constructing the stream starts **no** timer.
   * - Each subscription owns an independent interval and `computationCount` starting at `0`.
   * - First event fires after `period` elapses (clamped to `>= 0` ms).
   * - If `computation` throws, the error is delivered to `onError` and subsequent ticks continue.
   * - If `computation` is omitted, emits `null` on each tick.
   * - SSR-safe: when `globalThis.document` is undefined (server render / static prerender),
   *   `listen()` and `[Symbol.asyncIterator]()` do **not** create a live interval timer.
   *   Browser hydration creates a fresh client `ProviderContainer` whose `listen()` starts the timer.
   */
  static periodic<T = unknown>(
    period: { readonly inMilliseconds: number },
    computation?: (computationCount: number) => T,
  ): DartStreamValue<T> {
    const delayMs = Math.max(1, period.inMilliseconds);
    const isSsr = (): boolean => typeof (globalThis as { document?: unknown }).document === 'undefined';
    return withTake({
      listen(onData, onError) {
        if (isSsr()) {
          return { cancel: () => undefined };
        }
        let cancelled = false;
        let count = 0;
        const handle = setInterval(() => {
          if (cancelled) return;
          const currentCount = count++;
          if (computation === undefined) {
            onData(null as T);
            return;
          }
          let event: T;
          try {
            event = computation(currentCount);
          } catch (error) {
            if (!cancelled) onError?.(error);
            return;
          }
          if (!cancelled) onData(event);
        }, delayMs);
        return {
          cancel: () => {
            if (cancelled) return;
            cancelled = true;
            clearInterval(handle);
          },
        };
      },
      async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        if (isSsr()) {
          return;
        }
        let count = 0;
        let stopped = false;
        let wake: (() => void) | undefined;
        const queue: Array<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }> = [];
        const handle = setInterval(() => {
          if (stopped) return;
          const currentCount = count++;
          if (computation === undefined) {
            queue.push({ ok: true, value: null as T });
            wake?.();
            return;
          }
          try {
            queue.push({ ok: true, value: computation(currentCount) });
          } catch (error) {
            queue.push({ ok: false, error });
          }
          wake?.();
        }, delayMs);
        try {
          while (!stopped) {
            if (queue.length === 0) {
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
            }
            while (queue.length > 0 && !stopped) {
              const item = queue.shift()!;
              if (item.ok) yield item.value;
              else throw item.error;
            }
          }
        } finally {
          stopped = true;
          clearInterval(handle);
        }
      },
    });
  }
}

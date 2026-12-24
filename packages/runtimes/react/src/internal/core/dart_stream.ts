// Minimal `dart:async` Stream factory helpers (`Stream.value`, `Stream.empty`, `Stream.fromIterable`, `Stream.error`).
//
// Each returned stream implements both:
// - `AsyncIterable<T>` (the TypeScript type emitted for Dart `Stream<T>` in `types.ts`), and
// - `StreamLike<T>` (`listen(onData, onError, onDone)` consumed directly by Riverpod's `ProviderContainer`).
//
// Delivery is strictly microtask-based (`queueMicrotask`) with no timers, no global state, and no extra dependencies.
// Cancelling a subscription prevents any further `onData`, `onError`, or `onDone` callbacks.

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
}

/** Wraps a raw `{ listen, [Symbol.asyncIterator] }` stream source with {@link DartStreamValue.take}. */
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

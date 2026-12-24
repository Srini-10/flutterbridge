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
}

/**
 * Static factories matching the bounded `dart:async` `Stream` constructor subset:
 * `Stream.empty()`, `Stream.value(value)`, `Stream.fromIterable(items)`, and `Stream.error(error)`.
 */
export class DartStream {
  /** `Stream.empty()` — completes asynchronously with zero data events. */
  static empty<T = never>(): DartStreamValue<T> {
    return {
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
    };
  }

  /** `Stream.value(value)` — emits exactly one data event asynchronously and then completes. */
  static value<T>(value: T): DartStreamValue<T> {
    return {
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
    };
  }

  /** `Stream.fromIterable(items)` — emits each element in order on consecutive microtasks, then completes. */
  static fromIterable<T>(items: Iterable<T>): DartStreamValue<T> {
    return {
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
    };
  }

  /** `Stream.error(error)` — emits a single error event asynchronously and then completes. */
  static error<T = never>(error: unknown): DartStreamValue<T> {
    return {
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
    };
  }
}

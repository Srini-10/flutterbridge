// `package:flutter_bloc` / `package:bloc` adapter backed by reactive signals (P2-3).

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

import { useSignal } from '../react/hooks.js';
import { signal, type WritableSignal } from '../state/graph.js';

/** Mirror of `package:bloc`'s `Cubit<State>`, backed by a reactive signal. */
export class Cubit<State> {
  public readonly stateSignal: WritableSignal<State>;
  private closed = false;

  public constructor(initialState: State) {
    this.stateSignal = signal(initialState);
  }

  public get state(): State {
    return this.stateSignal.peek();
  }

  public get isClosed(): boolean {
    return this.closed;
  }

  public emit(nextState: State): void {
    if (this.closed) return;
    if (Object.is(this.stateSignal.peek(), nextState)) return;
    this.stateSignal.set(nextState);
  }

  public close(): void {
    this.closed = true;
  }
}

/** Handler signature for {@link Bloc.on}. */
export type EventHandler<Event, State> = (event: Event, emit: (state: State) => void) => void | Promise<void>;

/** Mirror of `package:bloc`'s `Bloc<Event, State>`, dispatching `add(event)` to registered `on(...)` handlers. */
export class Bloc<Event, State> extends Cubit<State> {
  private readonly handlers: Array<{
    readonly match?: new (...args: never[]) => Event;
    readonly handler: EventHandler<Event, State>;
  }> = [];

  public on<E extends Event>(
    handlerOrType: EventHandler<E, State> | (new (...args: never[]) => E),
    maybeHandler?: EventHandler<E, State>,
  ): void {
    if (typeof handlerOrType === 'function' && maybeHandler !== undefined) {
      this.handlers.push({
        match: handlerOrType as new (...args: never[]) => Event,
        handler: maybeHandler as EventHandler<Event, State>,
      });
    } else {
      this.handlers.push({
        handler: handlerOrType as EventHandler<Event, State>,
      });
    }
  }

  public add(event: Event): void {
    if (this.isClosed) return;
    const emit = (nextState: State): void => this.emit(nextState);
    for (const entry of this.handlers) {
      if (entry.match === undefined || (typeof event === 'object' && event !== null && event instanceof entry.match)) {
        void entry.handler(event, emit);
      }
    }
  }
}

const BlocValueContext = createContext<unknown>(null);

/** Props for {@link BlocProvider}. */
export interface BlocProviderProps<T extends Cubit<unknown>> {
  readonly create: (context: undefined) => T;
  readonly child?: ReactNode;
  readonly children?: ReactNode;
}

/** Provides a {@link Cubit} or {@link Bloc} instance to descendants. */
export function BlocProvider<T extends Cubit<unknown>>(props: BlocProviderProps<T>): ReactElement {
  const [instance] = useState<T>(() => props.create(undefined));
  return createElement(BlocValueContext.Provider, { value: instance }, props.child ?? props.children);
}

/** Props for {@link BlocBuilder}. */
export interface BlocBuilderProps<S, B extends Cubit<S> = Cubit<S>> {
  readonly bloc?: B;
  readonly builder: (context: undefined, state: S) => ReactNode;
}

/** Subscribes to the given (or nearest provided) {@link Cubit}/{@link Bloc} and renders `builder`. */
export function BlocBuilder<S, B extends Cubit<S> = Cubit<S>>(props: BlocBuilderProps<S, B>): ReactElement {
  const contextBloc = useContext(BlocValueContext) as B | null;
  const instance = props.bloc ?? contextBloc;
  if (instance === null) {
    throw new Error('No BlocProvider found in context and no bloc prop was passed to BlocBuilder.');
  }
  const state = useSignal(instance.stateSignal);
  return createElement('span', { style: { display: 'contents' } }, props.builder(undefined, state));
}

/** Props for {@link BlocListener}. */
export interface BlocListenerProps<S, B extends Cubit<S> = Cubit<S>> {
  readonly bloc?: B;
  readonly listener: (context: undefined, state: S) => void;
  readonly child?: ReactNode;
}

/** Calls `listener` whenever the {@link Cubit}/{@link Bloc} state changes after mount. */
export function BlocListener<S, B extends Cubit<S> = Cubit<S>>(props: BlocListenerProps<S, B>): ReactElement {
  const contextBloc = useContext(BlocValueContext) as B | null;
  const instance = props.bloc ?? contextBloc;
  if (instance === null) {
    throw new Error('No BlocProvider found in context and no bloc prop was passed to BlocListener.');
  }
  const state = useSignal(instance.stateSignal);
  const mounted = useRef(false);
  const listenerRef = useRef(props.listener);
  listenerRef.current = props.listener;

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    listenerRef.current(undefined, state);
  }, [state]);

  return createElement('span', { style: { display: 'contents' } }, props.child ?? null);
}

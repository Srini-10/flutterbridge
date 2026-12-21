import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  Bloc,
  BlocBuilder,
  BlocListener,
  BlocProvider,
  Cubit,
  Text,
} from '../src/index.js';

class CounterCubit extends Cubit<number> {
  public constructor() {
    super(0);
  }
  public increment(): void {
    this.emit(this.state + 1);
  }
}

class IncrementEvent {}

class CounterBloc extends Bloc<IncrementEvent, number> {
  public constructor() {
    super(0);
    this.on(IncrementEvent, (_event, emit) => emit(this.state + 1));
  }
}

describe('P2-3: flutter_bloc / bloc in @flutterbridge/runtime-react', () => {
  it('supports Cubit state emission and close()', () => {
    const cubit = new CounterCubit();
    expect(cubit.state).toBe(0);
    expect(cubit.isClosed).toBe(false);

    cubit.increment();
    expect(cubit.state).toBe(1);

    cubit.close();
    expect(cubit.isClosed).toBe(true);
    cubit.increment();
    expect(cubit.state).toBe(1);
  });

  it('supports Bloc event dispatch via on() and add()', () => {
    const bloc = new CounterBloc();
    expect(bloc.state).toBe(0);
    bloc.add(new IncrementEvent());
    bloc.add(new IncrementEvent());
    expect(bloc.state).toBe(2);
  });

  it('renders BlocProvider, BlocListener, and BlocBuilder from context', () => {
    const html = renderToStaticMarkup(
      createElement(BlocProvider, {
        create: () => {
          const c = new CounterCubit();
          c.emit(42);
          return c;
        },
        child: createElement(BlocListener, {
          listener: () => {},
          child: createElement(BlocBuilder, {
            builder: (_ctx, state) => createElement(Text, { children: `Count: ${String(state)}` }),
          }),
        }),
      }),
    );

    expect(html).toContain('Count: 42');
  });

  it('renders BlocBuilder with an explicit bloc prop without BlocProvider', () => {
    const cubit = new CounterCubit();
    cubit.emit(7);
    const html = renderToStaticMarkup(
      createElement(BlocBuilder, {
        bloc: cubit,
        builder: (_ctx, state) => createElement(Text, { children: `Direct: ${state}` }),
      }),
    );

    expect(html).toContain('Direct: 7');
  });
});

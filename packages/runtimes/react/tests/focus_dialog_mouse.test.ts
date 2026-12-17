// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Dialog,
  Focus,
  FocusNode,
  FocusTraversalGroup,
  MouseRegion,
} from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

function render(element: ReactElement): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  mounted.push({ root, container });
  return container;
}

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe('Dialog', () => {
  it('renders child inside modal dialog container by default', () => {
    const container = render(
      createElement(Dialog, {
        child: createElement('span', null, 'Modal body'),
      }),
    );
    const box = container.querySelector('.bridge-dialog') as HTMLElement | null;
    expect(box).not.toBeNull();
    expect(box!.getAttribute('data-fullscreen')).toBeNull();
    expect(box!.className).toBe('bridge-dialog');
    expect(box!.textContent).toBe('Modal body');
  });

  it('marks Dialog.fullscreen with fullscreen class, data attribute, and viewport sizing', () => {
    const container = render(
      createElement(Dialog, {
        fullscreen: true,
        child: createElement('span', null, 'Full body'),
      }),
    );
    const box = container.querySelector('.bridge-dialog-fullscreen') as HTMLElement | null;
    expect(box).not.toBeNull();
    expect(box!.getAttribute('data-fullscreen')).toBe('true');
    expect(box!.style.width).toBe('100vw');
    expect(box!.style.height).toBe('100vh');
    expect(box!.textContent).toBe('Full body');
  });
});

describe('Focus and FocusTraversalGroup', () => {
  it('autofocuses on mount, tracks FocusNode.hasFocus, and invokes onFocusChange', () => {
    const node = new FocusNode();
    const onFocusChange = vi.fn();
    const container = render(
      createElement(Focus, {
        focusNode: node,
        autofocus: true,
        onFocusChange,
        child: createElement('button', { type: 'button' }, 'Inner'),
      }),
    );
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(wrapper);
    expect(node.hasFocus).toBe(true);
    expect(onFocusChange).toHaveBeenCalledWith(true);

    act(() => node.unfocus());
    expect(node.hasFocus).toBe(false);
    expect(onFocusChange).toHaveBeenLastCalledWith(false);

    act(() => node.requestFocus());
    expect(document.activeElement).toBe(wrapper);
    expect(node.hasFocus).toBe(true);
  });

  it('keeps hasFocus true while focus moves among descendants', () => {
    const node = new FocusNode();
    const onFocusChange = vi.fn();
    const container = render(
      createElement(Focus, {
        focusNode: node,
        onFocusChange,
        child: createElement(
          'div',
          null,
          createElement('button', { id: 'a', type: 'button' }, 'A'),
          createElement('button', { id: 'b', type: 'button' }, 'B'),
        ),
      }),
    );
    const a = container.querySelector('#a') as HTMLButtonElement;
    const b = container.querySelector('#b') as HTMLButtonElement;
    act(() => a.focus());
    expect(node.hasFocus).toBe(true);
    expect(onFocusChange).toHaveBeenCalledTimes(1);

    act(() => b.focus());
    expect(node.hasFocus).toBe(true);
    expect(onFocusChange).toHaveBeenCalledTimes(1);
  });

  it('respects canRequestFocus=false, skipTraversal=true, and descendantsAreFocusable=false', () => {
    const nonFocusable = render(
      createElement(Focus, {
        canRequestFocus: false,
        child: createElement('span', null, 'ReadOnly'),
      }),
    );
    expect((nonFocusable.firstElementChild as HTMLElement).getAttribute('tabindex')).toBeNull();

    const skipped = render(
      createElement(Focus, {
        skipTraversal: true,
        child: createElement('span', null, 'Skipped'),
      }),
    );
    expect((skipped.firstElementChild as HTMLElement).getAttribute('tabindex')).toBe('-1');

    const group = render(
      createElement(FocusTraversalGroup, {
        descendantsAreFocusable: false,
        child: createElement('button', { type: 'button' }, 'Blocked'),
      }),
    );
    expect((group.firstElementChild as HTMLElement).hasAttribute('inert')).toBe(true);
  });
});

describe('MouseRegion', () => {
  it('delivers onEnter, onHover, and onExit for mouse pointers and ignores touch', () => {
    const onEnter = vi.fn();
    const onHover = vi.fn();
    const onExit = vi.fn();
    const container = render(
      createElement(MouseRegion, {
        onEnter,
        onHover,
        onExit,
        child: createElement('span', null, 'Box'),
      }),
    );
    const region = container.firstElementChild as HTMLElement;

    const dispatchPointer = (type: string, pointerType: string, buttons = 0): void => {
      const event = new MouseEvent(type, { bubbles: true, buttons });
      Object.defineProperty(event, 'pointerType', { value: pointerType });
      act(() => {
        region.dispatchEvent(event);
      });
    };

    dispatchPointer('pointerover', 'touch', 1);
    expect(onEnter).not.toHaveBeenCalled();

    dispatchPointer('pointerover', 'mouse', 0);
    dispatchPointer('pointerover', 'mouse', 0);
    expect(onEnter).toHaveBeenCalledTimes(1);

    dispatchPointer('pointermove', 'mouse', 0);
    expect(onHover).toHaveBeenCalledTimes(1);

    dispatchPointer('pointerout', 'mouse', 0);
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

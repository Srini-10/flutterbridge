// Material search — `SearchController` and `SearchAnchor` / `SearchAnchor.bar`.

import {
  createElement,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

import { useSignal } from '../react/hooks.js';
import { useThemeSurface } from '../react/theme.js';
import { signal, type WritableSignal } from '../state/graph.js';
import { TextEditingController } from './input.js';

/** Controls the text and open/closed view state of a {@link SearchAnchor}. */
export class SearchController extends TextEditingController {
  /** Whether the search view is currently open, as a reactive signal. */
  public readonly isOpenSignal: WritableSignal<boolean> = signal(false);

  private viewHooks: {
    readonly onOpen?: (() => void) | undefined;
    readonly onClose?: (() => void) | undefined;
  } | null = null;

  /** Whether the search view is currently open. */
  public get isOpen(): boolean {
    return this.isOpenSignal.get();
  }

  /** Attaches view lifecycle callbacks. Not part of Flutter's public API. */
  public attachView(hooks: {
    readonly onOpen?: (() => void) | undefined;
    readonly onClose?: (() => void) | undefined;
  }): void {
    this.viewHooks = hooks;
  }

  /** Detaches view lifecycle callbacks. Not part of Flutter's public API. */
  public detachView(): void {
    this.viewHooks = null;
  }

  /** Opens the associated search view. */
  public openView(): void {
    if (!this.isOpenSignal.get()) {
      this.isOpenSignal.set(true);
      this.viewHooks?.onOpen?.();
    }
  }

  /** Closes the associated search view, optionally updating `text` to `selectedText`. */
  public closeView(selectedText?: string | null): void {
    if (selectedText !== undefined && selectedText !== null) {
      this.text = selectedText;
    }
    if (this.isOpenSignal.get()) {
      this.isOpenSignal.set(false);
      this.viewHooks?.onClose?.();
    }
  }
}

/** Props for {@link SearchAnchor}. */
export interface SearchAnchorProps {
  readonly searchController?: SearchController;
  readonly builder?: (context: undefined, controller: SearchController) => ReactNode;
  readonly suggestionsBuilder: (
    context: undefined,
    controller: SearchController,
  ) => Iterable<ReactNode> | Promise<Iterable<ReactNode>>;
  readonly isBar?: boolean;
  readonly isFullScreen?: boolean;
  readonly enabled?: boolean;
  readonly barLeading?: ReactNode;
  readonly barTrailing?: readonly ReactNode[];
  readonly barHintText?: string;
  readonly viewLeading?: ReactNode;
  readonly viewTrailing?: readonly ReactNode[];
  readonly viewHintText?: string;
  readonly onTap?: () => void;
  readonly onChanged?: (value: string) => void;
  readonly onSubmitted?: (value: string) => void;
  readonly onOpen?: () => void;
  readonly onClose?: () => void;
  readonly viewOnChanged?: (value: string) => void;
  readonly viewOnSubmitted?: (value: string) => void;
  readonly viewOnOpen?: () => void;
  readonly viewOnClose?: () => void;
}

function isPromiseLike<T>(value: unknown): value is Promise<T> {
  return value !== null && typeof value === 'object' && typeof (value as { then?: unknown }).then === 'function';
}

/** A Material search anchor (or `.bar` search bar) that opens a suggestion view. */
export function SearchAnchor(props: SearchAnchorProps): ReactElement {
  const internalRef = useRef<SearchController | null>(null);
  if (internalRef.current === null) {
    internalRef.current = new SearchController();
  }
  const controller = props.searchController ?? internalRef.current;
  const onOpen = props.viewOnOpen ?? props.onOpen;
  const onClose = props.viewOnClose ?? props.onClose;
  const onChanged = props.viewOnChanged ?? props.onChanged;
  const onSubmitted = props.viewOnSubmitted ?? props.onSubmitted;

  useEffect(() => {
    controller.attachView({ onOpen, onClose });
    return () => controller.detachView();
  }, [controller, onOpen, onClose]);

  const isOpen = useSignal(controller.isOpenSignal);
  const text = useSignal(controller.textSignal);
  const surface = useThemeSurface();
  const enabled = props.enabled !== false;

  const [asyncSuggestions, setAsyncSuggestions] = useState<readonly ReactNode[] | null>(null);
  const rawSuggestions = isOpen ? props.suggestionsBuilder(undefined, controller) : null;
  const syncSuggestions =
    rawSuggestions !== null && !isPromiseLike<Iterable<ReactNode>>(rawSuggestions)
      ? Array.from(rawSuggestions)
      : null;

  useEffect(() => {
    if (!isOpen || !isPromiseLike<Iterable<ReactNode>>(rawSuggestions)) {
      setAsyncSuggestions(null);
      return;
    }
    let cancelled = false;
    void rawSuggestions.then((items) => {
      if (!cancelled) {
        setAsyncSuggestions(Array.from(items));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, text, rawSuggestions]);

  const trigger = props.isBar
    ? createElement(
        'button',
        {
          type: 'button',
          disabled: !enabled,
          onClick: () => {
            if (!enabled) return;
            props.onTap?.();
            controller.openView();
          },
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            width: '100%',
            minHeight: 48,
            padding: '0 16px',
            borderRadius: 28,
            border: `1px solid ${surface.color('outlineVariant')}`,
            backgroundColor: surface.color('surfaceContainerHigh') ?? surface.color('surface'),
            color: text.length > 0 ? surface.color('onSurface') : surface.color('onSurfaceVariant'),
            cursor: enabled ? 'pointer' : 'default',
            textAlign: 'left',
            font: 'inherit',
          } satisfies CSSProperties,
        },
        props.barLeading ??
          createElement(
            'svg',
            { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' },
            createElement('path', {
              d: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
            }),
          ),
        createElement('span', { style: { flex: 1 } }, text.length > 0 ? text : (props.barHintText ?? 'Search')),
        ...(props.barTrailing ?? []),
      )
    : props.builder?.(undefined, controller);

  const suggestions = syncSuggestions ?? asyncSuggestions ?? [];

  return createElement(
    'div',
    { style: { position: 'relative', width: '100%' } satisfies CSSProperties },
    trigger,
    isOpen
      ? createElement(
          'div',
          {
            role: 'dialog',
            style: {
              marginTop: 8,
              borderRadius: 16,
              border: `1px solid ${surface.color('outlineVariant')}`,
              backgroundColor: surface.color('surfaceContainerHigh') ?? surface.color('surface'),
              color: surface.color('onSurface'),
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
              overflow: 'hidden',
            } satisfies CSSProperties,
          },
          createElement(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 12px',
                borderBottom: `1px solid ${surface.color('outlineVariant')}`,
              } satisfies CSSProperties,
            },
            props.viewLeading ??
              createElement(
                'button',
                {
                  type: 'button',
                  'aria-label': 'Back',
                  onClick: () => controller.closeView(),
                  style: {
                    border: 'none',
                    background: 'transparent',
                    color: surface.color('onSurface'),
                    cursor: 'pointer',
                    padding: 4,
                    display: 'inline-flex',
                  } satisfies CSSProperties,
                },
                createElement(
                  'svg',
                  { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' },
                  createElement('path', {
                    d: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
                  }),
                ),
              ),
            createElement('input', {
              type: 'search',
              value: text,
              placeholder: props.viewHintText ?? props.barHintText ?? 'Search',
              onChange: (event: { target: { value: string } }) => {
                controller.text = event.target.value;
                onChanged?.(event.target.value);
              },
              onKeyDown: (event: { key: string }) => {
                if (event.key === 'Enter') {
                  onSubmitted?.(controller.text);
                }
              },
              style: {
                flex: 1,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                color: surface.color('onSurface'),
                font: 'inherit',
                padding: '4px 0',
              } satisfies CSSProperties,
            }),
            ...(props.viewTrailing ?? []),
          ),
          createElement(
            'div',
            { style: { display: 'flex', flexDirection: 'column', padding: '4px 0' } satisfies CSSProperties },
            ...suggestions,
          ),
        )
      : null,
  );
}

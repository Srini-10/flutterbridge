// Material menus — `MenuController`, `MenuAnchor`, `MenuItemButton`, `SubmenuButton`,
// `PopupMenuButton`, `PopupMenuItem`, and `PopupMenuDivider`.

import {
  createContext,
  createElement,
  useContext,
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

/** Controls the open/closed state of a {@link MenuAnchor} or {@link SubmenuButton}. */
export class MenuController {
  /** Whether the menu is currently open, as a reactive signal. */
  public readonly isOpenSignal: WritableSignal<boolean> = signal(false);

  private hooks: { readonly onOpen?: (() => void) | undefined; readonly onClose?: (() => void) | undefined } | null = null;

  /** Whether the menu is currently open. */
  public get isOpen(): boolean {
    return this.isOpenSignal.get();
  }

  /** Attaches anchor lifecycle callbacks. Not part of Flutter's public API. */
  public attach(hooks: { readonly onOpen?: (() => void) | undefined; readonly onClose?: (() => void) | undefined }): void {
    this.hooks = hooks;
  }

  /** Detaches anchor lifecycle callbacks. Not part of Flutter's public API. */
  public detach(): void {
    this.hooks = null;
  }

  /** Opens the associated menu. */
  public open(): void {
    if (!this.isOpenSignal.get()) {
      this.isOpenSignal.set(true);
      this.hooks?.onOpen?.();
    }
  }

  /** Closes the associated menu. */
  public close(): void {
    if (this.isOpenSignal.get()) {
      this.isOpenSignal.set(false);
      this.hooks?.onClose?.();
    }
  }
}

interface MenuContextValue {
  readonly closeMenu: () => void;
}

const MenuAnchorContext = createContext<MenuContextValue | null>(null);

const menuSurfaceStyle = (surfaceColor: string, borderColor: string): CSSProperties => ({
  position: 'absolute',
  top: '100%',
  left: 0,
  zIndex: 1000,
  minWidth: 160,
  padding: '4px 0',
  marginTop: 4,
  borderRadius: 4,
  backgroundColor: surfaceColor,
  border: `1px solid ${borderColor}`,
  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
  display: 'flex',
  flexDirection: 'column',
});

/** Props for {@link MenuAnchor}. */
export interface MenuAnchorProps {
  readonly controller?: MenuController;
  readonly builder?: (context: undefined, controller: MenuController, child?: ReactNode) => ReactNode;
  readonly child?: ReactNode;
  readonly children?: ReactNode;
  readonly onOpen?: () => void;
  readonly onClose?: () => void;
  readonly style?: unknown;
  readonly crossAxisUnconstrained?: boolean;
  readonly useRootOverlay?: boolean;
  readonly animated?: boolean;
}

/** Anchors a Material menu panel to a widget built from `builder` or `child`. */
export function MenuAnchor(props: MenuAnchorProps): ReactElement {
  const internalRef = useRef<MenuController | null>(null);
  if (internalRef.current === null) {
    internalRef.current = new MenuController();
  }
  const controller = props.controller ?? internalRef.current;

  useEffect(() => {
    controller.attach({ onOpen: props.onOpen, onClose: props.onClose });
    return () => controller.detach();
  }, [controller, props.onOpen, props.onClose]);

  const isOpen = useSignal(controller.isOpenSignal);
  const surface = useThemeSurface();
  const anchorContent = props.builder ? props.builder(undefined, controller, props.child) : props.child;

  return createElement(
    'div',
    { style: { position: 'relative', display: 'inline-block' } satisfies CSSProperties },
    anchorContent,
    isOpen
      ? createElement(
          MenuAnchorContext.Provider,
          { value: { closeMenu: () => controller.close() } },
          createElement(
            'div',
            {
              role: 'menu',
              style: menuSurfaceStyle(
                surface.color('surfaceContainer') ?? surface.color('surface'),
                surface.color('outlineVariant'),
              ),
            },
            props.children ?? null,
          ),
        )
      : null,
  );
}

/** Props for {@link MenuItemButton}. */
export interface MenuItemButtonProps {
  readonly onPressed?: (() => void) | null | undefined;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
  readonly closeOnActivate?: boolean;
  readonly autofocus?: boolean;
  readonly child?: ReactNode;
  readonly style?: unknown;
}

/** A menu item button inside a {@link MenuAnchor} or {@link SubmenuButton}. */
export function MenuItemButton(props: MenuItemButtonProps): ReactElement {
  const menu = useContext(MenuAnchorContext);
  const surface = useThemeSurface();
  const disabled = props.onPressed == null;

  return createElement(
    'button',
    {
      type: 'button',
      role: 'menuitem',
      disabled,
      autoFocus: props.autofocus,
      onClick: () => {
        if (disabled) return;
        props.onPressed?.();
        if (props.closeOnActivate !== false) {
          menu?.closeMenu();
        }
      },
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '8px 12px',
        border: 'none',
        background: 'transparent',
        color: surface.color('onSurface'),
        opacity: disabled ? 0.38 : 1,
        cursor: disabled ? 'default' : 'pointer',
        textAlign: 'left',
        font: 'inherit',
      } satisfies CSSProperties,
    },
    props.leadingIcon ?? null,
    createElement('span', { style: { flex: 1 } }, props.child),
    props.trailingIcon ?? null,
  );
}

/** Props for {@link SubmenuButton}. */
export interface SubmenuButtonProps {
  readonly children?: ReactNode;
  readonly child: ReactNode;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
  readonly submenuIcon?: ReactNode;
  readonly controller?: MenuController;
  readonly onOpen?: () => void;
  readonly onClose?: () => void;
  readonly style?: unknown;
  readonly menuStyle?: unknown;
}

/** A button inside a {@link MenuAnchor} that toggles a nested submenu. */
export function SubmenuButton(props: SubmenuButtonProps): ReactElement {
  const internalRef = useRef<MenuController | null>(null);
  if (internalRef.current === null) {
    internalRef.current = new MenuController();
  }
  const controller = props.controller ?? internalRef.current;

  useEffect(() => {
    controller.attach({ onOpen: props.onOpen, onClose: props.onClose });
    return () => controller.detach();
  }, [controller, props.onOpen, props.onClose]);

  const isOpen = useSignal(controller.isOpenSignal);
  const surface = useThemeSurface();

  return createElement(
    'div',
    { style: { position: 'relative' } satisfies CSSProperties },
    createElement(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        'aria-expanded': isOpen,
        onClick: () => {
          if (controller.isOpen) {
            controller.close();
          } else {
            controller.open();
          }
        },
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          padding: '8px 12px',
          border: 'none',
          background: 'transparent',
          color: surface.color('onSurface'),
          cursor: 'pointer',
          textAlign: 'left',
          font: 'inherit',
        } satisfies CSSProperties,
      },
      props.leadingIcon ?? null,
      createElement('span', { style: { flex: 1 } }, props.child),
      props.trailingIcon ??
        props.submenuIcon ??
        createElement(
          'svg',
          { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' },
          createElement('path', { d: 'M10 17l5-5-5-5v10z' }),
        ),
    ),
    isOpen
      ? createElement(
          'div',
          {
            role: 'menu',
            style: {
              ...menuSurfaceStyle(
                surface.color('surfaceContainer') ?? surface.color('surface'),
                surface.color('outlineVariant'),
              ),
              top: 0,
              left: '100%',
              marginTop: 0,
              marginLeft: 4,
            } satisfies CSSProperties,
          },
          props.children ?? null,
        )
      : null,
  );
}

interface PopupMenuContextValue<T = unknown> {
  readonly initialValue?: T;
  readonly select: (value: T) => void;
  readonly closeOnly: () => void;
}

const PopupMenuContext = createContext<PopupMenuContextValue<unknown> | null>(null);

/** Props for {@link PopupMenuButton}. */
export interface PopupMenuButtonProps<T = unknown> {
  readonly itemBuilder: (context: undefined) => readonly ReactNode[];
  readonly initialValue?: T;
  readonly onOpened?: () => void;
  readonly onSelected?: (value: T) => void;
  readonly onCanceled?: () => void;
  readonly tooltip?: string;
  readonly enabled?: boolean;
  readonly icon?: ReactNode;
  readonly child?: ReactNode;
  readonly padding?: unknown;
  readonly shape?: unknown;
  readonly elevation?: number;
  readonly color?: unknown;
  readonly iconColor?: unknown;
}

/** A Material button that displays a popup menu when pressed. */
export function PopupMenuButton<T = unknown>(props: PopupMenuButtonProps<T>): ReactElement {
  const [open, setOpen] = useState(false);
  const surface = useThemeSurface();
  const enabled = props.enabled !== false;

  const toggle = (): void => {
    if (!enabled) return;
    if (open) {
      setOpen(false);
      props.onCanceled?.();
    } else {
      setOpen(true);
      props.onOpened?.();
    }
  };

  return createElement(
    'div',
    { style: { position: 'relative', display: 'inline-block' } satisfies CSSProperties },
    createElement(
      'button',
      {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        disabled: !enabled,
        title: props.tooltip,
        onClick: toggle,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 8,
          border: 'none',
          borderRadius: 9999,
          background: 'transparent',
          color: surface.color('onSurface'),
          opacity: enabled ? 1 : 0.38,
          cursor: enabled ? 'pointer' : 'default',
          font: 'inherit',
        } satisfies CSSProperties,
      },
      props.icon ?? props.child ?? createElement('span', { 'aria-hidden': 'true' }, '⋮'),
    ),
    open
      ? createElement(
          PopupMenuContext.Provider,
          {
            value: {
              initialValue: props.initialValue,
              select: (value: unknown) => {
                setOpen(false);
                props.onSelected?.(value as T);
              },
              closeOnly: () => setOpen(false),
            },
          },
          createElement(
            'div',
            {
              role: 'menu',
              style: menuSurfaceStyle(
                surface.color('surfaceContainer') ?? surface.color('surface'),
                surface.color('outlineVariant'),
              ),
            },
            ...(props.itemBuilder(undefined) ?? []),
          ),
        )
      : null,
  );
}

/** Props for {@link PopupMenuItem}. */
export interface PopupMenuItemProps<T = unknown> {
  readonly value?: T;
  readonly onTap?: () => void;
  readonly enabled?: boolean;
  readonly height?: number;
  readonly child: ReactNode;
}

/** A selectable item inside a {@link PopupMenuButton}. */
export function PopupMenuItem<T = unknown>(props: PopupMenuItemProps<T>): ReactElement {
  const popup = useContext(PopupMenuContext);
  const surface = useThemeSurface();
  const enabled = props.enabled !== false;
  const isSelected = popup !== null && props.value !== undefined && Object.is(popup.initialValue, props.value);

  return createElement(
    'button',
    {
      type: 'button',
      role: 'menuitem',
      disabled: !enabled,
      'aria-current': isSelected ? 'true' : undefined,
      onClick: () => {
        if (!enabled) return;
        props.onTap?.();
        if (props.value !== undefined) {
          popup?.select(props.value);
        } else {
          popup?.closeOnly();
        }
      },
      style: {
        display: 'flex',
        alignItems: 'center',
        width: '100%',
        minHeight: props.height ?? 48,
        padding: '0 12px',
        border: 'none',
        background: 'transparent',
        color: surface.color('onSurface'),
        opacity: enabled ? 1 : 0.38,
        cursor: enabled ? 'pointer' : 'default',
        textAlign: 'left',
        font: 'inherit',
      } satisfies CSSProperties,
    },
    props.child,
  );
}

/** Props for {@link PopupMenuDivider}. */
export interface PopupMenuDividerProps {
  readonly height?: number;
}

/** A horizontal divider inside a {@link PopupMenuButton}. */
export function PopupMenuDivider(props: PopupMenuDividerProps): ReactElement {
  const surface = useThemeSurface();
  const height = props.height ?? 16;
  return createElement('hr', {
    role: 'separator',
    style: {
      margin: `${Math.max(0, (height - 1) / 2)}px 0`,
      border: 'none',
      borderTop: `1px solid ${surface.color('outlineVariant')}`,
    } satisfies CSSProperties,
  });
}

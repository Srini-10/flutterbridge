// Checkbox, Switch, Radio, Slider — the controlled selection controls.
//
// ## Why these are one file and one shape
//
// Every one of them is the same thing: a value in, a callback out, and no state of its own. The analyzer
// confirms it — `Checkbox(value: _accepted, onChanged: (v) { setState(() => _accepted = v); })` extracts as
// `value: bind.Signal` and `onChanged: logic.Lambda`, and so do `Switch` and `Slider`. That is React's
// controlled-input pattern arriving unprompted from Dart, so the components below simply *are* controlled
// inputs and hold no `useState` between them.
//
// The consequence worth stating: a control whose `onChanged` is null is **disabled** in Flutter, and is
// disabled here. That is not a styling choice, it is the widget's contract — `Checkbox(onChanged: null)` is
// how Flutter spells a disabled checkbox — and getting it wrong would render an interactive control that
// silently does nothing.
//
// ## The paint
//
// Native `<input>` elements, styled with `accent-color`. Two reasons rather than one: a native control is
// keyboard-accessible, announces itself correctly to a screen reader and behaves like the platform's own
// without any of it being reimplemented; and `accent-color` is the one CSS property that recolours a native
// control's *checked* state, which is the only colour M3 actually specifies for these. Redrawing them as
// divs would mean rebuilding focus rings, keyboard handling and ARIA from scratch to look the same.
//
// Every colour is a token and every dimension comes from `generated/material_metadata.ts` — the catalog's
// transcription of Flutter's own defaults classes.

import { Children, createContext, createElement, useContext, type CSSProperties, type ReactElement, type ReactNode } from 'react';

import { componentDefault } from '../generated/material_metadata.js';
import { useThemeSurface } from '../react/theme.js';
import { ListTile } from './material_components.js';

const num = (component: string, field: string): number => Number(componentDefault(component, field));
const role = (component: string, field: string): string => String(componentDefault(component, field));

/** Props for {@link Checkbox}. Flutter's `Checkbox`. */
export interface CheckboxProps {
  /** Whether it is ticked. `null` is Flutter's tristate "neither", rendered indeterminate. */
  readonly value?: boolean | null;
  /** Called with the new value. **`undefined` disables the control**, as `null` does in Flutter. */
  readonly onChanged?: (value: boolean) => void;
}

/**
 * Flutter's `Checkbox` — a tickable box.
 *
 * `value: null` renders the **indeterminate** state, which is what Flutter's tristate checkbox shows for it —
 * a dash rather than a tick, and distinct from unticked. A checkbox that rendered it as unticked would be
 * showing a value the author did not set.
 *
 * @param props - see {@link CheckboxProps}.
 * @returns the checkbox.
 * @throws RuntimeError - `BRG4006` if the theme lacks the roles it paints.
 */
export function Checkbox(props: CheckboxProps): ReactElement {
  const theme = useThemeSurface();
  const disabled = props.onChanged === undefined;
  const style: CSSProperties = {
    width: num('Checkbox', 'size'),
    height: num('Checkbox', 'size'),
    accentColor: theme.color(role('Checkbox', 'fillColorRole')),
    margin: 0,
    flexShrink: 0,
  };
  return createElement('input', {
    type: 'checkbox',
    checked: props.value === true,
    // The DOM's own tristate: `indeterminate` is not an attribute, so React sets it through the property —
    // which is why it is written here rather than alongside `checked`.
    ref: (element: { indeterminate: boolean } | null): void => {
      if (element !== null) element.indeterminate = props.value === null || props.value === undefined;
    },
    disabled,
    style,
    onChange: (event: { target: { checked: boolean } }): void => props.onChanged?.(event.target.checked),
  });
}

/** Where the checkbox sits on a {@link CheckboxListTile}. Flutter's `ListTileControlAffinity`. */
export type ListTileControlAffinity = 'leading' | 'trailing' | 'platform';

/** Props for {@link CheckboxListTile}. Flutter's `CheckboxListTile`. */
export interface CheckboxListTileProps {
  /** Whether the box is ticked. `null` renders indeterminate when {@link tristate} is `true`. */
  readonly value?: boolean | null;
  /** Called with the next value (`false → true → (tristate ? null : false)`). **`null`/`undefined` disables**. */
  readonly onChanged?: ((value: boolean | null) => void) | null | undefined;
  /** Whether clicking cycles through three states (`false → true → null → false`). */
  readonly tristate?: boolean;
  /** The primary line. Flutter's `title` slot. */
  readonly title?: ReactNode;
  /** The secondary line. Flutter's `subtitle` slot. */
  readonly subtitle?: ReactNode;
  /** A widget placed opposite the checkbox. Flutter's `secondary` slot. */
  readonly secondary?: ReactNode;
  /** Whether the tile is laid out for three lines. */
  readonly isThreeLine?: boolean;
  /** Explicit override for whether the tile is interactive. Defaults to `onChanged != null`. */
  readonly enabled?: boolean | null | undefined;
  /** Whether the tile itself is styled as selected. */
  readonly selected?: boolean;
  /** Where to place the checkbox relative to {@link secondary}. Defaults to `'platform'` (trailing). */
  readonly controlAffinity?: ListTileControlAffinity;
}

/**
 * Flutter's `CheckboxListTile` — a {@link ListTile} paired with a {@link Checkbox} where tapping anywhere on
 * the tile cycles the value identically to tapping the checkbox (`checkbox_list_tile.dart:527-633`).
 *
 * @param props - see {@link CheckboxListTileProps}.
 * @returns the tile.
 */
export function CheckboxListTile(props: CheckboxListTileProps): ReactElement {
  const hasCallback = props.onChanged !== undefined && props.onChanged !== null;
  const interactive = (props.enabled ?? hasCallback) && hasCallback;
  const tristate = props.tristate === true;

  const handleToggle = (): void => {
    if (!interactive) return;
    const next = props.value === false ? true : props.value === true ? (tristate ? null : false) : false;
    props.onChanged?.(next);
  };

  // Stop click bubbling from the inner checkbox so clicking the box itself toggles once rather than twice.
  const control = createElement(
    'span',
    { onClick: (event: { stopPropagation(): void }): void => event.stopPropagation() },
    createElement(Checkbox, {
      ...(props.value === undefined ? {} : { value: props.value }),
      ...(interactive ? { onChanged: () => handleToggle() } : {}),
    }),
  );

  const affinity = props.controlAffinity ?? 'platform';
  const leading = affinity === 'leading' ? control : props.secondary;
  const trailing = affinity === 'leading' ? props.secondary : control;

  return createElement(
    'div',
    {
      onClick: interactive ? handleToggle : undefined,
      style: { cursor: interactive ? 'pointer' : 'default' },
    },
    createElement(ListTile, {
      leading,
      title: props.title,
      subtitle: props.subtitle,
      trailing,
      ...(props.isThreeLine === undefined ? {} : { isThreeLine: props.isThreeLine }),
    }),
  );
}

/** Props for {@link Switch}. Flutter's `Switch`. */
export interface SwitchProps {
  /** Whether it is on. */
  readonly value?: boolean;
  /** Called with the new value. **`undefined` disables the control**, as `null` does in Flutter. */
  readonly onChanged?: (value: boolean) => void;
}

/**
 * Flutter's `Switch` — a two-state toggle.
 *
 * A checkbox with the switch role, not a redrawn track and thumb. Flutter's M3 switch is painted by a custom
 * painter with no size constants to transcribe (the catalog says so at its entry), so the *geometry* here is
 * this kit's own and only the colours are Material's. Reproducing the exact track and thumb would mean
 * inventing dimensions and losing the native control's keyboard and screen-reader behaviour to do it.
 *
 * @param props - see {@link SwitchProps}.
 * @returns the switch.
 */
export function Switch(props: SwitchProps): ReactElement {
  const theme = useThemeSurface();
  const disabled = props.onChanged === undefined;
  const style: CSSProperties = {
    accentColor: theme.color(role('Switch', 'selectedTrackColorRole')),
    margin: 0,
    flexShrink: 0,
  };
  return createElement('input', {
    type: 'checkbox',
    role: 'switch',
    checked: props.value === true,
    disabled,
    style,
    onChange: (event: { target: { checked: boolean } }): void => props.onChanged?.(event.target.checked),
  });
}

interface RadioGroupContextValue {
  readonly groupValue: unknown;
  readonly onChanged?: ((value: unknown) => void) | null | undefined;
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

/** Props for {@link RadioGroup}. Flutter's `RadioGroup<T>`. */
export interface RadioGroupProps<T = unknown> {
  /** Currently selected value shared with descendant `Radio` and `RadioListTile` widgets. */
  readonly groupValue?: T | null;
  /** Called with the selected value when a descendant radio is chosen. */
  readonly onChanged?: ((value: T | null) => void) | null | undefined;
  /** The subtree containing radios in this group. */
  readonly child?: ReactNode;
  /** Positional children fallback. */
  readonly children?: ReactNode;
}

/**
 * Flutter's `RadioGroup<T>` — provides `groupValue` and `onChanged` to descendant {@link Radio}
 * and {@link RadioListTile} widgets.
 *
 * @param props - see {@link RadioGroupProps}.
 * @returns the group provider wrapping `child`.
 */
export function RadioGroup<T = unknown>(props: RadioGroupProps<T>): ReactElement {
  return createElement(
    RadioGroupContext.Provider,
    {
      value: {
        groupValue: props.groupValue,
        onChanged: props.onChanged as ((value: unknown) => void) | null | undefined,
      },
    },
    props.child ?? props.children,
  );
}

/** Props for {@link Radio}. Flutter's `Radio<T>`. */
export interface RadioProps<T> {
  /** This button's value. */
  readonly value: T;
  /** The group's current value. Falls back to the enclosing {@link RadioGroup} when omitted. */
  readonly groupValue?: T | null;
  /** Called with this button's value when it is chosen. **`undefined` disables it** when no group callback is in scope. */
  readonly onChanged?: ((value: T | null) => void) | null | undefined;
  /** Whether the radio can be interacted with. Defaults to `true`. */
  readonly enabled?: boolean;
}

/**
 * Flutter's `Radio` — one option in a group.
 *
 * Selection is `value === groupValue`, falling back to an enclosing {@link RadioGroup} when omitted.
 *
 * @param props - see {@link RadioProps}.
 * @returns the radio button.
 */
export function Radio<T>(props: RadioProps<T>): ReactElement {
  const theme = useThemeSurface();
  const group = useContext(RadioGroupContext);
  const groupValue = props.groupValue !== undefined ? props.groupValue : group?.groupValue;
  const onChanged = props.onChanged !== undefined ? props.onChanged : (group?.onChanged as ((value: T) => void) | null | undefined);
  const disabled = props.enabled === false || onChanged === undefined || onChanged === null;
  const style: CSSProperties = {
    width: num('Checkbox', 'size'),
    height: num('Checkbox', 'size'),
    accentColor: theme.color(role('Checkbox', 'fillColorRole')),
    margin: 0,
    flexShrink: 0,
  };
  return createElement('input', {
    type: 'radio',
    checked: props.value === groupValue,
    disabled,
    style,
    onChange: (): void => onChanged?.(props.value),
  });
}

/** Props for {@link RadioListTile}. Flutter's `RadioListTile<T>`. */
export interface RadioListTileProps<T> {
  /** This option's value. */
  readonly value: T;
  /** The group's current value. Falls back to the enclosing {@link RadioGroup} when omitted. */
  readonly groupValue?: T | null;
  /** Called with this option's value when chosen. */
  readonly onChanged?: ((value: T | null) => void) | null | undefined;
  /** Primary label widget. Flutter's `title` slot. */
  readonly title?: ReactNode;
  /** Secondary label widget. Flutter's `subtitle` slot. */
  readonly subtitle?: ReactNode;
  /** Widget on the opposite side from the radio button. Flutter's `secondary` slot. */
  readonly secondary?: ReactNode;
  /** Which side holds the radio button. Defaults to `'leading'`, matching Flutter's `RadioListTile`. */
  readonly controlAffinity?: ListTileControlAffinity;
  /** Whether the tile is interactive. Defaults to `true`. */
  readonly enabled?: boolean;
  /** Whether the tile reserves three-line height. */
  readonly isThreeLine?: boolean;
}

/**
 * Flutter's `RadioListTile` — a {@link ListTile} with a {@link Radio} control, tapping either row or radio selects it.
 *
 * @param props - see {@link RadioListTileProps}.
 * @returns the tile.
 */
export function RadioListTile<T>(props: RadioListTileProps<T>): ReactElement {
  const group = useContext(RadioGroupContext);
  const groupValue = props.groupValue !== undefined ? props.groupValue : group?.groupValue;
  const onChanged = props.onChanged !== undefined ? props.onChanged : (group?.onChanged as ((value: T) => void) | null | undefined);
  const hasCallback = onChanged !== undefined && onChanged !== null;
  const interactive = props.enabled !== false && hasCallback;

  const handleSelect = (): void => {
    if (!interactive) return;
    onChanged?.(props.value);
  };

  const control = createElement(
    'span',
    { onClick: (event: { stopPropagation(): void }): void => event.stopPropagation() },
    createElement(Radio, {
      value: props.value,
      ...(groupValue === undefined ? {} : { groupValue: groupValue as T }),
      ...(interactive ? { onChanged: () => handleSelect() } : { enabled: false }),
    }),
  );

  const affinity = props.controlAffinity ?? 'leading';
  const leading = affinity === 'trailing' ? props.secondary : control;
  const trailing = affinity === 'trailing' ? control : props.secondary;

  return createElement(
    'div',
    {
      onClick: interactive ? handleSelect : undefined,
      style: { cursor: interactive ? 'pointer' : 'default' },
    },
    createElement(ListTile, {
      leading,
      title: props.title,
      subtitle: props.subtitle,
      trailing,
      ...(props.isThreeLine === undefined ? {} : { isThreeLine: props.isThreeLine }),
    }),
  );
}

/** Props for {@link Slider}. Flutter's `Slider`. */
export interface SliderProps {
  /** The current value, between `min` and `max`. */
  readonly value?: number;
  /** The lowest value. Defaults to `0`, as in Flutter. */
  readonly min?: number;
  /** The highest value. Defaults to `1`, as in Flutter. */
  readonly max?: number;
  /** How many discrete steps the track has. Omitted, the slider is continuous. */
  readonly divisions?: number;
  /** Called with the new value. **`undefined` disables the control**, as `null` does in Flutter. */
  readonly onChanged?: (value: number) => void;
}

/**
 * Flutter's `Slider` — a value chosen along a track.
 *
 * `divisions` becomes the step: Flutter divides the range into that many intervals, so the step is
 * `(max - min) / divisions` — not `1`, and not `divisions`. A continuous slider gets `'any'`, which is the
 * DOM's way of saying the same thing.
 *
 * @param props - see {@link SliderProps}.
 * @returns the slider.
 */
export function Slider(props: SliderProps): ReactElement {
  const theme = useThemeSurface();
  const min = props.min ?? 0;
  const max = props.max ?? 1;
  const disabled = props.onChanged === undefined;
  const style: CSSProperties = {
    accentColor: theme.color(role('Slider', 'activeTrackColorRole')),
    height: num('Slider', 'thumbSize'),
    width: '100%',
    margin: 0,
  };
  return createElement('input', {
    type: 'range',
    value: props.value ?? min,
    min,
    max,
    step: props.divisions === undefined ? 'any' : (max - min) / props.divisions,
    disabled,
    style,
    onChange: (event: { target: { value: string } }): void =>
      props.onChanged?.(Number(event.target.value)),
  });
}

/** Props for {@link ToggleButtons}. */
export interface ToggleButtonsProps {
  /** Whether each button at the matching index is selected. */
  readonly isSelected: readonly boolean[];
  /** Called with the pressed button's index. `undefined`/`null` disables all buttons. */
  readonly onPressed?: ((index: number) => void) | null | undefined;
  /** The button children. */
  readonly children?: ReactNode;
}

/** Flutter's `ToggleButtons` — a row of toggleable buttons styled with catalog M3 roles. */
export function ToggleButtons(props: ToggleButtonsProps): ReactElement {
  const theme = useThemeSurface();
  const radius = num('ToggleButtons', 'borderRadius');
  const borderWidth = num('ToggleButtons', 'borderWidth');
  const minHeight = num('ToggleButtons', 'minHeight');
  const outline = theme.color(role('ToggleButtons', 'outlineColorRole'));
  const fg = theme.color(role('ToggleButtons', 'colorRole'));
  const selectedBg = theme.color(role('ToggleButtons', 'selectedContainerColorRole'));
  const selectedFg = theme.color(role('ToggleButtons', 'selectedColorRole'));
  const disabled = props.onPressed === undefined || props.onPressed === null;
  const items = Children.toArray(props.children);

  return createElement(
    'div',
    {
      role: 'group',
      style: {
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        borderRadius: radius,
        border: `${borderWidth}px solid ${outline}`,
        overflow: 'hidden',
      } satisfies CSSProperties,
    },
    items.map((child, index) => {
      const selected = props.isSelected[index] === true;
      return createElement(
        'button',
        {
          key: index,
          type: 'button',
          disabled,
          'aria-pressed': selected,
          onClick: disabled ? undefined : (): void => props.onPressed?.(index),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight,
            padding: '0 12px',
            border: 'none',
            borderLeft: index === 0 ? 'none' : `${borderWidth}px solid ${outline}`,
            backgroundColor: selected ? selectedBg : 'transparent',
            color: selected ? selectedFg : fg,
            cursor: disabled ? 'default' : 'pointer',
          } satisfies CSSProperties,
        },
        child,
      );
    }),
  );
}

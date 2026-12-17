// Flutter's `Clipboard` & `ClipboardData` (`package:flutter/src/services/clipboard.dart`).

/** Options for constructing {@link ClipboardData}. */
export interface ClipboardDataOptions {
  /** Plain text stored in the clipboard entry. */
  readonly text: string | null;
}

/**
 * Flutter's `ClipboardData` — plain text payload passed to {@link Clipboard.setData}.
 */
export class ClipboardData implements ClipboardDataOptions {
  /** Plain text stored in the clipboard entry. */
  public readonly text: string | null;

  public constructor(options: ClipboardDataOptions) {
    this.text = options.text;
  }
}

interface NavigatorClipboardLike {
  readonly navigator?: {
    readonly clipboard?: {
      writeText?(text: string): Promise<void>;
    };
  };
}

/**
 * Flutter's `Clipboard` utility — writes plain text to the browser clipboard when available.
 */
export const Clipboard = {
  async setData(data: ClipboardDataOptions): Promise<void> {
    if (data.text === null) return;
    await (globalThis as NavigatorClipboardLike).navigator?.clipboard?.writeText?.(data.text);
  },
} as const;

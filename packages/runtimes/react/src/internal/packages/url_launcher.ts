// `package:url_launcher` adapter backed by `window.open` (Task 5).

const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

export async function canLaunchUrl(url: unknown): Promise<boolean> {
  try {
    const parsed = new URL(String(url));
    return ALLOWED_SCHEMES.has(parsed.protocol);
  } catch {
    return false;
  }
}

export async function launchUrl(url: unknown): Promise<boolean> {
  const str = String(url);
  if (!(await canLaunchUrl(str))) return false;
  const win = (globalThis as { window?: { open?: (u: string, t: string, f: string) => unknown } }).window;
  if (win?.open !== undefined) {
    win.open(str, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

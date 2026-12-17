// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canLaunchUrl,
  ChangeNotifier,
  ChangeNotifierProvider,
  Consumer,
  DateFormat,
  HttpClient,
  httpGet,
  launchUrl,
  NumberFormat,
  SharedPreferences,
} from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  vi.restoreAllMocks();
});

class CounterNotifier extends ChangeNotifier {
  public count = 0;
  public inc(): void {
    this.count += 1;
    this.notifyListeners();
  }
}

describe('Task 5 package adapters runtime', () => {
  it('httpGet and HttpClient return HttpResponse backed by fetch', async () => {
    const mockFetch = vi.fn().mockImplementation(
      async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', mockFetch);

    const res = await httpGet('https://example.com/api');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('{"ok":true}');

    const client = new HttpClient();
    const res2 = await client.post('https://example.com/api', { body: { a: '1' } });
    expect(res2.statusCode).toBe(200);
    client.close();
  });

  it('SharedPreferences persists strings, ints, bools, and string lists', async () => {
    const prefs = await SharedPreferences.getInstance();
    await prefs.clear();
    await prefs.setString('token', 'abc');
    await prefs.setInt('count', 42);
    await prefs.setBool('dark', true);
    await prefs.setStringList('tags', ['a', 'b']);

    expect(prefs.getString('token')).toBe('abc');
    expect(prefs.getInt('count')).toBe(42);
    expect(prefs.getBool('dark')).toBe(true);
    expect(prefs.getStringList('tags')).toEqual(['a', 'b']);
    expect(prefs.containsKey('token')).toBe(true);
  });

  it('canLaunchUrl and launchUrl validate scheme and call window.open', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    expect(await canLaunchUrl('https://flutter.dev')).toBe(true);
    expect(await canLaunchUrl('javascript:alert(1)')).toBe(false);
    expect(await launchUrl('https://flutter.dev')).toBe(true);
    expect(openSpy).toHaveBeenCalledWith('https://flutter.dev', '_blank', 'noopener,noreferrer');
  });

  it('DateFormat and NumberFormat format dates and numbers', () => {
    const d = new Date(Date.UTC(2026, 0, 15));
    expect(DateFormat.yMd('en-US').format(d)).toContain('2026');
    expect(NumberFormat.currency({ locale: 'en-US', symbol: '$' }).format(12.5)).toContain('12.50');
  });

  it('ChangeNotifierProvider and Consumer re-render on notifyListeners()', () => {
    const notifier = new CounterNotifier();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        createElement(ChangeNotifierProvider, {
          create: () => notifier,
          child: createElement(Consumer<CounterNotifier>, {
            builder: (_ctx, val) => createElement('span', null, String(val.count)),
          }),
        }),
      ),
    );
    mounted.push({ root, container });

    expect(container.textContent).toBe('0');
    act(() => notifier.inc());
    expect(container.textContent).toBe('1');
  });
});

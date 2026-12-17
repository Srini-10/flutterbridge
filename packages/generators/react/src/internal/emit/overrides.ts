import type { OverrideEntry } from '@flutterbridge/plugin-sdk';
import type { NodeId } from '@flutterbridge/uir';

type Node = Record<string, unknown>;

/** Converts `src/overrides/foo.tsx` to `@/overrides/foo` (matching `tsconfig.json`'s `@/*` path alias). */
export function importSpecifierFor(entry: OverrideEntry): string {
  const withoutSrc = entry.path.startsWith('src/') ? entry.path.slice(4) : entry.path;
  return `@/${withoutSrc.replace(/\.(tsx|ts)$/, '')}`;
}

/** Fast lookup index over user-authored {@link OverrideEntry} items. */
export class OverrideTable {
  private readonly byAnchor = new Map<string, OverrideEntry>();
  private readonly bySymbol = new Map<string, OverrideEntry | null>();

  public constructor(public readonly entries: readonly OverrideEntry[]) {
    for (const entry of entries) {
      this.byAnchor.set(entry.anchor, entry);
      const hash = entry.anchor.lastIndexOf('#');
      const symbol = hash >= 0 ? entry.anchor.slice(hash + 1) : entry.anchor;
      // Only allow bare-symbol fallback when unambiguous across all override files.
      if (!this.bySymbol.has(symbol)) {
        this.bySymbol.set(symbol, entry);
      } else {
        this.bySymbol.set(symbol, null);
      }
    }
  }

  public get isEmpty(): boolean {
    return this.entries.length === 0;
  }

  public forAnchor(anchor: string | undefined): OverrideEntry | undefined {
    if (anchor === undefined || anchor === '') return undefined;
    return this.byAnchor.get(anchor);
  }

  public forSymbol(symbol: string | undefined): OverrideEntry | undefined {
    if (symbol === undefined || symbol === '') return undefined;
    const hit = this.bySymbol.get(symbol);
    return hit === null ? undefined : hit;
  }

  public forComponent(component: Node): OverrideEntry | undefined {
    if (this.isEmpty) return undefined;
    const anchor = component['anchor'];
    if (typeof anchor === 'string') {
      const exact = this.forAnchor(anchor);
      if (exact !== undefined) return exact;
    }
    const name = component['name'];
    return typeof name === 'string' ? this.forSymbol(name) : undefined;
  }

  public forElement(
    element: Node,
    lookup?: (id: NodeId) => Node | undefined,
  ): OverrideEntry | undefined {
    if (this.isEmpty) return undefined;
    const ref = element['component'] as Node | undefined;
    if (ref === undefined) return undefined;
    const target = ref['target'];
    if (typeof target === 'string' && lookup !== undefined) {
      const targetNode = lookup(target as NodeId);
      if (targetNode !== undefined) {
        const hit = this.forComponent(targetNode);
        if (hit !== undefined) return hit;
      }
    }
    const library = ref['library'];
    const name = ref['name'];
    if (typeof library === 'string' && typeof name === 'string') {
      const exact = this.forAnchor(`${library}#${name}`);
      if (exact !== undefined) return exact;
    }
    return typeof name === 'string' ? this.forSymbol(name) : undefined;
  }

  public forDeclaration(decl: Node): OverrideEntry | undefined {
    if (this.isEmpty) return undefined;
    const anchor = decl['anchor'];
    if (typeof anchor === 'string') {
      const exact = this.forAnchor(anchor);
      if (exact !== undefined) return exact;
    }
    const library = decl['library'];
    const name = decl['name'];
    if (typeof library === 'string' && typeof name === 'string') {
      const exact = this.forAnchor(`${library}#${name}`);
      if (exact !== undefined) return exact;
    }
    return typeof name === 'string' ? this.forSymbol(name) : undefined;
  }

  public forRef(node: Node, lookup?: (id: NodeId) => Node | undefined): OverrideEntry | undefined {
    if (this.isEmpty) return undefined;
    const target = node['target'];
    if (typeof target === 'string' && lookup !== undefined) {
      const decl = lookup(target as NodeId);
      if (decl !== undefined) {
        const hit = this.forDeclaration(decl);
        if (hit !== undefined) return hit;
      }
    }
    const library = node['library'];
    const name = node['name'];
    if (typeof library === 'string' && typeof name === 'string') {
      const exact = this.forAnchor(`${library}#${name}`);
      if (exact !== undefined) return exact;
    }
    return typeof name === 'string' ? this.forSymbol(name) : undefined;
  }

  /**
   * Matches an opaque call or identifier (`foo(...)` or `foo`) against a declared override symbol.
   * Returns the override and raw argument slice (for calls) or `null` (for bare identifiers).
   */
  public forOpaqueSource(source: string): { readonly entry: OverrideEntry; readonly argsText: string | null } | undefined {
    if (this.isEmpty) return undefined;
    const trimmed = source.trim();
    const bareMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(trimmed);
    if (bareMatch !== null) {
      const entry = this.forSymbol(bareMatch[1]);
      return entry === undefined ? undefined : { entry, argsText: null };
    }
    const callMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\(([\s\S]*)\)$/.exec(trimmed);
    if (callMatch !== null) {
      const entry = this.forSymbol(callMatch[1]);
      return entry === undefined ? undefined : { entry, argsText: callMatch[2] ?? '' };
    }
    return undefined;
  }
}

export function createOverrideTable(entries: readonly OverrideEntry[] | undefined): OverrideTable {
  return new OverrideTable(entries ?? []);
}

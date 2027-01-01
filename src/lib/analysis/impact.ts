/**
 * "What breaks if I change this?": walks dependencies backwards. Pure, so the browser can run it.
 * For a whole file it follows imports. For one function or class it follows only code that uses that name.
 */
import type { FileInfo, Route, EntryPoint, GraphEdge, Evidence, ImportBinding, SymbolRef } from '../types';

export interface Dependent {
  path: string;
  /** 1 uses a changed file itself; 2+ reaches it through other code. */
  depth: number;
  /** The file one step closer to the change. */
  via: string;
  /** Proof line: the first use, or the import when no use was seen. */
  line: number;
  lines: number[];
  names: string[];
  /** The functions or classes in this file that contain the uses. */
  inside: string[];
  /** 'static' when a use of the name was found; 'inferred' when it could not be confirmed. */
  evidence: Evidence;
  kind: 'use' | 'import' | 'http';
}

export interface Impact {
  targets: string[];
  symbol?: string;
  dependents: Dependent[];
  tests: Dependent[];
  routes: Route[];
  entryPoints: EntryPoint[];
  /** Other functions in the same file that use the chosen one. */
  local: { name: string; path: string; line: number }[];
}

type F = Pick<FileInfo, 'imports' | 'importedBy' | 'isTest'> & Partial<Pick<FileInfo, 'symbols' | 'selfUses'>>;
interface Input {
  files: Record<string, F>;
  routes: Route[];
  entryPoints: EntryPoint[];
  graph: { detail: { edges: GraphEdge[] } };
}
export type Target = string | { path: string; symbol?: string };

const moduleName = (path: string) => {
  const parts = path.split('/');
  const base = parts.pop()!.replace(/\.\w+$/, '');
  return /^(index|__init__|mod)$/.test(base) ? parts.pop() ?? base : base;
};
const top = (f: F): SymbolRef[] => (f.symbols ?? []).filter((s) => s.kind !== 'method');
/** The top-level function or class containing a line, or null for module-level code. */
const enclosing = (f: F, line: number): string | null => top(f).filter((s) => s.line <= line && line <= s.endLine && (s.kind !== 'const' || s.endLine > s.line)).sort((a, b) => b.line - a.line)[0]?.name ?? null;

/** Does this import binding give access to `symbol` from `file`, and where is it used? */
function usage(b: ImportBinding, path: string, file: F, symbol: string): { lines: number[]; sure: boolean; reexport?: boolean } | null {
  const isModule = b.imported === '*' || (b.imported === moduleName(path) && !top(file).some((s) => s.name === b.imported));
  if (b.imported === symbol && !isModule) return b.uses?.length ? { lines: b.uses, sure: true } : { lines: [], sure: false, reexport: true };
  if (b.members?.[symbol]) return { lines: b.members[symbol], sure: true };
  // The whole module is passed around (or wildcard / default import): the name may be used, but we did not see it.
  if ((isModule || b.imported === 'default') && !b.members) return { lines: b.uses ?? [], sure: false };
  return null;
}

export function impactOf(a: Input, targets: Target[]): Impact {
  const start = targets.map((t) => (typeof t === 'string' ? { path: t, symbol: null as string | null } : { path: t.path, symbol: t.symbol ?? null })).filter((t) => a.files[t.path]);
  const startPaths = new Set(start.map((t) => t.path));
  // HTTP callers are matched by URL, so they are kept apart from imports as "inferred".
  const callers = new Map<string, { from: string; line: number }[]>();
  for (const e of a.graph.detail.edges) {
    if (e.kind !== 'http') continue;
    const to = e.target.slice('file:'.length);
    for (const r of e.refs) (callers.get(to) ?? callers.set(to, []).get(to)!).push({ from: r.path, line: r.line ?? 1 });
  }

  const found = new Map<string, Dependent>();
  /** path -> affected symbol names; null means the whole file. */
  const reached = new Map<string, Set<string | null>>();
  const local: Impact['local'] = [];
  let frontier: { path: string; symbol: string | null; depth: number }[] = [];
  const reach = (path: string, symbol: string | null, depth: number, into: typeof frontier) => {
    const set = reached.get(path) ?? reached.set(path, new Set()).get(path)!;
    if (set.has(symbol) || set.has(null)) return;
    set.add(symbol); into.push({ path, symbol, depth });
  };
  for (const t of start) reach(t.path, t.symbol, 0, frontier);

  const record = (d: Dependent) => {
    if (startPaths.has(d.path)) return;
    const old = found.get(d.path);
    if (!old) { found.set(d.path, d); return; }
    old.lines = [...new Set([...old.lines, ...d.lines])].sort((x, y) => x - y).slice(0, 20);
    old.names = [...new Set([...old.names, ...d.names])].slice(0, 8);
    old.inside = [...new Set([...old.inside, ...d.inside])].slice(0, 6);
    if (d.evidence === 'static' && old.evidence !== 'static') { old.evidence = 'static'; old.kind = d.kind; old.line = d.line; }
  };

  while (frontier.length) {
    const next: typeof frontier = [];
    for (const item of [...frontier].sort((x, y) => x.path.localeCompare(y.path))) {
      const file = a.files[item.path];
      const depth = item.depth + 1;
      if (item.symbol) for (const line of file.selfUses?.[item.symbol] ?? []) {
        const inside = enclosing(file, line);
        if (inside && inside !== item.symbol) {
          if (startPaths.has(item.path) && !local.some((l) => l.name === inside && l.path === item.path)) local.push({ name: inside, path: item.path, line });
          reach(item.path, inside, item.depth, next);
        }
      }
      for (const path of [...file.importedBy].sort()) {
        const importer = a.files[path];
        if (!importer) continue;
        const refs = importer.imports.filter((i) => i.targets.includes(item.path));
        if (!refs.length) continue;
        if (!item.symbol) {
          const names = [...new Set(refs.flatMap((r) => {
            const all = r.names.map((n) => n.imported);
            // One statement can import several files (`from pkg import a, b`): name only what belongs to this one.
            return r.targets.length > 1 && all.includes(moduleName(item.path)) ? [moduleName(item.path)] : all;
          }))].slice(0, 8);
          record({ path, depth, via: item.path, line: refs[0].line, lines: [refs[0].line], names, inside: [], evidence: 'static', kind: 'import' });
          reach(path, null, depth, next);
          continue;
        }
        for (const r of refs) {
          // Imports with no named bindings (C includes, side-effect imports) cannot be narrowed.
          const hits = r.names.length ? r.names.flatMap((b) => usage(b, item.path, file, item.symbol!) ?? []) : [{ lines: [] as number[], sure: false, reexport: false }];
          for (const h of hits) {
            const inside = [...new Set(h.lines.map((l) => enclosing(importer, l)))];
            record({ path, depth, via: item.path, line: h.lines[0] ?? r.line, lines: h.lines.length ? [...h.lines] : [r.line], names: [item.symbol], inside: inside.filter((x): x is string => !!x), evidence: h.sure ? 'static' : 'inferred', kind: h.sure ? 'use' : 'import' });
            if (h.reexport) reach(path, item.symbol, depth, next);
            else if (!h.lines.length || inside.includes(null)) reach(path, null, depth, next);
            else for (const s of inside) reach(path, s, depth, next);
          }
        }
      }
      // A page calling a route over HTTP depends on the handler, not on unrelated functions in the same file.
      const routeHere = !item.symbol || a.routes.some((r) => r.file === item.path && handles(file, r, item.symbol!));
      if (routeHere) for (const c of callers.get(item.path) ?? []) {
        if (!a.files[c.from]) continue;
        record({ path: c.from, depth, via: item.path, line: c.line, lines: [c.line], names: [], inside: [], evidence: 'inferred', kind: 'http' });
        reach(c.from, null, depth, next);
      }
    }
    frontier = next;
  }

  const all = [...found.values()].sort((x, y) => x.depth - y.depth || Number(x.evidence !== 'static') - Number(y.evidence !== 'static') || x.path.localeCompare(y.path));
  const routes = a.routes.filter((r) => {
    const set = reached.get(r.file);
    return !!set && [...set].some((s) => s === null || handles(a.files[r.file], r, s));
  });
  return {
    targets: start.map((t) => t.path),
    symbol: start.length === 1 ? start[0].symbol ?? undefined : undefined,
    dependents: all.filter((d) => !a.files[d.path].isTest),
    tests: all.filter((d) => a.files[d.path].isTest),
    routes,
    entryPoints: a.entryPoints.filter((e) => reached.has(e.path)),
    local,
  };
}

function handles(file: F, r: Route, symbol: string) {
  const s = top(file).find((x) => x.name === symbol);
  return r.handler === symbol || (!!s && s.line <= r.endLine && r.line <= s.endLine);
}

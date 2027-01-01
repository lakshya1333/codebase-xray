import path from 'node:path';
import type { Category, Evidence, FileInfo, Graph, GraphEdge, GraphNode, Route } from '../types';
import { externalCategory } from './classify';

const posix = path.posix;
const MAX_GROUPS = 40;
const MAX_DETAIL = 500;

export const CATEGORY_LABEL: Record<Category, string> = {
  frontend: 'Frontend', api: 'API routes', backend: 'Backend', service: 'Services', database: 'Data layer', auth: 'Authentication',
  integration: 'Integrations', shared: 'Shared utilities', config: 'Configuration', test: 'Tests & examples', module: 'Modules',
};

/** Frontend code calling a URL that matches a detected route. Always labelled inferred. */
function httpCalls(files: Record<string, FileInfo>, contents: Record<string, string>, routes: Route[]) {
  const out: { from: string; to: string; line: number }[] = [];
  const patterns = routes.map((r) => ({
    file: r.file, method: r.method,
    re: new RegExp('^' + r.path.replace(/\{[^}]*\}/g, (m) => m).replace(/[.*+?^$()|\\]/g, '\\$&').replace(/:\w+|\[\[?\.{0,3}\w+\]\]?|\{[^}]*\}|<[^>]*>/g, '[^/]+') + '/?$'),
  }));
  if (!patterns.length) return out;
  for (const f of Object.values(files)) {
    if (f.isTest || !['TypeScript', 'JavaScript'].includes(f.language) || patterns.some((p) => p.file === f.path)) continue;
    contents[f.path].split('\n').forEach((l, i) => {
      const m = /\b(?:fetch|axios(?:\.\w+)?|api\.(?:get|post|put|patch|delete)|http\.(?:get|post|put|patch|delete))\s*(?:<[^>]*>)?\(\s*[`'"]((?:\$\{[^}]*\})?\/[^`'"?]*)/.exec(l);
      if (!m) return;
      const url = m[1].replace(/^\$\{[^}]*\}(?=\/)/, '').replace(/\$\{[^}]*\}/g, 'x');
      const hit = patterns.find((p) => p.re.test(url));
      if (hit) out.push({ from: f.path, to: hit.file, line: i + 1 });
    });
  }
  return out;
}

function groupKeyer(files: FileInfo[]) {
  // Choose the directory depth that yields a readable number of groups.
  const key = (f: FileInfo, depth: number) => {
    const dir = posix.dirname(f.path);
    const d = dir === '.' ? '' : dir.split('/').slice(0, depth).join('/');
    return `${f.category}:${d}`;
  };
  let depth = 8;
  while (depth > 1 && new Set(files.map((f) => key(f, depth))).size > MAX_GROUPS) depth--;
  return (f: FileInfo) => key(f, depth);
}

export function buildGraphs(files: Record<string, FileInfo>, contents: Record<string, string>, routes: Route[]): { high: Graph; detail: Graph } {
  const code = Object.values(files).filter((f) => f.parsed || f.language === 'Prisma' || f.language === 'SQL');
  const http = httpCalls(files, contents, routes);

  // ---- detail: one node per module ----
  const detailFiles = [...code].sort((a, b) => b.score - a.score).slice(0, MAX_DETAIL);
  const inDetail = new Set(detailFiles.map((f) => f.path));
  const key = groupKeyer(code);
  const nodes: GraphNode[] = detailFiles.map((f) => ({
    id: `file:${f.path}`, label: posix.basename(f.path), category: f.category, kind: 'file', files: [f.path], parent: `group:${key(f)}`, detail: f.path, evidence: f.categoryEvidence,
  }));
  const edges = new Map<string, GraphEdge>();
  const addEdge = (source: string, target: string, kind: GraphEdge['kind'], evidence: Evidence, ref: { path: string; line?: number }) => {
    if (source === target) return;
    const id = `${source}>${target}:${kind}`;
    const e = edges.get(id) ?? { id, source, target, kind, evidence, weight: 0, refs: [] };
    e.weight++;
    if (e.refs.length < 8) e.refs.push(ref);
    edges.set(id, e);
  };

  // External systems: only packages that represent a database, auth provider or third-party service.
  const externals = new Map<string, { category: Category; users: Set<string> }>();
  for (const f of code) {
    if (f.isTest) continue;
    for (const i of f.imports) {
      if (!i.external) continue;
      const cat = externalCategory(i.external);
      if (!cat || cat === 'auth') continue;
      const name = i.external.startsWith('jakarta.persistence') || i.external.startsWith('javax.persistence') ? 'JPA' : i.external.startsWith('org.springframework.data') ? 'Spring Data' : i.external;
      if (!externals.has(name)) externals.set(name, { category: cat, users: new Set() });
      externals.get(name)!.users.add(f.path);
      if (inDetail.has(f.path)) addEdge(`file:${f.path}`, `ext:${name}`, 'uses', 'verified', { path: f.path, line: i.line });
    }
  }
  const extNodes: GraphNode[] = [...externals].sort((a, b) => b[1].users.size - a[1].users.size).slice(0, 8)
    .map(([name, v]) => ({ id: `ext:${name}`, label: name, category: v.category, kind: 'external', files: [...v.users], evidence: 'verified', detail: 'External package' }));

  for (const f of detailFiles) for (const i of f.imports) for (const t of i.targets) if (inDetail.has(t)) addEdge(`file:${f.path}`, `file:${t}`, 'import', 'verified', { path: f.path, line: i.line });
  for (const h of http) if (inDetail.has(h.from) && inDetail.has(h.to)) addEdge(`file:${h.from}`, `file:${h.to}`, 'http', 'inferred', { path: h.from, line: h.line });

  const valid = new Set([...nodes, ...extNodes].map((n) => n.id));
  const detail: Graph = { nodes: [...nodes, ...extNodes], edges: [...edges.values()].filter((e) => valid.has(e.source) && valid.has(e.target)) };

  // ---- high level: directories grouped by role ----
  const groups = new Map<string, FileInfo[]>();
  for (const f of code) { const k = key(f); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(f); }
  const labelCount = new Map<string, number>();
  const groupList = [...groups].map(([k, members]) => {
    const dirs = members.map((m) => posix.dirname(m.path));
    let common = dirs[0].split('/');
    for (const d of dirs) { const p = d.split('/'); let i = 0; while (i < common.length && common[i] === p[i]) i++; common = common.slice(0, i); }
    const dir = common.join('/') === '.' ? '' : common.join('/');
    const label = members.length === 1 ? posix.basename(members[0].path) : dir ? dir.split('/').slice(-2).join('/') : 'root';
    labelCount.set(label, (labelCount.get(label) ?? 0) + 1);
    return { k, members, dir, label };
  });
  const high: GraphNode[] = groupList.map(({ k, members, dir, label }) => {
    const cat = k.split(':')[0] as Category;
    const ev: Evidence = members.some((m) => m.categoryEvidence === 'inferred') ? 'inferred' : members[0].categoryEvidence;
    return { id: `group:${k}`, label: labelCount.get(label)! > 1 ? `${label} · ${CATEGORY_LABEL[cat].toLowerCase()}` : label, category: cat, kind: 'group', files: members.map((m) => m.path).sort(), detail: dir || '/', evidence: ev };
  });
  const groupOf = new Map(code.map((f) => [f.path, `group:${key(f)}`]));
  const hedges = new Map<string, GraphEdge>();
  const addHigh = (source: string, target: string, kind: GraphEdge['kind'], evidence: Evidence, ref: { path: string; line?: number }) => {
    if (source === target) return;
    const id = `${source}>${target}:${kind}`;
    const e = hedges.get(id) ?? { id, source, target, kind, evidence, weight: 0, refs: [] };
    e.weight++;
    if (e.refs.length < 8) e.refs.push(ref);
    hedges.set(id, e);
  };
  for (const f of code) for (const i of f.imports) {
    for (const t of i.targets) if (groupOf.has(t)) addHigh(groupOf.get(f.path)!, groupOf.get(t)!, 'import', 'verified', { path: f.path, line: i.line });
  }
  for (const n of extNodes) for (const u of n.files) {
    const imp = files[u].imports.find((i) => i.external && externalCategory(i.external));
    addHigh(groupOf.get(u)!, n.id, 'uses', 'verified', { path: u, line: imp?.line });
  }
  for (const h of http) addHigh(groupOf.get(h.from)!, groupOf.get(h.to)!, 'http', 'inferred', { path: h.from, line: h.line });

  return { high: { nodes: [...high, ...extNodes], edges: [...hedges.values()] }, detail };
}

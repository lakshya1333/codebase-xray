import type { Analysis } from '../types';

export interface Chunk { path: string; start: number; end: number; text: string; symbol?: string }
export interface Hit extends Chunk { score: number; via: 'match' | 'related' }

const STOP = new Set('a an the is are was be to of in on for and or how what where which does do this that it with here i me my when happens explain find should before like im am work works works codebase code file files function project'.split(' '));
const SYNONYMS: Record<string, string[]> = {
  log: ['login', 'auth', 'token', 'password', 'authenticate'], authenticate: ['auth', 'login'],
  authentication: ['auth', 'login', 'jwt', 'token', 'password'], authorization: ['auth', 'permission', 'guard'], login: ['auth', 'signin', 'token', 'password'], logs: ['login', 'auth'],
  database: ['db', 'prisma', 'engine', 'datasource', 'repository', 'model', 'connect'], connection: ['connect', 'client', 'engine', 'pool'], payment: ['stripe', 'billing', 'checkout', 'invoice'],
  orders: ['order'], frontend: ['client', 'fetch', 'api', 'component'], backend: ['server', 'route', 'controller'], communicate: ['fetch', 'request', 'client', 'api'],
  architecture: ['main', 'app', 'server', 'router', 'index'], email: ['mail', 'smtp'], start: ['main', 'listen', 'bootstrap'], startup: ['main', 'listen', 'bootstrap'],
};

export function tokens(s: string): string[] {
  return (s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z][a-z0-9]+/g) ?? []).map((t) => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}

export function chunkFile(path: string, text: string, symbols: { name: string; line: number; endLine: number; kind: string }[]): Chunk[] {
  const lines = text.split('\n');
  const out: Chunk[] = [];
  const push = (start: number, end: number, symbol?: string) => {
    for (let s = start; s <= end; s += 70) {
      const e = Math.min(end, s + 79);
      const t = lines.slice(s - 1, e).join('\n');
      if (t.trim()) out.push({ path, start: s, end: e, symbol, text: t.slice(0, 5000) });
      if (e === end) break;
    }
  };
  const blocks = symbols.filter((s) => s.endLine - s.line >= 8 && s.kind !== 'type').sort((a, b) => a.line - b.line);
  let at = 1;
  for (const b of blocks) {
    if (b.line < at) continue;
    if (b.line > at) push(at, b.line - 1);
    push(b.line, b.endLine, b.name);
    at = b.endLine + 1;
  }
  if (at <= lines.length) push(at, lines.length);
  return out;
}

interface Index { chunks: Chunk[]; tf: Map<string, number>[]; len: number[]; df: Map<string, number>; avg: number }
const cache = new WeakMap<Analysis, Index>();

function index(a: Analysis): Index {
  let ix = cache.get(a);
  if (ix) return ix;
  const chunks = Object.values(a.files).filter((f) => !/\.(json|lock|svg|css|scss)$/.test(f.path)).flatMap((f) => chunkFile(f.path, a.contents[f.path], f.symbols));
  const df = new Map<string, number>();
  const tf = chunks.map((c) => {
    const m = new Map<string, number>();
    for (const t of tokens(c.text)) m.set(t, (m.get(t) ?? 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return m;
  });
  const len = tf.map((m) => [...m.values()].reduce((s, v) => s + v, 0));
  ix = { chunks, tf, len, df, avg: len.reduce((s, v) => s + v, 0) / (len.length || 1) };
  cache.set(a, ix);
  return ix;
}

export function retrieve(a: Analysis, question: string, opts: { focus?: string; limit?: number; budget?: number } = {}): Hit[] {
  const { limit = 12, budget = 40_000 } = opts;
  const ix = index(a);
  const raw = tokens(question).filter((t) => !STOP.has(t));
  const terms = new Map<string, number>(raw.map((t) => [t, 1]));
  for (const t of raw) for (const s of SYNONYMS[t] ?? []) if (!terms.has(s)) terms.set(s, 0.45);
  const broad = /architect|overview|structure|beginner|organi[sz]ed|does this/i.test(question);
  const N = ix.chunks.length;
  // Use what the analysis already knows: module roles, matching routes and frontend-to-backend calls.
  const topics: [RegExp, string][] = [[/auth|log(s|ged)? ?in|login|sign ?in|password|token|permission/i, 'auth'], [/database|\bdb\b|model|schema|table|persist/i, 'database'], [/route|endpoint|\bapi\b|request/i, 'api']];
  const roles = new Set(topics.filter(([re]) => re.test(question)).map(([, c]) => c));
  const routeHits = a.routes.filter((r) => tokens(`${r.path} ${r.handler}`).some((t) => !['api', 'v1', 'user', 'item'].includes(t) && terms.has(t)));
  const wire = /frontend|client|communicat|talk/i.test(question) && /backend|server|api/i.test(question)
    ? new Set([...a.graph.detail.edges.filter((e) => e.kind === 'http').flatMap((e) => e.refs.map((r) => r.path)), ...Object.keys(a.files).filter((p) => /(^|\/)(client|api|services)\/.*\.(t|j)sx?$|(^|\/)(api|client|http)\.(t|j)s$/i.test(p))])
    : null;
  const scored = ix.chunks.map((c, i) => {
    let score = 0;
    const pathTokens = new Set(tokens(c.path)), symTokens = new Set(tokens(c.symbol ?? ''));
    for (const [t, w] of terms) {
      const f = ix.tf[i].get(t) ?? 0;
      if (f) {
        const idf = Math.log(1 + (N - ix.df.get(t)! + 0.5) / (ix.df.get(t)! + 0.5));
        score += w * idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (ix.len[i] / ix.avg))));
      }
      if (pathTokens.has(t)) score += w * 2.5;
      if (symTokens.has(t)) score += w * 3;
    }
    const info = a.files[c.path];
    if (score && roles.has(info.category)) score += 5;
    const route = routeHits.find((r) => r.file === c.path && r.line <= c.end && r.endLine >= c.start);
    if (route) score += 9;
    if (wire?.has(c.path)) score += /core|request|client|generated|sdk/i.test(c.path) ? 10 : 5;
    if (/(^|\/)\.|Dockerfile|\.sh$/.test(c.path) && !/docker|deploy|script|ci\b/i.test(question)) score *= 0.2;
    if (score && info.isTest && !/test/i.test(question)) score *= 0.3;
    if (score && /\.(mdx?|ya?ml|toml|ini|cfg|txt)$|README/.test(c.path) && !/docker|deploy|config|setup|ci\b|workflow/i.test(question)) score *= 0.4;
    if (broad && c.start === 1) score += Math.max(0, info.score) / 8;
    if (opts.focus === c.path) score += 100 - c.start / 1000;
    return { ...c, score, via: 'match' as const } satisfies Hit;
  }).filter((h) => h.score > 1).sort((x, y) => y.score - x.score);

  const out: Hit[] = [];
  const perFile = new Map<string, number>();
  let used = 0;
  const take = (h: Hit) => {
    const n = perFile.get(h.path) ?? 0;
    if (out.length >= limit || used + h.text.length > budget || n >= (h.path === opts.focus ? 6 : 3) || out.some((o) => o.path === h.path && o.start === h.start)) return;
    perFile.set(h.path, n + 1); used += h.text.length; out.push(h);
  };
  scored.slice(0, Math.ceil(limit * 1.6)).forEach((h, i) => { if (i < limit - 3 || h.path === opts.focus) take(h); });
  // Follow imports of the best matches: the answer is often one hop away.
  for (const p of [...new Set(out.slice(0, 4).map((h) => h.path))]) {
    for (const t of a.files[p].imports.flatMap((i) => i.targets).slice(0, 6)) {
      if (perFile.has(t)) continue;
      const best = scored.find((s) => s.path === t);
      if (best) take({ ...best, via: 'related' });
    }
  }
  scored.forEach(take);
  return out;
}

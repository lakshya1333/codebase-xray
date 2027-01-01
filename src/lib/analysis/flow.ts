import type { Category, EntryPoint, FileInfo, Flow, FlowStep, Route } from '../types';

const DB_CALL = /(^|\.)(prisma|db|session|conn|connection|client|pool|knex|collection)\.[\w.]*\b(find\w*|create\w*|insert\w*|update\w*|delete\w*|upsert\w*|query|execute|exec|add|commit|select\w*|aggregate|count|save|get|one|all)$|(Repository|repository|repo|\bowners|Model)\.(find\w*|save\w*|delete\w*|count\w*|exists\w*|get\w*)$|\.objects\.\w+$|^(select|insert|update|delete)$/;
const BUILTIN = /^(console|res|response|req|request|next|JSON|Math|Object|Array|Promise|String|Number|Date|logger|log|len|str|int|print|isinstance|super|fmt|Optional|Map|Set|Boolean|Error|model|result|ctx|w|r|this|self)(\.|$)/;

interface Target { file: string; symbol?: string }

/** Follows a call expression to an in-repository definition using only import bindings and declared types. */
function resolveCall(files: Record<string, FileInfo>, from: FileInfo, callee: string): Target | null {
  const parts = callee.split('.');
  const head = parts[0].replace(/\(\)$/, '');
  const member = parts.length > 1 ? parts[1].replace(/\(\)$/, '') : undefined;
  for (const i of from.imports) {
    const b = i.names.find((n) => n.local === head);
    if (!b) continue;
    const wanted = member ?? (b.imported === 'default' || b.imported === '*' ? undefined : b.imported);
    const target = i.targets.find((t) => files[t].symbols.some((s) => s.name === wanted)) ?? i.targets.find((t) => t.includes(`/${b.imported}.`)) ?? i.targets[0];
    if (target) return { file: target, symbol: wanted ?? (b.imported === 'default' ? undefined : b.imported) };
  }
  const type = from.typed[head]?.replace(/\(\)$/, '').replace(/<.*$/, '');
  if (type) {
    for (const i of from.imports) if (i.names.some((n) => n.local === type) && i.targets[0]) return { file: i.targets[0], symbol: member };
  }
  if (parts.length === 1 && from.symbols.some((s) => s.name === head && s.kind === 'function')) return { file: from.path, symbol: head };
  return null;
}

function traceRoute(files: Record<string, FileInfo>, route: Route): Flow {
  const file = files[route.file];
  const steps: FlowStep[] = [];
  const gaps: string[] = [];
  steps.push({ title: `${route.method} ${route.path}`, detail: `An HTTP request matches this route, declared with ${route.framework}.`, category: 'frontend', evidence: 'verified', ref: { path: route.file, line: route.line } });
  for (const m of route.middleware.slice(0, 5)) {
    const name = /^\(?\s*(\w+(\.\w+)?)/.exec(m)?.[1] ?? m;
    const t = resolveCall(files, file, name.split(':')[0]);
    const sym = t && files[t.file].symbols.find((s) => s.name === t.symbol);
    const isAuth = route.auth.why === m;
    steps.push({ title: isAuth ? `Auth check: ${m}` : /^\w+\s*:/.test(m) ? `Injected dependency: ${m}` : `Runs first: ${m}`, detail: t ? `Defined in ${t.file}.` : 'Applied to this route before the handler. Its definition is not traced.', category: isAuth ? 'auth' : 'api', evidence: isAuth ? 'inferred' : 'static', ref: t ? { path: t.file, line: sym?.line } : { path: route.file, line: route.line } });
  }
  steps.push({ title: `Handler: ${route.handler}`, detail: `Lines ${route.line}–${route.endLine} of ${route.file}.`, category: 'api', evidence: 'verified', ref: { path: route.file, line: route.line, endLine: route.endLine } });

  const seen = new Set<string>();
  const unresolved = new Set<string>();
  let dbReached = false;
  const follow = (f: FileInfo, start: number, end: number, depth: number) => {
    for (const c of f.calls) {
      if (c.line < start || c.line > end || steps.length > 14) continue;
      if (DB_CALL.test(c.callee)) {
        const k = `db:${c.callee}`;
        if (!seen.has(k)) { seen.add(k); dbReached = true; steps.push({ title: `Data access: ${c.callee}`, detail: `Called in ${f.path}. Recognised as a data operation by its name.`, category: 'database', evidence: 'inferred', ref: { path: f.path, line: c.line } }); }
        continue;
      }
      if (BUILTIN.test(c.callee) || /\.(model_validate|model_dump|sqlmodel_update|parse|safeParse)$/.test(c.callee)) continue;
      const t = resolveCall(files, f, c.callee);
      if (!t) { if (depth === 0 && /^[a-z_]\w*(\.\w+)?$/i.test(c.callee)) unresolved.add(c.callee); continue; }
      const sym = files[t.file].symbols.find((s) => s.name === t.symbol && s.kind !== 'type');
      const k = `${t.file}#${t.symbol}`;
      if (seen.has(k) || (t.file === f.path && sym?.line === start)) continue;
      seen.add(k);
      const cat: Category = files[t.file].category;
      steps.push({ title: `Calls ${c.callee}()`, detail: sym ? `${sym.doc ? sym.doc + ' ' : ''}Defined in ${t.file}:${sym.line}.` : `Resolves to ${t.file}; the exact definition was not located.`, category: cat, evidence: sym ? 'static' : 'inferred', ref: sym ? { path: t.file, line: sym.line, endLine: sym.endLine } : { path: t.file } });
      if (sym && depth < 2) follow(files[t.file], sym.line, sym.endLine, depth + 1);
    }
  };
  // A named handler (router.get('/x', controller.list)) is followed into its definition.
  if (route.handler !== 'inline handler' && !/^Next/.test(route.framework)) {
    const t = resolveCall(files, file, route.handler);
    const sym = t && files[t.file].symbols.find((s) => s.name === t.symbol);
    if (t && sym && t.file !== route.file) { steps.push({ title: `Calls ${route.handler}`, detail: `Defined in ${t.file}:${sym.line}.`, category: files[t.file].category, evidence: 'static', ref: { path: t.file, line: sym.line, endLine: sym.endLine } }); follow(files[t.file], sym.line, sym.endLine, 0); }
  }
  follow(file, route.line, route.endLine, 0);
  steps.push({ title: 'Response', detail: route.response.length ? `Seen in the handler: ${route.response.join(', ')}.` : 'The response shape could not be derived from the source.', category: 'frontend', evidence: route.response.length ? 'static' : 'unknown' });

  if (unresolved.size) gaps.push(`Calls that could not be traced to a file in this repository: ${[...unresolved].slice(0, 6).join(', ')}.`);
  if (!dbReached) gaps.push('No data access was found on the traced path. It may not exist, or it may happen behind a call that static analysis cannot follow.');
  if (route.prefixNote) gaps.push(route.prefixNote);
  gaps.push('Global middleware registered elsewhere may also run. Static tracing does not show runtime order or branches.');
  return { id: `req:${route.id}`, title: `${route.method} ${route.path}`, subtitle: route.file, kind: 'request', steps, gaps };
}

function traceStartup(files: Record<string, FileInfo>, contents: Record<string, string>, entry: EntryPoint): Flow {
  const f = files[entry.path];
  const steps: FlowStep[] = [{ title: entry.path, detail: entry.reason, category: f.category, evidence: entry.evidence, ref: { path: entry.path, line: entry.line } }];
  const events: { line: number; step: FlowStep }[] = [];
  const imported = f.imports.filter((i) => i.targets.length);
  if (imported.length) {
    const names = [...new Set(imported.flatMap((i) => i.targets))];
    steps.push({ title: `Loads ${names.length} local module${names.length > 1 ? 's' : ''}`, detail: names.slice(0, 8).join(', ') + (names.length > 8 ? '…' : ''), category: 'module', evidence: 'verified', ref: { path: entry.path, line: imported[0].line } });
  }
  const lines = contents[entry.path].split('\n');
  lines.forEach((l, i) => {
    const push = (title: string, category: Category, evidence: FlowStep['evidence'] = 'static') => events.push({ line: i + 1, step: { title, detail: l.trim().slice(0, 140), category, evidence, ref: { path: entry.path, line: i + 1 } } });
    if (/^\s*(\/\/|#|\*|import |from )/.test(l)) return;
    let m: RegExpExecArray | null;
    if (/\b(FastAPI|Flask|express|fastify|Hono|Fastify)\s*\(/.test(l)) push('Creates the application', 'backend', 'verified');
    else if (/SpringApplication\.run/.test(l)) push('Boots the Spring application context', 'backend', 'verified');
    else if ((m = /\b(?:app|server)\.(?:use|register)\s*\(\s*(.{0,50})/.exec(l))) push(`Registers ${/router|routes|['"]\//i.test(m[1]) ? 'routes' : 'middleware'}`, /router|routes|['"]\//i.test(m[1]) ? 'api' : /auth|passport|session/i.test(m[1]) ? 'auth' : 'backend', 'verified');
    else if (/add_middleware\(|@app\.middleware/.test(l)) push('Registers middleware', 'backend', 'verified');
    else if (/include_router\(|register_blueprint\(/.test(l)) push('Mounts routes', 'api', 'verified');
    else if (/\$connect\(|mongoose\.connect|createPool\(|create_engine\(|createConnection\(|\.initialize\(\)|sql\.Open\(|gorm\.Open\(/.test(l)) push('Sets up the database connection', 'database', 'verified');
    else if (/sentry(_sdk)?\.init\(|Sentry\.init\(/.test(l)) push('Initialises error reporting', 'integration', 'verified');
    else if (/\.(listen|ListenAndServe(TLS)?)\s*\(|uvicorn\.run\(/.test(l)) push('Starts listening for requests', 'backend', 'verified');
    else if (/createRoot\(|hydrateRoot\(|\.mount\(/.test(l)) push('Renders the root component', 'frontend', 'verified');
  });
  steps.push(...events.sort((a, b) => a.line - b.line).map((e) => e.step).slice(0, 14));
  const gaps = events.length ? [] : ['No recognised initialisation calls were found in this file beyond its imports.'];
  gaps.push('Order reflects the order of statements in the file. Code inside imported modules runs when they load and is not expanded here.');
  return { id: `start:${entry.path}`, title: `Startup: ${entry.path}`, subtitle: entry.reason, kind: 'startup', steps, gaps };
}

export function buildFlows(files: Record<string, FileInfo>, contents: Record<string, string>, entries: EntryPoint[], routes: Route[]): Flow[] {
  const startup = entries.filter((e) => e.kind !== 'library' || entries.length < 3).slice(0, 4).map((e) => traceStartup(files, contents, e));
  const traced = routes.slice(0, 120).map((r) => traceRoute(files, r)).sort((a, b) => b.steps.length - a.steps.length).slice(0, 40);
  return [...startup, ...traced];
}

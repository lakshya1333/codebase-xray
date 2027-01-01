/** Deterministic explanations assembled from findings. No model is involved, and nothing is stated that the analysis did not find. */
import path from 'node:path';
import type { Analysis, Category, Finding, Onboarding, TourStep } from '../types';
import { CATEGORY_LABEL } from './graph';
import { setupSteps } from './entries';
import { TEST_PATH } from './filter';

const posix = path.posix;
type Base = Omit<Analysis, 'summary' | 'onboarding' | 'tour' | 'confidence'>;
const f = (text: string, evidence: Finding['evidence'], ...refs: Finding['refs']): Finding => ({ text, evidence, refs });
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const plural = (n: number, w: string) => `${n.toLocaleString('en')} ${w}${n === 1 ? '' : 's'}`;

function readme(a: Base): { path: string; line: number; text: string } | null {
  const p = Object.keys(a.contents).find((p) => /^readme(\.md|\.rst|\.txt)?$/i.test(p));
  if (!p) return null;
  let fence = false, sections = 0;
  const lines = a.contents[p].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith('```')) fence = !fence;
    if (!fence && /^##\s/.test(l) && ++sections > 1) break;
    if (fence || !l || /^(#|<|\[!|!\[|\||>|---|===|\*\s|-\s|```)/.test(l)) continue;
    const text = l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[*_`]/g, '').trim();
    // Instructions to the reader are not a description of the project.
    if (text.length > 50 && !/\b(click|you can|run the|see the|follow|clone|fork)\b/i.test(text)) return { path: p, line: i + 1, text: text.slice(0, 280) };
  }
  return null;
}

const roleFiles = (a: Base, c: Category) => Object.values(a.files).filter((x) => x.category === c && !x.isTest && x.parsed).sort((x, y) => y.score - x.score);
const symbolsOf = (a: Base, p: string) => a.files[p].symbols.filter((s) => s.kind !== 'const' && s.kind !== 'type' && s.kind !== 'method').slice(0, 3).map((s) => s.name);

function describeFile(a: Base, p: string): string {
  const x = a.files[p];
  const entry = a.entryPoints.find((e) => e.path === p);
  if (entry) return entry.reason;
  const bits: string[] = [];
  const n = a.routes.filter((r) => r.file === p).length;
  if (n) bits.push(`declares ${plural(n, 'route')}`);
  if (x.importedBy.length) bits.push(`imported by ${plural(x.importedBy.length, 'file')}`);
  const s = symbolsOf(a, p);
  if (s.length) bits.push(`defines ${list(s)}`);
  return bits.length ? bits.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' : x.categoryReason;
}

export function narrate(a: Base): { summary: Finding[]; onboarding: Onboarding; tour: TourStep[]; confidence: Analysis['confidence'] } {
  const code = Object.values(a.files).filter((x) => x.parsed && !x.isTest);
  const intro = readme(a);
  const manifestDesc = a.manifests.map((m) => {
    const t = a.contents[m.path];
    const d = m.path.endsWith('package.json') ? (() => { try { return JSON.parse(t).description as string; } catch { return ''; } })() : /^description\s*=\s*"([^"]+)"/m.exec(t)?.[1] ?? '';
    return d ? { path: m.path, text: d } : null;
  }).find(Boolean);

  const what: Finding[] = [];
  if (a.meta.description) what.push(f(`The repository describes itself as: “${a.meta.description}”`, 'verified'));
  else if (manifestDesc) what.push(f(`Its manifest describes it as: “${manifestDesc.text.slice(0, 240)}”`, 'verified', { path: manifestDesc.path }));
  if (intro) what.push(f(`From the README: “${intro.text}”`, 'verified', { path: intro.path, line: intro.line }));
  const title = Object.entries(a.contents).find(([p]) => /^readme\.md$/i.test(p))?.[1].match(/^#\s+(.{3,80})$/m)?.[1].replace(/[*_`[\]]|<[^>]+>|\([^)]*\)/g, '').trim();
  if (!what.length && title) what.push(f(`The README is titled “${title}”.`, 'verified', { path: Object.keys(a.contents).find((p) => /^readme\.md$/i.test(p))! }));
  const top = a.languages[0];
  const fw = a.frameworks.map((x) => x.name);
  if (top) what.push(f(`It is mainly ${top.name}${fw.length ? `, using ${list(fw.slice(0, 5))}` : ''}.`, 'static', ...a.frameworks.slice(0, 3).map((x) => x.source)));
  if (!what.length) what.push(f('The purpose of this project could not be determined from its files.', 'unknown'));

  const byCat = new Map<Category, number>();
  for (const x of code) byCat.set(x.category, (byCat.get(x.category) ?? 0) + 1);
  const dirs = new Map<string, { files: number; cats: Map<Category, number> }>();
  for (const x of code) {
    const parts = x.path.split('/');
    if (parts.length < 2) continue;
    const d = parts.slice(0, /^(src|app|apps|packages|backend|frontend|server|client)$/.test(parts[0]) && parts.length > 2 ? 2 : 1).join('/');
    const e = dirs.get(d) ?? { files: 0, cats: new Map() };
    e.files++; e.cats.set(x.category, (e.cats.get(x.category) ?? 0) + 1);
    dirs.set(d, e);
  }
  const folders = [...dirs].sort((x, y) => y[1].files - x[1].files).slice(0, 8).map(([p, v]) => {
    const [c, n] = [...v.cats].sort((x, y) => y[1] - x[1])[0];
    return { path: p, files: v.files, why: c === 'module' ? `${plural(v.files, 'source file')}; no single role detected.` : `Mostly ${CATEGORY_LABEL[c].toLowerCase()} (${n} of ${v.files} files).` };
  });

  const entry = a.entryPoints[0];
  const roles = [...byCat].filter(([c]) => c !== 'module' && c !== 'test').sort((x, y) => y[1] - x[1]);
  const organised = f(`${plural(code.length, 'source file')} were parsed${roles.length ? `: ${list(roles.slice(0, 5).map(([c, n]) => `${n} ${CATEGORY_LABEL[c].toLowerCase()}`))}` : ''}.${folders.length ? ` The largest areas are ${list(folders.slice(0, 3).map((x) => x.path + '/'))}.` : ''}`, 'static');

  // Ranked by connectivity; entry points and route files get a boost.
  const ranked = code.filter((x) => !/\.d\.ts$|__init__\.py$/.test(x.path) || x.symbols.length > 2).sort((x, y) => y.score - x.score);
  const first: string[] = [];
  const take = (p?: string) => { if (p && a.files[p] && !first.includes(p) && first.length < 5) first.push(p); };
  take(entry?.path);
  take(ranked.find((x) => a.routes.some((r) => r.file === x.path))?.path);
  take(roleFiles(a, 'service')[0]?.path);
  take(roleFiles(a, 'database')[0]?.path);
  ranked.forEach((x) => take(x.path));
  const firstFiles = first.map((p) => ({ path: p, why: describeFile(a, p) }));

  const understand = f(
    entry ? `Start from ${entry.path}, then follow its imports.${a.routes.length ? ` The ${plural(a.routes.length, 'detected route')} show what the system does from the outside.` : ''}`
      : 'No entry point was detected, so start from the most widely imported files.', entry ? 'static' : 'unknown', ...(entry ? [{ path: entry.path, line: entry.line }] : []));
  const start = f(firstFiles.length ? `Read ${list(firstFiles.slice(0, 3).map((x) => x.path))}.` : 'There are no parsed source files to recommend.', firstFiles.length ? 'static' : 'unknown', ...firstFiles.slice(0, 3).map((x) => ({ path: x.path })));
  const summary = [what[0], organised, understand, start];

  // Communication between areas, taken from real graph edges.
  const nodeById = new Map(a.graph.high.nodes.map((n) => [n.id, n]));
  const communication = [...a.graph.high.edges].sort((x, y) => y.weight - x.weight).slice(0, 7).map((e) => {
    const s = nodeById.get(e.source)!, t = nodeById.get(e.target)!;
    const verb = e.kind === 'http' ? 'calls over HTTP' : e.kind === 'uses' ? 'uses the package' : 'imports from';
    return f(`${s.label} ${verb} ${t.label}${e.weight > 1 ? ` (${e.weight} references)` : ''}.`, e.evidence, ...e.refs.slice(0, 3));
  });

  const logicFiles = [...roleFiles(a, 'service'), ...ranked.filter((x) => ['module', 'backend', 'shared', 'api'].includes(x.category) && x.symbols.length)];
  const logic = [...new Set(logicFiles.map((x) => x.path))].slice(0, 6).map((p) => ({ path: p, why: describeFile(a, p) }));

  const order: { path: string; why: string }[] = [];
  const add = (p: string | undefined, why: string) => { if (p && a.files[p] && !order.some((o) => o.path === p)) order.push({ path: p, why }); };
  const rm = Object.keys(a.contents).find((p) => /^readme\.md$/i.test(p));
  if (rm && a.files[rm]) add(rm, 'Context from the authors.');
  add(a.manifests[0]?.path, 'What it depends on and how it runs.');
  add(entry?.path, 'Where execution begins.');
  [...new Set(a.routes.map((r) => r.file))].slice(0, 2).forEach((p) => add(p, 'What the system exposes.'));
  roleFiles(a, 'auth').slice(0, 1).forEach((x) => add(x.path, 'How requests are authenticated.'));
  roleFiles(a, 'service').slice(0, 2).forEach((x) => add(x.path, 'Business logic.'));
  roleFiles(a, 'database').slice(0, 2).forEach((x) => add(x.path, 'What data is stored and how.'));
  first.forEach((p) => add(p, describeFile(a, p)));

  const tasks: Finding[] = [];
  if (entry) tasks.push(f(`Open ${entry.path} and list what happens before the program is ready.`, 'static', { path: entry.path, line: entry.line }));
  const r = a.routes.find((x) => x.method === 'GET') ?? a.routes[0];
  if (r) tasks.push(f(`Trace ${r.method} ${r.path} from the route to its response, using Execution flow.`, 'static', { path: r.file, line: r.line }));
  const hub = [...code].sort((x, y) => y.importedBy.length - x.importedBy.length)[0];
  if (hub?.importedBy.length > 1) tasks.push(f(`Read ${hub.path} and then two of the ${hub.importedBy.length} files that import it. Note what they rely on.`, 'static', { path: hub.path }));
  if (a.models[0]) tasks.push(f(`Find every place the ${a.models[0].name} model is created or updated.`, 'static', { path: a.models[0].file, line: a.models[0].line }));
  const test = Object.values(a.files).find((x) => x.isTest && x.parsed && TEST_PATH.test(x.path));
  if (test) tasks.push(f(`Run the tests, then read ${test.path} to see expected behaviour.`, 'static', { path: test.path }));

  // ---- guided tour: only steps the repository actually supports ----
  const nodesFor = (paths: string[]) => a.graph.high.nodes.filter((n) => n.kind !== 'external' && n.files.some((p) => paths.includes(p))).map((n) => n.id);
  const tour: TourStep[] = [];
  const step = (title: string, body: string, paths: string[], evidence: TourStep['evidence'], extraNodes: string[] = []) => {
    if (!paths.length) return;
    tour.push({ title, body, evidence, nodeIds: [...nodesFor(paths), ...extraNodes], files: paths.slice(0, 6).map((p) => ({ path: p, line: a.entryPoints.find((e) => e.path === p)?.line })) });
  };
  const entries = a.entryPoints.slice(0, 4);
  if (entries.length) step(entries[0].kind === 'library' ? 'This is the public front door' : 'This is where the application starts', entries.map((e) => `${e.path}: ${e.reason}`).join('\n'), entries.map((e) => e.path), entries[0].evidence);
  const ui = roleFiles(a, 'frontend').filter((x) => !entries.some((e) => e.path === x.path));
  step('This is the user interface', `${plural(roleFiles(a, 'frontend').length, 'file')} make up the client side. The most connected are listed below.`, ui.slice(0, 6).map((x) => x.path), 'static');
  const routeFiles = [...new Set(a.routes.map((x) => x.file))];
  step('Requests arrive here', `${plural(a.routes.length, 'route')} declared across ${plural(routeFiles.length, 'file')}, for example ${list(a.routes.slice(0, 3).map((x) => `${x.method} ${x.path}`))}.`, routeFiles, 'verified');
  const auth = roleFiles(a, 'auth').map((x) => x.path);
  step('This is how identity is checked', `${plural(auth.length, 'file')} relate to authentication. ${a.routes.filter((x) => x.auth.required === 'yes').length} routes appear to require it, judged by middleware names.`, auth, 'inferred');
  step('The business logic lives here', `These ${list(roleFiles(a, 'service').slice(0, 3).map((x) => posix.basename(x.path)))} follow service or domain naming conventions.`, roleFiles(a, 'service').slice(0, 8).map((x) => x.path), 'inferred');
  const db = roleFiles(a, 'database').map((x) => x.path);
  const prisma = Object.values(a.files).filter((x) => x.language === 'Prisma').map((x) => x.path);
  step('This is where data is stored and read', a.models.length ? `${plural(a.models.length, 'data model')} found, including ${list(a.models.slice(0, 4).map((m) => m.name))}.` : 'These files make up the data layer.', [...new Set([...a.models.map((m) => m.file), ...db, ...prisma])], a.models.length ? 'verified' : 'inferred', a.graph.high.nodes.filter((n) => n.kind === 'external' && n.category === 'database').map((n) => n.id));
  const ext = a.graph.high.nodes.filter((n) => n.kind === 'external' && n.category === 'integration');
  step('It talks to the outside world here', `External services used: ${list(ext.map((n) => n.label))}.`, [...new Set([...roleFiles(a, 'integration').map((x) => x.path), ...ext.flatMap((n) => n.files)])], 'verified', ext.map((n) => n.id));
  const hubs = code.filter((x) => x.importedBy.length > 1).sort((x, y) => y.importedBy.length - x.importedBy.length).slice(0, 5);
  step('Everything leans on these', `The most imported files. Changes here have the widest reach: ${list(hubs.slice(0, 3).map((x) => `${posix.basename(x.path)} (${x.importedBy.length})`))}.`, hubs.map((x) => x.path), 'verified');

  // ---- confidence ----
  const internal = code.flatMap((x) => x.imports).filter((i) => !i.external && /^(\.|\(same|crate|@\/|~\/|mod:)/.test(i.spec) && !/^super::(\*|$)/.test(i.spec));
  const resolved = internal.length ? internal.filter((i) => i.targets.length).length / internal.length : 1;
  const coverage = a.coverage.total ? a.coverage.parsed / a.coverage.total : 0;
  const missed = [a.coverage.unsupported && `${a.coverage.unsupported.toLocaleString('en')} are in languages that are not parsed`, a.coverage.overLimit && `${a.coverage.overLimit.toLocaleString('en')} were over the size or time limits`].filter(Boolean).join(' and ');
  const unclassified = code.length ? code.filter((x) => x.category === 'module').length / code.length : 1;
  const checks: [boolean, string, number][] = [
    [coverage > 0.9, `${Math.round(coverage * 100)}% of source files were parsed (${a.coverage.parsed.toLocaleString('en')} of ${a.coverage.total.toLocaleString('en')}).${missed ? ` ${missed}.` : ''}`, 35 * coverage],
    [resolved > 0.9, internal.length ? `${Math.round(resolved * 100)}% of local imports resolved to a file.` : 'No local imports to resolve.', internal.length ? 25 * resolved : 8],
    [!!entry, entry ? `${plural(a.entryPoints.length, 'entry point')} found.` : 'No entry point could be identified.', entry ? 20 : 0],
    [unclassified < 0.35, `${Math.round((1 - unclassified) * 100)}% of modules could be given an architectural role; many roles rest on naming conventions.`, 20 * (1 - unclassified)],
  ];
  const score = code.length ? Math.round(checks.reduce((s, c) => s + c[2], 0)) : 0;
  return {
    summary,
    onboarding: { what, setup: setupSteps(a.contents, a.manifests), folders, firstFiles, startup: entries.map((e) => f(`${e.path}: ${e.reason}`, e.evidence, { path: e.path, line: e.line })), communication, logic, readingOrder: order.slice(0, 10), tasks },
    tour,
    confidence: { score, label: score >= 75 ? 'high' : score >= 45 ? 'medium' : 'low', reasons: checks.map(([ok, text]) => ({ ok, text })) },
  };
}

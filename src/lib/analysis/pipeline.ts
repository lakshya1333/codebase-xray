import { resolveRepo, type Resolved } from '../github/client';
import { RepoError, type RepoRef } from '../github/url';
import type { Analysis, FileInfo, Progress } from '../types';
import { createHash } from 'node:crypto';
import { LIMITS, SOURCE_FILE, TEST_PATH, priority } from './filter';
import { ingest } from './ingest';
import { isProgramming, languageOf, PARSED } from './languages';
import { extract, parseTree } from './parse';
import { readManifests } from './manifests';
import { resolveImports } from './resolve';
import { classify } from './classify';
import { detectModels, detectRoutes } from './routes';
import { detectEntryPoints, detectFrameworks, isConfigFile } from './entries';
import { buildGraphs } from './graph';
import { buildFlows } from './flow';
import { narrate } from './narrate';

export const ANALYSIS_VERSION = 6;
const MARKUP = new Set(['HTML', 'CSS', 'SCSS']);

export async function analyze(
  ref: RepoRef,
  onProgress: (p: Progress) => void,
  lookup: (r: Resolved) => Promise<Analysis | null> = async () => null,
  folder?: string,
): Promise<Analysis> {
  const started = Date.now();
  const signal = AbortSignal.timeout(LIMITS.timeoutMs);
  const say = (stage: Progress['stage'], detail: string, done = false) => onProgress({ stage, detail, done });

  say('connect', `Resolving ${ref.owner}/${ref.name}`);
  const resolved = await resolveRepo(ref, signal);
  const { meta } = resolved;
  const dir = (folder ?? meta.dir)?.replace(/^\/+|\/+$/g, '') || undefined;
  if (dir && (dir.length > 300 || dir.split('/').includes('..') || /[\0-\x1f]/.test(dir))) throw new RepoError('Invalid folder name.', 'invalid');
  meta.dir = dir;
  meta.id = dir ? `${meta.sha}-${createHash('sha1').update(dir).digest('hex').slice(0, 10)}` : meta.sha;
  say('connect', `${meta.owner}/${meta.name} at ${meta.branch} @ ${meta.sha.slice(0, 7)}`, true);
  const cached = await lookup(resolved);
  if (cached) return cached;

  say('tree', resolved.tree ? `${resolved.tree.length.toLocaleString('en')} files listed. Retrieving source` : 'Downloading the repository snapshot');
  const got = await ingest(resolved, signal, (d) => say('tree', d), dir);
  say('tree', `${got.tree.length.toLocaleString('en')} files, ${Object.keys(got.contents).length.toLocaleString('en')} readable`, true);
  const { contents } = got;
  const paths = got.tree.map((t) => t.path);
  const limitations = [...(resolved.note ? [resolved.note] : []), ...got.limitations];

  say('detect', 'Reading manifests');
  const { manifests, dependencies, errors } = readManifests(contents, paths);
  manifests.sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  limitations.push(...errors);
  const frameworks = detectFrameworks(dependencies, contents);
  const langBytes = new Map<string, { files: number; bytes: number }>();
  for (const t of got.tree) {
    const l = languageOf(t.path);
    if (!isProgramming(l) || /(^|\/)(node_modules|vendor|dist|build)\//.test(t.path)) continue;
    const e = langBytes.get(l) ?? { files: 0, bytes: 0 };
    e.files++; e.bytes += t.size; langBytes.set(l, e);
  }
  const languages = [...langBytes].map(([name, v]) => ({ name, ...v })).sort((a, b) => Number(MARKUP.has(a.name)) - Number(MARKUP.has(b.name)) || b.bytes - a.bytes);
  say('detect', frameworks.length ? frameworks.map((f) => f.name).join(', ') : languages[0]?.name ?? 'No programming language detected', true);

  // ---- parse ----
  const files: Record<string, FileInfo> = Object.create(null);
  const names = Object.keys(contents);
  let n = 0, failed = 0;
  const byName: Record<string, { namespace?: string; refs: Record<string, number[]> }> = Object.create(null);
  for (const p of names) {
    const src = contents[p];
    const language = languageOf(p);
    const info: FileInfo = {
      path: p, language, lines: src.split('\n').length, category: 'module', categoryReason: '', categoryEvidence: 'unknown',
      imports: [], importedBy: [], symbols: [], calls: [], typed: Object.create(null), parsed: false, score: 0, isTest: TEST_PATH.test(p),
    };
    if (PARSED.has(language)) {
      try {
        const tree = await parseTree(p, src);
        if (tree) {
          const r = extract(tree.tree.rootNode, tree.grammar);
          tree.tree.delete();
          Object.assign(info, { imports: r.imports.map((i) => ({ ...i, targets: [] })), symbols: r.symbols, calls: r.calls, typed: r.typed, doc: r.doc, selfUses: r.selfUses, parsed: true });
          if (['C#', 'PHP', 'Ruby'].includes(language)) byName[p] = { namespace: r.namespace, refs: r.refs };
        }
      } catch { failed++; }
    }
    files[p] = info;
    if (++n % 100 === 0) {
      say('parse', `${n.toLocaleString('en')} of ${names.length.toLocaleString('en')} files`);
      await new Promise((r) => setImmediate(r));
      if (signal.aborted) { limitations.push('The time limit was reached while parsing; remaining files are shown unparsed.'); break; }
    }
  }
  for (const p of names) files[p] ??= { path: p, language: languageOf(p), lines: contents[p].split('\n').length, category: 'module', categoryReason: 'Not parsed.', categoryEvidence: 'unknown', imports: [], importedBy: [], symbols: [], calls: [], typed: {}, parsed: false, score: 0, isTest: TEST_PATH.test(p) };
  if (failed) limitations.push(`${failed} files could not be parsed.`);
  say('parse', `${Object.values(files).filter((f) => f.parsed).length.toLocaleString('en')} source files parsed`, true);

  say('trace', 'Resolving imports between files');
  resolveImports(files, contents, manifests, byName);
  for (const dep of dependencies) {
    const key = dep.name.toLowerCase();
    const aliases: Record<string, string> = { pyjwt: 'jwt', 'psycopg2-binary': 'psycopg2', 'sentry-sdk': 'sentry_sdk', djangorestframework: 'rest_framework', pyyaml: 'yaml', 'beautifulsoup4': 'bs4', pillow: 'pil' };
    const mod = aliases[key] ?? key.replace(/-/g, dep.ecosystem === 'pypi' ? '_' : '-');
    for (const f of Object.values(files)) if (f.imports.some((i) => i.external && (i.external.toLowerCase() === mod || (dep.ecosystem === 'go' && i.external.startsWith(dep.name))))) dep.usedBy.push(f.path);
  }
  const edgeCount = Object.values(files).reduce((s, f) => s + f.imports.reduce((t, i) => t + i.targets.length, 0), 0);
  say('trace', `${edgeCount.toLocaleString('en')} file-to-file relationships`, true);

  say('entry', 'Looking for entry points and routes');
  const routes = await detectRoutes(files, contents);
  const routeFiles = new Set(routes.map((r) => r.file));
  for (const f of Object.values(files)) {
    const c = classify(f, contents[f.path], routeFiles.has(f.path));
    Object.assign(f, { category: c.category, categoryReason: c.reason, categoryEvidence: c.evidence });
  }
  const entryPoints = detectEntryPoints(files, contents, manifests);
  const entrySet = new Set(entryPoints.map((e) => e.path));
  for (const f of Object.values(files)) {
    f.score = f.parsed ? f.importedBy.length * 3 + Math.min(f.imports.filter((i) => i.targets.length).length, 10) + (entrySet.has(f.path) ? 25 : 0) + (routeFiles.has(f.path) ? 10 : 0) + Math.min(f.symbols.length, 12) / 2 + priority(f.path) / 100 - (f.isTest ? 100 : 0) : 0;
  }
  const models = detectModels(files, contents);
  say('entry', `${entryPoints.length} entry points, ${routes.length} routes`, true);

  say('graph', 'Grouping modules by role');
  const graph = buildGraphs(files, contents, routes);
  say('graph', `${graph.high.nodes.length} areas, ${graph.detail.nodes.length} modules`, true);

  say('explain', 'Tracing flows and writing the onboarding guide');
  const flows = buildFlows(files, contents, entryPoints, routes);
  if (!languages.length) limitations.push('No source code in a recognised programming language was found.');
  const unsupported = languages.filter((l) => !PARSED.has(l.name) && !['HTML', 'CSS', 'SCSS', 'SQL', 'Prisma', 'Shell'].includes(l.name));
  if (unsupported.length) limitations.push(`${unsupported.map((l) => l.name).join(', ')} files are listed and viewable but not statically analysed.`);
  limitations.push('Analysis is static: nothing is executed, so dynamic imports, reflection, dependency injection and runtime configuration may be missed.');

  const sources = got.tree.filter((t) => SOURCE_FILE.test(t.path) && t.skipReason !== 'vendor or build output' && t.skipReason !== 'generated');
  const parsed = sources.filter((t) => files[t.path]?.parsed).length;
  const unsupportedCount = sources.filter((t) => !PARSED.has(languageOf(t.path))).length;
  const coverage = { parsed, total: sources.length, unsupported: unsupportedCount, overLimit: Math.max(0, sources.length - parsed - unsupportedCount) };
  if (dir) limitations.push(`Only the folder ${dir}/ was analysed, so links to and from the rest of the repository are not shown.`);
  const base = {
    coverage, folders: got.folders,
    version: ANALYSIS_VERSION, meta, analyzedAt: new Date().toISOString(), durationMs: 0, tree: got.tree, files, contents, languages, frameworks,
    configFiles: paths.filter((p) => isConfigFile(p) && !TEST_PATH.test(p)).slice(0, 60), manifests, dependencies, entryPoints, routes, models, graph, flows, limitations, redactions: got.redactions,
  };
  const result: Analysis = { ...base, ...narrate(base) };
  result.durationMs = Date.now() - started;
  say('explain', 'Done', true);
  return result;
}

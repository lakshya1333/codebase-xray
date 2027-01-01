/** "Where do I start for this task?": keyword retrieval, grouped by file and put in a reading order. */
import { retrieve, tokens } from '../ai/retrieval';
import type { Analysis, Category } from '../types';
import { impactOf } from './impact';

const FILLER = new Set('add create make new implement build change update fix support allow enable remove delete improve want need feature user users a an the to for of in on with when should can could please our my some how what where why does work this that it is be'.split(' '));

export interface TaskFile { path: string; category: Category; reasons: string[]; line: number; endLine?: number; strength: 'strong' | 'possible'; dependents: number }
export interface TaskPlan { terms: string[]; missing: string[]; files: TaskFile[]; tests: string[] }

// Read what is stored first, then the rules, then how it is exposed, then the screens.
const LAYER: Record<Category, number> = { database: 0, config: 1, shared: 2, auth: 3, service: 4, integration: 4, module: 5, backend: 5, api: 6, frontend: 7, test: 8 };

export function planTask(a: Analysis, task: string): TaskPlan {
  const terms = [...new Set(tokens(task).filter((t) => !FILLER.has(t)))].slice(0, 12);
  if (!terms.length) return { terms, missing: [], files: [], tests: [] };
  const has = new Map<string, Set<string>>();
  const words = (p: string) => has.get(p) ?? has.set(p, new Set(tokens(`${p} ${a.contents[p]}`))).get(p)!;
  // Old migrations repeat every field name but are rarely what you edit.
  const old = /(^|\/)(migrations|alembic\/versions)\//;
  const wantsMigration = terms.some((t) => t === 'migration');
  const code = Object.keys(a.files).filter((p) => (a.files[p].parsed || /\.(prisma|sql)$/.test(p)) && (wantsMigration || !old.test(p)));
  const missing = terms.filter((t) => !code.some((p) => words(p).has(t)));

  const hits = retrieve(a, terms.join(' '), { limit: 30, budget: 120_000 });
  const byFile = new Map<string, (typeof hits)[number]>();
  for (const h of hits) if (code.includes(h.path) && (byFile.get(h.path)?.score ?? -1) < h.score) byFile.set(h.path, h);

  const ranked = [...byFile.values()].map((h) => {
    const info = a.files[h.path];
    const inName = terms.filter((t) => tokens(h.path).includes(t));
    const symbols = info.symbols.filter((s) => tokens(s.name).some((t) => terms.includes(t))).slice(0, 3);
    const mentioned = terms.filter((t) => words(h.path).has(t));
    const routes = a.routes.filter((r) => r.file === h.path && tokens(`${r.path} ${r.handler}`).some((t) => terms.includes(t))).slice(0, 3);
    const value = mentioned.length * 2 + inName.length * 4 + symbols.length * 3 + routes.length * 4 + Math.min(h.score, 20) / 4;
    return { h, info, inName, symbols, mentioned, routes, value };
  }).filter((x) => x.mentioned.length || x.inName.length);
  const tests = ranked.filter((x) => x.info.isTest).sort((x, y) => y.value - x.value).slice(0, 4).map((x) => x.h.path);
  const chosen = ranked.filter((x) => !x.info.isTest).sort((x, y) => y.value - x.value).slice(0, 8);
  const set = new Set(chosen.map((x) => x.h.path));

  const files: TaskFile[] = chosen.map(({ h, info, inName, symbols, mentioned, routes }) => {
    const reasons: string[] = [];
    if (routes.length) reasons.push(`Declares ${routes.map((r) => `${r.method} ${r.path}`).join(', ')}`);
    if (symbols.length) reasons.push(`Defines ${symbols.map((s) => s.name).join(', ')}`);
    if (inName.length) reasons.push(`Path contains “${inName.join('”, “')}”`);
    if (mentioned.length) reasons.push(`Mentions “${mentioned.join('”, “')}”`);
    const uses = [...new Set(info.imports.flatMap((i) => i.targets))].filter((p) => set.has(p));
    if (uses.length) reasons.push(`Imports ${uses.map((p) => p.split('/').pop()).join(', ')} from this list`);
    const line = routes[0]?.line ?? symbols[0]?.line;
    return {
      path: h.path, category: info.category, reasons, line: line ?? h.start, endLine: routes[0]?.endLine ?? symbols[0]?.endLine ?? (line ? undefined : h.end),
      strength: routes.length || symbols.length || inName.length ? 'strong' : 'possible', dependents: impactOf(a, [h.path]).dependents.length,
    };
  });
  files.sort((x, y) => Number(x.strength === 'possible') - Number(y.strength === 'possible') || LAYER[x.category] - LAYER[y.category]);
  return { terms, missing, files, tests };
}

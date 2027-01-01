import path from 'node:path';
import type { EntryPoint, FileInfo, Finding, Manifest } from '../types';
import { TEST_PATH } from './filter';

const posix = path.posix;

/** True when the line sits inside a triple-quoted string. */
const insideDocstring = (src: string, ln: number) => (src.split('\n').slice(0, ln - 1).join('\n').match(/"""|\'\'\'/g)?.length ?? 0) % 2 === 1;

export function detectEntryPoints(files: Record<string, FileInfo>, contents: Record<string, string>, manifests: Manifest[]): EntryPoint[] {
  const out = new Map<string, EntryPoint>();
  const has = (p: string) => Object.prototype.hasOwnProperty.call(files, p);
  const add = (e: EntryPoint) => { if (has(e.path) && !out.has(e.path) && !TEST_PATH.test(e.path)) out.set(e.path, e); };

  for (const [p, f] of Object.entries(files)) {
    if (!f.parsed || TEST_PATH.test(p)) continue;
    const src = contents[p];
    const find = (re: RegExp) => { const m = re.exec(src); return m ? src.slice(0, m.index).split('\n').length : 0; };
    let l: number;
    if ((f.language === 'TypeScript' || f.language === 'JavaScript') && (l = find(/\b(app|server|fastify|httpServer)\.listen\s*\(|\bserve\(\s*\{\s*fetch|Bun\.serve\(/))) add({ path: p, line: l, kind: 'server', evidence: 'verified', reason: 'Starts an HTTP server.' });
    else if ((f.language === 'TypeScript' || f.language === 'JavaScript') && (l = find(/\b(createRoot|hydrateRoot)\s*\(|ReactDOM\.render\s*\(|createApp\([^)]*\)[\s\S]{0,80}\.mount\(|bootstrapApplication\(|bootstrapModule\(/))) add({ path: p, line: l, kind: 'web', evidence: 'verified', reason: 'Mounts the user interface.' });
    else if (f.language === 'Python' && (l = find(/^(\w+\s*=\s*(FastAPI\(|Flask\(__name__)| {4}app\s*=\s*(FastAPI\(|Flask\(__name__))/m)) && !/^\s*(>>>|\.\.\.)/m.test(src.split('\n')[l - 1] ?? '') && !insideDocstring(src, l)) add({ path: p, line: l, kind: 'server', evidence: 'verified', reason: 'Creates the web application object.' });
    else if (f.language === 'Python' && (l = find(/^if __name__\s*==\s*['"]__main__['"]/m))) add({ path: p, line: l, kind: 'script', evidence: 'verified', reason: 'Runs when executed directly.' });
    else if (f.language === 'Python' && /(^|\/)(manage|wsgi|asgi)\.py$/.test(p)) add({ path: p, kind: 'server', evidence: 'static', reason: 'Django management or server entry.' });
    else if (f.language === 'Java' && (l = find(/public\s+static\s+void\s+main\s*\(/))) add({ path: p, line: l, kind: /@SpringBootApplication/.test(src) ? 'server' : 'script', evidence: 'verified', reason: /@SpringBootApplication/.test(src) ? 'Spring Boot application main method.' : 'Declares a main method.' });
    else if (f.language === 'Go' && /^package main\b/m.test(src) && (l = find(/^func main\(\)/m))) add({ path: p, line: l, kind: /ListenAndServe|\.Run\(/.test(src) ? 'server' : 'cli', evidence: 'verified', reason: 'Go main function.' });
    else if (f.language === 'Rust' && (l = find(/^(pub\s+)?(async\s+)?fn main\(/m))) add({ path: p, line: l, kind: p.endsWith('build.rs') ? 'script' : 'cli', evidence: 'verified', reason: p.endsWith('build.rs') ? 'Cargo build script.' : 'Rust main function.' });
    else if ((f.language === 'C++' || f.language === 'C') && (l = find(/^\s*int\s+main\s*\(/m))) add({ path: p, line: l, kind: 'cli', evidence: 'verified', reason: 'main function.' });
  }

  // Next.js has no single main file: the root layout and page are where rendering begins.
  for (const p of Object.keys(files)) {
    if (/(^|\/)(src\/)?app\/(layout|page)\.(t|j)sx?$/.test(p) && manifests.some((m) => m.ecosystem === 'npm'))
      add({ path: p, kind: 'web', evidence: 'static', reason: 'Next.js App Router root convention.' });
    if (/(^|\/)(src\/)?pages\/(_app|index)\.(t|j)sx?$/.test(p)) add({ path: p, kind: 'web', evidence: 'static', reason: 'Next.js Pages Router convention.' });
  }

  // package.json: what the start scripts and published entry fields point at.
  for (const m of manifests.filter((m) => m.ecosystem === 'npm')) {
    const dir = posix.dirname(m.path) === '.' ? '' : posix.dirname(m.path) + '/';
    const tryFile = (spec: string) => {
      const n = posix.normalize(dir + spec);
      const src = n.replace(/^((?:.*\/)?)(dist|build|lib|out)\//, '$1src/');
      for (const c of [n, src]) for (const e of ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.js']) {
        const cand = c.replace(/\.(m|c)?js$/, e && e !== '' ? '' : '$&') + e;
        if (has(cand)) return cand;
        if (has(c.replace(/\.js$/, '.ts'))) return c.replace(/\.js$/, '.ts');
      }
      return undefined;
    };
    for (const [name, cmd] of Object.entries(m.scripts)) {
      if (!/^(start|dev|serve|start:\w+)$/.test(name)) continue;
      const file = /(?:node|nodemon|ts-node|tsx|ts-node-dev|bun)\s+(?:-{1,2}\S+\s+)*([\w./-]+)/.exec(cmd)?.[1];
      const t = file && tryFile(file);
      if (t) add({ path: t, kind: 'server', evidence: 'verified', reason: `Run by the “${name}” script.` });
    }
    try {
      const j = JSON.parse(contents[m.path]);
      const main = typeof j.exports === 'string' ? j.exports : j.source ?? j.module ?? j.main ?? j.exports?.['.']?.import ?? j.exports?.['.']?.default;
      const t = typeof main === 'string' ? tryFile(main) : undefined;
      if (t) add({ path: t, kind: 'library', evidence: 'verified', reason: `Public entry declared in ${m.path}.` });
      const bins = typeof j.bin === 'string' ? [j.bin] : Object.values(j.bin ?? {});
      for (const b of bins as string[]) { const bt = tryFile(b); if (bt) add({ path: bt, kind: 'cli', evidence: 'verified', reason: 'Declared as a command-line binary.' }); }
    } catch { /* unreadable manifest is reported elsewhere */ }
  }

  for (const p of Object.keys(files)) {
    if (/(^|\/)Program\.cs$/.test(p)) add({ path: p, kind: 'server', evidence: 'inferred', reason: 'Conventional .NET entry file.' });
    else if (/(^|\/)public\/index\.php$/.test(p)) add({ path: p, kind: 'web', evidence: 'inferred', reason: 'Conventional PHP front controller.' });
    else if (/(^|\/)(config\.ru|config\/application\.rb)$/.test(p)) add({ path: p, kind: 'server', evidence: 'inferred', reason: 'Conventional Ruby application entry.' });
  }

  // Libraries with no explicit declaration.
  if (![...out.values()].some((e) => e.kind !== 'script')) for (const p of Object.keys(files)) {
    if (/^(src\/)?(index|main|lib|__init__|mod)\.[a-z]+$|^[\w-]+\/__init__\.py$|^src\/[\w-]+\/__init__\.py$|^src\/lib\.rs$/.test(p)) add({ path: p, kind: 'library', evidence: 'inferred', reason: 'Conventional package entry file name.' });
  }
  if (![...out.values()].some((e) => e.kind !== 'script')) {
    // Go libraries: the file named after the module, else doc.go.
    const mod = /^module\s+(\S+)/m.exec(contents['go.mod'] ?? '')?.[1]?.split('/').filter((s) => !/^v\d+$/.test(s)).pop();
    for (const p of [`${mod}.go`, 'doc.go']) if (mod && has(p)) add({ path: p, kind: 'library', evidence: 'inferred', reason: 'Root file of a Go package.' });
  }
  const order = { server: 0, web: 1, cli: 2, library: 3, script: 4 };
  // Benchmarks, docs and tooling have main files too; show them only when there is nothing else.
  const peripheral = (e: EntryPoint) => /(^|\/)(bench[\w-]*|benchmarks|docs?|Documentation|test[\w-]+|tools|scripts|demo)\//i.test(e.path);
  const all = [...out.values()];
  const core = all.filter((e) => !peripheral(e));
  return (core.some((e) => e.kind !== 'script') ? core : all).sort((a, b) => order[a.kind] - order[b.kind] || a.path.split('/').length - b.path.split('/').length).slice(0, 14);
}

const FRAMEWORKS: [string, string][] = [
  ['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['svelte', 'Svelte'], ['@angular/core', 'Angular'], ['express', 'Express'], ['fastify', 'Fastify'], ['koa', 'Koa'], ['hono', 'Hono'],
  ['@nestjs/core', 'NestJS'], ['electron', 'Electron'], ['@prisma/client', 'Prisma'], ['mongoose', 'Mongoose'], ['drizzle-orm', 'Drizzle'], ['tailwindcss', 'Tailwind CSS'], ['vite', 'Vite'],
  ['fastapi', 'FastAPI'], ['django', 'Django'], ['djangorestframework', 'Django REST Framework'], ['flask', 'Flask'], ['sqlmodel', 'SQLModel'], ['sqlalchemy', 'SQLAlchemy'],
  ['org.springframework.boot', 'Spring Boot'], ['github.com/gin-gonic/gin', 'Gin'], ['github.com/spf13/cobra', 'Cobra'], ['axum', 'Axum'], ['actix-web', 'Actix Web'], ['tokio', 'Tokio'],
];

export function detectFrameworks(deps: { name: string; manifest: string; dev: boolean }[], contents: Record<string, string>) {
  return FRAMEWORKS.flatMap(([dep, name]) => {
    const d = deps.find((d) => d.name.toLowerCase() === dep || (dep === 'org.springframework.boot' && d.name.startsWith(dep + ':')));
    if (!d) return [];
    const ln = contents[d.manifest]?.split('\n').findIndex((l) => l.toLowerCase().includes(dep === 'org.springframework.boot' ? 'spring-boot' : dep)) ?? -1;
    return [{ name, evidence: 'verified' as const, source: { path: d.manifest, line: ln >= 0 ? ln + 1 : undefined } }];
  });
}

export const isConfigFile = (p: string) =>
  /(^|\/)(package\.json|tsconfig[\w.-]*\.json|[\w.-]+\.config\.(js|ts|mjs|cjs)|pyproject\.toml|requirements[\w-]*\.txt|setup\.(py|cfg)|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Dockerfile[\w.-]*|(docker-)?compose[\w.-]*\.ya?ml|Makefile|CMakeLists\.txt|\.env\.(example|sample|template)|alembic\.ini|schema\.prisma|application\.(properties|ya?ml)|\.github\/workflows\/[\w.-]+\.ya?ml|vercel\.json|turbo\.json|nx\.json|pnpm-workspace\.yaml)$/i.test(p);

/** Setup instructions pulled from real files: scripts, env examples, containers. */
export function setupSteps(contents: Record<string, string>, manifests: Manifest[]): Finding[] {
  const out: Finding[] = [];
  const add = (text: string, p: string, line?: number) => out.push({ text, evidence: 'verified', refs: [{ path: p, line }] });
  const rootFirst = [...manifests].sort((a, b) => a.path.split('/').length - b.path.split('/').length).slice(0, 5);
  for (const m of rootFirst) {
    const dir = m.path.includes('/') ? ` (in ${posix.dirname(m.path)}/)` : '';
    if (m.ecosystem === 'npm') {
      const pm = m.packageManager.split(' ')[0];
      let engines = '';
      try { engines = JSON.parse(contents[m.path]).engines?.node ?? ''; } catch { /* ignore */ }
      if (engines) add(`Requires Node.js ${engines}${dir}.`, m.path);
      add(`Install dependencies with \`${pm} install\`${dir}.`, m.path);
      const s = ['dev', 'start', 'build', 'test'].filter((k) => m.scripts[k]);
      if (s.length) add(`Available scripts${dir}: ${s.map((k) => `\`${pm} run ${k}\` → ${m.scripts[k].slice(0, 80)}`).join('; ')}.`, m.path);
    } else if (m.packageManager === 'pip') add(m.path.endsWith('.txt') ? `Install Python packages with \`pip install -r ${m.path}\`.` : `Install the Python project with \`pip install -e .\`${dir}.`, m.path);
    else if (m.packageManager === 'uv') add(`Install with \`uv sync\`${dir}.`, m.path);
    else if (m.packageManager === 'poetry') add(`Install with \`poetry install\`${dir}.`, m.path);
    else if (m.ecosystem === 'go') add(`Fetch modules with \`go mod download\`${dir}.`, m.path);
    else if (m.ecosystem === 'cargo') add(`Build with \`cargo build\`${dir}.`, m.path);
    else if (m.packageManager === 'Maven') add(`Build with \`./mvnw package\` or \`mvn package\`${dir}.`, m.path);
    else if (m.packageManager === 'Gradle') add(`Build with \`./gradlew build\`${dir}.`, m.path);
  }
  for (const p of Object.keys(contents)) {
    if (/(^|\/)\.env(\.(example|sample|template))$/.test(p)) {
      const keys = [...contents[p].matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*=/gm)].map((m) => m[1]);
      if (keys.length) add(`Set environment variables listed in ${p}: ${keys.slice(0, 12).join(', ')}${keys.length > 12 ? `, and ${keys.length - 12} more` : ''}.`, p);
    } else if (/^(docker-)?compose[\w.-]*\.ya?ml$/.test(p)) add(`Containers are defined in ${p}; \`docker compose up\` starts them.`, p);
  }
  return out.slice(0, 10);
}

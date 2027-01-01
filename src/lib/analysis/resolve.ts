import path from 'node:path';
import type { FileInfo, Manifest } from '../types';

const posix = path.posix;
const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];

function looseJson(text: string): any {
  try { return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/.*$/gm, (_m, s) => s ?? '').replace(/,(\s*[}\]])/g, '$1')); }
  catch { return null; }
}

/** Fills `targets` / `external` on every import. Only files that exist in the repository become targets. */
export function resolveImports(
  files: Record<string, FileInfo>,
  contents: Record<string, string>,
  _manifests: Manifest[],
  byName: Record<string, { namespace?: string; refs: Record<string, number[]> }> = {},
) {
  const all = Object.keys(files);
  const has = (p: string) => Object.prototype.hasOwnProperty.call(files, p);

  // JS: tsconfig path aliases and workspace package names.
  const aliases: { dir: string; prefix: string; suffix: string; targets: string[]; base: string }[] = [];
  const workspaces: { name: string; dir: string; main?: string }[] = [];
  for (const [p, text] of Object.entries(contents)) {
    const file = posix.basename(p), dir = posix.dirname(p) === '.' ? '' : posix.dirname(p) + '/';
    if (/^(ts|js)config(\.[\w-]+)?\.json$/.test(file)) {
      const o = looseJson(text)?.compilerOptions;
      if (!o?.paths && !o?.baseUrl) continue;
      const base = posix.join(dir || '.', o.baseUrl ?? '.');
      for (const [k, v] of Object.entries((o.paths ?? {}) as Record<string, string[]>)) {
        const [prefix, suffix = ''] = k.split('*');
        aliases.push({ dir, prefix, suffix, targets: v, base });
      }
      if (o.baseUrl) aliases.push({ dir, prefix: '', suffix: '', targets: ['*'], base });
    } else if (file === 'package.json') {
      const j = looseJson(text);
      if (j?.name && dir) workspaces.push({ name: j.name, dir, main: j.source ?? j.main });
    }
  }
  const tryJs = (p: string): string | undefined => {
    const n = posix.normalize(p).replace(/^\.\//, '');
    for (const e of JS_EXT) if (has(n + e)) return n + e;
    const noExt = n.replace(/\.(m|c)?jsx?$/, '');
    if (noExt !== n) for (const e of ['.ts', '.tsx']) if (has(noExt + e)) return noExt + e;
    return undefined;
  };

  // Python: every directory that could be an import root.
  const pyIndex = new Map<string, string[]>();
  for (const f of all.filter((f) => f.endsWith('.py'))) {
    const parts = f.replace(/(\/__init__)?\.py$/, '').split('/');
    for (let i = 0; i < parts.length; i++) {
      const key = parts.slice(i).join('.');
      if (!pyIndex.has(key)) pyIndex.set(key, []);
      pyIndex.get(key)!.push(f);
    }
  }
  const nearest = (cands: string[] | undefined, from: string) => {
    if (!cands?.length) return undefined;
    const shared = (a: string) => { const x = a.split('/'), y = from.split('/'); let i = 0; while (i < x.length && x[i] === y[i]) i++; return i; };
    return [...cands].sort((a, b) => shared(b) - shared(a) || a.length - b.length)[0];
  };

  // Java: fully-qualified name and package indexes.
  const javaByName = new Map<string, string>();
  const javaPkg = new Map<string, string[]>();
  for (const f of all.filter((f) => /\.(java|kt)$/.test(f))) {
    const pkg = /^\s*package\s+([\w.]+)/m.exec(contents[f])?.[1];
    if (!pkg) continue;
    javaByName.set(`${pkg}.${posix.basename(f).replace(/\.\w+$/, '')}`, f);
    if (!javaPkg.has(pkg)) javaPkg.set(pkg, []);
    javaPkg.get(pkg)!.push(f);
  }

  const goModules = Object.entries(contents).filter(([p]) => posix.basename(p) === 'go.mod')
    .map(([p, t]) => ({ dir: posix.dirname(p) === '.' ? '' : posix.dirname(p) + '/', mod: /^module\s+(\S+)/m.exec(t)?.[1] ?? '' })).filter((m) => m.mod);

  const crates = new Map<string, string>();
  for (const [p, t] of Object.entries(contents)) {
    if (posix.basename(p) !== 'Cargo.toml') continue;
    const name = /\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(t)?.[1];
    const dir = posix.dirname(p) === '.' ? '' : posix.dirname(p) + '/';
    if (name && has(`${dir}src/lib.rs`)) crates.set(name.replace(/-/g, '_'), `${dir}src/lib.rs`);
  }

  for (const info of Object.values(files)) {
    const from = info.path, dir = posix.dirname(from);
    for (const imp of info.imports) {
      const spec = imp.spec;
      const found = new Set<string>();
      if (['TypeScript', 'JavaScript', 'Vue', 'Svelte', 'Astro'].includes(info.language)) {
        if (spec.startsWith('.')) { const t = tryJs(posix.join(dir, spec)); if (t) found.add(t); }
        else {
          const applicable = aliases.filter((a) => from.startsWith(a.dir) && spec.startsWith(a.prefix) && spec.endsWith(a.suffix))
            .sort((a, b) => b.dir.length - a.dir.length || b.prefix.length - a.prefix.length);
          for (const a of applicable) {
            const mid = spec.slice(a.prefix.length, spec.length - a.suffix.length);
            const t = a.targets.map((x) => tryJs(posix.join(a.base, x.replace('*', mid)))).find(Boolean);
            if (t) { found.add(t); break; }
          }
          if (!found.size) {
            const ws = workspaces.find((w) => spec === w.name || spec.startsWith(w.name + '/'));
            if (ws) {
              const rest = spec.slice(ws.name.length + 1);
              const t = rest ? tryJs(ws.dir + rest) ?? tryJs(ws.dir + 'src/' + rest)
                : tryJs(ws.dir + 'src/index') ?? tryJs(ws.dir + 'index') ?? (ws.main ? tryJs(posix.join(ws.dir, ws.main)) : undefined);
              if (t) found.add(t);
            }
          }
          if (!found.size && !/^(\.|\/|@\/|~\/|#|node:)/.test(spec)) imp.external = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        }
      } else if (info.language === 'Python') {
        const dots = /^\.*/.exec(spec)![0].length;
        const rest = spec.slice(dots);
        const lookup = (mod: string): string | undefined => {
          if (dots) {
            let d = dir;
            for (let i = 1; i < dots; i++) d = posix.dirname(d);
            const p = posix.join(d, ...mod.split('.').filter(Boolean));
            return has(p + '.py') ? p + '.py' : has(posix.join(p, '__init__.py')) ? posix.join(p, '__init__.py') : undefined;
          }
          return nearest(pyIndex.get(mod), from);
        };
        // `from pkg import submodule` should point at the submodule, not just the package.
        let unresolvedNames = false;
        for (const n of imp.names) {
          if (n.imported === '*') { unresolvedNames = true; continue; }
          const sub = lookup(rest ? `${rest}.${n.imported}` : n.imported);
          // Guard against matching an unrelated file by bare name.
          if (sub && (dots || rest)) found.add(sub); else unresolvedNames = true;
        }
        if (unresolvedNames || !imp.names.length) { const m = lookup(rest); if (m) found.add(m); }
        if (!found.size && !dots) imp.external = rest.split('.')[0];
      } else if (info.language === 'Java' || info.language === 'Kotlin') {
        if (spec.endsWith('.*')) for (const f of javaPkg.get(spec.slice(0, -2)) ?? []) found.add(f);
        else { const f = javaByName.get(spec) ?? javaByName.get(spec.split('.').slice(0, -1).join('.')); if (f) found.add(f); }
        if (!found.size && !/^javax?\./.test(spec)) imp.external = spec.split('.').slice(0, 3).join('.');
      } else if (info.language === 'Go') {
        const m = goModules.find((g) => spec === g.mod || spec.startsWith(g.mod + '/'));
        if (m) {
          const d = posix.join(m.dir || '.', spec.slice(m.mod.length + 1) || '.');
          all.filter((f) => f.endsWith('.go') && !f.endsWith('_test.go') && posix.dirname(f) === d).slice(0, 12).forEach((f) => found.add(f));
        } else if (spec.includes('.')) imp.external = spec;
      } else if (info.language === 'Rust') {
        const isRoot = /(^|\/)(main|lib|mod)\.rs$/.test(from);
        const self = isRoot ? dir : from.replace(/\.rs$/, '');
        const srcIdx = from.lastIndexOf('src/');
        const crate = srcIdx >= 0 ? from.slice(0, srcIdx + 3) : dir;
        const tryMod = (d: string, segs: string[]) => {
          for (let n = segs.length; n > 0; n--) {
            const p = posix.join(d, ...segs.slice(0, n));
            if (has(p + '.rs')) return p + '.rs';
            if (has(p + '/mod.rs')) return p + '/mod.rs';
          }
          return undefined;
        };
        if (spec.startsWith('mod:')) { const t = tryMod(self, [spec.slice(4)]); if (t) found.add(t); }
        else {
          const segs = spec.split('::{')[0].split('::').filter((s) => s && s !== '*');
          const head = segs[0];
          const t = head === 'crate' ? tryMod(crate, segs.slice(1)) : head === 'super' ? tryMod(posix.dirname(self), segs.slice(1)) : head === 'self' ? tryMod(self, segs.slice(1)) : undefined;
          const root = head === 'crate' ? [posix.join(crate, 'lib.rs'), posix.join(crate, 'main.rs')].find(has) : undefined;
          if (t ?? root) found.add((t ?? root)!);
          else if (head && crates.has(head)) found.add(tryMod(posix.dirname(crates.get(head)!), segs.slice(1)) ?? crates.get(head)!);
          else if (head && !['crate', 'super', 'self', 'std', 'core', 'alloc'].includes(head)) imp.external = head.replace(/_/g, '-');
          const last = segs[segs.length - 1];
          if (last) imp.names = [{ imported: last, local: last }];
        }
      } else if (info.language === 'C#') {
        // A namespace is not a file: edges come from the type names actually used (below).
        if (!Object.values(byName).some((x) => x.namespace === spec || x.namespace?.startsWith(spec + '.'))) imp.external = spec.split('.').slice(0, 2).join('.');
      } else if (info.language === 'PHP') {
        if (spec.startsWith('file:')) {
          const s = spec.slice(5).replace(/^\//, '');
          const hit = [posix.join(dir, s), s].find(has);
          if (hit) found.add(hit);
        } else {
          const parts = spec.split('\\'), cls = parts.pop()!, ns = parts.join('\\');
          const hit = all.find((f) => files[f].language === 'PHP' && byName[f]?.namespace === ns && files[f].symbols.some((s) => s.name === cls && s.kind !== 'method'));
          if (hit) found.add(hit); else imp.external = spec.split('\\').slice(0, 2).join('/');
        }
      } else if (info.language === 'Ruby') {
        const rel = spec.startsWith('rel:');
        const s = (rel ? spec.slice(4) : spec).replace(/\.rb$/, '') + '.rb';
        const hit = rel ? [posix.join(dir, s)].find(has) : nearest(all.filter((f) => f === `lib/${s}` || f.endsWith(`/lib/${s}`)), from);
        if (hit) found.add(hit); else if (!rel) imp.external = spec.split('/')[0];
      } else {
        // C / C++
        const sys = spec.startsWith('<');
        const s = sys ? spec.slice(1) : spec;
        const local = has(posix.join(dir, s)) ? posix.join(dir, s) : nearest(all.filter((f) => f === s || f.endsWith('/' + s)), from);
        if (local) found.add(local); else if (s.includes('/')) imp.external = s.split('/')[0];
      }
      found.delete(from);
      imp.targets = [...found];
    }

    // Java classes in the same package need no import statement.
    if (info.language === 'Java') {
      const pkg = /^\s*package\s+([\w.]+)/m.exec(contents[from])?.[1];
      for (const sib of javaPkg.get(pkg ?? '') ?? []) {
        const name = posix.basename(sib, '.java');
        if (sib !== from && info.typed[`type:${name}`]) {
          const at = contents[from].split('\n').findIndex((l) => new RegExp(`\\b${name}\\b`).test(l));
          info.imports.push({ spec: `(same package) ${name}`, line: at + 1, names: [{ imported: name, local: name, uses: contents[from].split('\n').flatMap((l, n) => (new RegExp(`\\b${name}\\b`).test(l) && !/^\s*(\/\/|\*|import )/.test(l) ? [n + 1] : [])).slice(0, 20) }], targets: [sib] });
        }
      }
    }
  }
  linkByName(files, byName);
  for (const info of Object.values(files)) {
    for (const t of new Set(info.imports.flatMap((i) => i.targets))) files[t].importedBy.push(info.path);
  }
}

/** C#, PHP and Ruby can use a class without importing its file, so link the names that are actually used. */
function linkByName(files: Record<string, FileInfo>, byName: Record<string, { namespace?: string; refs: Record<string, number[]> }>) {
  const declared = new Map<string, string[]>();
  for (const f of Object.values(files)) {
    if (!['C#', 'PHP', 'Ruby'].includes(f.language)) continue;
    for (const s of f.symbols) if (s.kind === 'class' || s.kind === 'type') {
      const key = `${f.language}:${s.name}`;
      (declared.get(key) ?? declared.set(key, []).get(key)!).push(f.path);
    }
  }
  for (const [from, { namespace = '', refs }] of Object.entries(byName)) {
    const info = files[from];
    const linked = new Set(info.imports.flatMap((i) => i.targets));
    const usings = new Set(info.imports.map((i) => i.spec));
    for (const [name, lines] of Object.entries(refs)) {
      if (info.symbols.some((s) => s.name === name && s.kind !== 'method')) continue;
      let candidates = (declared.get(`${info.language}:${name}`) ?? []).filter((p) => p !== from);
      if (info.language !== 'Ruby') candidates = candidates.filter((p) => {
        const ns = byName[p]?.namespace ?? '';
        return ns === namespace || (info.language === 'C#' && (usings.has(ns) || namespace.startsWith(ns + '.') || !ns));
      });
      // Too many same-named classes means we cannot tell which one is meant.
      if (!candidates.length || candidates.length > (info.language === 'C#' ? 4 : 1)) continue;
      const targets = candidates.filter((p) => !linked.has(p));
      if (targets.length) info.imports.push({ spec: `(uses) ${name}`, line: lines[0], names: [{ imported: name, local: name, uses: lines }], targets });
      for (const i of info.imports) for (const b of i.names) if (b.imported === name && !b.uses?.length && i.targets.some((t) => candidates.includes(t))) b.uses = lines;
    }
  }
}

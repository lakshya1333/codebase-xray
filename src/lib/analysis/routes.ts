import path from 'node:path';
import type { Node } from 'web-tree-sitter';
import type { DataModel, FileInfo, Route } from '../types';
import { endLine, kids, line, parseTree, unquote, walk } from './parse';
import { TEST_PATH } from './filter';

const posix = path.posix;
const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all'];
const AUTHY = /auth|jwt|guard|protect|require[_A-Z]?(user|login|admin|session)|login_?required|logged_?in|session_?required|get_?session_?user|permission|current_?(active_?)?user|superuser|verify_?token|IsAdmin|IsAuthenticated|PreAuthorize|Secured|RolesAllowed/i;
/** Login-form types carry credentials in; they do not require the caller to be signed in. */
const NOT_A_GUARD = /OAuth2PasswordRequestForm(Strict)?/g;

export const joinPath = (...parts: string[]) => {
  const s = parts.filter(Boolean).join('/').replace(/\/{2,}/g, '/');
  const clean = (s.startsWith('/') ? s : '/' + s).replace(/(.)\/$/, '$1');
  return clean;
};

function authFrom(names: string[]): Route['auth'] {
  const hit = names.find((n) => AUTHY.test(n.replace(NOT_A_GUARD, '')));
  if (!hit) return { required: 'unknown', evidence: 'unknown' };
  if (/optional|AllowAny|permitAll/i.test(hit)) return { required: 'optional', why: hit, evidence: 'inferred' };
  return { required: 'yes', why: hit, evidence: 'inferred' };
}

type Draft = Omit<Route, 'id' | 'auth'> & { router?: string; auth?: Route['auth'] };
interface Mount { parent: { file: string; name: string } | null; child: { file: string; name: string } ; prefix: string; middleware: string[]; condition?: string }

const strArg = (n: Node | null | undefined): string | null =>
  n && (n.type === 'string' || (n.type === 'template_string' && !n.text.includes('${'))) ? unquote(n.text) : null;

const argList = (call: Node) => kids(call.childForFieldName('arguments') ?? call).filter((c) => c.type !== 'comment');

function reqRes(fnText: string) {
  const uniq = (re: RegExp, fmt: (m: RegExpExecArray) => string) => [...new Set([...fnText.matchAll(re)].map((m) => fmt(m as unknown as RegExpExecArray)))].slice(0, 12);
  return {
    request: [
      ...uniq(/\breq(?:uest)?\.(body|query|params)(?:\??\.(\w+))/g, (m) => `${m[1]}.${m[2]}`),
      ...uniq(/\bsearchParams\.get\(\s*['"](\w+)['"]/g, (m) => `query.${m[1]}`),
      ...uniq(/\b(\w+)\s*=\s*await\s+req(?:uest)?\.(json|formData)\(\)/g, (m) => `${m[2]} body as ${m[1]}`),
      ...uniq(/\brequest\.(json|form|args)(?:\[|\.get\()\s*['"](\w+)['"]/g, (m) => `${m[1]}.${m[2]}`),
    ],
    response: [
      ...uniq(/\bstatus\((\d{3})\)|\bstatus:\s*(\d{3})|sendStatus\((\d{3})\)/g, (m) => `status ${m[1] ?? m[2] ?? m[3]}`),
      ...uniq(/\.json\(\s*\{\s*([A-Za-z_]\w*)/g, (m) => `json { ${m[1]}, … }`),
    ],
  };
}

async function jsRoutes(info: FileInfo, src: string, drafts: Draft[], mounts: Mount[]) {
  const server = info.imports.some((i) => /^(express|fastify|koa|koa-router|@koa\/router|hono|express-promise-router)$/.test(i.external ?? ''));
  const p = await parseTree(info.path, src);
  if (!p) return;
  const bind = new Map<string, { file: string; imported: string }>();
  for (const i of info.imports) for (const n of i.names) if (i.targets[0]) bind.set(n.local, { file: i.targets[0], imported: n.imported });

  const routers = new Map<string, string>(); // variable -> framework
  for (const [v, t] of Object.entries(info.typed)) {
    if (/^(express\.)?Router\(\)$/.test(t) || t === 'express()') routers.set(v, 'Express');
    else if (/^(fastify|Fastify)\(\)$/.test(t)) routers.set(v, 'Fastify');
    else if (t === 'Router' || t === 'Router()') routers.set(v, server ? 'Express' : 'router');
    else if (t === 'Hono') routers.set(v, 'Hono');
  }
  const nest = info.imports.some((i) => i.external === '@nestjs/common');

  walk(p.tree.rootNode, (n) => {
    if (nest && n.type === 'class_declaration') {
      const decorators = (node: Node) => {
        const out: Node[] = [];
        let prev = node.previousNamedSibling;
        while (prev?.type === 'decorator') { out.push(prev); prev = prev.previousNamedSibling; }
        out.push(...kids(node).filter((c) => c.type === 'decorator'));
        if (node.parent?.type === 'export_statement') out.push(...kids(node.parent).filter((c) => c.type === 'decorator'));
        return out;
      };
      const ctrl = decorators(n).find((d) => d.text.startsWith('@Controller'));
      if (!ctrl) return;
      const prefix = /\(\s*['"`]([^'"`]*)/.exec(ctrl.text)?.[1] ?? '';
      const classGuards = decorators(n).filter((d) => d.text.startsWith('@UseGuards')).map((d) => d.text.slice(1));
      for (const m of kids(n.childForFieldName('body')!)) {
        if (m.type !== 'method_definition') continue;
        const ds = decorators(m);
        for (const d of ds) {
          const v = /^@(Get|Post|Put|Patch|Delete|All)\(\s*(?:['"`]([^'"`]*))?/.exec(d.text);
          if (!v) continue;
          const mw = [...classGuards, ...ds.filter((x) => x.text.startsWith('@UseGuards')).map((x) => x.text.slice(1))];
          drafts.push({ method: v[1].toUpperCase(), path: joinPath(prefix, v[2] ?? ''), file: info.path, line: line(d), endLine: endLine(m),
            handler: `${n.childForFieldName('name')?.text}.${m.childForFieldName('name')?.text}`, middleware: mw, framework: 'NestJS', ...reqRes(m.text) });
        }
      }
      return;
    }
    if (n.type !== 'call_expression') return;
    const fn = n.childForFieldName('function');
    if (fn?.type !== 'member_expression') return;
    let object = fn.childForFieldName('object')!;
    const prop = fn.childForFieldName('property')!.text;
    let args = argList(n);
    // router.route('/x').get(a).post(b)
    let chainedPath: string | null = null;
    let probe: Node = object;
    while (probe.type === 'call_expression') {
      const f = probe.childForFieldName('function');
      if (f?.type !== 'member_expression') break;
      if (f.childForFieldName('property')?.text === 'route') { chainedPath = strArg(argList(probe)[0]); object = f.childForFieldName('object')!; break; }
      probe = f.childForFieldName('object')!;
    }
    let name: string;
    if (object.type === 'identifier') name = object.text;
    else {
      // Chains such as `export default Router().use('/api', api)` or `const api = Router().use(a).use(b)`.
      let root: Node = object;
      while (root.type === 'call_expression' && root.childForFieldName('function')?.type === 'member_expression') {
        const f = root.childForFieldName('function')!;
        if (/^express\.Router$/.test(f.text)) break;
        root = f.childForFieldName('object')!;
      }
      const isRouter = root.type === 'call_expression' && /^(express\.)?Router$|^express$/.test(root.childForFieldName('function')?.text ?? '');
      if (!server || !(isRouter || (root.type === 'identifier' && routers.has(root.text)))) return;
      if (root.type === 'identifier') name = root.text;
      else {
        let holder: Node | null = n;
        while (holder && holder.type !== 'variable_declarator' && holder.type !== 'export_statement') holder = holder.parent;
        name = holder?.type === 'variable_declarator' ? holder.childForFieldName('name')!.text : 'default';
        routers.set(name, 'Express');
      }
    }
    const looks = routers.has(name) || (server && /^(app|router|server|api|fastify|route[rs]?|\w+Router)$/i.test(name));
    if (!looks) return;
    const framework = routers.get(name) ?? (info.imports.some((i) => i.external === 'fastify') ? 'Fastify' : info.imports.some((i) => i.external === 'hono') ? 'Hono' : info.imports.some((i) => /koa/.test(i.external ?? '')) ? 'Koa' : 'Express');

    if (prop === 'use' || prop === 'register' || (prop === 'route' && framework === 'Hono')) {
      const prefix = strArg(args[0]) ?? '';
      const rest = strArg(args[0]) !== null ? args.slice(1) : args;
      const mw: string[] = [];
      for (const a of rest) {
        const id = a.type === 'identifier' ? a.text : a.type === 'member_expression' ? a.childForFieldName('object')?.text ?? '' : '';
        const req = a.type === 'call_expression' && a.childForFieldName('function')?.text === 'require' ? strArg(argList(a)[0]) : null;
        const target = req ? info.imports.find((i) => i.spec === req)?.targets[0] : bind.get(id)?.file;
        if (target) mounts.push({ parent: { file: info.path, name }, child: { file: target, name: bind.get(id)?.imported ?? 'default' }, prefix, middleware: [...mw] });
        else if (routers.has(a.text)) mounts.push({ parent: { file: info.path, name }, child: { file: info.path, name: a.text }, prefix, middleware: [...mw] });
        else mw.push(a.text.slice(0, 60));
      }
      return;
    }
    const isRouteObj = prop === 'route' && args[0]?.type === 'object';
    if (isRouteObj) {
      const text = args[0].text;
      const m = /method:\s*['"](\w+)/.exec(text)?.[1], u = /url:\s*['"]([^'"]+)/.exec(text)?.[1];
      if (m && u) drafts.push({ method: m, path: joinPath(u), file: info.path, line: line(n), endLine: endLine(n), handler: 'inline handler', middleware: [], framework, router: name, ...reqRes(text) });
      return;
    }
    if (!VERBS.includes(prop)) return;
    let routePath = chainedPath;
    if (routePath === null) {
      routePath = strArg(args[0]);
      if (routePath === null || !(routePath.startsWith('/') || routePath === '*' || routePath === '') || args.length < 2) return;
      args = args.slice(1);
    }
    const handler = args[args.length - 1];
    if (!handler) return;
    const inline = /function|arrow/.test(handler.type);
    const middleware = args.slice(0, -1).map((a) => a.text.replace(/\s+/g, ' ').slice(0, 60));
    drafts.push({
      method: prop.toUpperCase(), path: routePath || '/', file: info.path, line: chainedPath === null ? line(n) : line(fn.childForFieldName('property')!),
      endLine: endLine(n), handler: inline ? 'inline handler' : handler.text.replace(/\s+/g, ' ').slice(0, 70), middleware, framework, router: name, ...reqRes(handler.text),
    });
  });
  p.tree.delete();

  // Remember which routers a file exports, so mounts can be matched to them.
  const def = /(?:export\s+default|module\.exports\s*=)\s*(\w+)/.exec(src)?.[1];
  if (def) for (const d of drafts) if (d.file === info.path && d.router === def) d.router = 'default';
  for (const m of mounts) {
    if (m.parent?.file === info.path && m.parent.name === def) m.parent.name = 'default';
    if (m.child.file === info.path && m.child.name === def) m.child.name = 'default';
  }
}

function nextRoutes(info: FileInfo, src: string, drafts: Draft[]) {
  const app = /(?:^|\/)(?:src\/)?app\/(.*?)\/?route\.(t|j)sx?$/.exec(info.path);
  const pages = /(?:^|\/)(?:src\/)?pages\/(api\/.*)\.(t|j)sx?$/.exec(info.path);
  if (app) {
    const url = joinPath(...app[1].split('/').filter((s) => !/^\(.*\)$|^@/.test(s)));
    for (const s of info.symbols) {
      if (s.exported && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(s.name)) {
        const body = src.split('\n').slice(s.line - 1, s.endLine).join('\n');
        drafts.push({ method: s.name, path: url, file: info.path, line: s.line, endLine: s.endLine, handler: s.name, middleware: [], framework: 'Next.js App Router', ...reqRes(body) });
      }
    }
  } else if (pages) {
    const methods = [...new Set([...src.matchAll(/method\s*(?:===|!==|==)\s*['"](\w+)['"]|case\s+['"](GET|POST|PUT|PATCH|DELETE)['"]/g)].map((m) => m[1] ?? m[2]))];
    drafts.push({ method: methods.join('|') || 'ANY', path: joinPath(pages[1].replace(/\/index$/, '')), file: info.path, line: 1, endLine: info.lines,
      handler: 'default export', middleware: [], framework: 'Next.js Pages Router', ...reqRes(src) });
  }
}

async function pyRoutes(info: FileInfo, src: string, drafts: Draft[], mounts: Mount[]) {
  const ext = info.imports.map((i) => i.spec.split('.')[0]);
  const fastapi = ext.includes('fastapi'), flask = ext.includes('flask'), django = ext.includes('django') || ext.includes('rest_framework');
  const p = await parseTree(info.path, src);
  if (!p) return;
  const root = p.tree.rootNode;
  const kw = (call: Node, name: string) => argList(call).find((a) => a.type === 'keyword_argument' && a.childForFieldName('name')?.text === name)?.childForFieldName('value') ?? null;
  const strOf = (n: Node | null | undefined) => (n?.type === 'string' ? unquote(n.text) : null);
  const routers = new Map<string, { prefix: string; deps: string[]; kind: string }>();
  const bind = new Map<string, { file: string; imported: string }>();
  for (const i of info.imports) for (const n of i.names) {
    const t = i.targets.find((t) => t.endsWith(`/${n.imported}.py`) || t === `${n.imported}.py`) ?? i.targets[0];
    if (t) bind.set(n.local, { file: t, imported: n.imported });
  }
  const resolveChild = (expr: string): { file: string; name: string } | null => {
    const [head, attr] = expr.split('.');
    const b = bind.get(head);
    if (b) return { file: b.file, name: attr ?? (b.file.endsWith(`/${b.imported}.py`) ? 'router' : b.imported) };
    return routers.has(head) ? { file: info.path, name: head } : null;
  };

  walk(root, (n) => {
    if (n.type === 'assignment') {
      const l = n.childForFieldName('left'), r = n.childForFieldName('right');
      const f = r?.type === 'call' ? r.childForFieldName('function')?.text : '';
      if (l && f && /(^|\.)(APIRouter|FastAPI|Flask|Blueprint)$/.test(f)) {
        routers.set(l.text, {
          prefix: strOf(kw(r!, 'prefix')) ?? strOf(kw(r!, 'url_prefix')) ?? '',
          deps: kw(r!, 'dependencies') ? [kw(r!, 'dependencies')!.text.replace(/\s+/g, ' ')] : [],
          kind: /APIRouter|FastAPI/.test(f) ? 'FastAPI' : 'Flask',
        });
      }
    }
    if (n.type === 'call') {
      const f = n.childForFieldName('function');
      const method = f?.type === 'attribute' ? f.childForFieldName('attribute')?.text : f?.text;
      const obj = f?.type === 'attribute' ? f.childForFieldName('object')!.text : '';
      if (method === 'include_router' || method === 'register_blueprint') {
        const childExpr = argList(n)[0]?.text;
        const child = childExpr ? resolveChild(childExpr) : null;
        const prefixNode = kw(n, 'prefix') ?? kw(n, 'url_prefix');
        let cond: Node | null = n;
        while (cond && cond.type !== 'if_statement') cond = cond.parent;
        const condition = cond?.childForFieldName('condition')?.text.slice(0, 80);
        if (child) mounts.push({ condition, parent: { file: info.path, name: obj }, child, prefix: strOf(prefixNode) ?? (prefixNode ? `{${prefixNode.text.split('.').pop()}}` : ''), middleware: [] });
      }
      if (django && (method === 'path' || method === 're_path') && /urls\.py$/.test(info.path)) {
        const [a0, a1] = argList(n);
        const route = strOf(a0);
        if (route === null || !a1) return;
        const url = method === 're_path' ? route.replace(/^\^|\$$/g, '') : route;
        if (a1.type === 'call' && a1.childForFieldName('function')?.text === 'include') {
          const mod = strOf(argList(a1)[0]);
          if (mod) {
            const tail = mod.replace(/\./g, '/') + '.py';
            mounts.push({ parent: { file: info.path, name: 'urls' }, child: { file: `*${tail}`, name: 'urls' }, prefix: url, middleware: [] });
          } else if (/\.urls/.test(argList(a1)[0]?.text ?? '')) {
            mounts.push({ parent: { file: info.path, name: 'urls' }, child: { file: info.path, name: argList(a1)[0].text.split('.')[0] }, prefix: url, middleware: [] });
          }
        } else drafts.push({ method: 'ANY', path: joinPath(url), file: info.path, line: line(n), endLine: endLine(n), handler: a1.text.replace(/\s+/g, ' ').slice(0, 70), middleware: [], framework: 'Django', router: 'urls', request: [], response: [] });
      }
      if (django && method === 'register' && /router/i.test(obj)) {
        const [a0, a1] = argList(n);
        const prefix = strOf(a0);
        if (prefix !== null && a1) drafts.push({ method: 'REST', path: joinPath(prefix), file: info.path, line: line(n), endLine: endLine(n), handler: `${a1.text} (ViewSet: list, create, retrieve, update, destroy as implemented)`, middleware: [], framework: 'Django REST Framework', router: obj, request: [], response: [] });
      }
    }
    if (n.type === 'decorated_definition' && (fastapi || flask || django || routers.size)) {
      const def = n.childForFieldName('definition');
      const decorators = kids(n).filter((c) => c.type === 'decorator');
      const others = decorators.map((d) => d.text.slice(1).replace(/\s+/g, ' '));
      for (const d of decorators) {
        const call = d.namedChild(0);
        if (call?.type !== 'call') continue;
        const f = call.childForFieldName('function');
        if (f?.type !== 'attribute') continue;
        const obj = f.childForFieldName('object')!.text, verb = f.childForFieldName('attribute')!.text;
        if (!(verb === 'route' || verb === 'api_route' || VERBS.includes(verb) || verb === 'websocket')) continue;
        const url = strOf(argList(call)[0]) ?? strOf(kw(call, 'path'));
        if (url === null || (url && !url.startsWith('/'))) continue;
        const methodsKw = kw(call, 'methods')?.text.match(/[A-Z]+/g);
        const method = verb === 'route' || verb === 'api_route' ? (methodsKw?.join('|') ?? 'GET') : verb === 'websocket' ? 'WS' : verb.toUpperCase();
        const params = def?.childForFieldName('parameters');
        const paramList = params ? kids(params) : [];
        const depsText = paramList.map((x) => x.text).filter((t) => /Depends\(|Security\(|Dep\b|CurrentUser|current_user/i.test(t));
        const decoratorDeps = kw(call, 'dependencies')?.text.replace(/\s+/g, ' ');
        const router = routers.get(obj);
        const mw = [...others.filter((o) => !o.startsWith(`${obj}.`)), ...(decoratorDeps ? [decoratorDeps] : []), ...depsText, ...(router?.deps ?? [])].map((s) => s.slice(0, 90));
        const request = paramList.map((x) => x.text).filter((t) => /:/.test(t) && !/Depends|Dep\b|CurrentUser|^self/.test(t)).map((t) => t.slice(0, 60));
        const response = [kw(call, 'response_model')?.text, def?.childForFieldName('return_type')?.text].filter((x): x is string => !!x && x !== 'Any').map((x) => `returns ${x}`);
        drafts.push({ method, path: url, file: info.path, line: line(d), endLine: endLine(n), handler: def?.childForFieldName('name')?.text ?? 'handler', middleware: mw,
          framework: router?.kind ?? (fastapi ? 'FastAPI' : 'Flask'), router: obj, request: [...new Set([...request, ...reqRes(def?.text ?? '').request])], response: [...new Set(response)] });
      }
    }
  });
  // APIRouter(prefix=...) applies to every route declared on it.
  for (const d of drafts) if (d.file === info.path) { const r = routers.get(d.router ?? ''); if (r?.prefix) d.path = joinPath(r.prefix, d.path); }
  p.tree.delete();
}

async function javaRoutes(info: FileInfo, src: string, drafts: Draft[]) {
  if (!/@(Rest)?Controller\b/.test(src)) return;
  const p = await parseTree(info.path, src);
  if (!p) return;
  const annotations = (n: Node) => kids(kids(n).find((c) => c.type === 'modifiers') ?? n).filter((c) => /annotation/.test(c.type));
  const paths = (a: Node) => {
    const inside = /\(([\s\S]*)\)/.exec(a.text)?.[1] ?? '';
    const attr = /(?:value|path)\s*=\s*(\{[^}]*\}|"[^"]*")/.exec(inside)?.[1] ?? (/^\s*[{"]/.test(inside) ? /^\s*(\{[^}]*\}|"[^"]*")/.exec(inside)?.[1] : undefined);
    const list = attr ? [...attr.matchAll(/"([^"]*)"/g)].map((m) => m[1]) : [];
    return list.length ? list : [''];
  };
  walk(p.tree.rootNode, (n) => {
    if (n.type !== 'class_declaration') return;
    const cls = annotations(n);
    if (!cls.some((a) => /^@(Rest)?Controller\b/.test(a.text))) return;
    const base = cls.find((a) => a.text.startsWith('@RequestMapping'));
    const bases = base ? paths(base) : [''];
    const classAuth = cls.filter((a) => /PreAuthorize|Secured|RolesAllowed/.test(a.text)).map((a) => a.text.slice(1));
    for (const m of kids(n.childForFieldName('body')!)) {
      if (m.type !== 'method_declaration') continue;
      const ann = annotations(m);
      for (const a of ann) {
        const v = /^@(Get|Post|Put|Patch|Delete|Request)Mapping\b/.exec(a.text)?.[1];
        if (!v) continue;
        const method = v === 'Request' ? [...a.text.matchAll(/RequestMethod\.(\w+)/g)].map((x) => x[1]).join('|') || 'ANY' : v.toUpperCase();
        const params = kids(m.childForFieldName('parameters')!).map((x) => x.text.replace(/\s+/g, ' ')).filter((t) => /@(RequestBody|RequestParam|PathVariable|ModelAttribute|Valid)/.test(t));
        for (const b of bases) for (const sub of paths(a)) drafts.push({
          method, path: joinPath(b, sub), file: info.path, line: line(a), endLine: endLine(m), handler: `${n.childForFieldName('name')?.text}.${m.childForFieldName('name')?.text}`,
          middleware: [...classAuth, ...ann.filter((x) => /PreAuthorize|Secured|RolesAllowed/.test(x.text)).map((x) => x.text.slice(1))], framework: 'Spring', request: params.map((x) => x.slice(0, 70)), response: [`returns ${m.childForFieldName('type')?.text}`],
        });
      }
    }
  });
  p.tree.delete();
}

function goRoutes(info: FileInfo, src: string, drafts: Draft[]) {
  if (!info.imports.some((i) => /net\/http|gin-gonic|go-chi|gorilla\/mux|labstack\/echo|gofiber/.test(i.spec))) return;
  const fw = info.imports.find((i) => /gin-gonic|go-chi|gorilla\/mux|labstack\/echo|gofiber/.test(i.spec))?.spec.split('/')[2] ?? 'net/http';
  src.split('\n').forEach((l, idx) => {
    if (/^\s*\/\//.test(l)) return;
    const m = /\b\w+\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\(\s*"((?:[A-Z]+ )?\/[^"]*)"\s*,\s*([^)]*)/.exec(l);
    if (!m) return;
    const inPath = /^([A-Z]+) (.*)$/.exec(m[2]);
    const method = inPath?.[1] ?? /\.Methods\(\s*"(\w+)"/.exec(l)?.[1] ?? (/^Handle/.test(m[1]) ? 'ANY' : m[1].toUpperCase());
    drafts.push({ method, path: inPath?.[2] ?? m[2], file: info.path, line: idx + 1, endLine: idx + 1, handler: m[3].trim().slice(0, 70) || 'inline handler', middleware: [], framework: fw, request: [], response: [], prefixNote: 'Group prefixes are not resolved for Go routers.' });
  });
}

export async function detectRoutes(files: Record<string, FileInfo>, contents: Record<string, string>): Promise<Route[]> {
  const drafts: Draft[] = [];
  const mounts: Mount[] = [];
  for (const info of Object.values(files)) {
    if (TEST_PATH.test(info.path) || !info.parsed) continue;
    const src = contents[info.path];
    if (info.language === 'TypeScript' || info.language === 'JavaScript') {
      nextRoutes(info, src, drafts);
      await jsRoutes(info, src, drafts, mounts);
    } else if (info.language === 'Python') await pyRoutes(info, src, drafts, mounts);
    else if (info.language === 'Java') await javaRoutes(info, src, drafts);
    else if (info.language === 'Go') goRoutes(info, src, drafts);
  }
  // Django include('app.urls') is written as a module path: match it to a real file.
  for (const m of mounts) if (m.child.file.startsWith('*')) {
    const tail = m.child.file.slice(1);
    m.child.file = Object.keys(files).find((f) => f === tail || f.endsWith('/' + tail)) ?? m.child.file;
  }

  /** Walk mounts upwards to compose the full URL prefix and inherited middleware. */
  const chain = (file: string, name: string, seen: Set<string>): { prefix: string; middleware: string[]; mounted: boolean; condition?: string } => {
    const key = `${file}#${name}`;
    const m = mounts.find((m) => m.child.file === file && m.child.name === name) ?? mounts.find((m) => m.child.file === file && m.parent?.file !== file && (name === 'default' || m.child.name === 'default'));
    if (!m || !m.parent || seen.has(key)) return { prefix: '', middleware: [], mounted: false };
    seen.add(key);
    const up = chain(m.parent.file, m.parent.name, seen);
    return { prefix: joinPath(up.prefix, m.prefix), middleware: [...up.middleware, ...m.middleware], mounted: true, condition: m.condition ?? up.condition };
  };

  const routes = drafts.map((d) => {
    const { router, ...route } = d;
    if (router) {
      const c = chain(d.file, router, new Set());
      if (c.mounted) {
        route.path = joinPath(c.prefix, route.path);
        route.middleware = [...c.middleware, ...route.middleware];
        if (c.condition) route.prefixNote = `Only mounted when ${c.condition}.`;
        if (/\{/.test(c.prefix)) route.prefixNote = 'Part of the prefix comes from a runtime setting, shown in {braces}.';
      } else if (!['app', 'server', 'fastify', 'urls'].includes(router) && !/^Next/.test(route.framework) && route.framework !== 'NestJS') {
        route.prefixNote ??= 'No mount point was found for this router, so a URL prefix may be missing.';
      }
    }
    let auth = authFrom(route.middleware);
    if (auth.required === 'unknown') {
      const body = (contents[d.file] ?? '').split('\n').slice(d.line - 1, d.endLine).join('\n');
      const check = /\b(getServerSession|getSession|getCurrentUser|currentUser|requireUser|requireAuth|verifyCurrentUser\w*|verify(?:Id)?Token|jwt\.verify|auth)\s*\(/.exec(body)?.[1];
      if (check) auth = { required: 'yes', why: `${check}() in the handler`, evidence: 'inferred' };
    }
    return { ...route, id: `${d.method} ${route.path} ${d.file}:${d.line}`, auth } satisfies Route;
  });
  // Prefixes held in a setting: substitute the default when exactly one string value is declared.
  for (const r of routes) r.path = r.path.replace(/\{([A-Z][A-Z0-9_]+)\}/g, (whole, key: string) => {
    const found = Object.entries(contents).flatMap(([p, text]) => {
      const m = new RegExp(`^\\s*${key}\\s*(?::\\s*str)?\\s*=\\s*["'](/[^"']*)["']`, 'm').exec(text);
      return m && p.endsWith('.py') ? [{ p, value: m[1] }] : [];
    });
    if (found.length !== 1) return whole;
    r.prefixNote = `${r.prefixNote?.startsWith('Only') ? r.prefixNote + ' ' : ''}Prefix ${found[0].value} is the default of ${key} in ${found[0].p}; the environment may override it.`;
    return found[0].value.replace(/^\//, '');
  });
  for (const r of routes) r.id = `${r.method} ${r.path} ${r.file}:${r.line}`;
  const unique = new Map(routes.map((r) => [r.id, r]));
  return [...unique.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)).slice(0, 600);
}

export function detectModels(files: Record<string, FileInfo>, contents: Record<string, string>): DataModel[] {
  const out: DataModel[] = [];
  for (const info of Object.values(files)) {
    if (TEST_PATH.test(info.path)) continue;
    const src = contents[info.path];
    const lines = src.split('\n');
    const at = (idx: number) => src.slice(0, idx).split('\n').length;
    const add = (name: string, kind: string, ln: number, fields: string[]) => out.push({ name, kind, file: info.path, line: ln, fields: fields.slice(0, 30) });
    const body = (start: number, end: number) => lines.slice(start, end);
    if (info.path.endsWith('.prisma')) {
      for (const m of src.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) add(m[1], 'Prisma model', at(m.index), m[2].split('\n').map((l) => l.trim()).filter((l) => /^\w+\s+\w/.test(l)).map((l) => l.split(/\s+/).slice(0, 2).join(': ')));
    } else if (info.path.endsWith('.sql') && !(/(^|\/)migrations?\//i.test(info.path) && Object.keys(files).some((p) => p.endsWith('.prisma')))) {
      for (const m of src.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([\w.]+)["`]?\s*\(([\s\S]*?)\)\s*;/gi)) add(m[1], 'SQL table', at(m.index), m[2].split('\n').map((l) => l.trim().replace(/,$/, '')).filter((l) => l && !/^(primary|foreign|constraint|unique|key|check|--)/i.test(l)).map((l) => l.split(/\s+/).slice(0, 2).join(' ')));
    } else if (info.language === 'Python') {
      for (const s of info.symbols.filter((s) => s.kind === 'class')) {
        const head = lines.slice(s.line - 1, s.line + 2).join(' ').split(':')[0];
        const kind = /table\s*=\s*True/.test(head) ? 'SQLModel table' : /models\.Model\b/.test(head) ? 'Django model' : /\((Base|db\.Model|DeclarativeBase)\b/.test(head) && !/class (Base)\b/.test(head) && /Column\(|mapped_column\(/.test(body(s.line, s.endLine).join('\n')) ? 'SQLAlchemy model' : null;
        if (kind) add(s.name, kind, s.line, body(s.line, s.endLine).map((l) => /^ {4}(\w+)\s*(?::\s*([^=]+?))?\s*(=|$)/.exec(l)).filter((m): m is RegExpExecArray => !!m && (!!m[2] || m[3] === '=') && m[1] !== '__tablename__').map((m) => (m[2] ? `${m[1]}: ${m[2].trim()}` : m[1])));
      }
    } else if (info.language === 'Java') {
      if (/@Entity\b/.test(src)) for (const s of info.symbols.filter((s) => s.kind === 'class').slice(0, 1))
        add(s.name, 'JPA entity', s.line, [...src.matchAll(/^\s*private\s+([\w<>, ]+?)\s+(\w+)\s*(?:=[^;]*)?;/gm)].map((m) => `${m[2]}: ${m[1]}`));
    } else if (info.language === 'TypeScript' || info.language === 'JavaScript') {
      for (const m of src.matchAll(/mongoose\.model(?:<[^>]*>)?\(\s*['"](\w+)['"]/g)) add(m[1], 'Mongoose model', at(m.index), []);
      for (const m of src.matchAll(/\b(?:pg|mysql|sqlite)Table\(\s*['"](\w+)['"]\s*,\s*\{([\s\S]*?)\n\}/g)) add(m[1], 'Drizzle table', at(m.index), [...m[2].matchAll(/^\s*(\w+):\s*(\w+)/gm)].map((f) => `${f[1]}: ${f[2]}`));
      if (/@Entity\(/.test(src)) for (const s of info.symbols.filter((s) => s.kind === 'class')) add(s.name, 'TypeORM entity', s.line, []);
    } else if (info.language === 'Go') {
      for (const s of info.symbols.filter((s) => s.kind === 'class')) {
        const b = body(s.line, s.endLine - 1);
        if (b.some((l) => /gorm:"|db:"/.test(l))) add(s.name, 'Go struct', s.line, b.map((l) => l.trim().split(/\s+/).slice(0, 2).join(': ')).filter(Boolean));
      }
    }
  }
  // The same table is often declared once per SQL dialect.
  const seen = new Set<string>();
  return out.filter((m) => m.kind !== 'SQL table' || (!seen.has(m.name.toLowerCase()) && !!seen.add(m.name.toLowerCase()))).slice(0, 200);
}

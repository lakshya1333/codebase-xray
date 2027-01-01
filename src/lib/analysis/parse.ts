import path from 'node:path';
import { Parser, Language, type Node } from 'web-tree-sitter';
import type { CallRef, ImportBinding, ImportRef, SymbolRef } from '../types';

const WASM = path.join(process.cwd(), 'node_modules/@vscode/tree-sitter-wasm/wasm');
let init: Promise<void> | null = null;
const langs = new Map<string, Promise<Language>>();

function grammarFor(file: string): string | null {
  const ext = file.split('.').pop()!.toLowerCase();
  if (['ts', 'mts', 'cts'].includes(ext)) return 'typescript';
  if (ext === 'tsx') return 'tsx';
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'javascript';
  if (ext === 'py') return 'python';
  if (ext === 'java') return 'java';
  if (ext === 'go') return 'go';
  if (ext === 'rs') return 'rust';
  if (['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh'].includes(ext)) return 'cpp';
  if (ext === 'cs') return 'c-sharp';
  if (ext === 'php') return 'php';
  if (ext === 'rb') return 'ruby';
  if (['vue', 'svelte', 'astro'].includes(ext)) return 'typescript';
  return null;
}

/** Blanks everything outside script blocks, so line numbers stay true. */
export function scriptOnly(file: string, source: string) {
  const re = /\.astro$/i.test(file) ? /^---\r?\n([\s\S]*?)^---/m : /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const keep: [number, number][] = [];
  for (const m of re.global ? source.matchAll(re) : [re.exec(source)].filter(Boolean) as RegExpExecArray[]) {
    const from = m.index! + m[0].indexOf(m[1]);
    keep.push([from, from + m[1].length]);
  }
  let out = '', at = 0;
  for (const [s, e] of keep) { out += source.slice(at, s).replace(/[^\n]/g, ' ') + source.slice(s, e); at = e; }
  return out + source.slice(at).replace(/[^\n]/g, ' ');
}

export async function parseTree(file: string, source: string) {
  const g = grammarFor(file);
  if (!g) return null;
  init ??= Parser.init({ locateFile: (f: string) => path.join(process.cwd(), 'node_modules/web-tree-sitter', f) });
  await init;
  if (!langs.has(g)) langs.set(g, Language.load(path.join(WASM, `tree-sitter-${g}.wasm`)));
  const parser = new Parser();
  parser.setLanguage(await langs.get(g)!);
  const tree = parser.parse(/\.(vue|svelte|astro)$/i.test(file) ? scriptOnly(file, source) : source);
  parser.delete();
  return tree ? { tree, grammar: g } : null;
}

export interface Parsed {
  imports: Omit<ImportRef, 'targets'>[];
  symbols: SymbolRef[];
  calls: CallRef[];
  typed: Record<string, string>;
  doc?: string;
  selfUses: Record<string, number[]>;
  /** Capitalised names, for languages that need no import to use a class. Not stored. */
  refs: Record<string, number[]>;
  namespace?: string;
}

export const line = (n: Node) => n.startPosition.row + 1;
export const endLine = (n: Node) => n.endPosition.row + 1;
export const unquote = (s: string) => s.replace(/^[a-zA-Z]{0,2}(?=["'`])/, '').replace(/^("""|'''|["'`<])|("""|'''|["'`>])$/g, '');
export const kids = (n: Node): Node[] => n.namedChildren.filter(Boolean) as Node[];

export function walk(n: Node, visit: (n: Node) => void) {
  const stack = [n];
  while (stack.length) {
    const cur = stack.pop()!;
    visit(cur);
    const c = cur.namedChildren;
    for (let i = c.length - 1; i >= 0; i--) if (c[i]) stack.push(c[i]!);
  }
}

const cleanComment = (t: string) =>
  t.replace(/^\/\*+|\*+\/$/g, '').split('\n').map((l) => l.replace(/^\s*(\/\/+|\*+|#+)\s?/, '').trim())
    .filter((l) => l && !l.startsWith('@') && !/^(eslint|ts-|copyright|spdx|!)/i.test(l)).join(' ').slice(0, 240) || undefined;

function docBefore(n: Node): string | undefined {
  let target = n;
  while (target.parent && ['export_statement', 'decorated_definition', 'lexical_declaration'].includes(target.parent.type)) target = target.parent;
  const prev = target.previousNamedSibling;
  if (prev && /comment/.test(prev.type) && target.startPosition.row - prev.endPosition.row <= 1) return cleanComment(prev.text);
  return undefined;
}

function pyDocstring(body: Node | null): string | undefined {
  const first = body?.namedChild(0);
  const s = first?.type === 'expression_statement' ? first.namedChild(0) : first;
  return s?.type === 'string' ? unquote(s.text).trim().split('\n\n')[0].replace(/\s+/g, ' ').slice(0, 240) || undefined : undefined;
}

export function extract(root: Node, grammar: string): Parsed {
  const out: Parsed = { imports: [], symbols: [], calls: [], typed: Object.create(null), selfUses: Object.create(null), refs: Object.create(null) };
  const sym = (node: Node, name: Node | string | null | undefined, kind: SymbolRef['kind'], exported: boolean, parent?: string, doc?: string) => {
    const text = typeof name === 'string' ? name : name?.text;
    if (text && text.length < 90 && out.symbols.length < 300)
      out.symbols.push({ name: text, kind, line: line(node), endLine: endLine(node), exported, parent, doc: doc ?? docBefore(node) });
  };
  const imp = (spec: string, node: Node, names: ImportBinding[] = []) => { if (spec) out.imports.push({ spec, line: line(node), names }); };
  const call = (callee: string | undefined, node: Node) => {
    if (callee && out.calls.length < 1500) {
      const c = callee.replace(/\((?:[^()]|\([^()]*\))*\)/g, '()').replace(/\s+/g, '');
      if (c.length < 100) out.calls.push({ callee: c, line: line(node) });
    }
  };
  const first = root.namedChild(0);
  if (first && /comment/.test(first.type)) out.doc = cleanComment(first.text);

  const isJs = ['typescript', 'tsx', 'javascript'].includes(grammar);
  if (grammar === 'python') out.doc = pyDocstring(root) ?? out.doc;

  const exportedNames = new Set<string>();

  walk(root, (n) => {
    const t = n.type;
    if (isJs) {
      if (t === 'import_statement' || (t === 'export_statement' && n.childForFieldName('source'))) {
        const src = n.childForFieldName('source');
        if (!src) return;
        const names: ImportBinding[] = [];
        walk(n, (c) => {
          if (c.type === 'import_specifier' || c.type === 'export_specifier') {
            const name = c.childForFieldName('name')?.text ?? '';
            names.push({ imported: name, local: c.childForFieldName('alias')?.text ?? name });
          } else if (c.type === 'identifier' && c.parent?.type === 'import_clause') names.push({ imported: 'default', local: c.text });
          else if (c.type === 'namespace_import') names.push({ imported: '*', local: c.namedChild(0)?.text ?? '' });
        });
        imp(unquote(src.text), n, names);
      } else if (t === 'export_statement') {
        const decl = n.childForFieldName('declaration');
        if (!decl) walk(n, (c) => { if (c.type === 'identifier') exportedNames.add(c.text); });
      } else if (t === 'call_expression') {
        const fn = n.childForFieldName('function');
        const args = n.childForFieldName('arguments');
        const arg = args?.namedChild(0);
        if (fn && (fn.text === 'require' || fn.type === 'import') && arg?.type === 'string') {
          const names: ImportBinding[] = [];
          let holder = n.parent;
          if (holder?.type === 'await_expression') holder = holder.parent;
          const target = holder?.type === 'variable_declarator' ? holder.childForFieldName('name') : null;
          if (target?.type === 'identifier') names.push({ imported: 'default', local: target.text });
          else if (target?.type === 'object_pattern') for (const p of kids(target)) {
            const key = p.childForFieldName('key')?.text ?? p.text;
            names.push({ imported: key, local: p.childForFieldName('value')?.text ?? key });
          }
          imp(unquote(arg.text), n, names);
        } else call(fn?.text, n);
      } else if (t === 'new_expression') call(n.childForFieldName('constructor')?.text, n);
      else if (t === 'jsx_opening_element' || t === 'jsx_self_closing_element') {
        const name = n.childForFieldName('name')?.text;
        if (name && /^[A-Z]/.test(name)) call(name, n);
      } else if (['function_declaration', 'generator_function_declaration'].includes(t)) {
        sym(n, n.childForFieldName('name'), 'function', n.parent?.type === 'export_statement');
      } else if (t === 'class_declaration' || t === 'abstract_class_declaration') {
        sym(n, n.childForFieldName('name'), 'class', n.parent?.type === 'export_statement');
      } else if (['interface_declaration', 'type_alias_declaration', 'enum_declaration'].includes(t)) {
        sym(n, n.childForFieldName('name'), 'type', n.parent?.type === 'export_statement');
      } else if (t === 'method_definition') {
        let cls = n.parent?.parent;
        sym(n, n.childForFieldName('name'), 'method', false, cls?.childForFieldName('name')?.text);
      } else if (t === 'variable_declarator') {
        const value = n.childForFieldName('value');
        const name = n.childForFieldName('name');
        const decl = n.parent;
        const exported = decl?.parent?.type === 'export_statement';
        const top = decl?.parent?.type === 'program' || exported;
        if (value?.type === 'new_expression' && name?.type === 'identifier') out.typed[name.text] = value.childForFieldName('constructor')?.text ?? '';
        if (value?.type === 'call_expression' && name?.type === 'identifier') out.typed[name.text] ??= `${value.childForFieldName('function')?.text ?? ''}()`;
        if (name?.type === 'identifier' && value && /arrow_function|function_expression/.test(value.type)) sym(n, name, 'function', exported);
        else if (name?.type === 'identifier' && top && value?.text && !value.text.startsWith('require(')) sym(n, name, 'const', exported);
      } else if (t === 'required_parameter') {
        const name = n.childForFieldName('pattern')?.text;
        const type = n.childForFieldName('type')?.text.replace(/^:\s*/, '');
        if (name && type && /^[A-Z]\w*$/.test(type)) out.typed[name] = type;
      }
    } else if (grammar === 'python') {
      if (t === 'import_statement') {
        for (const c of kids(n)) {
          const name = c.type === 'aliased_import' ? c.childForFieldName('name')!.text : c.text;
          imp(name, n, [{ imported: '*', local: c.childForFieldName('alias')?.text ?? name }]);
        }
      } else if (t === 'import_from_statement') {
        const mod = n.childForFieldName('module_name');
        const names = kids(n).filter((c) => c.startIndex !== mod?.startIndex).map((c) => {
          const imported = c.childForFieldName('name')?.text ?? c.text;
          return { imported, local: c.childForFieldName('alias')?.text ?? imported };
        });
        if (mod) imp(mod.text, n, names);
      } else if (t === 'function_definition' || t === 'class_definition') {
        const name = n.childForFieldName('name');
        let outer = n.parent;
        if (outer?.type === 'decorated_definition') outer = outer.parent;
        const cls = outer?.parent?.type === 'class_definition' ? outer.parent.childForFieldName('name')?.text : undefined;
        const kind = t === 'class_definition' ? 'class' : cls ? 'method' : 'function';
        sym(n, name, kind, outer?.type === 'module' && !name?.text.startsWith('_'), cls, pyDocstring(n.childForFieldName('body')) ?? docBefore(n));
      } else if (t === 'call') call(n.childForFieldName('function')?.text, n);
      else if (t === 'typed_parameter' || t === 'typed_default_parameter') {
        const name = n.childForFieldName('name')?.text ?? n.namedChild(0)?.text;
        const type = n.childForFieldName('type')?.text;
        if (name && type) out.typed[name] = type;
      } else if (t === 'assignment') {
        const left = n.childForFieldName('left'), right = n.childForFieldName('right');
        if (left?.type === 'identifier' && right?.type === 'call') out.typed[left.text] = `${right.childForFieldName('function')?.text}()`;
        if (left?.type === 'identifier' && n.parent?.parent?.type === 'module') sym(n, left, 'const', !left.text.startsWith('_'));
      }
    } else if (grammar === 'java') {
      if (t === 'import_declaration') {
        const spec = n.text.replace(/^import\s+(static\s+)?|;\s*$/g, '').trim();
        const last = spec.split('.').pop()!;
        imp(spec, n, [{ imported: last, local: last }]);
      } else if (['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration'].includes(t)) {
        sym(n, n.childForFieldName('name'), t === 'class_declaration' || t === 'record_declaration' ? 'class' : 'type', /\bpublic\b/.test(n.text.slice(0, 200)));
      } else if (t === 'method_declaration' || t === 'constructor_declaration') {
        const cls = n.parent?.parent?.childForFieldName('name')?.text;
        sym(n, n.childForFieldName('name'), 'method', true, cls);
      } else if (t === 'field_declaration' || t === 'formal_parameter' || t === 'local_variable_declaration') {
        const type = n.childForFieldName('type')?.text;
        const name = n.childForFieldName('name') ?? n.childForFieldName('declarator')?.childForFieldName('name');
        if (type && name) out.typed[name.text] = type;
      } else if (t === 'method_invocation') {
        const obj = n.childForFieldName('object')?.text.replace(/^this\./, '');
        call(obj ? `${obj}.${n.childForFieldName('name')?.text}` : n.childForFieldName('name')?.text, n);
      } else if (t === 'object_creation_expression') call(n.childForFieldName('type')?.text, n);
      else if (t === 'type_identifier') out.typed[`type:${n.text}`] = n.text;
    } else if (grammar === 'go') {
      if (t === 'import_spec') {
        const spec = unquote(n.childForFieldName('path')?.text ?? '');
        const local = n.childForFieldName('name')?.text ?? spec.split('/').filter((s) => !/^v\d+$/.test(s)).pop() ?? spec;
        imp(spec, n, [{ imported: '*', local }]);
      } else if (t === 'function_declaration' || t === 'method_declaration') {
        const name = n.childForFieldName('name');
        const recv = n.childForFieldName('receiver')?.text.match(/\*?(\w+)\s*(\[.*\])?\)$/)?.[1];
        sym(n, name, recv ? 'method' : 'function', /^[A-Z]/.test(name?.text ?? ''), recv);
      } else if (t === 'type_spec') {
        const name = n.childForFieldName('name');
        sym(n, name, n.childForFieldName('type')?.type === 'struct_type' ? 'class' : 'type', /^[A-Z]/.test(name?.text ?? ''));
      } else if (t === 'call_expression') call(n.childForFieldName('function')?.text, n);
    } else if (grammar === 'rust') {
      if (t === 'use_declaration') {
        const arg = n.childForFieldName('argument')?.text.replace(/\s+/g, '') ?? '';
        // `use a::{b, c::d}` is several imports.
        const group = /^(.*?)::\{(.*)\}$/.exec(arg);
        if (!group) imp(arg, n);
        else {
          let depth = 0, part = '';
          for (const ch of group[2] + ',') {
            if (ch === '{') depth++; else if (ch === '}') depth--;
            if (ch === ',' && !depth) { if (part) imp(part === 'self' ? group[1] : `${group[1]}::${part}`, n); part = ''; } else part += ch;
          }
        }
      } else if (t === 'mod_item' && !n.childForFieldName('body')) imp(`mod:${n.childForFieldName('name')?.text}`, n);
      else if (t === 'function_item') {
        const impl = n.parent?.parent?.type === 'impl_item' ? n.parent.parent.childForFieldName('type')?.text : undefined;
        sym(n, n.childForFieldName('name'), impl ? 'method' : 'function', /^pub\b/.test(n.text), impl);
      } else if (['struct_item', 'enum_item', 'trait_item'].includes(t)) sym(n, n.childForFieldName('name'), t === 'struct_item' ? 'class' : 'type', /^pub\b/.test(n.text));
      else if (t === 'call_expression') call(n.childForFieldName('function')?.text, n);
    } else if (grammar === 'cpp') {
      if (t === 'preproc_include') {
        const p = n.childForFieldName('path');
        if (p) imp((p.type === 'system_lib_string' ? '<' : '') + unquote(p.text), n);
      } else if (t === 'function_definition') {
        let d = n.childForFieldName('declarator');
        while (d && d.type !== 'function_declarator') d = d.childForFieldName('declarator') ?? d.namedChild(0);
        sym(n, d?.childForFieldName('declarator'), 'function', true);
      } else if ((t === 'class_specifier' || t === 'struct_specifier') && n.childForFieldName('body')) sym(n, n.childForFieldName('name'), 'class', true);
      else if (t === 'call_expression') call(n.childForFieldName('function')?.text, n);
    } else if (grammar === 'c-sharp') {
      if (t === 'using_directive') {
        const target = kids(n).at(-1)?.text;
        if (target) imp(target, n);
      } else if (t === 'namespace_declaration' || t === 'file_scoped_namespace_declaration') out.namespace ??= n.childForFieldName('name')?.text;
      else if (['class_declaration', 'struct_declaration', 'record_declaration', 'interface_declaration', 'enum_declaration'].includes(t)) {
        sym(n, n.childForFieldName('name'), t === 'interface_declaration' || t === 'enum_declaration' ? 'type' : 'class', true);
      } else if (t === 'method_declaration') sym(n, n.childForFieldName('name'), 'method', true, n.parent?.parent?.childForFieldName('name')?.text);
      else if (t === 'invocation_expression') call(n.childForFieldName('function')?.text, n);
    } else if (grammar === 'php') {
      if (t === 'namespace_definition') out.namespace ??= n.childForFieldName('name')?.text;
      else if (t === 'namespace_use_declaration') {
        const prefix = kids(n).find((c) => c.type === 'namespace_name')?.text;
        walk(n, (c) => {
          if (c.type !== 'namespace_use_clause') return;
          const name = kids(c)[0]?.text;
          if (!name) return;
          const full = prefix ? `${prefix}\\${name}` : name;
          const local = c.childForFieldName('alias')?.text ?? name.split('\\').pop()!;
          imp(full.replace(/^\\/, ''), n, [{ imported: name.split('\\').pop()!, local }]);
        });
      } else if (/^(require|include)(_once)?_expression$/.test(t)) {
        const s = /['"]([^'"]+\.php)['"]/.exec(n.text)?.[1];
        if (s) imp(`file:${s}`, n);
      } else if (['class_declaration', 'interface_declaration', 'trait_declaration', 'enum_declaration'].includes(t)) {
        sym(n, n.childForFieldName('name'), t === 'class_declaration' ? 'class' : 'type', true);
      } else if (t === 'function_definition') sym(n, n.childForFieldName('name'), 'function', true);
      else if (t === 'method_declaration') sym(n, n.childForFieldName('name'), 'method', true, n.parent?.parent?.childForFieldName('name')?.text);
      else if (t === 'function_call_expression') call(n.childForFieldName('function')?.text, n);
    } else if (grammar === 'ruby') {
      if (t === 'call') {
        const method = n.childForFieldName('method')?.text;
        const arg = n.childForFieldName('arguments')?.namedChild(0);
        if ((method === 'require' || method === 'require_relative') && arg?.type === 'string') imp(`${method === 'require_relative' ? 'rel:' : ''}${unquote(arg.text)}`, n);
        else { const recv = n.childForFieldName('receiver')?.text; call(recv ? `${recv}.${method}` : method, n); }
      } else if (t === 'class' || t === 'module') sym(n, n.childForFieldName('name')?.text.split('::').pop(), t === 'class' ? 'class' : 'type', true);
      else if (t === 'method' || t === 'singleton_method') {
        let c = n.parent;
        while (c && c.type !== 'class' && c.type !== 'module') c = c.parent;
        sym(n, n.childForFieldName('name'), c ? 'method' : 'function', true, c?.childForFieldName('name')?.text);
      }
    }
  });
  collectUses(root, grammar, out);
  for (const s of out.symbols) if (exportedNames.has(s.name)) s.exported = true;
  return out;
}

const IDENT = new Set(['identifier', 'type_identifier', 'shorthand_property_identifier', 'constant', 'name', 'package_identifier', 'namespace_identifier']);
const MEMBER = new Set(['member_expression', 'attribute', 'selector_expression', 'field_expression', 'scoped_identifier', 'qualified_type', 'member_access_expression', 'nested_identifier']);
const IMPORT_NODE = /^(import_statement|import_from_statement|import_declaration|use_declaration|using_directive|namespace_use_declaration|preproc_include)$/;
const BY_NAME = new Set(['c-sharp', 'php', 'ruby']);
const MAX_LINES = 20;

/** Records where imported and local names are used. Comments and strings are never identifiers, so they are skipped. Shadowed names are not detected. */
function collectUses(root: Node, grammar: string, out: Parsed) {
  const bindings = new Map<string, ImportBinding[]>();
  for (const i of out.imports) for (const b of i.names) (bindings.get(b.local) ?? bindings.set(b.local, []).get(b.local)!).push(b);
  const own = new Set(out.symbols.filter((s) => s.kind !== 'method').map((s) => s.name));
  const add = (list: number[], l: number) => { if (list.length < MAX_LINES && list.at(-1) !== l) list.push(l); };
  const member = (local: string, name: string, l: number) => {
    for (const b of bindings.get(local) ?? []) {
      b.members ??= Object.create(null) as Record<string, number[]>;
      add((b.members[name] ??= []), l);
    }
  };
  const stack: Node[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    const t = n.type;
    if (IMPORT_NODE.test(t) || (t === 'export_statement' && n.childForFieldName('source'))) continue;
    // `a.b.c.thing` where the import was `a.b.c`.
    if (t === 'attribute') {
      const obj = n.childForFieldName('object')?.text;
      const attr = n.childForFieldName('attribute')?.text;
      if (obj?.includes('.') && attr && bindings.has(obj)) member(obj, attr, line(n));
    }
    if (IDENT.has(t)) {
      const text = n.text, l = line(n), parent = n.parent;
      const isDefinition = parent?.childForFieldName('name')?.startIndex === n.startIndex && /(declaration|definition|declarator|_item|_spec|^class$|^method$|^module$)/.test(parent.type);
      if (!isDefinition) {
        for (const b of bindings.get(text) ?? []) add((b.uses ??= []), l);
        // In `other.name`, `name` belongs to `other`, not to a local function that happens to share it.
        const memberName = !!parent && MEMBER.has(parent.type) && parent.namedChild(0)?.startIndex !== n.startIndex;
        if (own.has(text) && !memberName) add((out.selfUses[text] ??= []), l);
        if (BY_NAME.has(grammar) && /^[A-Z]/.test(text)) add((out.refs[text] ??= []), l);
        if (parent && MEMBER.has(parent.type) && parent.namedChild(0)?.startIndex === n.startIndex) {
          const next = parent.namedChild(1)?.text;
          if (next && next.length < 90) member(text, next, l);
        }
      }
    }
    for (let i = n.namedChildren.length - 1; i >= 0; i--) if (n.namedChildren[i]) stack.push(n.namedChildren[i]!);
  }
}

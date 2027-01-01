import { describe, expect, it } from 'vitest';
import { extract, parseTree } from '../src/lib/analysis/parse';
import { resolveImports } from '../src/lib/analysis/resolve';
import { impactOf } from '../src/lib/analysis/impact';
import { languageOf } from '../src/lib/analysis/languages';
import type { FileInfo } from '../src/lib/types';

async function project(sources: Record<string, string>) {
  const files: Record<string, FileInfo> = {};
  const byName: Record<string, { namespace?: string; refs: Record<string, number[]> }> = {};
  for (const [path, src] of Object.entries(sources)) {
    const t = await parseTree(path, src);
    const r = extract(t!.tree.rootNode, t!.grammar);
    files[path] = { path, language: languageOf(path), lines: src.split('\n').length, category: 'module', categoryReason: '', categoryEvidence: 'unknown', imports: r.imports.map((i) => ({ ...i, targets: [] })), importedBy: [], symbols: r.symbols, calls: [], typed: r.typed, selfUses: r.selfUses, parsed: true, score: 0, isTest: false };
    byName[path] = { namespace: r.namespace, refs: r.refs };
  }
  resolveImports(files, sources, [], byName);
  return { files, routes: [], entryPoints: [], graph: { detail: { edges: [] } } };
}
const deps = (r: ReturnType<typeof impactOf>) => r.dependents.map((d) => [d.path, d.depth, d.evidence, d.lines[0]]);

describe('per-function impact', () => {
  it('lists only code that uses the chosen function, and follows the callers', async () => {
    const a = await project({
      'lib.ts': 'export function used() { return 1 }\nexport function other() { return 2 }\nexport function wrapper() { return used() }',
      'a.ts': "import { used } from './lib';\n// used in a comment\nexport function A() { return used(); }",
      'b.ts': "import { other } from './lib';\nexport const b = other();",
      'c.ts': "import { A } from './a';\nexport const c = A();",
      'd.ts': "import * as lib from './lib';\nexport const d = lib.used();",
      'e.ts': "export { used } from './lib';",
      'f.ts': "import { used } from './e';\nused();",
      'g.ts': "import { wrapper } from './lib';\nwrapper();",
    });
    const r = impactOf(a, [{ path: 'lib.ts', symbol: 'used' }]);
    expect(r.dependents.map((d) => d.path).sort()).toEqual(['a.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts']);
    expect(r.dependents.find((d) => d.path === 'a.ts')!.lines).toEqual([3]);
    expect(r.local.map((l) => l.name)).toEqual(['wrapper']);
    expect(impactOf(a, ['lib.ts']).dependents.map((d) => d.path)).toContain('b.ts');
  });
  it('does not mistake `other.name` for a local function of that name', async () => {
    const a = await project({
      'crud.py': 'def create():\n    pass\n',
      'users.py': 'import crud\n\ndef create():\n    return crud.create()\n\ndef unrelated():\n    pass\n',
      'main.py': 'from users import create\n\ncreate()\n',
    });
    expect(a.files['users.py'].selfUses).toEqual({});
    const r = impactOf(a, [{ path: 'crud.py', symbol: 'create' }]);
    expect(r.local).toEqual([]);
    expect(r.dependents.map((d) => d.path)).toEqual(['users.py', 'main.py']);
  });
  it('works through Python module imports', async () => {
    const a = await project({
      'app/crud.py': 'def create():\n    pass\n\ndef delete():\n    pass\n',
      'app/api.py': 'from app import crud\n\ndef post():\n    return crud.create()\n',
      'app/admin.py': 'from app.crud import delete\n\ndelete()\n',
    });
    expect(deps(impactOf(a, [{ path: 'app/crud.py', symbol: 'create' }]))).toEqual([['app/api.py', 1, 'static', 4]]);
  });
});

describe('added languages', () => {
  it('links C# classes by the names used', async () => {
    const a = await project({
      'Models/User.cs': 'namespace App.Models;\npublic class User { }',
      'Services/UserService.cs': 'using App.Models;\nnamespace App.Services;\npublic class UserService {\n  public User Get() { return new User(); }\n}',
      'Other.cs': 'namespace Unrelated;\npublic class Thing { User x; }',
    });
    expect(a.files['Models/User.cs'].importedBy).toEqual(['Services/UserService.cs']);
    expect(impactOf(a, [{ path: 'Models/User.cs', symbol: 'User' }]).dependents[0].lines).toContain(4);
  });
  it('links PHP use statements and Ruby constants', async () => {
    const a = await project({
      'app/Models/User.php': '<?php\nnamespace App\\Models;\nclass User {}',
      'app/Http/UserController.php': '<?php\nnamespace App\\Http;\nuse App\\Models\\User;\nclass UserController { function show() { return User::find(1); } }',
      'app/models/post.rb': 'class Post\nend',
      'app/controllers/posts_controller.rb': 'class PostsController\n  def index\n    Post.all\n  end\nend',
    });
    expect(a.files['app/Models/User.php'].importedBy).toEqual(['app/Http/UserController.php']);
    expect(a.files['app/models/post.rb'].importedBy).toEqual(['app/controllers/posts_controller.rb']);
  });
  it('reads the script block of a Vue file', async () => {
    const a = await project({ 'util.ts': 'export const fmt = () => 1;', 'X.vue': "<template>\n  <div />\n</template>\n<script setup lang=\"ts\">\nimport { fmt } from './util';\nfmt();\n</script>" });
    expect(a.files['X.vue'].imports[0]).toMatchObject({ line: 5, targets: ['util.ts'] });
  });
});

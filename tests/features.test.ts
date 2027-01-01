import { describe, expect, it } from 'vitest';
import { impactOf } from '../src/lib/analysis/impact';
import { locate, parseDiff } from '../src/lib/analysis/diff';

const file = (deps: Record<string, number>, importedBy: string[] = [], isTest = false) => ({
  isTest, importedBy, imports: Object.entries(deps).map(([t, line]) => ({ spec: t, line, names: [{ local: 'x', imported: 'x' }], targets: [t] })),
});

describe('impact', () => {
  // a <- b <- c <- a (cycle), a test imports b, page calls c over HTTP
  const a = {
    files: { a: file({ c: 9 }, ['b']), b: file({ a: 2 }, ['c', 't']), c: file({ b: 3 }, ['a']), t: file({ b: 1 }, [], true), page: file({}) },
    routes: [], entryPoints: [],
    graph: { detail: { edges: [{ id: 'h', source: 'file:page', target: 'file:c', kind: 'http' as const, weight: 1, evidence: 'inferred' as const, refs: [{ path: 'page', line: 7 }] }] } },
  };
  it('walks dependents with proof lines and survives cycles', () => {
    const r = impactOf(a, ['a']);
    expect(r.dependents.map((d) => [d.path, d.depth, d.via, d.line, d.evidence])).toEqual([['b', 1, 'a', 2, 'static'], ['c', 2, 'b', 3, 'static'], ['page', 3, 'c', 7, 'inferred']]);
    expect(r.tests.map((d) => d.path)).toEqual(['t']);
  });
  it('ignores unknown files', () => expect(impactOf(a, ['nope']).dependents).toEqual([]));
});

const DIFF = `diff --git a/x.sql b/x.sql
index 1..2 100644
--- a/x.sql
+++ b/x.sql
@@ -2,3 +2,3 @@ ctx
 two
--- old comment
+++ new comment
 four
diff --git a/new.ts b/new.ts
new file mode 100644
--- /dev/null
+++ b/new.ts
@@ -0,0 +1 @@
+hello
`;

describe('diff', () => {
  const [sql, added] = parseDiff(DIFF);
  it('does not read header-like content as headers', () => {
    expect([sql.path, sql.additions, sql.deletions, added.path, added.status]).toEqual(['x.sql', 1, 1, 'new.ts', 'added']);
  });
  it('places a change before or after it was merged, and refuses to guess', () => {
    expect(locate('one\ntwo\n-- old comment\nfour', sql.hunks[0])).toEqual({ side: 'before', lines: [3] });
    expect(locate('zero\none\ntwo\n++ new comment\nfour', sql.hunks[0])).toEqual({ side: 'after', lines: [4] });
    expect(locate('something\nelse', sql.hunks[0])).toBeNull();
  });
});

import { cleanTour } from '../src/lib/tour';
import type { Analysis } from '../src/lib/types';

describe('shared tour input', () => {
  const a = { meta: { name: 'demo' }, tour: [{ title: 'T', body: 'B', evidence: 'verified' }], contents: { 'a.ts': '1\n2' }, files: { 'a.ts': { lines: 2 } } } as unknown as Analysis;
  it('drops unknown files and bad lines, redacts secrets, and keeps labels only on untouched text', () => {
    const t = cleanTour(a, { title: '', steps: [
      { title: 'T', body: 'B', files: [{ path: '../etc/passwd' }, { path: '__proto__' }, { path: 'a.ts', line: 99 }] },
      { title: 'T', body: 'key sk-ant-abcdefghijklmnopqrstuvwxyz123456', files: [] },
    ] });
    expect(t.title).toBe('Welcome to demo');
    expect(t.steps[0]).toEqual({ title: 'T', body: 'B', evidence: 'verified', files: [{ path: 'a.ts', line: undefined }] });
    expect(t.steps[1].body).toBe('key [REDACTED]');
    expect(t.steps[1].evidence).toBeUndefined();
  });
  it('rejects empty tours', () => expect(() => cleanTour(a, { steps: [] })).toThrow());
});

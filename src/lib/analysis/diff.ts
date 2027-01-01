/** Reads a unified diff and places its hunks in the analysed copy of each file. */
export interface Hunk { oldLines: string[]; newLines: string[]; oldStart: number; newStart: number; changed: { old: number[]; new: number[] } }
export interface DiffFile { path: string; oldPath?: string; status: 'added' | 'modified' | 'deleted' | 'renamed'; additions: number; deletions: number; hunks: Hunk[] }

const clean = (p: string) => p.replace(/^"|"$/g, '').replace(/^[ab]\//, '');

export function parseDiff(text: string): DiffFile[] {
  const out: DiffFile[] = [];
  let file: DiffFile | null = null, hunk: Hunk | null = null, oldLeft = 0, newLeft = 0;
  for (const line of text.split('\n')) {
    // Inside a hunk, line counts decide where it ends, so content such as "--- x" is never read as a header.
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const tag = line[0], body = line.slice(1);
      if (tag === '\\') continue;
      if (tag === '+') { hunk.changed.new.push(hunk.newLines.length); hunk.newLines.push(body); file!.additions++; newLeft--; }
      else if (tag === '-') { hunk.changed.old.push(hunk.oldLines.length); hunk.oldLines.push(body); file!.deletions++; oldLeft--; }
      else { hunk.oldLines.push(body); hunk.newLines.push(body); oldLeft--; newLeft--; }
      continue;
    }
    const head = /^diff --git ("?a\/.+?"?) ("?b\/.+?"?)$/.exec(line);
    if (head) { file = { path: clean(head[2]), status: 'modified', additions: 0, deletions: 0, hunks: [] }; out.push(file); hunk = null; continue; }
    if (!file) continue;
    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename from ')) { file.status = 'renamed'; file.oldPath = clean(line.slice(12)); }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      oldLeft = h[2] === undefined ? 1 : Number(h[2]); newLeft = h[4] === undefined ? 1 : Number(h[4]);
      hunk = { oldStart: Number(h[1]), newStart: Number(h[3]), oldLines: [], newLines: [], changed: { old: [], new: [] } };
      file.hunks.push(hunk);
    }
  }
  return out;
}

/** 1-based line where `block` appears, preferring the position closest to `hint`. */
function find(lines: string[], block: string[], hint: number): number | null {
  if (!block.length) return null;
  let best: number | null = null;
  for (let i = 0; i + block.length <= lines.length; i++) {
    if (block.every((l, j) => lines[i + j].trimEnd() === l.trimEnd()) && (best === null || Math.abs(i + 1 - hint) < Math.abs(best - hint))) best = i + 1;
  }
  return best;
}

/**
 * The analysed commit may be the PR's base (old text matches) or already contain the change (new text matches).
 * If neither matches, the lines are reported as not located instead of guessed.
 */
export function locate(content: string, h: Hunk): { lines: number[]; side: 'before' | 'after' } | null {
  const lines = content.split('\n');
  const merged = h.changed.new.length ? find(lines, h.newLines, h.newStart) : null;
  if (merged !== null) return { side: 'after', lines: h.changed.new.map((i) => merged + i) };
  const base = find(lines, h.oldLines, h.oldStart);
  if (base === null) return null;
  // A pure insertion has no old lines of its own: mark where it goes in.
  const idx = h.changed.old.length ? h.changed.old : [Math.min(h.changed.new[0] ?? 0, h.oldLines.length - 1)];
  return { side: 'before', lines: idx.map((i) => base + i) };
}

import { locate, parseDiff } from '@/lib/analysis/diff';
import { fetchPullDiff } from '@/lib/github/client';
import { RepoError } from '@/lib/github/url';
import { failure, rateLimit, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const limited = rateLimit(req, 'pr', 30);
    if (limited) return limited;
    const q = new URL(req.url).searchParams;
    const a = await requireAnalysis(q.get('owner'), q.get('name'), q.get('sha'));
    const input = (q.get('pr') ?? '').trim().slice(0, 300);
    const link = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})(?:[/?#].*)?$/i.exec(input);
    if (link && `${link[1]}/${link[2]}`.toLowerCase() !== `${a.meta.owner}/${a.meta.name}`.toLowerCase())
      throw new RepoError(`That pull request belongs to ${link[1]}/${link[2]}. Analyse that repository first.`, 'invalid');
    const number = Number(link ? link[3] : /^#?(\d{1,9})$/.exec(input)?.[1]);
    if (!number) throw new RepoError('Paste a pull request link or its number.', 'invalid');

    const diff = await fetchPullDiff(a.meta.owner, a.meta.name, number, AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]));
    const all = parseDiff(diff.text);
    const files = all.slice(0, 300).map((f) => {
      const known = [f.path, f.oldPath].find((p) => p && Object.prototype.hasOwnProperty.call(a.contents, p));
      const lines = new Set<number>();
      const sides = new Set<string>();
      let lost = 0;
      if (known) for (const h of f.hunks) {
        const at = locate(a.contents[known], h);
        if (at) { at.lines.forEach((l) => lines.add(l)); sides.add(at.side); } else lost++;
      }
      const symbols = known ? a.files[known].symbols.filter((s) => s.kind !== 'const' && [...lines].some((l) => l >= s.line && l <= s.endLine)) : [];
      // A class is listed only when no narrower symbol inside it was hit.
      const inner = symbols.filter((s) => !symbols.some((o) => o !== s && o.line >= s.line && o.endLine <= s.endLine && (o.line > s.line || o.endLine < s.endLine)));
      return {
        path: f.path, known: known ?? null, status: f.status, additions: f.additions, deletions: f.deletions,
        symbols: inner.slice(0, 12).map((s) => ({ name: s.parent ? `${s.parent}.${s.name}` : s.name, line: s.line, endLine: s.endLine })),
        // Only narrow to functions when every changed line is inside one.
        whole: !inner.length || lost > 0 || [...lines].some((l) => !inner.some((s) => l >= s.line && l <= s.endLine)),
        lost, hunks: f.hunks.length, side: sides.size === 1 ? [...sides][0] : sides.size ? 'mixed' : null,
      };
    });
    const notes = [
      ...(diff.truncated ? ['The diff is very large, so only its first part was read.'] : []),
      ...(all.length > 300 ? [`Only the first 300 of ${all.length} changed files are shown.`] : []),
    ];
    return Response.json({ number, url: `https://github.com/${a.meta.owner}/${a.meta.name}/pull/${number}`, files, notes });
  } catch (e) { return failure(e); }
}

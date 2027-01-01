import { failure, rateLimit, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';

/** Literal, case-insensitive content search. */
export async function GET(req: Request) {
  try {
    const limited = rateLimit(req, 'search', 200);
    if (limited) return limited;
    const q = new URL(req.url).searchParams;
    const a = await requireAnalysis(q.get('owner'), q.get('name'), q.get('sha'));
    const needle = (q.get('q') ?? '').toLowerCase().slice(0, 100);
    const results: { path: string; line: number; text: string }[] = [];
    if (needle.length >= 2) {
      for (const [path, text] of Object.entries(a.contents)) {
        if (!text.toLowerCase().includes(needle)) continue;
        const lines = text.split('\n');
        for (let i = 0, n = 0; i < lines.length && n < 4; i++) if (lines[i].toLowerCase().includes(needle)) { results.push({ path, line: i + 1, text: lines[i].trim().slice(0, 160) }); n++; }
        if (results.length >= 60) break;
      }
    }
    return Response.json({ results });
  } catch (e) { return failure(e); }
}

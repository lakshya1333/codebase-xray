import { analyze } from '@/lib/analysis/pipeline';
import { parseRepoUrl, RepoError } from '@/lib/github/url';
import { loadAnalysis, saveAnalysis } from '@/lib/store';
import { failure, ndjson, rateLimit } from '@/lib/server';

export const runtime = 'nodejs';
export const maxDuration = 300;
let running = 0;
const MAX_CONCURRENT = 3;

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { url?: unknown; sha?: unknown; dir?: unknown };
    const ref = parseRepoUrl(typeof body.url === 'string' ? body.url : '');
    if (typeof body.sha === 'string' && /^[0-9a-f]{40}$/.test(body.sha)) ref.branch = body.sha;
    const limited = rateLimit(req, 'analyze', 20);
    if (limited) return limited;
    return ndjson(async (send) => {
      if (running >= MAX_CONCURRENT) throw new RepoError('The analyser is busy. Try again in a minute.', 'upstream', 503);
      running++;
      try {
        let cached = false;
        const a = await analyze(ref, (p) => send({ type: 'progress', ...p }), async (r) => {
          const hit = await loadAnalysis(r.meta.owner, r.meta.name, r.meta.id);
          cached = !!hit;
          return hit;
        }, typeof body.dir === 'string' ? body.dir : undefined);
        if (!cached) await saveAnalysis(a);
        send({ type: 'done', owner: a.meta.owner, name: a.meta.name, sha: a.meta.id, cached });
      } finally { running--; }
    }, req);
  } catch (e) { return failure(e); }
}

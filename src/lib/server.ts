import { validRef, RepoError } from './github/url';
import { loadAnalysis } from './store';

const hits = new Map<string, number[]>();
/** Small in-process limiter. Put a shared one in front when running several instances. */
export function rateLimit(req: Request, bucket: string, max: number, windowMs = 600_000): Response | null {
  // Vercel sets x-forwarded-for itself, so it can be trusted there.
  const ip = process.env.XRAY_TRUST_PROXY === '1' || process.env.VERCEL ? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local' : 'all';
  const limit = ip === 'all' ? max * 10 : max;
  const key = `${bucket}:${ip}`, now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return Response.json({ error: 'Too many requests. Please wait a few minutes.' }, { status: 429 });
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return null;
}

export async function requireAnalysis(owner: string | null, name: string | null, sha: string | null) {
  if (!owner || !name || !validRef(owner, name) || (sha && !/^[0-9a-f]{40}(-[0-9a-f]{10})?$/.test(sha))) throw new RepoError('Invalid repository reference.', 'invalid');
  const a = await loadAnalysis(owner, name, sha);
  if (!a) throw new RepoError('This analysis is not available. Run the analysis again.', 'not_found', 404);
  return a;
}

export const failure = (e: unknown) => {
  if (e instanceof RepoError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
  console.error('[xray]', e instanceof Error ? e.message : 'unknown error');
  return Response.json({ error: 'Something went wrong on our side.' }, { status: 500 });
};

export function ndjson(run: (send: (o: unknown) => void, signal: AbortSignal) => Promise<void>, req: Request): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (o: unknown) => { if (open) try { controller.enqueue(enc.encode(JSON.stringify(o) + '\n')); } catch { open = false; } };
      try { await run(send, req.signal); }
      catch (e) {
        if (!(e instanceof RepoError)) console.error('[xray]', e instanceof Error ? e.message : 'unknown error');
        send({ type: 'error', error: e instanceof RepoError ? e.message : 'The request failed unexpectedly. Please try again.', code: e instanceof RepoError ? e.code : 'upstream' });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
}

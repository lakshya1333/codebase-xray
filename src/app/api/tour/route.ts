import { randomBytes } from 'node:crypto';
import { RepoError } from '@/lib/github/url';
import { failure, rateLimit, requireAnalysis } from '@/lib/server';
import { loadTour, saveTour } from '@/lib/store';
import { cleanTour, type SharedTour } from '@/lib/tour';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const tour = await loadTour<SharedTour>(new URL(req.url).searchParams.get('id') ?? '');
    if (!tour) throw new RepoError('This tour link does not exist on this server.', 'not_found', 404);
    return Response.json(tour);
  } catch (e) { return failure(e); }
}

/** Saving always creates a new link; existing links never change under the reader. */
export async function POST(req: Request) {
  try {
    const limited = rateLimit(req, 'tour', 20);
    if (limited) return limited;
    const raw = await req.text();
    if (raw.length > 100_000) throw new RepoError('This tour is too large.', 'too_large', 413);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) ?? {}; } catch { throw new RepoError('Invalid request.', 'invalid'); }
    const a = await requireAnalysis(String(body.owner ?? ''), String(body.name ?? ''), String(body.sha ?? ''));
    const tour: SharedTour = { id: randomBytes(12).toString('hex'), owner: a.meta.owner, name: a.meta.name, sha: a.meta.sha, createdAt: new Date().toISOString(), ...cleanTour(a, body) };
    await saveTour(tour);
    return Response.json({ id: tour.id });
  } catch (e) { return failure(e); }
}

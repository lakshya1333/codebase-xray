import { listRefs } from '@/lib/github/client';
import { RepoError, validRef } from '@/lib/github/url';
import { failure, rateLimit } from '@/lib/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const owner = q.get('owner') ?? '', name = q.get('name') ?? '', branch = q.get('branch') ?? undefined;
    if (!validRef(owner, name, branch)) throw new RepoError('Invalid repository reference.', 'invalid');
    const limited = rateLimit(req, 'refs', 60);
    if (limited) return limited;
    return Response.json(await listRefs({ owner, name, branch }, AbortSignal.timeout(15_000)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return failure(e); }
}

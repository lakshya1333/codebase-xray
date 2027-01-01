import { planTask } from '@/lib/analysis/task';
import { failure, rateLimit, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const limited = rateLimit(req, 'task', 100);
    if (limited) return limited;
    const q = new URL(req.url).searchParams;
    const a = await requireAnalysis(q.get('owner'), q.get('name'), q.get('sha'));
    return Response.json(planTask(a, (q.get('q') ?? '').slice(0, 300)));
  } catch (e) { return failure(e); }
}

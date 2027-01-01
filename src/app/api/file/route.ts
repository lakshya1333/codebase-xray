import { failure, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const a = await requireAnalysis(q.get('owner'), q.get('name'), q.get('sha'));
    const path = q.get('path') ?? '';
    if (!Object.prototype.hasOwnProperty.call(a.contents, path)) return Response.json({ error: 'This file’s content was not retrieved.' }, { status: 404 });
    return Response.json({ path, content: a.contents[path] });
  } catch (e) { return failure(e); }
}

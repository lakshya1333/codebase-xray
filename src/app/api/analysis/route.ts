import { failure, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const { contents: _c, files, ...rest } = await requireAnalysis(q.get('owner'), q.get('name'), q.get('sha'));
    // Parser internals are only needed server-side.
    const slim = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, { ...f, calls: [], typed: {} }]));
    const body = JSON.stringify({ ...rest, files: slim });
    // Streamed, because serverless hosts cap the size of non-streamed responses. The host compresses it.
    return new Response(new Blob([body]).stream(), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  } catch (e) { return failure(e); }
}

import { aiConfig, complete, type Message } from '@/lib/ai/provider';
import { buildContext, FILE_QUESTION, SYSTEM } from '@/lib/ai/prompts';
import { retrieve } from '@/lib/ai/retrieval';
import { redact } from '@/lib/analysis/secrets';
import { failure, ndjson, rateLimit, requireAnalysis } from '@/lib/server';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const limited = rateLimit(req, 'chat', 30);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const a = await requireAnalysis(body.owner ?? null, body.name ?? null, body.sha ?? null);
    const file = typeof body.file === 'string' && Object.prototype.hasOwnProperty.call(a.contents, body.file) ? body.file : undefined;
    const question = file && body.explain ? FILE_QUESTION(file) : String(body.question ?? '').slice(0, 1000).trim();
    if (!question) return Response.json({ error: 'Ask a question first.' }, { status: 400 });
    const history: Message[] = (Array.isArray(body.history) ? body.history : []).slice(-6)
      .filter((m: Message) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content)
      .map((m: Message) => ({ role: m.role, content: redact(m.content.slice(0, 4000)).text }));
    while (history.length && history[0].role !== 'user') history.shift();
    const previous = history.filter((m) => m.role === 'user').at(-1)?.content ?? '';
    const hits = retrieve(a, question.length < 40 ? `${question} ${previous}` : question, { focus: file });

    return ndjson(async (send, signal) => {
      send({ type: 'sources', ai: aiConfig().enabled, sources: hits.map((h) => ({ path: h.path, start: h.start, end: h.end, symbol: h.symbol, via: h.via, preview: h.text.split('\n').slice(0, 6).join('\n').slice(0, 500) })) });
      if (aiConfig().enabled) {
        const messages: Message[] = [...history, { role: 'user', content: `${buildContext(a, hits)}\n\nQuestion: ${question}` }];
        try {
          for await (const text of complete(SYSTEM, messages, signal)) send({ type: 'delta', text });
        } catch (e) {
          send({ type: 'error', error: e instanceof Error ? e.message : 'The model request failed.' });
        }
      }
      send({ type: 'done' });
    }, req);
  } catch (e) { return failure(e); }
}

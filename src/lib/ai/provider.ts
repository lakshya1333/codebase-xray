/** The only module that talks to a model vendor. Keys are read server-side and never sent to the browser. */
export interface Message { role: 'user' | 'assistant'; content: string }

export function aiConfig() {
  const key = process.env.XRAY_LLM_API_KEY;
  const provider = process.env.XRAY_LLM_PROVIDER === 'openai' ? 'openai' : 'anthropic';
  const model = process.env.XRAY_LLM_MODEL || (provider === 'anthropic' ? 'claude-sonnet-5-6' : '');
  const baseUrl = (process.env.XRAY_LLM_BASE_URL || (provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1')).replace(/\/$/, '');
  return { enabled: !!key && !!model, key, provider, model, baseUrl };
}

export async function* complete(system: string, messages: Message[], signal: AbortSignal): AsyncGenerator<string> {
  const c = aiConfig();
  if (!c.enabled) throw new Error('No model is configured.');
  const anthropic = c.provider === 'anthropic';
  const res = await fetch(anthropic ? `${c.baseUrl}/v1/messages` : `${c.baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    headers: anthropic
      ? { 'content-type': 'application/json', 'x-api-key': c.key!, 'anthropic-version': '2023-06-01' }
      : { 'content-type': 'application/json', authorization: `Bearer ${c.key}` },
    body: JSON.stringify(anthropic
      ? { model: c.model, system, messages, max_tokens: 1800, stream: true }
      : { model: c.model, messages: [{ role: 'system', content: system }, ...messages], stream: true }),
  });
  if (!res.ok || !res.body) throw new Error(`The model provider returned HTTP ${res.status}.`);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith('data:')) continue;
      const data = l.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        const j = JSON.parse(data);
        const text = anthropic ? (j.type === 'content_block_delta' ? j.delta?.text : '') : j.choices?.[0]?.delta?.content;
        if (text) yield text;
      } catch { /* keep-alive or partial */ }
    }
  }
}

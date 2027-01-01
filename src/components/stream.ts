export async function readStream(res: Response, onEvent: (e: unknown) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const l of lines) if (l.trim()) onEvent(JSON.parse(l));
    if (done) return;
  }
}

'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Square, X } from 'lucide-react';
import { qs, useWs } from './context';
import { Badge, CopyButton } from './ui';
import { readStream } from './stream';

interface Source { path: string; start: number; end: number; symbol?: string; via: string; preview: string }
interface Turn { question: string; answer: string; sources: Source[]; ai: boolean; error?: string; done: boolean }

/** A citation becomes a link only when the file exists and the line numbers are inside it. */
function Cite({ text }: { text: string }) {
  const { a, openFile } = useWs();
  const m = /^([\w@.()[\]\-/]+?)(?::(\d+)(?:\s*[-–]\s*(\d+))?)?$/.exec(text.trim());
  const path = m?.[1];
  const file = path ? a.files[path] : undefined;
  if (m && file) {
    const start = m[2] ? Number(m[2]) : undefined, end = m[3] ? Number(m[3]) : start;
    if (!start || (start >= 1 && start <= file.lines && end! <= file.lines + 1))
      return <button className="link rounded bg-ice/10 px-1 font-mono text-[12px]" onClick={() => openFile(path!, start, end)}>{text}</button>;
  }
  if (m && path!.includes('/') && /\.\w{1,6}$/.test(path!))
    return <code className="rounded bg-bad/10 px-1 font-mono text-[12px] text-bad line-through decoration-bad/60" title="This reference does not match any file and line in the repository.">{text}</code>;
  return <code className="rounded bg-raised px-1 font-mono text-[12px] break-all">{text}</code>;
}

const inline = (s: string) => s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((p, i) =>
  p.startsWith('`') && p.endsWith('`') ? <Cite key={i} text={p.slice(1, -1)} /> : p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{inline(p.slice(2, -2))}</strong> : p);

/** Deliberately small markdown renderer: no HTML, images or external links. */
export function Markdown({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?(?:```|$))/g);
  return (
    <div className="space-y-2 text-sm leading-6">
      {blocks.map((b, i) => b.startsWith('```')
        ? <pre key={i} className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs">{b.replace(/^```\w*\n?|```$/g, '')}</pre>
        : b.split('\n').map((l, j) => {
          if (!l.trim()) return null;
          const h = /^#{1,4}\s+(.*)/.exec(l);
          if (h) return <h4 key={`${i}-${j}`} className="pt-2 font-semibold">{inline(h[1])}</h4>;
          const li = /^(\s*)([-*]|\d+\.)\s+(.*)/.exec(l);
          if (li) return <div key={`${i}-${j}`} className="flex gap-2" style={{ paddingLeft: li[1].length * 6 }}><span className="shrink-0 text-faint">{/\d/.test(li[2]) ? li[2] : '•'}</span><span className="min-w-0">{inline(li[3])}</span></div>;
          return <p key={`${i}-${j}`}>{inline(l)}</p>;
        }))}
    </div>
  );
}

const SUGGESTIONS = ['Explain how authentication works here.', 'Where is the database connection established?', 'How does the frontend communicate with the backend?', 'Explain this architecture like I’m a beginner.'];

export interface AskRequest { question: string; file?: string; explain?: boolean; id: number }

export function Ask({ open, onClose, request }: { open: boolean; onClose: () => void; request: AskRequest | null }) {
  const { a, ai, openFile } = useWs();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const handled = useRef(0);

  const send = useCallback(async (question: string, file?: string, explain?: boolean) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    const history = turnsRef.current.filter((t) => t.answer).slice(-3).flatMap((t) => [{ role: 'user', content: t.question }, { role: 'assistant', content: t.answer }]);
    const index = turnsRef.current.length;
    setTurns((t) => [...t, { question, answer: '', sources: [], ai, done: false }]);
    const patch = (f: (t: Turn) => Partial<Turn>) => setTurns((all) => all.map((t, i) => (i === index ? { ...t, ...f(t) } : t)));
    try {
      const res = await fetch('/api/chat', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: a.meta.owner, name: a.meta.name, sha: a.meta.id, question, history, file, explain }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Request failed (${res.status}).`);
      await readStream(res, (e: any) => {
        if (e.type === 'sources') patch(() => ({ sources: e.sources, ai: e.ai }));
        if (e.type === 'delta') patch((t) => ({ answer: t.answer + e.text }));
        if (e.type === 'error') patch(() => ({ error: e.error }));
      });
    } catch (e) {
      if (!ctl.signal.aborted) patch(() => ({ error: (e as Error).message }));
    }
    patch(() => ({ done: true }));
    if (abort.current === ctl) setBusy(false);
  }, [a, ai]);

  useEffect(() => {
    if (request && request.id !== handled.current) { handled.current = request.id; if (request.question) send(request.question, request.file, request.explain); }
  }, [request, send]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [turns]);
  useEffect(() => () => abort.current?.abort(), []);

  return (
    <aside aria-label="Ask your codebase" className={`${open ? 'flex' : 'hidden'} fixed inset-0 z-40 flex-col border-l border-line bg-bg2 sm:left-auto sm:w-[420px] xl:static xl:z-auto xl:shrink-0`}>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div><h2 className="text-sm font-semibold">Ask your codebase</h2><p className="text-xs text-faint">{ai ? 'Answers from retrieved source, with references' : 'Search mode: no AI model is configured'}</p></div>
        <button className="btn !px-2" onClick={onClose} aria-label="Close"><X size={14} /></button>
      </div>
      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {!turns.length && (
          <div className="space-y-2">
            {!ai && <p className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-mute">You will get the most relevant source passages for your question, but no written answer. To enable answers, set <code className="font-mono text-warn">XRAY_LLM_API_KEY</code> on the server and restart.</p>}
            <p className="eyebrow pt-2">Try asking</p>
            {SUGGESTIONS.map((s) => <button key={s} className="btn w-full !justify-start !whitespace-normal text-left" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="space-y-3">
            <p className="ml-6 rounded-xl rounded-br-sm bg-raised px-3 py-2 text-sm">{t.question}</p>
            {t.ai && t.answer && <div><div className="mb-1 flex items-center gap-2"><Badge e="ai" />{t.done && <CopyButton text={t.answer} />}</div><Markdown text={t.answer} /></div>}
            {!t.done && (!t.ai || !t.answer) && <p className="pulse font-mono text-xs text-faint">{t.sources.length ? 'Reading the code…' : 'Searching the repository…'}</p>}
            {t.error && <p role="alert" className="rounded-lg border border-bad/30 bg-bad/5 p-3 text-xs text-bad">{t.error}</p>}
            {t.done && !t.sources.length && !t.error && <p className="text-sm text-mute">Nothing in the analysed source matches this question. Try a function name, a file name or a different term.</p>}
            {t.sources.length > 0 && (
              <details open={!t.ai} className="rounded-lg border border-line">
                <summary className="cursor-pointer px-3 py-2 text-xs text-mute">{t.ai ? `${t.sources.length} passages given to the model` : `${t.sources.length} most relevant passages (search results, not an answer)`}</summary>
                <ul className="divide-y divide-line border-t border-line">
                  {t.sources.map((s) => (
                    <li key={`${s.path}:${s.start}`}>
                      <button className="block w-full px-3 py-2 text-left hover:bg-raised" onClick={() => openFile(s.path, s.start, s.end)}>
                        <span className="link block break-all font-mono text-[11px]">{s.path}:{s.start}-{s.end}</span>
                        <span className="text-[11px] text-faint">{s.symbol ?? 'excerpt'}{s.via === 'related' ? ' · imported by a match' : ''}</span>
                        {!t.ai && <pre className="mt-1 max-h-20 overflow-hidden font-mono text-[10px] leading-4 text-mute">{s.preview}</pre>}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); if (value.trim() && !busy) { send(value.trim()); setValue(''); } }}>
        <label htmlFor="ask" className="sr-only">Question about this repository</label>
        <input id="ask" className="field" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Ask about this repository…" maxLength={1000} autoComplete="off" />
        {busy ? <button type="button" className="btn" aria-label="Stop" onClick={() => { abort.current?.abort(); setBusy(false); }}><Square size={14} /></button> : <button className="btn btn-primary" aria-label="Send" disabled={!value.trim()}><ArrowUp size={15} /></button>}
      </form>
    </aside>
  );
}

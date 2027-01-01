'use client';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Map as MapIcon, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { SharedTour } from '@/lib/tour';
import type { SourceRef } from '@/lib/types';
import { qs, useWs } from '../context';
import { Badge, CopyButton } from '../ui';
import { FileRef } from '../FileRef';
import { Code } from '../Code';
import { Heading } from './shared';

interface Step { key: number; title: string; body: string; files: SourceRef[] }
let counter = 0;
const draftKey = (a: { meta: { owner: string; name: string } }) => `xray:tour:${a.meta.owner}/${a.meta.name}`.toLowerCase();

export function Tour() {
  const { a, params, go } = useWs();
  const id = params.get('t');
  const [shared, setShared] = useState<{ tour?: SharedTour; error?: string } | null>(id ? {} : null);

  useEffect(() => {
    if (!id) return setShared(null);
    let live = true;
    setShared({});
    fetch(`/api/tour?id=${encodeURIComponent(id)}`).then(async (r) => {
      const j = await r.json();
      if (live) setShared(r.ok ? { tour: j } : { error: j.error });
    }).catch(() => live && setShared({ error: 'The tour could not be loaded.' }));
    return () => { live = false; };
  }, [id]);

  if (id) {
    if (shared?.error) return <p role="alert" className="text-sm text-bad">{shared.error} <button className="link" onClick={() => go('tour')}>Make a new one</button></p>;
    if (!shared?.tour) return <p className="text-sm text-mute">Loading tour…</p>;
    return <Reader tour={shared.tour} />;
  }
  return <Editor />;
}

function Reader({ tour }: { tour: SharedTour }) {
  const { a, go } = useWs();
  const [i, setI] = useState(0);
  const step = tour.steps[Math.min(i, tour.steps.length - 1)];
  const main = step.files[0];
  const [excerpt, setExcerpt] = useState<{ path: string; from: number; text: string } | null>(null);
  const otherCommit = tour.sha !== a.meta.sha;

  useEffect(() => {
    setExcerpt(null);
    if (!main) return;
    let live = true;
    fetch(`/api/file?${qs(a)}&path=${encodeURIComponent(main.path)}`).then((r) => r.json()).then((r) => {
      if (!live || !r.content) return;
      const from = Math.max(1, main.line ?? 1);
      setExcerpt({ path: main.path, from, text: r.content.split('\n').slice(from - 1, from + 19).join('\n') });
    }).catch(() => {});
    return () => { live = false; };
  }, [a, main?.path, main?.line]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Heading title={tour.title} sub={`A guided tour of ${tour.owner}/${tour.name}, written for you by whoever shared this link.`}>
        <div className="flex gap-2"><CopyButton label="Copy link" text={typeof window !== 'undefined' ? window.location.href : ''} />
          <button className="btn" onClick={() => { try { localStorage.setItem(draftKey(a), JSON.stringify({ title: tour.title, steps: tour.steps })); } catch { /* private mode */ } go('tour'); }}><Pencil size={13} />Edit a copy</button></div>
      </Heading>
      {otherCommit && <p className="mb-3 text-sm text-warn">This tour was written for commit {tour.sha.slice(0, 7)}; you are viewing {a.meta.sha.slice(0, 7)}. Line numbers may have moved.</p>}
      <div className="mb-3 flex gap-1">{tour.steps.map((_, n) => <button key={n} aria-label={`Step ${n + 1}`} onClick={() => setI(n)} className={`h-1.5 flex-1 rounded ${n <= i ? 'bg-violet' : 'bg-line'}`} />)}</div>
      <section className="panel p-5">
        <p className="eyebrow mb-1 flex items-center gap-2">Step {i + 1} of {tour.steps.length} {step.evidence && <Badge e={step.evidence} />}</p>
        <h2 className="text-lg font-semibold">{step.title}</h2>
        <p className="mt-2 whitespace-pre-line break-words text-sm text-mute">{step.body}</p>
        {step.files.length > 0 && <ul className="mt-3 space-y-0.5">{step.files.map((f) => <li key={`${f.path}${f.line}`}><FileRef r={f} /></li>)}</ul>}
        {excerpt && excerpt.path === main?.path && <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-bg py-2"><Code path={excerpt.path} content={excerpt.text} from={excerpt.from} scroll={false} /></div>}
        <div className="mt-4 flex flex-wrap justify-between gap-2">
          <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
          {main && a.files[main.path]?.parsed && <button className="btn" onClick={() => go('map', { file: main.path })}><MapIcon size={13} />Show on map</button>}
          <button className="btn btn-primary" disabled={i >= tour.steps.length - 1} onClick={() => setI(i + 1)}>Next →</button>
        </div>
      </section>
    </>
  );
}

function Editor() {
  const { a, go } = useWs();
  const generated = useMemo(() => ({ title: `Welcome to ${a.meta.name}`, steps: a.tour.map((s) => ({ key: ++counter, title: s.title, body: s.body, files: s.files.slice(0, 8) })) }), [a]);
  const [draft, setDraft] = useState<{ title: string; steps: Step[] }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey(a)) ?? 'null');
      if (saved && Array.isArray(saved.steps)) return { title: String(saved.title), steps: saved.steps.map((s: Step) => ({ ...s, key: ++counter, files: s.files ?? [] })) };
    } catch { /* no usable draft */ }
    return generated;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const paths = useMemo(() => Object.keys(a.files).sort(), [a]);

  useEffect(() => { try { localStorage.setItem(draftKey(a), JSON.stringify(draft)); } catch { /* private mode */ } }, [a, draft]);

  const set = (key: number, patch: Partial<Step>) => setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
  const move = (i: number, by: number) => setDraft((d) => { const steps = [...d.steps]; const [s] = steps.splice(i, 1); steps.splice(i + by, 0, s); return { ...d, steps }; });
  const share = async () => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/tour', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: a.meta.owner, name: a.meta.name, sha: a.meta.id, title: draft.title, steps: draft.steps }) });
      const j = await res.json();
      if (res.ok) go('tour', { t: j.id }); else setError(j.error);
    } catch { setError('Could not reach the server.'); }
    setBusy(false);
  };

  return (
    <>
      <Heading title="Onboarding tour" sub="Edit the walkthrough, then send the link to a new teammate. Your draft is kept in this browser.">
        <button className="btn" onClick={() => { if (confirm('Replace your draft with the generated walkthrough?')) setDraft(generated); }}>Start over</button>
      </Heading>
      <input className="field mb-4 font-semibold" aria-label="Tour title" maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      <ol className="space-y-3">
        {draft.steps.map((s, i) => (
          <li key={s.key} className="panel p-4">
            <div className="mb-2 flex items-center gap-1">
              <span className="eyebrow mr-auto">Step {i + 1}</span>
              <button className="btn !px-2 !py-1" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13} /></button>
              <button className="btn !px-2 !py-1" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} /></button>
              <button className="btn !px-2 !py-1" aria-label={`Delete step ${i + 1}`} onClick={() => setDraft((d) => ({ ...d, steps: d.steps.filter((x) => x.key !== s.key) }))}><Trash2 size={13} /></button>
            </div>
            <input className="field mb-2" aria-label={`Step ${i + 1} title`} placeholder="Step title" maxLength={120} value={s.title} onChange={(e) => set(s.key, { title: e.target.value })} />
            <textarea className="field min-h-24 !text-sm" aria-label={`Step ${i + 1} text`} placeholder="What should they understand here?" maxLength={2000} value={s.body} onChange={(e) => set(s.key, { body: e.target.value })} />
            <ul className="mt-2 space-y-1">
              {s.files.map((f, n) => (
                <li key={f.path} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1"><FileRef r={f} /></span>
                  <input type="number" min={1} className="field !w-24 !py-1 !text-xs" aria-label={`Line in ${f.path}`} placeholder="line" value={f.line ?? ''} onChange={(e) => set(s.key, { files: s.files.map((x, m) => (m === n ? { ...x, line: Number(e.target.value) || undefined } : x)) })} />
                  <button className="text-faint hover:text-bad" aria-label={`Remove ${f.path}`} onClick={() => set(s.key, { files: s.files.filter((_, m) => m !== n) })}><X size={14} /></button>
                </li>
              ))}
            </ul>
            {s.files.length < 8 && <input className="field mt-2 !py-1.5 font-mono !text-xs" list="tour-files" aria-label={`Add a file to step ${i + 1}`} placeholder="Add a file…"
              onChange={(e) => { const p = e.target.value; if (a.files[p] && !s.files.some((f) => f.path === p)) { set(s.key, { files: [...s.files, { path: p }] }); e.target.value = ''; } }} />}
          </li>
        ))}
      </ol>
      <datalist id="tour-files">{paths.slice(0, 2000).map((p) => <option key={p} value={p} />)}</datalist>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn" disabled={draft.steps.length >= 30} onClick={() => setDraft((d) => ({ ...d, steps: [...d.steps, { key: ++counter, title: '', body: '', files: [] }] }))}><Plus size={13} />Add step</button>
        <button className="btn btn-primary" disabled={busy || !draft.steps.length} onClick={share}>{busy ? 'Saving…' : 'Create share link'}</button>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      </div>
      <p className="mt-3 text-xs text-faint">Anyone who has the link and can reach this server can read the tour, so leave out anything private.</p>
    </>
  );
}

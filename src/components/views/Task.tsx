'use client';
import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { TaskPlan } from '@/lib/analysis/task';
import { qs, useWs } from '../context';
import { CAT, Dot, Empty } from '../ui';
import { FileRef } from '../FileRef';
import { Block, Heading } from './shared';

const EXAMPLES = ['add password reset', 'change how login works', 'add a field to the user model'];

export function Task() {
  const { a, ai, params, go, ask } = useWs();
  const q = params.get('q') ?? '';
  const [draft, setDraft] = useState(q);
  const [state, setState] = useState<{ plan?: TaskPlan; error?: string } | null>(null);

  useEffect(() => {
    if (!q) return setState(null);
    const ctl = new AbortController();
    setState({}); setDraft(q);
    fetch(`/api/task?${qs(a)}&q=${encodeURIComponent(q)}`, { signal: ctl.signal }).then(async (r) => {
      const j = await r.json();
      setState(r.ok ? { plan: j } : { error: j.error });
    }).catch(() => { if (!ctl.signal.aborted) setState({ error: 'Could not run the search.' }); });
    return () => ctl.abort();
  }, [a, q]);

  const plan = state?.plan;
  return (
    <>
      <Heading title="Where do I start?" sub="Describe a task and get the likely files, in a suggested reading order." />
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) go('task', { q: draft.trim() }); }}>
        <input className="field" aria-label="Your task" placeholder="add password reset" maxLength={300} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn btn-primary">Find files</button>
      </form>
      <p className="mb-6 flex flex-wrap gap-2">{EXAMPLES.map((x) => <button key={x} className="btn !py-1 !text-xs" onClick={() => { setDraft(x); go('task', { q: x }); }}>{x}</button>)}</p>
      {state && !plan && !state.error && <p className="text-sm text-mute">Searching the code…</p>}
      {state?.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
      {plan && (
        <>
          {plan.missing.length > 0 && <p className="mb-4 text-sm text-warn">No analysed source mentions “{plan.missing.join('”, “')}”. That part may be new to this codebase, or go by another name.</p>}
          {!plan.files.length ? <Empty title="No likely files found">Try words that appear in code, such as a feature, model or route name.</Empty> : (
            <Block title="Suggested reading order">
              <ol className="panel divide-y divide-line">
                {plan.files.map((f, i) => (
                  <li key={f.path} className="flex gap-3 px-4 py-3">
                    <span className="font-mono text-sm text-violet">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><FileRef r={{ path: f.path, line: f.line, endLine: f.endLine }} /><span className="flex items-center gap-1 text-[11px] text-faint"><Dot c={f.category} />{CAT[f.category].label}</span>{f.strength === 'possible' && <span className="rounded border border-line2 px-1.5 text-[10px] text-faint">weaker match</span>}</div>
                      <ul className="mt-1 text-xs text-mute">{f.reasons.map((r) => <li key={r} className="break-words">{r}</li>)}</ul>
                      {f.dependents > 0 && <button className="link mt-1 text-xs" onClick={() => go('impact', { file: f.path })}>{f.dependents} file{f.dependents > 1 ? 's' : ''} depend{f.dependents > 1 ? '' : 's'} on this</button>}
                    </div>
                  </li>
                ))}
              </ol>
            </Block>
          )}
          {plan.tests.length > 0 && <Block title="Related tests"><ul>{plan.tests.map((p) => <li key={p}><FileRef r={{ path: p }} /></li>)}</ul></Block>}
          <p className="mb-4 text-xs text-faint">These are keyword matches arranged by layer (data, then logic, then routes, then screens). Treat them as a starting point, not a complete list.</p>
          {ai && <button className="btn" onClick={() => ask(`I want to ${q}. Which files would I change, in what order, and why?`)}><Sparkles size={14} className="text-violet" />Ask AI for a plan</button>}
        </>
      )}
    </>
  );
}

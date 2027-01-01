'use client';
import { useEffect, useMemo, useState } from 'react';
import { impactOf, type Target } from '@/lib/analysis/impact';
import { qs, useWs } from '../context';
import { CAT, Dot } from '../ui';
import { FileRef } from '../FileRef';
import { Block, Heading } from './shared';
import { ImpactResult } from './ImpactList';

interface PrFile { path: string; known: string | null; status: string; additions: number; deletions: number; symbols: { name: string; line: number; endLine: number }[]; lost: number; whole: boolean; hunks: number; side: 'before' | 'after' | 'mixed' | null }
interface Pr { number: number; url: string; files: PrFile[]; notes: string[] }

export function Pull() {
  const { a, params, go } = useWs();
  const pr = params.get('pr') ?? '';
  const [draft, setDraft] = useState(pr);
  const [state, setState] = useState<{ for: string; data?: Pr; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!pr) return setState(null);
    const ctl = new AbortController();
    setState({ for: pr }); setDraft(pr);
    fetch(`/api/pr?${qs(a)}&pr=${encodeURIComponent(pr)}`, { signal: ctl.signal }).then(async (r) => {
      const j = await r.json();
      setState(r.ok ? { for: pr, data: j } : { for: pr, error: j.error });
    }).catch(() => { if (!ctl.signal.aborted) setState({ for: pr, error: 'Could not load the pull request.' }); });
    return () => ctl.abort();
  }, [a, pr, attempt]);

  const data = state?.data;
  const impact = useMemo(() => (data ? impactOf(a, data.files.flatMap((f): Target[] => {
    if (!f.known || !a.files[f.known]) return [];
    const path = f.known;
    // A changed method is followed through its class.
    return f.whole ? [path] : [...new Set(f.symbols.map((s) => s.name.split('.')[0]))].map((symbol) => ({ path, symbol }));
  })) : null), [a, data]);
  const areas = useMemo(() => {
    if (!data) return [];
    const touched = new Set(data.files.flatMap((f) => (f.known ? [f.known] : [])));
    return a.graph.high.nodes.filter((n) => n.kind === 'group').map((n) => ({ n, count: n.files.filter((p) => touched.has(p)).length })).filter((x) => x.count).sort((x, y) => y.count - x.count);
  }, [a, data]);
  const outside = data?.files.filter((f) => !f.known).length ?? 0;
  const merged = data?.files.some((f) => f.side === 'after' || f.side === 'mixed');

  return (
    <>
      <Heading title="Pull request view" sub="See which parts of the architecture a pull request touches, and what depends on them." />
      <form className="mb-6 flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = draft.trim(); if (!v) return; if (v === pr) setAttempt((n) => n + 1); else go('pr', { pr: v }); }}>
        <input className="field font-mono !text-xs" aria-label="Pull request link or number" placeholder={`https://github.com/${a.meta.owner}/${a.meta.name}/pull/123`} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn btn-primary" disabled={!!state && !state.data && !state.error}>Analyze</button>
      </form>
      {state && !state.data && !state.error && <p className="text-sm text-mute">Reading the diff…</p>}
      {state?.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
      {data && impact && (
        <>
          <p className="mb-2 text-sm"><a className="link" href={data.url} target="_blank" rel="noreferrer">Pull request #{data.number}</a>: {data.files.length} files, <span className="text-ok">+{data.files.reduce((s, f) => s + f.additions, 0)}</span> <span className="text-bad">−{data.files.reduce((s, f) => s + f.deletions, 0)}</span></p>
          <p className="mb-6 text-xs text-faint">
            Compared with the analysed commit {a.meta.sha.slice(0, 7)} on {a.meta.branch}, which may differ from the pull request&apos;s base.
            {merged && ' Some changes are already in this commit.'}{outside > 0 && ` ${outside} changed file${outside > 1 ? 's are' : ' is'} not in the analysis (new, or not analysed).`}
            {data.notes.map((n) => ` ${n}`)}
          </p>
          <Block title="Areas touched">
            {areas.length ? <ul className="flex flex-wrap gap-2">{areas.map(({ n, count }) => <li key={n.id} className="panel flex items-center gap-2 px-3 py-1.5 text-xs"><Dot c={n.category} />{n.label}<span className="text-faint">{CAT[n.category].label} · {count} file{count > 1 ? 's' : ''}</span></li>)}</ul> : <p className="text-sm text-faint">No analysed source areas are touched.</p>}
          </Block>
          <Block title="Changed files">
            <ul className="panel divide-y divide-line">
              {data.files.map((f) => (
                <li key={f.path} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {f.known ? <FileRef r={{ path: f.known }} /> : <span className="break-all font-mono text-xs text-faint">{f.path}</span>}
                    <span className="font-mono text-[10px] text-faint">{f.status}</span><span className="font-mono text-[10px] text-ok">+{f.additions}</span><span className="font-mono text-[10px] text-bad">−{f.deletions}</span>
                    {f.known && a.files[f.known] && <button className="link ml-auto text-xs" onClick={() => go('impact', { file: f.known! })}>What depends on it?</button>}
                  </div>
                  {f.symbols.length > 0 && <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-mute">Changes inside: {f.symbols.map((s) => <FileRef key={`${s.name}${s.line}`} r={{ path: f.known!, line: s.line, endLine: s.endLine }} short />)}<span className="break-all font-mono text-faint">({f.symbols.map((s) => s.name).join(', ')})</span></p>}
                  {f.known && f.lost > 0 && <p className="mt-1 text-xs text-warn">{f.lost} of {f.hunks} changed sections could not be matched to lines in this commit.</p>}
                </li>
              ))}
            </ul>
          </Block>
          <h2 className="mb-3 text-base font-semibold">What these changes can reach</h2>
          {impact.targets.length ? <ImpactResult impact={impact} /> : <p className="text-sm text-faint">None of the changed files are part of the import graph.</p>}
        </>
      )}
    </>
  );
}

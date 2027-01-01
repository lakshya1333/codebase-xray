'use client';
import { useMemo, useState } from 'react';
import { impactOf } from '@/lib/analysis/impact';
import { useWs } from '../context';
import { Heading, Block } from './shared';
import { ImpactResult } from './ImpactList';

export function ImpactView() {
  const { a, params, go } = useWs();
  const file = params.get('file') ?? '';
  const [draft, setDraft] = useState(file);
  const paths = useMemo(() => Object.keys(a.files).filter((p) => a.files[p].parsed).sort(), [a]);
  const symbol = params.get('symbol') ?? '';
  const symbols = useMemo(() => [...new Set((a.files[file]?.symbols ?? []).filter((s) => s.kind !== 'method').map((s) => s.name))], [a, file]);
  const impact = useMemo(() => (a.files[file] ? impactOf(a, [symbol && symbols.includes(symbol) ? { path: file, symbol } : file]) : null), [a, file, symbol, symbols]);
  const hubs = useMemo(() => paths.filter((p) => !a.files[p].isTest && a.files[p].importedBy.length)
    .sort((x, y) => a.files[y].importedBy.length - a.files[x].importedBy.length).slice(0, 8), [a, paths]);
  const pick = (p: string) => { setDraft(p); go('impact', { file: p }); };
  return (
    <>
      <Heading title="What breaks if I change this?" sub="Pick a file to see what depends on it, with the line that proves each link." />
      <form className="mb-6 flex gap-2" onSubmit={(e) => { e.preventDefault(); const hit = a.files[draft] ? draft : paths.find((p) => p.toLowerCase().includes(draft.toLowerCase())); if (hit && draft) pick(hit); }}>
        <input className="field font-mono !text-xs" list="impact-files" aria-label="File to check" placeholder="Type part of a file name…" value={draft}
          onChange={(e) => { setDraft(e.target.value); if (a.files[e.target.value]) go('impact', { file: e.target.value }); }} />
        <datalist id="impact-files">{paths.slice(0, 2000).map((p) => <option key={p} value={p} />)}</datalist>
        <button className="btn btn-primary">Check</button>
      </form>
      {impact ? <>
        <p className="mb-3 break-all font-mono text-sm">{file}</p>
        {symbols.length > 0 && (
          <label className="mb-4 flex flex-wrap items-center gap-2 text-xs text-mute">What are you changing?
            <select className="field !w-auto max-w-full !py-1.5 font-mono !text-xs" value={symbols.includes(symbol) ? symbol : ''} onChange={(e) => go('impact', { file, symbol: e.target.value || undefined })}>
              <option value="">The whole file</option>
              {symbols.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        )}
        <ImpactResult impact={impact} />
      </> : (
        <Block title="Files with the widest reach">
          {hubs.length ? <ul className="panel divide-y divide-line">{hubs.map((p) => <li key={p}><button className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-raised" onClick={() => pick(p)}><span className="break-all font-mono text-xs">{p}</span><span className="shrink-0 text-xs text-faint">imported by {a.files[p].importedBy.length}</span></button></li>)}</ul>
            : <p className="text-sm text-faint">No file-to-file imports were found in this repository.</p>}
        </Block>
      )}
    </>
  );
}

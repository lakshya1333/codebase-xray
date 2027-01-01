'use client';
import { Map as MapIcon } from 'lucide-react';
import type { Impact } from '@/lib/analysis/impact';
import { useWs } from '../context';
import { Badge } from '../ui';
import { FileRef } from '../FileRef';
import { Block } from './shared';

const Stat = ({ n, label }: { n: number; label: string }) => <div className="panel px-4 py-3"><p className="text-2xl font-semibold">{n}</p><p className="text-xs text-mute">{label}</p></div>;

export function ImpactResult({ impact }: { impact: Impact }) {
  const { a, go } = useWs();
  const direct = impact.dependents.filter((d) => d.depth === 1);
  const indirect = impact.dependents.filter((d) => d.depth > 1);
  const rows = (list: Impact['dependents']) => (
    <ul className="panel divide-y divide-line">
      {list.slice(0, 100).map((d) => (
        <li key={d.path} className="px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-2"><FileRef r={{ path: d.path }} />{d.kind === 'http' ? <Badge e="inferred" /> : d.evidence === 'inferred' && <span className="rounded border border-warn/30 px-1.5 text-[10px] text-warn">possible</span>}</div>
          <p className="mt-0.5 text-xs text-mute">
            {d.kind === 'http' ? 'Calls a route in' : d.kind === 'use' ? 'Uses' : 'Imports'} {d.names.length ? <><span className="break-all font-mono">{d.names.join(', ')}</span> from </> : null}
            <span className="break-all font-mono">{d.via}</span>
            {d.inside.length > 0 && <> inside <span className="break-all font-mono">{d.inside.join(', ')}</span></>}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-faint">proof:{d.lines.slice(0, 8).map((l) => <FileRef key={l} r={{ path: d.path, line: l }} short />)}{d.lines.length > 8 && `+${d.lines.length - 8} more`}</p>
        </li>
      ))}
      {list.length > 100 && <li className="px-4 py-2 text-xs text-faint">+{list.length - 100} more</li>}
    </ul>
  );
  const unparsed = impact.targets.filter((t) => !a.files[t].parsed);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat n={direct.length} label="use it directly" /><Stat n={indirect.length} label="affected indirectly" />
        <Stat n={impact.routes.length} label="routes in reach" /><Stat n={impact.tests.length} label="tests in reach" />
      </div>
      <p className="mb-6 text-xs text-faint">{impact.symbol ? `Only code that uses ${impact.symbol} is listed. “Possible” means the module is passed around or re-exported, so a use could not be confirmed.` : 'This follows imports found in the code, so a listed file may not use the part you change. Pick a function or class to narrow it.'} Links made at runtime are missed, so an empty list does not prove a change is safe.{a.coverage.parsed < a.coverage.total * 0.9 ? ' Only part of this repository was read, so there may be more.' : ''}</p>
      {impact.local.length > 0 && <Block title="Used in the same file"><ul className="flex flex-wrap gap-x-4 gap-y-1">{impact.local.map((l) => <li key={`${l.path}${l.name}`} className="text-xs text-mute"><span className="font-mono">{l.name}</span> <FileRef r={{ path: l.path, line: l.line }} short /></li>)}</ul></Block>}
      {unparsed.length > 0 && <p className="mb-6 text-sm text-warn">Imports of {unparsed.join(', ')} are not analysed, so dependents may be missing.</p>}
      {impact.dependents.length + impact.tests.length > 0 && <button className="btn mb-6" onClick={() => go('map', { impact: impact.targets.map((t) => (impact.symbol ? `${t}\t${impact.symbol}` : t)).join('\n') })}><MapIcon size={14} />Show on the map</button>}
      <Block title="Direct">{direct.length ? rows(direct) : <p className="text-sm text-faint">No parsed source file {impact.symbol ? 'uses' : 'imports'} this.</p>}</Block>
      {indirect.length > 0 && <Block title="Indirect">{rows(indirect)}</Block>}
      {impact.routes.length > 0 && <Block title="Routes to check"><ul className="panel divide-y divide-line">{impact.routes.slice(0, 40).map((r) => <li key={r.id} className="flex flex-wrap gap-x-3 px-4 py-2"><span className="font-mono text-xs">{r.method} {r.path}</span><FileRef r={{ path: r.file, line: r.line }} short /></li>)}</ul></Block>}
      {impact.entryPoints.length > 0 && <Block title="Reaches these entry points"><ul>{impact.entryPoints.map((e) => <li key={e.path}><FileRef r={{ path: e.path, line: e.line }} /></li>)}</ul></Block>}
      {impact.tests.length > 0 && <Block title="Tests that import their way to it">{rows(impact.tests)}</Block>}
    </>
  );
}

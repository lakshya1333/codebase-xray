'use client';
import { useState } from 'react';
import { motion } from 'motion/react';
import { useWs } from '../context';
import { Badge, CAT, Empty } from '../ui';
import { FileRef } from '../FileRef';
import { Heading } from './shared';

export function Flows() {
  const { a, params, go } = useWs();
  const [filter, setFilter] = useState('');
  const wanted = params.get('flow');
  const flow = a.flows.find((f) => f.id === wanted) ?? a.flows[0];
  if (!flow) return (<><Heading title="Execution flow" /><Empty title="No execution path could be established">No entry point or HTTP route was detected, so there is nothing verified to trace. This is common for libraries, and for frameworks that are not yet supported.</Empty></>);
  const matches = a.flows.filter((f) => f.title.toLowerCase().includes(filter.toLowerCase()));
  return (
    <>
      <Heading title="Execution flow" sub="Traced from source. Each step links to the line that supports it." />
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <div>
          <input className="field mb-2 !text-xs" placeholder="Filter flows" aria-label="Filter flows" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul className="panel max-h-48 overflow-y-auto p-1 lg:max-h-[65vh]">
            {(['startup', 'request'] as const).map((kind) => (
              <li key={kind}>
                {matches.some((f) => f.kind === kind) && <p className="eyebrow px-2 pb-1 pt-2">{kind === 'startup' ? 'Startup' : 'Requests'}</p>}
                <ul>{matches.filter((f) => f.kind === kind).map((f) => <li key={f.id}><button onClick={() => go('flow', { flow: f.id })} className={`w-full rounded-md px-2 py-1.5 text-left ${f.id === flow.id ? 'bg-raised' : 'hover:bg-raised/60'}`}><span className="block truncate font-mono text-xs">{f.title}</span><span className="block truncate text-[10px] text-faint">{f.subtitle}</span></button></li>)}</ul>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0">
          <h2 className="mb-4 break-all font-mono text-sm">{flow.title}</h2>
          <ol key={flow.id}>
            {flow.steps.map((s, i) => (
              <motion.li key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i * 0.06, 0.8) }} className="relative flex gap-3 pb-3">
                <div className="flex flex-col items-center">
                  <span className="mt-3 flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[10px]" style={{ borderColor: CAT[s.category].color }}>{i + 1}</span>
                  {i < flow.steps.length - 1 && <span className="-mb-6 mt-1 w-px flex-1 bg-line2" />}
                </div>
                <div className={`panel min-w-0 flex-1 px-4 py-3 ${s.evidence === 'inferred' || s.evidence === 'unknown' ? '!border-dashed' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 break-words font-mono text-[13px]">{s.title}</h3><Badge e={s.evidence} /></div>
                  <p className="mt-1 break-words text-xs text-mute">{s.detail}</p>
                  {s.ref && <p className="mt-1"><FileRef r={s.ref} /></p>}
                </div>
              </motion.li>
            ))}
          </ol>
          <div className="mt-3 rounded-xl border border-dashed border-warn/40 p-4"><h3 className="eyebrow !text-warn">What this trace cannot show</h3><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-mute">{flow.gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>
        </div>
      </div>
    </>
  );
}

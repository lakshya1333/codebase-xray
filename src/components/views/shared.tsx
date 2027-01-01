'use client';
import type { Finding } from '@/lib/types';
import { Badge } from '../ui';
import { FileRef } from '../FileRef';

export const Heading = ({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-xl font-semibold tracking-tight">{title}</h1>{sub && <p className="mt-1 text-sm text-mute">{sub}</p>}</div>
    {children}
  </div>
);
export const Block = ({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) => (
  <section id={id} className="mb-8"><h2 className="eyebrow mb-2.5">{title}</h2>{children}</section>
);
export function Findings({ list, empty = 'Nothing was found.' }: { list: Finding[]; empty?: string }) {
  if (!list.length) return <p className="text-sm text-faint">{empty}</p>;
  return (
    <ul className="panel divide-y divide-line">
      {list.map((f, i) => (
        <li key={i} className="px-4 py-3 text-sm">
          <p className="leading-6">{f.text.split(/(`[^`]+`)/g).map((p, j) => (p.startsWith('`') ? <code key={j} className="rounded bg-raised px-1 font-mono text-xs break-all">{p.slice(1, -1)}</code> : p))} <Badge e={f.evidence} /></p>
          {f.refs.length > 0 && <p className="mt-1 flex flex-wrap gap-x-3">{f.refs.slice(0, 3).map((r, j) => <FileRef key={j} r={r} short />)}</p>}
        </li>
      ))}
    </ul>
  );
}

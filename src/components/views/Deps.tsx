'use client';
import { useState } from 'react';
import { useWs } from '../context';
import { Empty } from '../ui';
import { FileRef } from '../FileRef';
import { Block, Heading } from './shared';
import type { Dependency } from '@/lib/types';

export function Deps() {
  const { a } = useWs();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const match = (d: Dependency) => `${d.name} ${d.role ?? ''}`.toLowerCase().includes(q.toLowerCase());
  const important = a.dependencies.filter((d) => !d.dev && d.description).sort((x, y) => y.usedBy.length - x.usedBy.length).slice(0, 9);
  if (!a.manifests.length) return (<><Heading title="Dependency intelligence" /><Empty title="No supported manifest found">Looked for package.json, requirements.txt, pyproject.toml, go.mod, Cargo.toml, pom.xml and Gradle files.</Empty></>);
  return (
    <>
      <Heading title="Dependency intelligence" sub="Read from manifests. Vulnerability and freshness are not checked.">
        <input className="field !w-56 !text-xs" placeholder="Filter packages" aria-label="Filter packages" value={q} onChange={(e) => setQ(e.target.value)} />
      </Heading>
      {important.length > 0 && !q && (
        <Block title="Libraries that shape this project">
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{important.map((d) => <li key={d.manifest + d.name} className="panel p-3"><p className="break-all font-mono text-sm">{d.name}</p><p className="mt-1 text-xs text-mute">{d.description}</p><p className="mt-2 text-[11px] text-faint">{d.usedBy.length ? `imported by ${d.usedBy.length} file${d.usedBy.length > 1 ? 's' : ''}` : 'no direct import seen'}</p></li>)}</ul>
        </Block>
      )}
      {a.manifests.map((m) => {
        const deps = a.dependencies.filter((d) => d.manifest === m.path && match(d));
        if (q && !deps.length) return null;
        return (
          <Block key={m.path} title={`${m.packageManager} · ${m.path}`}>
            <div className="panel">
              <p className="border-b border-line px-4 py-2"><FileRef r={{ path: m.path }} copy /></p>
              {([['Direct', false], ['Development', true]] as const).map(([label, dev]) => {
                const list = deps.filter((d) => d.dev === dev).sort((x, y) => y.usedBy.length - x.usedBy.length || x.name.localeCompare(y.name));
                if (!list.length) return null;
                return (
                  <div key={label}>
                    <p className="eyebrow px-4 pb-1 pt-3">{label} · {list.length}</p>
                    <ul>
                      {list.map((d) => {
                        const key = `${m.path}:${d.name}:${dev}`;
                        return (
                          <li key={key + d.version} className="border-t border-line/60">
                            <button className="grid w-full grid-cols-[1fr_auto] gap-x-3 px-4 py-1.5 text-left hover:bg-raised/60 sm:grid-cols-[minmax(0,1fr)_120px_90px]" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                              <span className="min-w-0"><span className="break-all font-mono text-xs">{d.name}</span>{d.role && <span className="ml-2 text-[10px] text-violet">{d.role}</span>}</span>
                              <span className="hidden truncate font-mono text-[11px] text-faint sm:block">{d.version || 'any'}</span>
                              <span className="text-right font-mono text-[11px] text-faint">{d.usedBy.length} uses</span>
                            </button>
                            {open === key && <div className="bg-bg px-4 py-2 text-xs"><p className="text-mute">{d.description ?? 'No built-in description for this package.'}</p>{d.usedBy.length ? <ul className="mt-1">{d.usedBy.slice(0, 15).map((p) => <li key={p}><FileRef r={{ path: p }} /></li>)}</ul> : <p className="mt-1 text-faint">No import of this name was seen. It may be used by tooling, configuration or under another module name.</p>}</div>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
              {!deps.length && <p className="px-4 py-3 text-xs text-faint">No dependencies declared.</p>}
            </div>
          </Block>
        );
      })}
    </>
  );
}

'use client';
import { useState } from 'react';
import { ChevronDown, Lock, LockOpen } from 'lucide-react';
import { useWs } from '../context';
import { Badge, Empty } from '../ui';
import { FileRef } from '../FileRef';
import { Block, Heading } from './shared';

const METHOD: Record<string, string> = { GET: 'text-ice', POST: 'text-ok', PUT: 'text-warn', PATCH: 'text-warn', DELETE: 'text-bad' };

export function Api() {
  const { a, go } = useWs();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = a.routes.filter((r) => `${r.method} ${r.path} ${r.file} ${r.handler}`.toLowerCase().includes(q.toLowerCase()));
  const frameworks = [...new Set(a.routes.map((r) => r.framework))];
  return (
    <>
      <Heading title="API & data" sub={a.routes.length ? `${a.routes.length} routes found by static analysis (${frameworks.join(', ')}). Dynamically registered routes will be missing.` : 'Routes and data models detected in the source.'}>
        {a.routes.length > 0 && <input className="field !w-56 !text-xs" placeholder="Filter routes" aria-label="Filter routes" value={q} onChange={(e) => setQ(e.target.value)} />}
      </Heading>
      <Block title="Endpoints">
        {!a.routes.length ? <Empty title="No API routes detected">Supported: Express, Fastify, Koa, Hono, NestJS, Next.js, FastAPI, Flask, Django, Spring and common Go routers. A project may expose none, or define them in a way static analysis cannot follow.</Empty> : (
          <ul className="panel divide-y divide-line">
            {list.map((r) => {
              const isOpen = open === r.id;
              const flow = a.flows.find((f) => f.id === `req:${r.id}`);
              return (
                <li key={r.id}>
                  <button className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-raised/60" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.id)}>
                    <span className={`w-14 shrink-0 font-mono text-[11px] font-semibold ${METHOD[r.method] ?? 'text-violet'}`}>{r.method}</span>
                    <span className="min-w-0 flex-1 break-all font-mono text-[13px]">{r.path}</span>
                    {r.auth.required === 'yes' && <Lock size={13} className="shrink-0 text-warn" aria-label="Authentication appears required" />}
                    {r.auth.required === 'optional' && <LockOpen size={13} className="shrink-0 text-faint" aria-label="Authentication optional" />}
                    <ChevronDown size={14} className={`shrink-0 text-faint transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <dl className="grid gap-x-4 gap-y-2 border-t border-line bg-bg px-4 py-3 text-xs sm:grid-cols-[120px_1fr]">
                      <dt className="text-faint">Source</dt><dd><FileRef r={{ path: r.file, line: r.line, endLine: r.endLine }} copy /></dd>
                      <dt className="text-faint">Handler</dt><dd className="break-all font-mono">{r.handler}</dd>
                      <dt className="text-faint">Middleware</dt><dd className="break-all font-mono">{r.middleware.length ? r.middleware.join(' · ') : <span className="font-sans text-faint">none declared on the route</span>}</dd>
                      <dt className="text-faint">Authentication</dt><dd>{r.auth.required === 'unknown' ? <>Unknown: no guard was recognised. It may still be protected globally. <Badge e="unknown" /></> : <>{r.auth.required === 'yes' ? 'Appears required' : 'Appears optional'}, from <code className="break-all font-mono">{r.auth.why}</code> <Badge e="inferred" /></>}</dd>
                      <dt className="text-faint">Request</dt><dd className="break-all font-mono">{r.request.join(', ') || <span className="font-sans text-faint">could not be derived</span>}</dd>
                      <dt className="text-faint">Response</dt><dd className="break-all font-mono">{r.response.join(', ') || <span className="font-sans text-faint">could not be derived</span>}</dd>
                      {r.prefixNote && <><dt className="text-faint">Note</dt><dd className="text-warn">{r.prefixNote}</dd></>}
                      {flow && <><dt /><dd><button className="btn" onClick={() => go('flow', { flow: flow.id })}>Trace this request →</button></dd></>}
                    </dl>
                  )}
                </li>
              );
            })}
            {!list.length && <li className="px-4 py-6 text-center text-sm text-mute">No route matches.</li>}
          </ul>
        )}
      </Block>
      <Block title={`Database models and schemas · ${a.models.length}`}>
        {a.models.length ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {a.models.map((m) => (
              <li key={`${m.file}${m.name}`} className="panel p-3">
                <p className="font-mono text-sm">{m.name}</p><p className="text-[11px] text-faint">{m.kind}</p>
                <ul className="my-2 space-y-0.5 font-mono text-[11px] text-mute">{m.fields.slice(0, 8).map((f) => <li key={f} className="truncate" title={f}>{f}</li>)}{m.fields.length > 8 && <li className="text-faint">+{m.fields.length - 8} more</li>}</ul>
                <FileRef r={{ path: m.file, line: m.line }} short />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-faint">No models or table definitions were recognised.</p>}
      </Block>
    </>
  );
}

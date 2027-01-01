'use client';
import { useEffect, useMemo, useState } from 'react';
import { qs, useWs } from './context';

interface Item { kind: string; label: string; sub: string; run: () => void }

export function Palette({ onClose }: { onClose: () => void }) {
  const { a, openFile, go, startTour, showOnMap } = useWs();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [content, setContent] = useState<{ path: string; line: number; text: string }[]>([]);

  const index = useMemo<Item[]>(() => [
    { kind: 'action', label: 'Explain this codebase to me', sub: 'Guided walkthrough', run: startTour },
    { kind: 'view', label: 'Architecture map', sub: '', run: () => go('map') },
    { kind: 'view', label: 'Start here', sub: 'Onboarding guide', run: () => go('start') },
    ...a.routes.map((r) => ({ kind: 'route', label: `${r.method} ${r.path}`, sub: r.file, run: () => openFile(r.file, r.line, r.endLine) })),
    ...a.tree.map((t) => ({ kind: 'file', label: t.path.split('/').pop()!, sub: t.path, run: () => openFile(t.path) })),
    ...Object.values(a.files).flatMap((f) => f.symbols.filter((s) => s.kind !== 'const').map((s) => ({ kind: s.kind, label: s.name, sub: `${f.path}:${s.line}`, run: () => openFile(f.path, s.line, s.endLine) }))),
    ...a.graph.high.nodes.filter((n) => n.kind === 'group').map((n) => ({ kind: 'module', label: n.label, sub: n.detail ?? '', run: () => showOnMap(n.files[0]) })),
  ], [a, go, openFile, showOnMap, startTour]);

  const results = useMemo(() => {
    const needle = q.toLowerCase().trim();
    if (!needle) return index.slice(0, 8);
    return index.map((i) => {
      const l = i.label.toLowerCase(), s = i.sub.toLowerCase();
      const score = l === needle ? 4 : l.startsWith(needle) ? 3 : l.includes(needle) ? 2 : s.includes(needle) ? 1 : 0;
      return { i, score };
    }).filter((x) => x.score).sort((x, y) => y.score - x.score || x.i.sub.length - y.i.sub.length).slice(0, 30).map((x) => x.i);
  }, [q, index]);

  useEffect(() => {
    setContent([]);
    if (q.trim().length < 3) return;
    const ctl = new AbortController();
    const t = setTimeout(() => fetch(`/api/search?${qs(a)}&q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).then((r) => r.json()).then((r) => setContent((r.results ?? []).slice(0, 15))).catch(() => {}), 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, a]);

  const all: Item[] = [...results, ...content.map((c) => ({ kind: 'text', label: c.text, sub: `${c.path}:${c.line}`, run: () => openFile(c.path, c.line) }))];
  const pick = (i: Item) => { onClose(); i.run(); };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 p-3 pt-[10vh]" onClick={onClose}>
      <div role="dialog" aria-label="Search" className="panel mx-auto flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Search files, symbols, routes and code…" aria-label="Search files, symbols, routes and code"
          className="border-b border-line bg-transparent px-4 py-3 text-sm outline-none"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, all.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
            if (e.key === 'Enter' && all[at]) pick(all[at]);
            if (e.key === 'Escape') onClose();
          }} />
        <ul className="overflow-y-auto p-1">
          {all.map((i, n) => (
            <li key={n}>
              <button ref={n === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseMove={() => setAt(n)} onClick={() => pick(i)} className={`flex w-full items-baseline gap-3 rounded-md px-3 py-1.5 text-left ${n === at ? 'bg-raised' : ''}`}>
                <span className="w-14 shrink-0 font-mono text-[10px] uppercase text-faint">{i.kind}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm">{i.label}</span>{i.sub && <span className="block truncate font-mono text-[11px] text-faint">{i.sub}</span>}</span>
              </button>
            </li>
          ))}
          {!all.length && <li className="px-4 py-8 text-center text-sm text-mute">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}

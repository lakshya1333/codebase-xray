'use client';
import { useMemo, useState } from 'react';
import { Folder, TriangleAlert, X } from 'lucide-react';
import { useWs } from './context';

/** Says plainly when only part of a repository was read, and lets the reader narrow it to one folder. */
export function ScopeBar() {
  const { a } = useWs();
  const [open, setOpen] = useState(false);
  const { parsed, total, unsupported, overLimit } = a.coverage;
  const partial = total > 0 && parsed < total * 0.9;
  if (!partial && !a.meta.dir) return null;
  const pct = total ? Math.round((parsed / total) * 100) : 0;
  return (
    <>
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bg2 px-3 py-1.5 text-xs">
        {partial && <span className="flex items-center gap-1.5 text-warn"><TriangleAlert size={13} />Partial analysis: {pct}% read ({parsed.toLocaleString('en')} of {total.toLocaleString('en')} source files{overLimit ? `; ${overLimit.toLocaleString('en')} over limits` : ''}{unsupported ? `; ${unsupported.toLocaleString('en')} unsupported` : ''}).</span>}
        {a.meta.dir && <span className="text-mute">Showing only <code className="break-all font-mono">{a.meta.dir}/</code></span>}
        <button className="link" onClick={() => setOpen(true)}>{a.meta.dir ? 'Change folder' : 'Analyze one folder'}</button>
        {a.meta.dir && <a className="link" href={`/r/${a.meta.owner}/${a.meta.name}?sha=${a.meta.sha}`}>Whole repository</a>}
      </div>
      {open && <FolderPicker onClose={() => setOpen(false)} />}
    </>
  );
}

function FolderPicker({ onClose }: { onClose: () => void }) {
  const { a } = useWs();
  const [q, setQ] = useState('');
  const list = useMemo(() => a.folders.filter((f) => f.path.toLowerCase().includes(q.toLowerCase())).slice(0, 200), [a, q]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[10vh]" onClick={onClose}>
      <div role="dialog" aria-label="Choose a folder" className="panel flex max-h-[70vh] w-full max-w-lg flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line p-3"><input autoFocus className="field !text-sm" placeholder="Filter folders…" aria-label="Filter folders" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} /><button aria-label="Close" onClick={onClose}><X size={16} /></button></div>
        <ul className="overflow-y-auto py-1">
          {list.map((f) => (
            <li key={f.path}>
              <a className="flex items-center gap-2 px-4 py-1.5 text-xs hover:bg-raised" href={`/r/${a.meta.owner}/${a.meta.name}?sha=${a.meta.sha}&dir=${encodeURIComponent(f.path)}`}>
                <Folder size={13} className="shrink-0 text-violet" /><span className="min-w-0 flex-1 break-all font-mono">{f.path}</span><span className="text-faint">{f.files.toLocaleString('en')} source files</span>
              </a>
            </li>
          ))}
          {!list.length && <li className="px-4 py-3 text-xs text-faint">No folders match.</li>}
        </ul>
      </div>
    </div>
  );
}

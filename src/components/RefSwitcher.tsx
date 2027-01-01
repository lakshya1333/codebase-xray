'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, GitBranch } from 'lucide-react';
import type { RefList } from '@/lib/github/client';
import { parseRepoUrl } from '@/lib/github/url';
import type { RepoMeta } from '@/lib/types';

type Tab = 'branches' | 'tags' | 'commits';

/** Re-analyses the repository at another branch, tag or commit, keeping any folder scope. */
export function RefSwitcher({ meta }: { meta: RepoMeta }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('branches');
  const [refs, setRefs] = useState<RefList | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const short = meta.sha.slice(0, 7);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  useEffect(() => {
    if (!open || refs) return;
    setError('');
    // A short ID as the branch label means a commit is pinned, so list history from that commit.
    const from = meta.branch === short ? meta.sha : meta.branch;
    fetch(`/api/refs?owner=${meta.owner}&name=${meta.name}&branch=${encodeURIComponent(from)}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setRefs(j); })
      .catch((e) => setError(e.message || 'Could not load the list.'));
  }, [open, refs, meta, short]);

  const switchTo = (key: 'branch' | 'sha', value: string) => {
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set(key, value);
    if (meta.dir) url.searchParams.set('dir', meta.dir);
    window.location.assign(url);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    try {
      const ref = parseRepoUrl(`${meta.owner}/${meta.name}/tree/${value}`).branch;
      if (ref && value) switchTo('branch', ref);
    } catch { setError('That is not a valid branch, tag or commit ID.'); }
  };

  const match = (s: string) => s.toLowerCase().includes(text.trim().toLowerCase());
  const row = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raised';
  const names = tab === 'commits' ? [] : (refs?.[tab] ?? []).filter(match);
  const commits = (refs?.commits ?? []).filter((c) => match(`${c.sha} ${c.title}`));

  return (
    <div ref={box} className="relative shrink-0">
      <button className="btn max-w-[132px] font-mono text-xs sm:max-w-[230px]" aria-haspopup="dialog" aria-expanded={open} aria-label="Switch branch, tag or commit" onClick={() => setOpen((o) => !o)}>
        <GitBranch size={13} /><span className="truncate">{meta.branch === short ? short : `${meta.branch} @ ${short}`}</span><ChevronDown size={12} />
      </button>
      {open && (
        <div role="dialog" aria-label="Switch branch, tag or commit" className="panel fixed inset-x-2 top-14 z-50 p-2 text-xs shadow-2xl sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-1 sm:w-80">
          <form onSubmit={submit}>
            <input autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter, or type a commit ID and press Enter" placeholder="Filter, or type a commit ID + Enter"
              className="w-full rounded-md border border-line bg-bg px-2 py-1.5 font-mono outline-none focus:border-violet" />
          </form>
          <div className="mt-2 flex gap-1" role="tablist">
            {(['branches', 'tags', 'commits'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-md px-2 py-1 capitalize ${tab === t ? 'bg-raised text-fg' : 'text-mute'}`}>{t}</button>
            ))}
          </div>
          {error && <p className="mt-2 text-bad" role="alert">{error}</p>}
          {!refs && !error && <p className="mt-2 text-mute">Loading…</p>}
          {refs && (
            <ul className="mt-1 max-h-72 overflow-y-auto">
              {names.map((n) => (
                <li key={n}><button className={`${row} font-mono`} onClick={() => switchTo('branch', n)}>
                  <span className="truncate">{n}</span>
                  {n === meta.branch && <span className="ml-auto text-violet">current</span>}
                  {tab === 'branches' && n === refs.defaultBranch && n !== meta.branch && <span className="ml-auto text-faint">default</span>}
                </button></li>
              ))}
              {tab === 'commits' && commits.map((c) => (
                <li key={c.sha}><button className={row} onClick={() => switchTo('sha', c.sha)}>
                  <span className={`font-mono ${c.sha === meta.sha ? 'text-violet' : 'text-faint'}`}>{c.sha.slice(0, 7)}</span>
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  <span className="text-faint">{c.date?.slice(0, 10)}</span>
                </button></li>
              ))}
              {tab === 'commits' && !refs.commits && <li className="px-2 py-1.5 text-mute">GitHub did not give the commit list (often its hourly limit). You can still type a commit ID above.</li>}
              {(tab === 'commits' ? refs.commits && !commits.length : !names.length) && <li className="px-2 py-1.5 text-mute">Nothing to show.</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

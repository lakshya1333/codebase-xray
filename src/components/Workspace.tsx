'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BookOpen, Boxes, FolderTree, LayoutDashboard, Map as MapIcon, MessageSquareText, Crosshair, Compass, GitPullRequest, Presentation, Play, Route, Search, Share2, Star, Waypoints } from 'lucide-react';
import type { ClientAnalysis, Progress } from '@/lib/types';
import { Ctx, qs, VIEWS, type View, type Workspace as Ws } from './context';
import { Scan } from './Scan';
import { Ask, type AskRequest } from './Ask';
import { CopyButton, Logo } from './ui';
import { readStream } from './stream';
import { readRecent, touchRecent, writeRecent } from './recent';
import { Palette } from './Palette';
import { RefSwitcher } from './RefSwitcher';
import { ScopeBar } from './ScopeBar';
import { Overview } from './views/Overview';
import { MapView } from './views/MapView';
import { Explorer } from './views/Explorer';
import { Flows } from './views/Flows';
import { Api } from './views/Api';
import { Deps } from './views/Deps';
import { Start } from './views/Start';
import { ImpactView } from './views/Impact';
import { Pull } from './views/Pull';
import { Task } from './views/Task';
import { Tour } from './views/Tour';

const NAV: Record<View, [string, typeof MapIcon]> = {
  overview: ['Overview', LayoutDashboard], map: ['Architecture', MapIcon], explorer: ['Code', FolderTree], flow: ['Execution flow', Waypoints], api: ['API & data', Route], deps: ['Dependencies', Boxes], start: ['Start here', BookOpen], impact: ['What breaks?', Crosshair], pr: ['Pull request', GitPullRequest], task: ['Find where to start', Compass], tour: ['Team tour', Presentation],
};

export function Workspace({ owner, repo }: { owner: string; repo: string }) {
  const [a, setA] = useState<ClientAnalysis | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [ai, setAi] = useState(false);
  const [query, setQuery] = useState<string>('');
  const [askOpen, setAskOpen] = useState(false);
  const [request, setRequest] = useState<AskRequest | null>(null);
  const [palette, setPalette] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  const reveal = useRef(false);

  useEffect(() => {
    const sync = () => setQuery(window.location.search);
    sync();
    window.addEventListener('popstate', sync);
    fetch('/api/config').then((r) => r.json()).then((c) => setAi(!!c.ai)).catch(() => {});
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    const start = new URLSearchParams(window.location.search);
    const sha = start.get('sha'), branch = start.get('branch'), dir = start.get('dir') ?? undefined;
    setError(null); setProgress({});
    const load = async (s: string) => {
      const res = await fetch(`/api/analysis?owner=${owner}&name=${repo}&sha=${s}`, { signal: ctl.signal });
      return res.ok ? ((await res.json()) as ClientAnalysis) : null;
    };
    const ready = (data: ClientAnalysis) => {
      setA(data);
      const url = new URL(window.location.href);
      url.searchParams.set('sha', data.meta.id); url.searchParams.delete('branch');
      if (data.meta.dir) url.searchParams.set('dir', data.meta.dir); else url.searchParams.delete('dir');
      window.history.replaceState(null, '', url);
      setQuery(url.search);
      touchRecent({ owner: data.meta.owner, name: data.meta.name, sha: data.meta.id, dir: data.meta.dir, lang: data.languages[0]?.name ?? '', at: Date.now() });
      setSaved(!!readRecent().find((r) => r.owner === data.meta.owner && r.name === data.meta.name)?.saved);
    };
    const run = async () => {
      if (sha && (sha.includes('-') || !dir)) { const hit = await load(sha); if (hit) return ready(hit); }
      reveal.current = true;
      const res = await fetch('/api/analyze', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: `${owner}/${repo}${branch ? `/tree/${branch}` : ''}`, sha: sha?.slice(0, 40), dir }) });
      if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); return setError({ message: j.error ?? `Request failed (${res.status}).`, code: j.code }); }
      let done: string | null = null, failed = false;
      await readStream(res, (e: any) => {
        if (e.type === 'progress') setProgress((p) => ({ ...p, [e.stage]: e }));
        if (e.type === 'done') done = e.sha;
        if (e.type === 'error') { failed = true; setError({ message: e.error, code: e.code }); }
      });
      if (!done) { if (failed) return; throw new Error('stream ended early'); }
      const data = await load(done);
      if (data) ready(data); else setError({ message: 'The analysis finished but could not be loaded.' });
    };
    // A dropped connection often follows an analysis the server has already saved, so one quiet retry usually succeeds.
    run().catch(async () => {
      await new Promise((r) => setTimeout(r, 1500));
      if (ctl.signal.aborted) return;
      setProgress({});
      await run();
    }).catch(() => { if (!ctl.signal.aborted) setError({ message: 'Could not reach the server.' }); });
    return () => ctl.abort();
  }, [owner, repo, attempt]);

  const params = useMemo(() => new URLSearchParams(query), [query]);
  const view = (VIEWS as readonly string[]).includes(params.get('view') ?? '') ? (params.get('view') as View) : 'overview';

  const go = useCallback((v: View, extra: Record<string, string | number | undefined> = {}) => {
    const url = new URL(window.location.href);
    const sha = url.searchParams.get('sha'), dir = url.searchParams.get('dir');
    url.search = '';
    if (dir) url.searchParams.set('dir', dir);
    if (sha) url.searchParams.set('sha', sha);
    url.searchParams.set('view', v);
    for (const [k, val] of Object.entries(extra)) if (val !== undefined) url.searchParams.set(k, String(val));
    window.history.pushState(null, '', url);
    setQuery(url.search);
    if (window.innerWidth < 1280) setAskOpen(false);
    mainRef.current?.scrollTo({ top: 0 });
  }, []);

  const ws = useMemo<Ws | null>(() => a && {
    a, ai, go, params,
    openFile: (path, line, end) => go('explorer', { file: path, line, end }),
    showOnMap: (path) => go('map', { file: path }),
    ask: (question, opts) => { setAskOpen(true); setRequest({ question, ...opts, id: Date.now() }); },
    startTour: () => go('map', { tour: 1 }),
  }, [a, ai, go, params]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); return; }
      if (e.key === 'Escape') { setPalette(false); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); setAskOpen(true); setTimeout(() => document.getElementById('ask')?.focus(), 0); }
      const n = Number(e.key);
      if (n >= 1 && n <= VIEWS.length) go(VIEWS[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  if (error) return (
    <main className="grid-bg flex min-h-screen items-center justify-center p-5">
      <div className="panel w-full max-w-md p-6" role="alert">
        <p className="eyebrow text-bad">{error.code === 'not_found' ? 'Not found' : error.code === 'empty' ? 'Empty repository' : 'Analysis stopped'}</p>
        <h1 className="mt-1 break-all font-mono text-lg">{owner}/{repo}</h1>
        <p className="mt-3 text-sm text-mute">{error.message}</p>
        <div className="mt-5 flex gap-2"><button className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button><Link href="/" className="btn btn-primary">Analyze another</Link></div>
      </div>
    </main>
  );
  if (!a || !ws) return <Scan repo={`${owner}/${repo}`} progress={progress} />;

  const toggleSave = () => {
    writeRecent(readRecent().map((r) => (r.owner === a.meta.owner && r.name === a.meta.name ? { ...r, saved: !saved } : r)));
    setSaved(!saved);
  };
  const full = view === 'map' || view === 'explorer';
  const Current = { overview: Overview, map: MapView, explorer: Explorer, flow: Flows, api: Api, deps: Deps, start: Start, impact: ImpactView, pr: Pull, task: Task, tour: Tour }[view];

  return (
    <Ctx.Provider value={ws}>
      <div className="flex h-dvh flex-col" data-query={qs(a)}>
        <header className="flex items-center gap-2 border-b border-line bg-bg2 px-3 py-2">
          <Link href="/" aria-label="Home" className="p-1"><Logo /></Link>
          <a href={a.meta.url} target="_blank" rel="noreferrer" className="hidden min-w-0 truncate sm:block font-mono text-sm hover:underline">{a.meta.owner}<span className="text-faint">/</span>{a.meta.name}</a>
          <RefSwitcher meta={a.meta} />
          <div className="ml-auto flex items-center gap-1.5">
            <button className="btn" onClick={() => setPalette(true)} aria-label="Search"><Search size={14} /><span className="hidden md:inline">Search</span><kbd className="hidden font-mono text-[10px] text-faint md:inline">⌘K</kbd></button>
            <button className="btn hidden sm:inline-flex" onClick={toggleSave} aria-pressed={saved} title="Keep on the home page"><Star size={14} className={saved ? 'fill-warn text-warn' : ''} />{saved ? 'Saved' : 'Save'}</button>
            <span className="hidden sm:inline-flex"><CopyButton label="Share" text={typeof window !== 'undefined' ? window.location.href : ''} /></span>
            <button className="btn sm:hidden" aria-label="Share" onClick={() => navigator.share?.({ url: window.location.href }).catch(() => {}) ?? navigator.clipboard.writeText(window.location.href)}><Share2 size={14} /></button>
            <button className={`btn ${askOpen ? 'btn-on' : ''}`} onClick={() => setAskOpen((o) => !o)}><MessageSquareText size={14} /> Ask</button>
          </div>
        </header>
        <ScopeBar />
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav aria-label="Views" className="order-2 flex shrink-0 overflow-x-auto border-t border-line bg-bg2 md:order-none md:w-48 md:flex-col md:border-r md:border-t-0 md:p-2">
            {VIEWS.map((v, i) => {
              const [label, Icon] = NAV[v];
              return (
                <button key={v} onClick={() => go(v)} aria-current={view === v ? 'page' : undefined}
                  className={`flex min-w-[76px] flex-1 flex-col items-center gap-1 px-2 py-2 text-[10px] md:min-w-0 md:flex-none md:flex-row md:gap-2.5 md:rounded-lg md:px-3 md:text-[13px] ${view === v ? 'bg-raised text-fg' : 'text-mute hover:text-fg'}`}>
                  <Icon size={15} className={view === v ? 'text-violet' : ''} /><span className="whitespace-nowrap">{label}</span>{i < 9 && <kbd className="ml-auto hidden font-mono text-[10px] text-faint md:inline">{i + 1}</kbd>}
                </button>
              );
            })}
            <button className="hidden items-center gap-2 rounded-lg border border-violet/40 bg-violet/10 px-3 py-2.5 text-left text-[13px] hover:bg-violet/20 md:mt-auto md:flex disabled:hidden" onClick={ws.startTour} disabled={!a.tour.length}><Play size={14} className="shrink-0 text-violet" />Explain this codebase to me</button>
          </nav>
          <main ref={mainRef} className={`min-h-0 min-w-0 flex-1 ${full ? 'overflow-hidden' : 'overflow-y-auto'}`}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={view} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className={full ? 'h-full' : 'mx-auto max-w-5xl p-4 md:p-8'}>
                {view === 'map' ? <MapView key={params.get('impact') ?? ''} reveal={reveal} /> : <Current reveal={reveal} />}
              </motion.div>
            </AnimatePresence>
          </main>
          <Ask open={askOpen} onClose={() => setAskOpen(false)} request={request} />
        </div>
        {palette && <Palette onClose={() => setPalette(false)} />}
      </div>
    </Ctx.Provider>
  );
}

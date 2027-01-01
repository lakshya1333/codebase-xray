'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Boxes, FileSearch, GitBranch, Map as MapIcon, MessageSquareText, Route, Star, Waypoints, X } from 'lucide-react';
import { DEMO, RepoInput } from './RepoInput';
import { CAT, Dot, Logo } from './ui';
import { readRecent, writeRecent, type Recent } from './recent';
import preview from './demo-preview.json';
import type { Category } from '@/lib/types';

function Preview() {
  const [active, setActive] = useState<string | null>(null);
  const near = new Set<string>(active ? [active] : []);
  if (active) for (const [s, t] of preview.edges) { if (s === active) near.add(t); if (t === active) near.add(s); }
  const pos = new Map(preview.nodes.map((n) => [n.id, n]));
  const sel = active ? pos.get(active) : null;
  return (
    <figure className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 font-mono text-xs text-faint">
        <span className="truncate">{preview.repo} @ {preview.sha}</span>
        <span className="hidden sm:inline">real analysis · hover a module</span>
      </div>
      <div className="grid-bg overflow-x-auto">
        <svg viewBox={`0 0 ${preview.width} ${preview.height}`} className="block w-full min-w-[640px]" role="img" aria-label={`Architecture map of ${preview.repo}`}>
          {preview.edges.map(([s, t], i) => {
            const a = pos.get(s)!, b = pos.get(t)!;
            const x1 = a.x + 176, y1 = a.y + 23, x2 = b.x, y2 = b.y + 23;
            const on = active && (s === active || t === active);
            return <motion.path key={i} initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ delay: 0.6 + i * 0.02, duration: 0.7 }}
              d={`M${x1},${y1} C${x1 + 60},${y1} ${x2 - 60},${y2} ${x2},${y2}`} fill="none" stroke={on ? (s === active ? '#8b6cff' : '#7cd8ff') : '#343d52'} strokeWidth={on ? 2 : 1} opacity={active && !on ? 0.25 : 1} />;
          })}
          {preview.nodes.map((n, i) => (
            <motion.g key={n.id} initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: n.x / 1400 + i * 0.015 }}>
              <g transform={`translate(${n.x},${n.y})`} opacity={active && !near.has(n.id) ? 0.3 : 1} onMouseEnter={() => setActive(n.id)} onMouseLeave={() => setActive(null)} onClick={() => setActive(n.id)} style={{ cursor: 'pointer' }}>
                <rect width="176" height="46" rx="8" fill="#121723" stroke={active === n.id ? CAT[n.category as Category].color : '#293044'} />
                <rect width="3" height="26" x="0" y="10" fill={CAT[n.category as Category].color} />
                <text x="14" y="20" fill="#f4f5f8" fontSize="12" fontFamily="var(--font-geist-mono)">{n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label}</text>
                <text x="14" y="35" fill="#707a8c" fontSize="10">{CAT[n.category as Category].label}{n.files > 1 ? ` · ${n.files} files` : ''}</text>
              </g>
            </motion.g>
          ))}
        </svg>
      </div>
      <figcaption className="flex min-h-11 items-center gap-2 border-t border-line px-4 py-2.5 text-xs text-mute">
        {sel ? <><Dot c={sel.category as Category} /><span className="truncate font-mono">{sel.detail}</span></> : <>Lines are imports and package use found in the source. <Link className="link" href={`/r/${DEMO.owner}/${DEMO.name}?view=map`}>Open the full map →</Link></>}
      </figcaption>
    </figure>
  );
}

function Recents() {
  const [list, setList] = useState<Recent[]>([]);
  useEffect(() => setList(readRecent()), []);
  if (!list.length) return null;
  const update = (next: Recent[]) => { writeRecent(next); setList(next); };
  return (
    <div className="mx-auto mt-8 max-w-2xl text-left">
      <p className="eyebrow mb-2">Recent and saved</p>
      <ul className="flex flex-wrap gap-2">
        {[...list].sort((a, b) => Number(b.saved ?? 0) - Number(a.saved ?? 0)).slice(0, 6).map((r) => (
          <li key={`${r.owner}/${r.name}`} className="flex items-center gap-1 rounded-lg border border-line bg-bg2 py-1 pl-1 pr-1">
            <button aria-label={r.saved ? 'Unsave' : 'Save'} className="p-1" onClick={() => update(list.map((x) => (x === r ? { ...x, saved: !x.saved } : x)))}><Star size={13} className={r.saved ? 'fill-warn text-warn' : 'text-faint'} /></button>
            <Link href={`/r/${r.owner}/${r.name}?sha=${r.sha}${r.dir ? `&dir=${encodeURIComponent(r.dir)}` : ''}`} className="font-mono text-xs text-mute hover:text-fg">{r.owner}/{r.name}</Link>
            <button aria-label={`Remove ${r.owner}/${r.name}`} className="p-1 text-faint hover:text-fg" onClick={() => update(list.filter((x) => x !== r))}><X size={12} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  ['Paste a repository', 'Any public GitHub URL. No account, nothing to install.'],
  ['It gets scanned', 'Source is parsed, imports resolved, routes and entry points located. Code is never executed.'],
  ['Explore how it works', 'Move from the map to a file, to its code, to an explanation, and back.'],
];
const CAPS = [
  [MapIcon, 'Architecture map', 'Modules and the relationships between them, taken from real imports.'],
  [Waypoints, 'Execution flow', 'Follow a request from route to handler to data access, with the gaps marked.'],
  [Route, 'API explorer', 'Endpoints for Express, Next.js, FastAPI, Flask, Django, Spring and more.'],
  [Boxes, 'Dependency intelligence', 'What each manifest pulls in, and which files actually use it.'],
  [FileSearch, 'Start here', 'Five files to read first, a reading order and a guided walkthrough.'],
  [MessageSquareText, 'Ask your codebase', 'Questions answered from retrieved source, with line references.'],
] as const;
const WHO = [['Joining a team', 'Get oriented before your first ticket.'], ['Contributing to open source', 'Find where a change belongs.'], ['Studying', 'See how real projects are put together.'], ['Debugging', 'Trace an unfamiliar request path.'], ['Reviewing architecture', 'Spot the hubs and the coupling.'], ['Hiring', 'Gauge a project’s shape and complexity.']];

export function Landing() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <Link href="/" className="flex items-center gap-2 font-semibold"><Logo /> Codebase X-Ray</Link>
        <nav className="flex gap-5 text-sm text-mute"><a href="#how" className="hover:text-fg">How it works</a><a href="#example" className="hidden hover:text-fg sm:inline">Example</a></nav>
      </header>
      <main>
        <section className="grid-bg border-y border-line/60">
          <div className="mx-auto max-w-4xl px-5 py-16 text-center sm:py-24">
            <h1 className="text-[2rem] font-semibold uppercase leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
              Don’t read the entire codebase.<br /><span className="bg-gradient-to-r from-violet to-ice bg-clip-text text-transparent">Understand it.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base text-mute sm:text-lg">Turn any GitHub repository into an interactive architecture map. Explore its structure, understand execution flows and discover how everything connects.</p>
            <div className="mx-auto mt-9 max-w-2xl"><RepoInput /></div>
            <Recents />
          </div>
        </section>

        <section id="example" className="mx-auto max-w-6xl px-5 py-14"><p className="eyebrow mb-3">Architecture preview</p><Preview /></section>

        <section id="how" className="mx-auto max-w-6xl px-5 pb-14">
          <p className="eyebrow mb-3">How it works</p>
          <ol className="grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-3">
            {STEPS.map(([t, d], i) => <li key={t} className="bg-bg p-6"><span className="font-mono text-xs text-violet">0{i + 1}</span><h2 className="mt-2 font-medium">{t}</h2><p className="mt-1 text-sm text-mute">{d}</p></li>)}
          </ol>
        </section>

        <section className="mx-auto max-w-6xl px-5 pb-14">
          <p className="eyebrow mb-3">Capabilities</p>
          <ul className="grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {CAPS.map(([Icon, t, d]) => <li key={t} className="border-t border-line pt-4"><Icon size={18} className="text-ice" /><h3 className="mt-2 font-medium">{t}</h3><p className="mt-1 text-sm text-mute">{d}</p></li>)}
          </ul>
        </section>

        <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-16 lg:grid-cols-2">
          <div>
            <p className="eyebrow mb-3">Built for</p>
            <dl className="divide-y divide-line border-y border-line">{WHO.map(([t, d]) => <div key={t} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:justify-between sm:gap-4"><dt>{t}</dt><dd className="text-mute sm:text-right">{d}</dd></div>)}</dl>
          </div>
          <div>
            <p className="eyebrow mb-3">Example analysis</p>
            <div className="panel p-5">
              <p className="font-mono text-sm">{preview.repo}</p>
              <dl className="mt-4 grid grid-cols-3 gap-4">
                {preview.stats.map(([k, v]) => <div key={k as string}><dd className="font-mono text-2xl">{v}</dd><dt className="text-xs text-faint">{k}</dt></div>)}
              </dl>
              <p className="eyebrow mb-2 mt-5">Read these first</p>
              <ol className="space-y-1.5 font-mono text-xs text-mute">{preview.firstFiles.map((f, i) => <li key={f} className="flex gap-2"><GitBranch size={12} className="mt-0.5 shrink-0 text-violet" /><span className="break-all">{i + 1}. {f}</span></li>)}</ol>
              <Link href={`/r/${DEMO.owner}/${DEMO.name}?view=start`} className="btn mt-5">Open this guide →</Link>
            </div>
          </div>
        </section>

        <section className="grid-bg border-t border-line">
          <div className="mx-auto max-w-2xl px-5 py-16 text-center">
            <h2 className="text-2xl font-semibold sm:text-3xl">Know where to start.</h2>
            <p className="mb-6 mt-2 text-mute">Paste a repository you have been meaning to understand.</p>
            <RepoInput id="repo-bottom" demo={false} />
          </div>
        </section>
      </main>
      <footer className="border-t border-line px-5 py-6 text-center text-xs text-faint">Public repositories only. Repository code is read, never executed.</footer>
    </div>
  );
}

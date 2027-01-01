'use client';
import { useState } from 'react';
import { Check, Map as MapIcon, Play, TriangleAlert } from 'lucide-react';
import { useWs } from '../context';
import { Badge } from '../ui';
import { FileRef } from '../FileRef';
import { Block } from './shared';

const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const COLORS = ['#8b6cff', '#7cd8ff', '#3fbf8f', '#f0b24b', '#ff8fab', '#707a8c'];

export function Overview() {
  const { a, go, startTour } = useWs();
  const [allConfig, setAllConfig] = useState(false);
  const total = a.languages.reduce((s, l) => s + l.bytes, 0) || 1;
  const size = a.tree.reduce((s, t) => s + t.size, 0);
  const analysed = a.tree.filter((t) => t.analyzed).length;
  const conf = a.confidence;
  const tone = conf.label === 'high' ? 'text-ok' : conf.label === 'medium' ? 'text-warn' : 'text-bad';
  const top = new Map<string, number>();
  for (const t of a.tree) { const k = t.path.includes('/') ? t.path.split('/')[0] + '/' : '·'; top.set(k, (top.get(k) ?? 0) + 1); }
  const prod = a.dependencies.filter((d) => !d.dev).length;
  const questions = ['What does this project actually do?', 'How is it organised?', 'What should a new developer understand first?', 'Where should I start reading?'];

  return (
    <>
      <header className="mb-8">
        <h1 className="break-words text-2xl font-semibold tracking-tight"><span className="text-faint">{a.meta.owner} / </span>{a.meta.name}</h1>
        <p className="mt-2 max-w-2xl text-mute">{a.meta.description ?? (a.meta.source === 'git' ? 'Description not available (read over git).' : 'No description provided.')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn btn-primary" onClick={startTour} disabled={!a.tour.length}><Play size={14} />Explain this codebase to me</button>
          <button className="btn" onClick={() => go('map')}><MapIcon size={14} />Open architecture map</button>
          <button className="btn" onClick={() => go('start')}>Start here</button>
        </div>
      </header>

      <dl className="mb-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
        {[[a.tree.length.toLocaleString('en'), `files · ${analysed.toLocaleString('en')} analysed`], [bytes(size), 'listed file size'], [a.entryPoints.length, 'entry points'], [a.routes.length, 'API routes'], [a.models.length, 'data models'], [prod, `dependencies · ${a.dependencies.length - prod} dev`], [a.graph.high.nodes.length, 'areas on the map'], [a.meta.stars?.toLocaleString('en') ?? '—', a.meta.stars === null ? 'stars unknown' : 'stars']].map(([v, k]) => (
          <div key={k as string} className="bg-bg2 px-4 py-3"><dd className="font-mono text-xl">{v}</dd><dt className="text-xs text-faint">{k}</dt></div>
        ))}
      </dl>

      <Block title="The short version">
        <div className="panel divide-y divide-line">
          {a.summary.map((f, i) => (
            <div key={i} className="grid gap-1 px-4 py-4 md:grid-cols-[220px_1fr] md:gap-6">
              <h3 className="text-sm font-medium">{questions[i]}</h3>
              <div><p className="text-sm leading-6 text-mute">{f.text} <Badge e={f.evidence} /></p><p className="mt-1 flex flex-wrap gap-x-3">{f.refs.slice(0, 3).map((r, j) => <FileRef key={j} r={r} short />)}</p></div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-faint">Assembled from analysis findings, not written by a model. Use Ask for AI explanations.</p>
      </Block>

      <div className="grid gap-x-8 md:grid-cols-2">
        <Block title="Languages">
          {a.languages.length ? (
            <>
              <div className="flex h-2 overflow-hidden rounded-full bg-raised">{a.languages.slice(0, 6).map((l, i) => <span key={l.name} style={{ width: `${(l.bytes / total) * 100}%`, background: COLORS[i] }} />)}</div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">{a.languages.slice(0, 6).map((l, i) => <li key={l.name} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: COLORS[i] }} />{l.name}<span className="font-mono text-faint">{((l.bytes / total) * 100).toFixed(0)}% · {l.files}</span></li>)}</ul>
            </>
          ) : <p className="text-sm text-faint">No programming language detected.</p>}
          <h2 className="eyebrow mb-2 mt-5">Frameworks</h2>
          {a.frameworks.length ? <ul className="flex flex-wrap gap-1.5">{a.frameworks.map((f) => <li key={f.name} className="flex items-center gap-2 rounded-lg border border-line bg-bg2 px-2.5 py-1 text-xs">{f.name}<FileRef r={f.source} short /></li>)}</ul> : <p className="text-sm text-faint">None recognised in the manifests.</p>}
        </Block>

        <Block title="Architecture confidence">
          <div className="panel p-4">
            <p className={`font-mono text-2xl ${tone}`}>{conf.score}<span className="text-sm text-faint">/100</span> <span className="text-sm capitalize">{conf.label}</span></p>
            <ul className="mt-2 space-y-1.5">{conf.reasons.map((r) => <li key={r.text} className="flex gap-2 text-xs text-mute">{r.ok ? <Check size={13} className="mt-0.5 shrink-0 text-ok" /> : <TriangleAlert size={13} className="mt-0.5 shrink-0 text-warn" />}{r.text}</li>)}</ul>
            <p className="mt-2 text-[11px] text-faint">A heuristic measure of coverage, not of correctness.</p>
          </div>
        </Block>

        <Block title="Entry points">
          {a.entryPoints.length ? <ul className="panel divide-y divide-line">{a.entryPoints.slice(0, 8).map((e) => <li key={e.path} className="px-4 py-2.5"><FileRef r={e} copy /><p className="text-xs text-faint">{e.reason} <Badge e={e.evidence} /></p></li>)}</ul> : <p className="text-sm text-faint">None could be identified.</p>}
        </Block>

        <Block title="Directory structure">
          <ul className="panel divide-y divide-line">{[...top].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([d, n]) => <li key={d} className="flex justify-between px-4 py-2 font-mono text-xs"><span>{d === '·' ? '(root files)' : d}</span><span className="text-faint">{n} files</span></li>)}</ul>
        </Block>
      </div>

      <Block title="Important configuration">
        {a.configFiles.length ? <ul className="flex flex-wrap gap-x-4 gap-y-1">{a.configFiles.slice(0, allConfig ? 60 : 14).map((p) => <li key={p}><FileRef r={{ path: p }} />{!a.files[p] && <span className="text-[10px] text-faint"> (not analysed)</span>}</li>)}{a.configFiles.length > 14 && <li><button className="text-xs text-mute underline" onClick={() => setAllConfig(!allConfig)}>{allConfig ? 'Show fewer' : `+${a.configFiles.length - 14} more`}</button></li>}</ul> : <p className="text-sm text-faint">None found.</p>}
      </Block>

      <Block title="Analysis record">
        <div className="panel p-4 text-xs text-mute">
          <p className="break-all font-mono">commit {a.meta.sha}</p>
          <p className="mt-1">Branch {a.meta.branch} · analysed {new Date(a.analyzedAt).toLocaleString()} in {(a.durationMs / 1000).toFixed(1)}s · read via {a.meta.source === 'api' ? 'the GitHub REST API' : 'git'}{a.redactions ? ` · ${a.redactions} likely secret${a.redactions > 1 ? 's' : ''} redacted` : ''}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4">{a.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      </Block>
    </>
  );
}

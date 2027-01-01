'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, File, FileCode, FileCog, FileText, Folder, PanelLeft, Sparkles, Star, Map as MapIcon } from 'lucide-react';
import { qs, useWs } from '../context';
import { Badge, CAT, CopyButton, Dot } from '../ui';
import { Code } from '../Code';
import { FileRef } from '../FileRef';

interface Dir { name: string; path: string; dirs: Map<string, Dir>; files: string[] }

function Icon({ p }: { p: string }) {
  if (/\.(tsx?|jsx?|py|java|go|rs|cpp|cc|c|h|hpp|rb|php|kt|swift|cs|vue|svelte)$/.test(p)) return <FileCode size={13} className="shrink-0 text-ice/80" />;
  if (/\.(json|ya?ml|toml|ini|xml|properties)$|Dockerfile|Makefile/.test(p)) return <FileCog size={13} className="shrink-0 text-faint" />;
  if (/\.(md|txt|mdx)$/.test(p)) return <FileText size={13} className="shrink-0 text-faint" />;
  return <File size={13} className="shrink-0 text-faint" />;
}

export function Explorer() {
  const { a, ai, params, openFile, showOnMap, ask, go } = useWs();
  const selected = params.get('file');
  const line = Number(params.get('line')) || undefined;
  const end = Number(params.get('end')) || line;
  const [filter, setFilter] = useState('');
  const [tree, setTree] = useState(!selected);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [content, setContent] = useState<{ path: string; text?: string; error?: string } | null>(null);
  const [tab, setTab] = useState<'code' | 'about'>('code');
  const important = useMemo(() => new Set([...a.entryPoints.map((e) => e.path), ...a.onboarding.firstFiles.map((f) => f.path)]), [a]);
  const meta = useMemo(() => new Map(a.tree.map((t) => [t.path, t])), [a]);

  const root = useMemo(() => {
    const root: Dir = { name: '', path: '', dirs: new Map(), files: [] };
    const needle = filter.toLowerCase();
    let shown = 0;
    for (const t of a.tree) {
      if (needle && !t.path.toLowerCase().includes(needle)) continue;
      if (needle && ++shown > 300) break;
      const parts = t.path.split('/');
      let d = root;
      for (let i = 0; i < parts.length - 1; i++) {
        let next = d.dirs.get(parts[i]);
        if (!next) { next = { name: parts[i], path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] }; d.dirs.set(parts[i], next); }
        d = next;
      }
      d.files.push(t.path);
    }
    return root;
  }, [a, filter]);

  useEffect(() => {
    if (!selected) return;
    const parts = selected.split('/');
    setOpen((o) => { const n = new Set(o); parts.slice(0, -1).forEach((_, i) => n.add(parts.slice(0, i + 1).join('/'))); return n; });
    setTree(false); setTab('code');
  }, [selected, line]);

  useEffect(() => {
    if (!selected) return setContent(null);
    let live = true;
    setContent({ path: selected });
    fetch(`/api/file?${qs(a)}&path=${encodeURIComponent(selected)}`).then((r) => r.json())
      .then((r) => live && setContent({ path: selected, text: r.content, error: r.error }))
      .catch(() => live && setContent({ path: selected, error: 'The file could not be loaded.' }));
    return () => { live = false; };
  }, [selected, a]);

  const renderDir = (d: Dir, depth: number): React.ReactNode => (
    <>
      {[...d.dirs.values()].sort((x, y) => x.name.localeCompare(y.name)).map((c) => {
        const isOpen = !!filter || open.has(c.path);
        return (
          <li key={c.path}>
            <button className="flex w-full items-center gap-1.5 py-[3px] pr-2 text-left text-xs text-mute hover:bg-raised" style={{ paddingLeft: depth * 12 + 8 }} aria-expanded={isOpen}
              onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(c.path)) n.add(c.path); return n; })}>
              {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<Folder size={13} className="shrink-0 text-violet/70" /><span className="truncate">{c.name}</span>
            </button>
            {isOpen && <ul>{renderDir(c, depth + 1)}</ul>}
          </li>
        );
      })}
      {d.files.map((p) => (
        <li key={p}>
          <button onClick={() => { openFile(p); setTree(false); }} title={meta.get(p)?.skipReason ?? p} className={`flex w-full items-center gap-1.5 py-[3px] pr-2 text-left text-xs hover:bg-raised ${selected === p ? 'bg-violet/15 text-fg' : meta.get(p)?.analyzed ? 'text-mute' : 'text-faint'}`} style={{ paddingLeft: depth * 12 + 22 }}>
            <Icon p={p} /><span className="truncate">{p.split('/').pop()}</span>{important.has(p) && <Star size={10} className="ml-auto shrink-0 fill-warn text-warn" aria-label="Important file" />}
          </button>
        </li>
      ))}
    </>
  );

  const info = selected ? a.files[selected] : undefined;
  const entry = a.entryPoints.find((e) => e.path === selected);
  const routes = a.routes.filter((r) => r.file === selected);
  const models = a.models.filter((m) => m.file === selected);
  const functions = info?.symbols.filter((s) => s.kind !== 'const') ?? [];
  const deps = info ? [...new Set(info.imports.flatMap((i) => i.targets))] : [];
  const externals = info ? [...new Set(info.imports.map((i) => i.external).filter(Boolean))] : [];

  const about = info && (
    <div className="space-y-5 p-4 text-sm">
      <button className="btn w-full !border-violet/50" onClick={() => ask(`Explain ${info.path}`, { file: info.path, explain: true })}><Sparkles size={14} className="text-violet" />{ai ? 'Explain this file with AI' : 'Find related code'}</button>
      <section><h3 className="eyebrow mb-1">What it does</h3>
        {info.doc && <p className="mb-1">“{info.doc}” <Badge e="verified" /></p>}
        <p className="text-mute">{[entry?.reason, routes.length ? `Declares ${routes.length} route${routes.length > 1 ? 's' : ''}: ${routes.slice(0, 4).map((r) => `${r.method} ${r.path}`).join(', ')}${routes.length > 4 ? '…' : ''}.` : '', models.length ? `Defines the ${models.map((m) => m.name).join(', ')} data model${models.length > 1 ? 's' : ''}.` : '', functions.length ? `Defines ${functions.slice(0, 5).map((s) => s.name).join(', ')}${functions.length > 5 ? ` and ${functions.length - 5} more` : ''}.` : ''].filter(Boolean).join(' ') || (info.parsed ? 'No functions, classes or routes were detected.' : 'This file type is not statically analysed.')}</p>
      </section>
      <section><h3 className="eyebrow mb-1">Why it exists</h3><p className="flex items-start gap-2 text-mute"><span className="mt-1.5"><Dot c={info.category} /></span><span>{CAT[info.category].label}: {info.categoryReason} <Badge e={info.categoryEvidence} /></span></p></section>
      {functions.length > 0 && <section><h3 className="eyebrow mb-1">Important functions</h3><ul className="space-y-1">{functions.slice(0, 12).map((s) => <li key={`${s.name}${s.line}`}><button className="link font-mono text-xs" onClick={() => openFile(info.path, s.line, s.endLine)}>{s.parent ? `${s.parent}.` : ''}{s.name}</button> <span className="font-mono text-[10px] text-faint">L{s.line}</span>{s.kind !== 'method' && <button className="ml-2 text-[10px] text-faint underline hover:text-fg" onClick={() => go('impact', { file: info.path, symbol: s.name })}>what breaks?</button>}{s.doc && <p className="text-xs text-faint">{s.doc}</p>}</li>)}</ul></section>}
      <section><h3 className="eyebrow mb-1">Depends on</h3>{deps.length ? <ul>{deps.map((p) => <li key={p}><FileRef r={{ path: p }} /></li>)}</ul> : <p className="text-xs text-faint">No files in this repository.</p>}{externals.length > 0 && <p className="mt-1 break-words font-mono text-xs text-faint">Packages: {externals.join(', ')}</p>}</section>
      <section><h3 className="eyebrow mb-1">Before you modify it</h3>
        <button className="btn mb-2 !py-1 !text-xs" onClick={() => go('impact', { file: info.path })}>What breaks if I change this?</button>
        <ul className="list-disc space-y-1 pl-4 text-mute">
          <li>{info.importedBy.length ? `${info.importedBy.length} file${info.importedBy.length > 1 ? 's import' : ' imports'} this one. Check them after changing exports.` : 'No parsed file imports this one. It may be an entry point, loaded by a framework, or unused.'}</li>
          {routes.length > 0 && <li>Its routes are a public contract: check the clients that call them.</li>}
          {models.length > 0 && <li>Changing a data model may require a database migration.</li>}
          {a.tree.some((t) => /test|spec/i.test(t.path) && t.path.toLowerCase().includes(info.path.split('/').pop()!.replace(/\.\w+$/, '').toLowerCase()) && t.path !== info.path) ? <li>A test file with a matching name exists. Run it.</li> : <li>No test file with a matching name was found.</li>}
        </ul>
      </section>
      {info.importedBy.length > 0 && <section><h3 className="eyebrow mb-1">Imported by</h3><ul>{info.importedBy.slice(0, 20).map((p) => <li key={p}><FileRef r={{ path: p }} /></li>)}</ul></section>}
    </div>
  );

  return (
    <div className="flex h-full min-h-0">
      <div className={`${tree ? 'flex' : 'hidden'} w-full shrink-0 flex-col border-r border-line bg-bg2 md:flex md:w-64`}>
        <div className="border-b border-line p-2"><input className="field !py-1.5 !text-xs" placeholder="Find a file…" aria-label="Find a file" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
        <ul className="min-h-0 flex-1 overflow-auto py-1">{renderDir(root, 0)}{!root.dirs.size && !root.files.length && <li className="p-4 text-xs text-faint">No files match.</li>}</ul>
        <p className="border-t border-line px-3 py-2 text-[11px] text-faint">{a.tree.length.toLocaleString('en')} files · <Star size={9} className="inline fill-warn text-warn" /> read first · dimmed: not analysed</p>
      </div>
      <div className={`${tree ? 'hidden md:flex' : 'flex'} min-w-0 flex-1 flex-col`}>
        {!selected ? (
          <div className="grid-bg grid flex-1 place-items-center p-8 text-center"><div><p className="font-medium">Pick a file</p><p className="mt-1 text-sm text-mute">Or start with one of these:</p><ul className="mt-3 space-y-1">{a.onboarding.firstFiles.map((f) => <li key={f.path}><FileRef r={{ path: f.path }} /></li>)}</ul></div></div>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-line px-3 py-2">
              <button className="btn !px-2 md:hidden" aria-label="Show file tree" onClick={() => setTree(true)}><PanelLeft size={14} /></button>
              <span className="min-w-0 truncate font-mono text-xs" dir="rtl" title={selected}><bdi>{selected}</bdi></span><CopyButton text={selected} />
              <div className="ml-auto flex shrink-0 gap-1">
                {info?.parsed && <button className="btn !py-1 !text-xs" onClick={() => showOnMap(selected)}><MapIcon size={13} /><span className="hidden sm:inline">Show on map</span></button>}
                <a className="btn !hidden !py-1 !text-xs sm:!inline-flex" target="_blank" rel="noreferrer" href={`${a.meta.url}/blob/${a.meta.sha}/${selected.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`}>GitHub ↗</a>
                <button className={`btn !py-1 !text-xs xl:!hidden ${tab === 'about' ? 'btn-on' : ''}`} onClick={() => setTab(tab === 'about' ? 'code' : 'about')}>Explain</button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1">
              <div data-scroll className={`${tab === 'about' ? 'hidden xl:block' : ''} min-w-0 flex-1 overflow-auto`}>
                {content?.text !== undefined && content.path === selected ? <Code path={selected} content={content.text} mark={line ? [line, end!] : undefined} />
                  : <p className="p-6 text-sm text-mute">{content?.error ? `${content.error}${meta.get(selected)?.skipReason ? ` Reason: ${meta.get(selected)!.skipReason}.` : ''}` : 'Loading…'}</p>}
              </div>
              <div className={`${tab === 'about' ? 'block w-full' : 'hidden'} overflow-y-auto border-l border-line bg-bg2 xl:block xl:w-72 xl:shrink-0`}>{about ?? <p className="p-4 text-sm text-mute">No analysis is available for this file ({meta.get(selected)?.skipReason ?? 'not analysed'}).</p>}</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

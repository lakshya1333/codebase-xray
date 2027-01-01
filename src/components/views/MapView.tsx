'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, getNodesBounds, getViewportForBounds, useNodesInitialized, useNodesState, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import { toPng, toSvg } from 'html-to-image';
import { ChevronsDownUp, Download, Play, RotateCcw, Search, X } from 'lucide-react';
import type { Category, GraphEdge, GraphNode } from '@/lib/types';
import { qs, useWs } from '../context';
import { Badge, CAT, CopyButton, Dot } from '../ui';
import { FileRef } from '../FileRef';
import { Code } from '../Code';
import { impactOf } from '@/lib/analysis/impact';

type Data = { g: GraphNode; state: '' | 'dim' | 'sel' | 'in' | 'out' | 'tour'; delay: number };
type XNode = Node<Data, 'x'>;
const W = 210, H = 54;

function Card({ data }: NodeProps<XNode>) {
  const { g, state, delay } = data;
  const color = CAT[g.category].color;
  const ring = state === 'sel' || state === 'tour' ? color : state === 'in' ? '#7cd8ff' : state === 'out' ? '#8b6cff' : '#293044';
  return (
    <div className="xnode relative flex h-[54px] w-[210px] flex-col justify-center rounded-lg border bg-[#121723] pl-3.5 pr-2" title={g.detail}
      style={{ borderColor: ring, opacity: state === 'dim' ? 0.18 : 1, boxShadow: state === 'sel' || state === 'tour' ? `0 0 0 1px ${color}, 0 0 28px -4px ${color}` : undefined, borderStyle: g.kind === 'external' ? 'dashed' : 'solid', '--delay': `${delay}ms` } as React.CSSProperties}>
      <span className="absolute left-0 top-3 h-7 w-[3px] rounded-r" style={{ background: color }} />
      <Handle type="target" position={Position.Left} />
      <span className="truncate font-mono text-[12px]">{g.label}</span>
      <span className="truncate text-[10px] text-faint">{g.kind === 'external' ? 'External package' : `${CAT[g.category].label}${g.kind === 'group' && g.files.length > 1 ? ` · ${g.files.length} files` : ''}`}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { x: Card };

/** Left-to-right layering for connected nodes; unconnected ones sit in a grid underneath. */
function layout(nodes: GraphNode[], edges: GraphEdge[]) {
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
  const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 18, ranksep: 90 }).setDefaultEdgeLabel(() => ({}));
  nodes.filter((n) => linked.has(n.id)).forEach((n) => g.setNode(n.id, { width: W, height: H }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  const pos = new Map<string, { x: number; y: number }>();
  let bottom = 0;
  for (const id of g.nodes()) { const p = g.node(id); pos.set(id, { x: p.x - W / 2, y: p.y - H / 2 }); bottom = Math.max(bottom, p.y + H / 2); }
  const loose = nodes.filter((n) => !linked.has(n.id));
  const cols = Math.max(3, Math.ceil(Math.sqrt(loose.length * 1.5)));
  loose.forEach((n, i) => pos.set(n.id, { x: (i % cols) * (W + 20), y: (bottom ? bottom + 60 : 0) + Math.floor(i / cols) * (H + 18) }));
  return pos;
}

function MapInner({ reveal }: { reveal: React.MutableRefObject<boolean> }) {
  const { a, params, startTour, go } = useWs();
  const flow = useReactFlow();
  const wrap = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'high' | 'detail'>('high');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<Category>>(new Set(['test']));
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [step, setStep] = useState(0);
  const [version, setVersion] = useState(0);
  const [scanning, setScanning] = useState(() => { const s = reveal.current; return s; });
  const [first, setFirst] = useState(true);
  const touring = params.get('tour') === '1' && a.tour.length > 0;
  const focusFile = params.get('file');
  // Impact mode shows only the changed files and everything that depends on them.
  const impactKey = params.get('impact');
  const impact = useMemo(() => {
    if (!impactKey) return null;
    const r = impactOf(a, impactKey.split('\n').map((x) => { const [path, symbol] = x.split('\t'); return { path, symbol }; }));
    return { targets: new Set(r.targets), direct: new Set(r.dependents.filter((d) => d.depth === 1).map((d) => d.path)), all: new Set([...r.targets, ...r.dependents.map((d) => d.path)]) };
  }, [a, impactKey]);

  // ---- which nodes and edges are visible ----
  const { nodes: gNodes, edges: gEdges, capped } = useMemo(() => {
    let nodes: GraphNode[], edges: GraphEdge[], capped = 0;
    if (impact) {
      nodes = a.graph.detail.nodes.filter((n) => n.kind === 'file' && impact.all.has(n.files[0]));
      capped = Math.max(0, nodes.length - 180);
      nodes = [...nodes].sort((x, y) => Number(impact.targets.has(y.files[0])) - Number(impact.targets.has(x.files[0])) || Number(impact.direct.has(y.files[0])) - Number(impact.direct.has(x.files[0]))).slice(0, 180);
      edges = a.graph.detail.edges;
    } else if (mode === 'detail') {
      nodes = a.graph.detail.nodes.filter((n) => !hidden.has(n.category));
      if (nodes.length > 180) {
        capped = nodes.length - 180;
        const rank = (n: GraphNode) => (n.kind === 'external' ? 1e6 : a.files[n.files[0]]?.score ?? 0);
        nodes = [...nodes].sort((x, y) => rank(y) - rank(x)).slice(0, 180);
      }
      edges = a.graph.detail.edges;
    } else {
      // Expanded groups are replaced by their files; edges are re-mapped onto what is visible.
      const fileNodes = a.graph.detail.nodes.filter((n) => n.kind === 'file' && expanded.has(n.parent!));
      nodes = [...a.graph.high.nodes.filter((n) => !expanded.has(n.id)), ...fileNodes].filter((n) => !hidden.has(n.category));
      if (!expanded.size) edges = a.graph.high.edges;
      else {
        const parent = new Map(a.graph.detail.nodes.map((n) => [n.id, n.parent]));
        const lift = (id: string) => (id.startsWith('ext:') ? id : expanded.has(parent.get(id)!) ? id : parent.get(id)!);
        const merged = new Map<string, GraphEdge>();
        for (const e of a.graph.detail.edges) {
          const source = lift(e.source), target = lift(e.target), id = `${source}>${target}:${e.kind}`;
          if (source === target) continue;
          const m = merged.get(id);
          if (m) { m.weight += e.weight; if (m.refs.length < 8) m.refs.push(...e.refs.slice(0, 2)); } else merged.set(id, { ...e, id, source, target, refs: [...e.refs] });
        }
        edges = [...merged.values()];
      }
    }
    const ids = new Set(nodes.map((n) => n.id));
    return { nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)), capped };
  }, [a, mode, expanded, hidden, impact]);

  const positions = useMemo(() => layout(gNodes, gEdges), [gNodes, gEdges, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const tourStep = touring ? a.tour[Math.min(step, a.tour.length - 1)] : null;
  const tourIds = useMemo(() => {
    if (!tourStep) return null;
    const files = new Set(tourStep.files.map((f) => f.path));
    return new Set(gNodes.filter((n) => tourStep.nodeIds.includes(n.id) || (n.kind === 'file' && files.has(n.files[0]))).map((n) => n.id));
  }, [tourStep, gNodes]);

  const incoming = useMemo(() => new Set(gEdges.filter((e) => e.target === selected).map((e) => e.source)), [gEdges, selected]);
  const outgoing = useMemo(() => new Set(gEdges.filter((e) => e.source === selected).map((e) => e.target)), [gEdges, selected]);
  const needle = search.trim().toLowerCase();
  const matches = useMemo(() => (needle ? gNodes.filter((n) => n.label.toLowerCase().includes(needle) || n.files.some((f) => f.toLowerCase().includes(needle))) : []), [gNodes, needle]);

  const [nodes, setNodes, onNodesChange] = useNodesState<XNode>([]);
  const minX = Math.min(0, ...[...positions.values()].map((p) => p.x));
  const maxX = Math.max(1, ...[...positions.values()].map((p) => p.x));
  useEffect(() => {
    setNodes(gNodes.map((g) => ({ id: g.id, type: 'x' as const, position: positions.get(g.id)!, width: W, height: H, data: { g, state: '', delay: 150 + ((positions.get(g.id)!.x - minX) / (maxX - minX)) * 1300 } })));
  }, [gNodes, positions, setNodes, minX, maxX]);

  const shown = useMemo(() => nodes.map((n) => {
    let state: Data['state'] = '';
    if (selected) state = n.id === selected ? 'sel' : outgoing.has(n.id) ? 'out' : incoming.has(n.id) ? 'in' : 'dim';
    else if (impact && !needle) state = impact.targets.has(n.data.g.files[0]) ? 'sel' : impact.direct.has(n.data.g.files[0]) ? 'in' : '';
    else if (tourIds) state = tourIds.has(n.id) ? 'tour' : 'dim';
    else if (needle) state = matches.some((m) => m.id === n.id) ? 'sel' : 'dim';
    return n.data.state === state ? n : { ...n, data: { ...n.data, state } };
  }), [nodes, selected, incoming, outgoing, tourIds, needle, matches, impact]);

  const edges = useMemo<Edge[]>(() => gEdges.map((e) => {
    const out = selected === e.source, into = selected === e.target;
    const toured = !selected && tourIds?.has(e.source) && tourIds.has(e.target);
    const color = out ? '#8b6cff' : into || toured ? '#7cd8ff' : '#56627d';
    const faded = (selected && !out && !into) || (tourIds && !selected && !toured) || (needle && !selected);
    return { id: e.id, source: e.source, target: e.target, style: { stroke: color, strokeWidth: Math.min(1 + Math.log2(e.weight) * 0.5, 3.5), opacity: faded ? 0.07 : 0.9, strokeDasharray: e.kind === 'http' ? '5 5' : undefined }, markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 } };
  }), [gEdges, selected, tourIds, needle]);

  const fit = useCallback((ids?: string[]) => {
    setTimeout(() => {
      const all = flow.getNodes();
      const box = wrap.current?.getBoundingClientRect();
      const chosen = ids ? all.filter((n) => ids.includes(n.id)) : all;
      if (!box || !chosen.length) return;
      // Padding is applied to the bounds: the library's padding argument had no effect here.
      const b = getNodesBounds(chosen), pad = ids ? 0.18 : 0.06;
      const room = { x: b.x - b.width * pad, y: b.y - b.height * pad - 30, width: b.width * (1 + 2 * pad), height: b.height * (1 + 2 * pad) + 30 };
      flow.setViewport(getViewportForBounds(room, box.width, box.height, ids ? 0.3 : box.width < 768 ? 0.42 : 0.05, 1.1, 0), { duration: 600 });
    }, 120);
  }, [flow]);

  // Fit once React Flow has measured the nodes, and again whenever the visible set changes.
  const measured = useNodesInitialized();
  useEffect(() => { if (measured && !touring && !focusFile) fit(); }, [measured, nodes.length, gNodes, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tourIds?.size) fit([...tourIds]); }, [step, touring, nodes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (touring) { setMode('high'); setExpanded(new Set()); setHidden(new Set(['test'])); setSelected(null); setSearch(''); setStep(0); } }, [touring]);
  useEffect(() => {
    if (!focusFile) return;
    const hit = gNodes.find((n) => n.files.includes(focusFile) && n.kind !== 'external');
    if (hit) { setSelected(hit.id); fit([hit.id, ...gEdges.filter((e) => e.source === hit.id || e.target === hit.id).map((e) => (e.source === hit.id ? e.target : e.source))]); }
  }, [focusFile, nodes.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reveal.current = false; const t = setTimeout(() => { setScanning(false); setFirst(false); }, 2600); return () => clearTimeout(t); }, [reveal]);

  const sources = a.tree.filter((t) => /\.(tsx?|jsx?|py|java|go|rs|cpp|cc|c|h|hpp)$/.test(t.path) && !/(node_modules|vendor|dist|build)\//.test(t.path));
  const got = sources.filter((t) => t.analyzed).length;
  const partial = got < sources.length * 0.9 ? `${got.toLocaleString('en')} of ${sources.length.toLocaleString('en')} source files were analysed.` : '';
  const node = selected ? gNodes.find((n) => n.id === selected) ?? a.graph.detail.nodes.find((n) => n.id === selected) : null;
  const categories = [...new Set([...a.graph.high.nodes, ...a.graph.detail.nodes].map((n) => n.category))];

  const exportImage = async (kind: 'png' | 'svg') => {
    const el = wrap.current?.querySelector<HTMLElement>('.react-flow__viewport');
    if (!el) return;
    const bounds = getNodesBounds(flow.getNodes());
    const width = Math.min(3200, Math.ceil(bounds.width + 120)), height = Math.min(3200, Math.ceil(bounds.height + 120));
    const v = getViewportForBounds({ x: bounds.x - 60, y: bounds.y - 60, width: bounds.width + 120, height: bounds.height + 120 }, width, height, 0.05, 1, 0);
    const url = await (kind === 'png' ? toPng : toSvg)(el, { backgroundColor: '#080a0f', width, height, style: { width: `${width}px`, height: `${height}px`, transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})` }, skipFonts: true });
    const link = document.createElement('a');
    link.download = `${a.meta.name}-architecture.${kind}`; link.href = url; link.click();
  };

  if (!a.graph.high.nodes.length) return <div className="grid h-full place-items-center p-8 text-center text-sm text-mute">No analysable source files were found, so there is no architecture to draw.</div>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 overflow-x-auto border-b border-line px-3 py-2 md:flex-wrap md:overflow-visible">
        <div className="flex shrink-0 rounded-lg border border-line p-0.5">
          {(['high', 'detail'] as const).map((m) => <button key={m} onClick={() => { setMode(m); setSelected(null); }} className={`rounded-md px-2.5 py-1 text-xs ${mode === m ? 'bg-raised text-fg' : 'text-mute'}`}>{m === 'high' ? 'High level' : 'Detailed'}</button>)}
        </div>
        <label className="relative shrink-0">
          <Search size={13} className="absolute left-2.5 top-2.5 text-faint" />
          <input className="field !w-44 !py-1.5 !pl-8 !text-xs" placeholder="Search nodes" aria-label="Search nodes" value={search}
            onChange={(e) => { setSearch(e.target.value); setSelected(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && matches[0]) { setSelected(matches[0].id); fit([matches[0].id]); } if (e.key === 'Escape') setSearch(''); }} />
          {needle && <span className="absolute right-2 top-2 font-mono text-[10px] text-faint">{matches.length}</span>}
        </label>
        <div className="flex shrink-0 flex-wrap gap-1 max-md:flex-nowrap">
          {categories.map((c) => (
            <button key={c} aria-pressed={!hidden.has(c)} onClick={() => setHidden((h) => { const n = new Set(h); if (!n.delete(c)) n.add(c); return n; })} className={`btn !gap-1.5 !px-2 !py-1 !text-xs ${hidden.has(c) ? 'opacity-40' : ''}`}><Dot c={c} />{CAT[c].label}</button>
          ))}
        </div>
        <div className="ml-auto flex shrink-0 gap-1">
          {expanded.size > 0 && <button className="btn !py-1 !text-xs" onClick={() => { setExpanded(new Set()); setSelected(null); setVersion((v) => v + 1); }}><ChevronsDownUp size={13} />Collapse all</button>}
          <button className="btn !py-1 !text-xs" onClick={() => { setSelected(null); setSearch(''); setExpanded(new Set()); setHidden(new Set(['test'])); setVersion((v) => v + 1); go('map'); }}><RotateCcw size={13} />Reset</button>
          <button className="btn !py-1 !text-xs" onClick={() => exportImage('png')}><Download size={13} />PNG</button>
          <button className="btn !py-1 !text-xs" onClick={() => exportImage('svg')}>SVG</button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div ref={wrap} className={`grid-bg relative min-w-0 flex-1 ${first && scanning ? 'revealing' : ''}`}>
          {scanning && <div className="scanline" aria-hidden />}
          <ReactFlow nodes={shown} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} minZoom={0.05} maxZoom={2} nodesConnectable={false} deleteKeyCode={null} onlyRenderVisibleElements={gNodes.length > 120}
            onNodeClick={(_, n) => setSelected(n.id)} onPaneClick={() => setSelected(null)}
            onNodeDoubleClick={(_, n) => { if (mode === 'high' && n.data.g.kind === 'group') { setExpanded((s) => new Set(s).add(n.id)); setSelected(null); } }}>
            <Background gap={32} size={1} color="#1b2231" />
            <Controls showInteractive={false} position="bottom-left" />
            <div className="hidden lg:block"><MiniMap pannable zoomable nodeColor={(n) => CAT[(n as XNode).data.g.category].color} maskColor="rgb(8 10 15 / 0.75)" style={{ width: 150, height: 100 }} /></div>
          </ReactFlow>
          <p className="pointer-events-none absolute left-2 top-2 z-[4] max-w-[80%] rounded bg-bg/90 px-1.5 py-0.5 text-[11px] text-faint">
            {partial && <span className="block text-warn">Partial map: {partial}</span>}
            Solid lines: imports found in code. Dashed: HTTP calls matched by URL (inferred).{mode === 'high' ? ' Double-click a group to expand it.' : ''}{capped ? ` Showing the 180 most connected modules; ${capped} more are in the Code view.` : ''}
          </p>
          {impact && (
            <div className="absolute bottom-4 left-1/2 z-10 flex w-max max-w-[95%] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-lg border border-line2 bg-bg2 px-3 py-2 text-xs shadow-xl">
              <span>Highlighted: changed. Blue outline: uses it directly. Plain: indirect.</span>
              <button className="link" onClick={() => go('map')}>Show the whole map</button>
            </div>
          )}
          {!impact && !touring && a.tour.length > 0 && !node && <button className="btn btn-primary absolute bottom-4 left-1/2 -translate-x-1/2 shadow-xl" onClick={startTour}><Play size={14} />Explain this codebase to me</button>}
          {tourStep && (
            <section aria-label="Guided walkthrough" className="panel absolute inset-x-2 bottom-2 z-10 mx-auto max-h-[55%] max-w-xl overflow-y-auto p-4 shadow-2xl md:bottom-4">
              <div className="flex items-center gap-2"><span className="eyebrow">Step {step + 1} of {a.tour.length}</span><Badge e={tourStep.evidence} /><button className="ml-auto text-faint hover:text-fg" aria-label="End walkthrough" onClick={() => go('map')}><X size={15} /></button></div>
              <div className="my-2 flex gap-1">{a.tour.map((_, i) => <button key={i} aria-label={`Step ${i + 1}`} onClick={() => setStep(i)} className={`h-1 flex-1 rounded ${i <= step ? 'bg-violet' : 'bg-line'}`} />)}</div>
              <h2 className="text-base font-semibold">{tourStep.title}</h2>
              <p className="mt-1 whitespace-pre-line text-sm text-mute">{tourStep.body}</p>
              <ul className="mt-2 flex flex-col items-start gap-0.5">{tourStep.files.slice(0, 4).map((f) => <li key={f.path} className="max-w-full"><FileRef r={f} /></li>)}</ul>
              <div className="mt-3 flex justify-between">
                <button className="btn" disabled={step === 0} onClick={() => { setSelected(null); setStep(step - 1); }}>Back</button>
                {step < a.tour.length - 1 ? <button className="btn btn-primary" onClick={() => { setSelected(null); setStep(step + 1); }}>Next →</button> : <button className="btn btn-primary" onClick={() => go('start')}>Read the onboarding guide →</button>}
              </div>
            </section>
          )}
        </div>
        {node && <Inspector key={node.id} node={node} edges={gEdges} nodes={gNodes} onClose={() => setSelected(null)} onSelect={(id) => { setSelected(id); fit([id]); }}
          onExpand={mode === 'high' && node.kind === 'group' ? () => { setExpanded((s) => new Set(s).add(node.id)); setSelected(null); } : undefined} />}
      </div>
    </div>
  );
}

function Inspector({ node, edges, nodes, onClose, onSelect, onExpand }: { node: GraphNode; edges: GraphEdge[]; nodes: GraphNode[]; onClose: () => void; onSelect: (id: string) => void; onExpand?: () => void }) {
  const { a, ai, openFile, ask, go } = useWs();
  const files = node.files.map((p) => a.files[p]).filter(Boolean).sort((x, y) => y.score - x.score);
  const main = node.kind === 'external' ? null : files[0];
  const [excerpt, setExcerpt] = useState<{ text: string; from: number } | null>(null);
  const symbol = main?.symbols.find((s) => s.kind !== 'const' && s.kind !== 'type') ?? main?.symbols[0];

  useEffect(() => {
    if (!main) return;
    let live = true;
    fetch(`/api/file?${qs(a)}&path=${encodeURIComponent(main.path)}`).then((r) => r.json()).then((r) => {
      if (!live || !r.content) return;
      const from = symbol?.line ?? 1;
      setExcerpt({ from, text: r.content.split('\n').slice(from - 1, Math.min(symbol?.endLine ?? 14, from + 13)).join('\n') });
    }).catch(() => {});
    return () => { live = false; };
  }, [main?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (id: string) => nodes.find((n) => n.id === id);
  const neighbours = (dir: 'in' | 'out') => edges.filter((e) => (dir === 'in' ? e.target : e.source) === node.id);
  const inSet = new Set(node.files);
  const importsFiles = [...new Set(files.flatMap((f) => f.imports.flatMap((i) => i.targets)))].filter((p) => !inSet.has(p));
  const importedBy = [...new Set(files.flatMap((f) => f.importedBy))].filter((p) => !inSet.has(p));
  const externals = [...new Set(files.flatMap((f) => f.imports.map((i) => i.external).filter(Boolean) as string[]))];
  const routes = a.routes.filter((r) => inSet.has(r.file));
  const entry = a.entryPoints.find((e) => inSet.has(e.path));
  const matters = node.kind === 'external' ? `${node.files.length} file${node.files.length === 1 ? '' : 's'} depend on this package.` : [
    entry && `Contains an entry point (${entry.path}).`,
    routes.length && `Exposes ${routes.length} route${routes.length === 1 ? '' : 's'}.`,
    importedBy.length ? `${importedBy.length} file${importedBy.length === 1 ? '' : 's'} elsewhere import from it, so changes here can ripple.` : !entry && !routes.length && 'Nothing else in the parsed source imports it.',
  ].filter(Boolean).join(' ');

  const Section = ({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) => (
    <section className="border-b border-line px-4 py-3"><h3 className="eyebrow mb-1.5">{title}{count !== undefined && ` · ${count}`}</h3>{children}</section>
  );
  const Files = ({ list }: { list: string[] }) => list.length ? <ul>{list.slice(0, 12).map((p) => <li key={p}><FileRef r={{ path: p }} /></li>)}{list.length > 12 && <li className="text-xs text-faint">+{list.length - 12} more</li>}</ul> : <p className="text-xs text-faint">None found.</p>;

  return (
    <aside aria-label="Module details" className="absolute inset-x-0 bottom-0 z-20 max-h-[65%] overflow-y-auto border-t border-line2 bg-bg2 md:static md:max-h-none md:w-80 md:shrink-0 md:border-l md:border-t-0">
      <div className="sticky top-0 flex items-start gap-2 border-b border-line bg-bg2 px-4 py-3">
        <span className="mt-1.5"><Dot c={node.category} /></span>
        <div className="min-w-0 flex-1"><h2 className="break-all font-mono text-sm">{node.label}</h2><p className="text-xs text-faint">{CAT[node.category].label}</p></div>
        <button aria-label="Close details" className="text-faint hover:text-fg" onClick={onClose}><X size={16} /></button>
      </div>
      <Section title="Purpose">
        {main?.doc && node.files.length === 1 && <p className="mb-1.5 text-sm">“{main.doc}” <Badge e="verified" /></p>}
        <p className="text-sm text-mute">{node.kind === 'external' ? 'A third-party package used by this repository.' : node.kind === 'group' && files.length > 1 ? `${files.length} files under ${node.detail}. ${main?.categoryReason}` : main?.categoryReason}</p>
        <div className="mt-1.5"><Badge e={node.evidence} /></div>
      </Section>
      <Section title="Why it matters"><p className="text-sm text-mute">{matters}</p></Section>
      <div className="flex flex-wrap gap-2 border-b border-line px-4 py-3">
        {main && <button className="btn btn-primary" onClick={() => openFile(main.path)}>Open file</button>}
        {main && <button className="btn" onClick={() => go('impact', { file: main.path })}>What breaks?</button>}
        {onExpand && <button className="btn" onClick={onExpand}>Expand</button>}
        {main && <button className="btn" onClick={() => ask(`Explain ${main.path}`, { file: main.path, explain: true })}>{ai ? 'Explain with AI' : 'Find related code'}</button>}
        {main && <CopyButton text={main.path} label="Copy path" />}
      </div>
      {node.files.length > 1 && node.kind !== 'external' && <Section title="Files" count={files.length}><Files list={files.map((f) => f.path)} /></Section>}
      {main && <Section title={node.files.length > 1 ? `Functions and classes in ${main.path.split('/').pop()}` : 'Functions and classes'}>
        {main.symbols.filter((s) => s.kind !== 'const').length ? <ul>{main.symbols.filter((s) => s.kind !== 'const').slice(0, 10).map((s) => <li key={`${s.name}${s.line}`} className="flex justify-between gap-2"><button className="link truncate font-mono text-xs" onClick={() => openFile(main.path, s.line, s.endLine)}>{s.parent ? `${s.parent}.` : ''}{s.name}</button><span className="font-mono text-[10px] text-faint">{s.kind}</span></li>)}</ul> : <p className="text-xs text-faint">None detected.</p>}
      </Section>}
      <Section title="Depends on" count={neighbours('out').length}>
        {neighbours('out').slice(0, 10).map((e) => <button key={e.id} className="flex w-full items-center gap-2 py-0.5 text-left text-xs hover:text-ice" onClick={() => onSelect(e.target)}><span className="text-violet">→</span><span className="truncate font-mono">{label(e.target)?.label}</span>{e.kind === 'http' && <Badge e="inferred" />}</button>)}
      </Section>
      <Section title="Used by" count={neighbours('in').length}>
        {neighbours('in').slice(0, 10).map((e) => <button key={e.id} className="flex w-full items-center gap-2 py-0.5 text-left text-xs hover:text-ice" onClick={() => onSelect(e.source)}><span className="text-ice">←</span><span className="truncate font-mono">{label(e.source)?.label}</span>{e.kind === 'http' && <Badge e="inferred" />}</button>)}
      </Section>
      {node.kind !== 'external' && <>
        <Section title="Files it imports" count={importsFiles.length}><Files list={importsFiles} /></Section>
        <Section title="Files that import it" count={importedBy.length}><Files list={importedBy} /></Section>
        {externals.length > 0 && <Section title="Packages"><p className="break-words font-mono text-xs text-mute">{externals.slice(0, 20).join(', ')}</p></Section>}
      </>}
      {main && excerpt && <section className="py-3"><h3 className="eyebrow mb-1.5 px-4">Excerpt · {main.path.split('/').pop()}:{excerpt.from}</h3><div className="overflow-x-auto bg-bg"><Code path={main.path} content={excerpt.text} from={excerpt.from} scroll={false} /></div></section>}
    </aside>
  );
}

export function MapView({ reveal }: { reveal: React.MutableRefObject<boolean> }) {
  return <ReactFlowProvider><MapInner reveal={reveal} /></ReactFlowProvider>;
}

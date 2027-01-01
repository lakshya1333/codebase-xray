// Builds the landing page preview from a real analysis: npm run preview:build -- analysis.json
import { readFileSync, writeFileSync } from 'node:fs';
import dagre from '@dagrejs/dagre';
import type { Analysis } from '../src/lib/types';

const a = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Analysis;
const degree = new Map<string, number>();
for (const e of a.graph.high.edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
const picked = a.graph.high.nodes.filter((n) => n.category !== 'test' && n.category !== 'config').sort((x, y) => (degree.get(y.id) ?? 0) - (degree.get(x.id) ?? 0)).slice(0, 16);
const ids = new Set(picked.map((n) => n.id));
const edges = a.graph.high.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 14, ranksep: 56, marginx: 20, marginy: 20 }).setDefaultEdgeLabel(() => ({}));
picked.forEach((n) => g.setNode(n.id, { width: 176, height: 46 }));
edges.forEach((e) => g.setEdge(e.source, e.target));
dagre.layout(g);
const { width, height } = g.graph();
writeFileSync('src/components/demo-preview.json', JSON.stringify({
  repo: `${a.meta.owner}/${a.meta.name}`, sha: a.meta.sha.slice(0, 7), width: Math.ceil(width!), height: Math.ceil(height!),
  nodes: picked.map((n) => ({ id: n.id, label: n.label, category: n.category, files: n.kind === 'group' ? n.files.length : 1, detail: n.kind === 'external' ? `${n.label} (external package)` : n.files.length === 1 ? n.files[0] : `${n.detail}/`, x: Math.round(g.node(n.id).x - 88), y: Math.round(g.node(n.id).y - 23) })),
  edges: edges.map((e) => [e.source, e.target]),
  stats: [['files', a.tree.length], ['API routes', a.routes.length], ['data models', a.models.length]],
  firstFiles: a.onboarding.firstFiles.map((f) => f.path),
}, null, 1));

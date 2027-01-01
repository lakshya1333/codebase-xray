// Usage: npm run analyze -- owner/repo [--json out.json]
import { writeFileSync } from 'node:fs';
import { analyze } from '../src/lib/analysis/pipeline';
import { parseRepoUrl } from '../src/lib/github/url';

const [url, flag, out] = process.argv.slice(2);
analyze(parseRepoUrl(url), () => {}).then((a) => {
  console.log(`${a.meta.owner}/${a.meta.name}@${a.meta.sha.slice(0, 7)} via ${a.meta.source} in ${a.durationMs}ms`);
  console.log('lang', a.languages.slice(0, 4).map((l) => `${l.name}:${l.files}`).join(' '), '| fw', a.frameworks.map((f) => f.name).join(', '));
  console.log('files', a.tree.length, 'analysed', Object.keys(a.contents).length, 'redactions', a.redactions);
  console.log('entries', a.entryPoints.map((e) => `${e.path}(${e.kind})`).join(' '));
  console.log('routes', a.routes.length); for (const r of a.routes.slice(0, 40)) console.log('  ', r.method, r.path, `${r.file}:${r.line}`, r.auth.required, r.prefixNote ? '[no-prefix]' : '');
  console.log('models', a.models.map((m) => `${m.name}(${m.fields.length})`).join(' '));
  console.log('graph', a.graph.high.nodes.length, a.graph.high.edges.length, '| detail', a.graph.detail.nodes.length, a.graph.detail.edges.length);
  console.log('flows', a.flows.length, '| tour', a.tour.map((t) => t.title).join(' / '));
  console.log('confidence', a.confidence.score, a.confidence.reasons.map((r) => r.text).join(' '));
  if (flag === '--json') writeFileSync(out, JSON.stringify(a));
}).catch((e) => { console.error(e.code ?? '', e.message); process.exit(1); });

import { createGunzip } from 'node:zlib';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import tar from 'tar-stream';
import { downloadArchive, fetchRawFile, type Resolved } from '../github/client';
import { RepoError } from '../github/url';
import { LIMITS, SOURCE_FILE, priority, skipReason } from './filter';
import { redact } from './secrets';
import type { TreeFile } from '../types';

export interface Ingested { tree: TreeFile[]; contents: Record<string, string>; redactions: number; limitations: string[]; folders: { path: string; files: number }[] }

const ROOT_CONFIG = /^(package\.json|tsconfig[\w.-]*\.json|jsconfig\.json|go\.mod|Cargo\.toml|pyproject\.toml|requirements[\w-]*\.txt|pom\.xml|build\.gradle(\.kts)?|composer\.json|Gemfile|README\.md)$/i;
/** With a folder chosen, keep that folder plus the config files above it, which imports may depend on. */
const inScope = (path: string, dir?: string) => {
  if (!dir || path.startsWith(dir + '/')) return true;
  const cut = path.lastIndexOf('/');
  const parent = cut < 0 ? '' : path.slice(0, cut);
  return ROOT_CONFIG.test(path.slice(cut + 1)) && (!parent || dir.startsWith(parent + '/'));
};

/** Source files per folder, counted over the whole repository, for the folder picker. */
function folderCounter() {
  const counts = new Map<string, number>();
  return {
    add(path: string) {
      if (!SOURCE_FILE.test(path) || skipReason(path, 0)) return;
      const parts = path.split('/');
      for (let i = 1; i < Math.min(parts.length, 5); i++) {
        const key = parts.slice(0, i).join('/');
        if (counts.size < 20_000 || counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    },
    list: () => [...counts].filter(([, n]) => n >= 2).sort((a, b) => a[0].split('/').length - b[0].split('/').length || b[1] - a[1]).slice(0, 500)
      .map(([path, files]) => ({ path, files })).sort((a, b) => a.path.localeCompare(b.path)),
  };
}

const safePath = (p: string) => p.length > 0 && p.length < 400 && !p.split('/').some((s) => s === '..' || s === '') && !p.startsWith('/') && !/[\0-\x1f]/.test(p) && p !== '__proto__';
const isBinary = (b: Buffer) => b.subarray(0, 4000).includes(0);

/** Reads the archive in memory. Nothing is written to disk and nothing from the repository is executed. */
async function fromArchive(r: Resolved, signal: AbortSignal, onProgress: (d: string) => void, dir?: string) {
  const folders = folderCounter();
  const found: { path: string; size: number; reason: string | null }[] = [];
  let kept: { path: string; data: Buffer; pr: number }[] = [];
  let keptBytes = 0, dropped = 0, received = 0, truncated = false;

  const trim = () => {
    kept.sort((a, b) => b.pr - a.pr || a.path.localeCompare(b.path));
    let bytes = 0, i = 0;
    while (i < kept.length && i < LIMITS.maxFiles && bytes + kept[i].data.length <= LIMITS.maxTotalBytes) bytes += kept[i++].data.length;
    dropped += kept.length - i;
    kept = kept.slice(0, i);
    keptBytes = bytes;
  };

  const extract = tar.extract();
  extract.on('entry', (header, stream, next) => {
    const path = header.name.split('/').slice(1).join('/');
    const chunks: Buffer[] = [];
    let take = false;
    if (header.type === 'file' && safePath(path)) folders.add(path);
    if (header.type === 'file' && safePath(path) && inScope(path, dir) && found.length < LIMITS.maxTreeEntries) {
      const size = header.size ?? 0;
      const reason = skipReason(path, size);
      found.push({ path, size, reason });
      take = !reason;
      if (found.length % 500 === 0) onProgress(`${found.length.toLocaleString('en')} files seen`);
    }
    stream.on('data', (c: unknown) => { if (take) chunks.push(c as Buffer); });
    stream.on('end', () => {
      if (take) {
        const data = Buffer.concat(chunks);
        if (!isBinary(data)) {
          kept.push({ path, data, pr: priority(path) });
          keptBytes += data.length;
          if (keptBytes > LIMITS.maxTotalBytes * 1.5 || kept.length > LIMITS.maxFiles * 1.5) trim();
        }
      }
      next();
    });
    stream.resume();
  });

  const meter = new Transform({
    transform(chunk, _e, cb) {
      received += chunk.length;
      if (received > LIMITS.maxArchiveBytes) { truncated = true; cb(new Error('archive-limit')); } else cb(null, chunk);
    },
  });
  try {
    const body = await downloadArchive(r.meta, signal);
    await pipeline(Readable.fromWeb(body as never), meter, createGunzip(), extract, { signal });
  } catch (e) {
    if (truncated) { /* keep what was read */ }
    else if (signal.aborted) throw new RepoError('This repository is too large to download within the time limit.', 'timeout', 504);
    else throw e;
  }
  trim();
  return { found, kept, dropped, truncated, folders: folders.list() };
}

/** For large repositories with a known tree: fetch only the highest-priority files. */
async function selective(r: Resolved, signal: AbortSignal, onProgress: (d: string) => void, dir?: string) {
  const folders = folderCounter();
  r.tree!.forEach((f) => safePath(f.path) && folders.add(f.path));
  const found = r.tree!.filter((f) => safePath(f.path) && inScope(f.path, dir)).slice(0, LIMITS.maxTreeEntries).map((f) => ({ ...f, reason: skipReason(f.path, f.size) }));
  const wanted = found.filter((f) => !f.reason).sort((a, b) => priority(b.path) - priority(a.path));
  const picked: typeof wanted = [];
  let bytes = 0;
  for (const f of wanted) {
    if (picked.length >= LIMITS.maxFiles || bytes + f.size > LIMITS.maxTotalBytes) break;
    picked.push(f); bytes += f.size;
  }
  const kept: { path: string; data: Buffer; pr: number }[] = [];
  let i = 0;
  const deadline = Date.now() + LIMITS.timeoutMs / 2;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (i < picked.length && Date.now() < deadline && !signal.aborted) {
      const f = picked[i++];
      const data = await fetchRawFile(r.meta, f.path, signal).catch(() => null);
      if (data && !isBinary(data)) kept.push({ path: f.path, data, pr: priority(f.path) });
      if (kept.length % 50 === 0) onProgress(`${kept.length} of ${picked.length} priority files retrieved`);
    }
  }));
  return { found, kept, dropped: wanted.length - kept.length, truncated: false, folders: folders.list() };
}

export async function ingest(r: Resolved, signal: AbortSignal, onProgress: (d: string) => void, dir?: string): Promise<Ingested> {
  // Only repositories too big to download whole are fetched file by file.
  const large = r.tree && (r.meta.sizeKb ?? 0) > 600_000;
  const { found, kept, dropped, truncated, folders } = large ? await selective(r, signal, onProgress, dir) : await fromArchive(r, signal, onProgress, dir);
  if (dir && !found.some((f) => f.path.startsWith(dir + '/'))) throw new RepoError(`The folder “${dir}” was not found in this repository.`, 'not_found', 404);
  if (!found.length) throw new RepoError('This repository has no files to analyse.', 'empty', 422);

  const contents: Record<string, string> = Object.create(null);
  let redactions = 0;
  for (const k of kept) {
    const res = redact(k.data.toString('utf8').replace(/\r\n/g, '\n'));
    contents[k.path] = res.text;
    redactions += res.count;
  }
  const limitations: string[] = [];
  if (found.length >= LIMITS.maxTreeEntries) limitations.push(`Only the first ${LIMITS.maxTreeEntries.toLocaleString('en')} files are listed; the tree is incomplete.`);
  if (large) limitations.push('Large repository: only the highest-priority files were retrieved.');
  if (dropped > 0) limitations.push(`${dropped.toLocaleString('en')} eligible files were not analysed because of size limits (entry points, manifests and source folders were prioritised).`);
  if (truncated) limitations.push('The archive exceeded the download limit, so the file tree itself is incomplete.');
  const tree: TreeFile[] = found
    .map((f) => ({ path: f.path, size: f.size, analyzed: f.path in contents, skipReason: f.path in contents ? undefined : f.reason ?? 'over analysis limit' }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { tree, contents, redactions, limitations, folders };
}

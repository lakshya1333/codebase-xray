import { RepoError, type RepoRef } from './url';
import type { RepoMeta } from '../types';

const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const WEB = process.env.GITHUB_WEB_URL || 'https://github.com';
const CODELOAD = process.env.GITHUB_CODELOAD_URL || 'https://codeload.github.com';
const RAW = process.env.GITHUB_RAW_URL || 'https://raw.githubusercontent.com';
const DIFF = process.env.GITHUB_DIFF_URL || 'https://patch-diff.githubusercontent.com/raw';

function headers(): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'codebase-xray' };
  // XRAY_GITHUB_TOKEN only: we never pick up unrelated ambient credentials.
  if (process.env.XRAY_GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.XRAY_GITHUB_TOKEN}`;
  return h;
}

/** Thrown when the REST API cannot be used but the repository may still be reachable over git. */
export class ApiUnavailable extends Error {
  constructor(public reason: 'rate_limited' | 'refused', public resetAt?: Date) { super(reason); }
}

async function api<T>(path: string, signal: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { headers: headers(), signal, cache: 'no-store' });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ApiUnavailable('refused');
  }
  if (res.ok) return res.json() as Promise<T>;
  if (res.status === 404) throw new RepoError('Repository not found. It may be private, renamed or misspelled.', 'not_found', 404);
  if (res.status === 409) throw new RepoError('This repository is empty: it has no commits to analyse.', 'empty', 422);
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    throw new ApiUnavailable('rate_limited', reset ? new Date(reset * 1000) : undefined);
  }
  throw new ApiUnavailable('refused');
}

async function advertisedRefs(ref: RepoRef, signal: AbortSignal): Promise<string> {
  const res = await fetch(`${WEB}/${ref.owner}/${ref.name}.git/info/refs?service=git-upload-pack`, {
    headers: { 'User-Agent': 'git/2.43.0' }, signal, cache: 'no-store',
  });
  if (res.status === 401 || res.status === 404) throw new RepoError('Repository not found. It may be private, renamed or misspelled.', 'not_found', 404);
  if (!res.ok) throw new RepoError(`GitHub did not respond as expected (HTTP ${res.status}).`, 'upstream', 502);
  return res.text();
}

/** Branch and tag tips. For an annotated tag, the `^{}` line gives the commit it points to. */
export function listHeadsAndTags(text: string): { heads: Map<string, string>; tags: Map<string, string> } {
  const heads = new Map<string, string>(), tags = new Map<string, string>();
  for (const m of text.matchAll(/([0-9a-f]{40}) refs\/(heads|tags)\/([^\n\0]+)/g)) {
    if (m[2] === 'heads') heads.set(m[3], m[1]);
    else if (m[3].endsWith('^{}')) tags.set(m[3].slice(0, -3), m[1]);
    else if (!tags.has(m[3])) tags.set(m[3], m[1]);
  }
  return { heads, tags };
}

/** A short commit ID: GitHub's source archive records the full one in its first header. */
async function expandCommit(ref: RepoRef, short: string, signal: AbortSignal): Promise<string | null> {
  const stop = new AbortController();
  try {
    const res = await fetch(`${CODELOAD}/${ref.owner}/${ref.name}/tar.gz/${short}`, { signal: AbortSignal.any([signal, stop.signal]), cache: 'no-store' });
    if (!res.ok || !res.body) return null;
    const reader = res.body.pipeThrough(new DecompressionStream('gzip')).getReader();
    let head = '';
    while (head.length < 1024) {
      const { value, done } = await reader.read();
      if (done) break;
      head += Buffer.from(value).toString('latin1');
    }
    const full = /comment=([0-9a-f]{40})/.exec(head.slice(0, 1024))?.[1];
    return full?.startsWith(short.toLowerCase()) ? full : null;
  } catch (e) {
    if (signal.aborted) throw e;
    return null;
  } finally { stop.abort(); }
}

/** Resolves a branch, tag or commit ID through git's public protocol (no REST quota). */
async function gitRefs(ref: RepoRef, signal: AbortSignal): Promise<{ sha: string; branch: string; defaultBranch: string }> {
  // A full commit SHA (from a shared link) needs no branch lookup.
  const pinned = ref.branch && /^[0-9a-f]{40}$/.test(ref.branch) ? ref.branch : null;
  const text = await advertisedRefs(ref, signal);
  const wanted = pinned ? undefined : ref.branch;
  if (wanted && /^[0-9a-f]{7,39}$/i.test(wanted)) {
    const { heads, tags } = listHeadsAndTags(text);
    const full = !heads.has(wanted) && !tags.has(wanted) ? await expandCommit(ref, wanted, signal) : null;
    if (full) return { ...parseRefs(text), sha: full, branch: full.slice(0, 7) };
  }
  const refs = parseRefs(text, wanted);
  return pinned ? { ...refs, sha: pinned, branch: pinned.slice(0, 7) } : refs;
}

export function parseRefs(text: string, wanted?: string): { sha: string; branch: string; defaultBranch: string } {
  const { heads, tags } = listHeadsAndTags(text);
  if (!heads.size) throw new RepoError('This repository is empty: it has no commits to analyse.', 'empty', 422);
  const sym = /symref=HEAD:refs\/heads\/([^\s\0]+)/.exec(text)?.[1];
  const defaultBranch = sym ?? (heads.has('main') ? 'main' : heads.has('master') ? 'master' : [...heads.keys()][0]);
  const branch = wanted ?? defaultBranch;
  const sha = heads.get(branch) ?? tags.get(branch);
  if (!sha) throw new RepoError(`No branch, tag or commit called “${branch}” was found.`, 'not_found', 404);
  return { sha, branch, defaultBranch };
}

export interface RefList {
  branches: string[];
  tags: string[];
  defaultBranch: string;
  /** Null when GitHub's REST API cannot be used, for example over its rate limit. */
  commits: { sha: string; title: string; date: string | null }[] | null;
}

/** What the switcher offers: branches and tags over git, recent commits over REST when available. */
export async function listRefs(ref: RepoRef, signal: AbortSignal): Promise<RefList> {
  // The unauthenticated git request comes first, so a configured token can never reveal a private repository.
  const text = await advertisedRefs(ref, signal);
  const { heads, tags } = listHeadsAndTags(text);
  const { defaultBranch } = parseRefs(text);
  const newestFirst = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true });
  let commits: RefList['commits'] = null;
  try {
    const from = ref.branch ? `&sha=${encodeURIComponent(ref.branch)}` : '';
    const list = await api<{ sha: string; commit: { message: string; committer: { date: string } | null } }[]>(`/repos/${ref.owner}/${ref.name}/commits?per_page=30${from}`, signal);
    commits = list.map((c) => ({ sha: c.sha, title: c.commit.message.split('\n')[0].slice(0, 120), date: c.commit.committer?.date ?? null }));
  } catch (e) {
    if (signal.aborted) throw e;
  }
  return {
    branches: [...heads.keys()].sort((a, b) => Number(b === defaultBranch) - Number(a === defaultBranch) || a.localeCompare(b)).slice(0, 300),
    tags: [...tags.keys()].sort(newestFirst).slice(0, 100),
    defaultBranch, commits,
  };
}

interface ApiRepo { description: string | null; default_branch: string; stargazers_count: number; size: number; license: { spdx_id: string } | null; private: boolean; name: string; owner: { login: string } }

export interface Resolved { meta: RepoMeta; tree: { path: string; size: number }[] | null; note?: string }

/** GitHub folder links look like /tree/<branch>/<folder>, and branch names may contain slashes. */
async function splitBranch(ref: RepoRef, signal: AbortSignal): Promise<{ ref: RepoRef; dir?: string }> {
  if (!ref.branch?.includes('/')) return { ref };
  const parts = ref.branch.split('/');
  const { heads, tags } = listHeadsAndTags(await advertisedRefs(ref, signal));
  for (let i = parts.length; i > 0; i--) {
    const branch = parts.slice(0, i).join('/');
    if (heads.has(branch) || tags.has(branch) || (i === 1 && /^[0-9a-f]{7,40}$/.test(branch))) return { ref: { ...ref, branch }, dir: parts.slice(i).join('/') || undefined };
  }
  return { ref };
}

export async function resolveRepo(input: RepoRef, signal: AbortSignal): Promise<Resolved> {
  const { ref, dir } = await splitBranch(input, signal);
  const base = { owner: ref.owner, name: ref.name, url: `https://github.com/${ref.owner}/${ref.name}` };
  try {
    const repo = await api<ApiRepo>(`/repos/${ref.owner}/${ref.name}`, signal);
    // Public analyses are cached and shareable, so private repositories are never accepted, even if a token could read them.
    if (repo.private) throw new RepoError('Private repositories are not supported.', 'not_found', 404);
    const branch = ref.branch ?? repo.default_branch;
    const commit = await api<{ sha: string; commit: { tree: { sha: string } } }>(`/repos/${ref.owner}/${ref.name}/commits/${encodeURIComponent(branch)}`, signal);
    const tree = await api<{ truncated: boolean; tree: { path: string; type: string; size?: number; mode: string }[] }>(
      `/repos/${ref.owner}/${ref.name}/git/trees/${commit.commit.tree.sha}?recursive=1`, signal);
    return {
      meta: {
        ...base, owner: repo.owner.login, name: repo.name, description: repo.description, defaultBranch: repo.default_branch, branch: /^[0-9a-f]{40}$/.test(branch) ? branch.slice(0, 7) : branch,
        sha: commit.sha, id: commit.sha, dir, stars: repo.stargazers_count, sizeKb: repo.size, license: repo.license?.spdx_id ?? null, source: 'api',
      },
      tree: tree.truncated ? null : tree.tree.filter((t) => t.type === 'blob' && t.mode !== '120000').map((t) => ({ path: t.path, size: t.size ?? 0 })),
    };
  } catch (e) {
    if (!(e instanceof ApiUnavailable)) throw e;
    const refs = await gitRefs(ref, signal);
    const why = e.reason === 'rate_limited'
      ? `GitHub's REST API rate limit is exhausted${e.resetAt ? ` until ${e.resetAt.toISOString().slice(11, 16)} UTC` : ''}`
      : "GitHub's REST API was not available";
    return {
      meta: { ...base, ...refs, id: refs.sha, dir, description: null, stars: null, sizeKb: null, license: null, source: 'git' },
      tree: null,
      note: `${why}, so the repository was read over git. Description, stars and licence are unknown.`,
    };
  }
}

export async function downloadArchive(meta: RepoMeta, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${CODELOAD}/${meta.owner}/${meta.name}/tar.gz/${meta.sha}`, { signal, cache: 'no-store' });
  if (!res.ok || !res.body) throw new RepoError(`Could not download the repository archive (HTTP ${res.status}).`, res.status === 404 ? 'not_found' : 'upstream', 502);
  return res.body;
}

export async function fetchRawFile(meta: RepoMeta, path: string, signal: AbortSignal): Promise<Buffer | null> {
  const res = await fetch(`${RAW}/${meta.owner}/${meta.name}/${meta.sha}/${path.split('/').map(encodeURIComponent).join('/')}`, { signal, cache: 'no-store' });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

const MAX_DIFF = 3_000_000;
/** A public pull request's diff. No token is sent, so nothing private can be read. */
export async function fetchPullDiff(owner: string, name: string, number: number, signal: AbortSignal): Promise<{ text: string; truncated: boolean }> {
  const res = await fetch(`${DIFF}/${owner}/${name}/pull/${number}.diff`, { signal, cache: 'no-store', headers: { 'User-Agent': 'codebase-xray' } });
  if (res.status === 404) throw new RepoError(`Pull request #${number} was not found in ${owner}/${name}.`, 'not_found', 404);
  if (!res.ok || !res.body) throw new RepoError(`GitHub did not provide that diff (HTTP ${res.status}). Very large pull requests can be refused.`, 'upstream', 502);
  const chunks: Uint8Array[] = [];
  let size = 0, truncated = false;
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(c); size += c.length;
    if (size > MAX_DIFF) { truncated = true; break; }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

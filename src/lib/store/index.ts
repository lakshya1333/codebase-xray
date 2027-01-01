import { promises as fs } from 'node:fs';
import path from 'node:path';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { Analysis } from '../types';
import { ANALYSIS_VERSION } from '../analysis/pipeline';
import { RepoError } from '../github/url';

const zip = promisify(gzip), unzip = promisify(gunzip);

/** Persistence for finished analyses, keyed by repository identity and commit SHA. */
interface Backend {
  get(key: string): Promise<Buffer | null>;
  put(key: string, data: Buffer): Promise<void>;
  latest(prefix: string): Promise<string | null>;
  count(suffix: string): Promise<number>;
}

const DIR = path.resolve(/*turbopackIgnore: true*/ process.env.XRAY_DATA_DIR || '.data');
// Small free databases fill up quickly, so fewer analyses are kept there.
const MAX_STORED = Number(process.env.XRAY_MAX_STORED || (process.env.DATABASE_URL ? 15 : 200));
const MAX_TOURS = 2000;

const disk: Backend = {
  async count(suffix) { return (await fs.readdir(DIR).catch(() => [])).filter((f) => f.endsWith(suffix)).length; },
  async get(key) { return fs.readFile(path.join(DIR, key)).catch(() => null); },
  async put(key, data) {
    await fs.mkdir(DIR, { recursive: true });
    const tmp = path.join(DIR, `.${key}.${process.pid}.tmp`);
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, path.join(DIR, key));
    const all = (await fs.readdir(DIR)).filter((f) => f.endsWith('.gz'));
    if (all.length > MAX_STORED) {
      const aged = await Promise.all(all.map(async (f) => ({ f, t: (await fs.stat(path.join(DIR, f))).mtimeMs })));
      await Promise.all(aged.sort((a, b) => a.t - b.t).slice(0, all.length - MAX_STORED).map((a) => fs.rm(path.join(DIR, a.f), { force: true })));
    }
  },
  async latest(prefix) {
    const names = (await fs.readdir(DIR).catch(() => [])).filter((f) => f.startsWith(prefix) && f.endsWith('.gz'));
    const aged = await Promise.all(names.map(async (f) => ({ f, t: (await fs.stat(path.join(DIR, f))).mtimeMs })));
    return aged.sort((a, b) => b.t - a.t)[0]?.f ?? null;
  },
};

function postgres(url: string): Backend {
  let ready: Promise<import('pg').Pool> | null = null;
  const pool = () => (ready ??= (async () => {
    const { default: pg } = await import('pg');
    const p = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000, query_timeout: 20_000, keepAlive: true });
    // Serverless databases close idle connections; without a listener that would crash the process.
    p.on('error', () => {});
    await p.query('CREATE TABLE IF NOT EXISTS xray_analyses (key text PRIMARY KEY, data bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    return p;
  })().catch((e) => { ready = null; throw e; }));
  return {
    async get(key) { return (await (await pool()).query('SELECT data FROM xray_analyses WHERE key = $1', [key])).rows[0]?.data ?? null; },
    async put(key, data) {
      const p = await pool();
      await p.query('INSERT INTO xray_analyses (key, data) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET data = $2, updated_at = now()', [key, data]);
      if (key.endsWith('.gz')) await p.query("DELETE FROM xray_analyses WHERE key IN (SELECT key FROM xray_analyses WHERE key LIKE '%.gz' ORDER BY updated_at DESC OFFSET $1)", [MAX_STORED]);
    },
    async count(suffix) { return Number((await (await pool()).query('SELECT count(*) AS n FROM xray_analyses WHERE key LIKE $1', [`%${suffix}`])).rows[0].n); },
    async latest(prefix) { return (await (await pool()).query('SELECT key FROM xray_analyses WHERE starts_with(key, $1) ORDER BY updated_at DESC LIMIT 1', [prefix])).rows[0]?.key ?? null; },
  };
}

const noStorage = async (): Promise<never> => { throw new RepoError('This deployment has no database. Set DATABASE_URL to a Postgres connection string.', 'upstream', 500); };
// Vercel's filesystem is read-only and not shared between instances, so a database is required there.
const backend: Backend = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL)
  : process.env.VERCEL ? { get: noStorage, put: noStorage, latest: noStorage, count: noStorage } : disk;
const memory = new Map<string, Analysis>();
const remember = (key: string, a: Analysis) => {
  memory.delete(key); memory.set(key, a);
  if (memory.size > 2) memory.delete(memory.keys().next().value!);
};
// "~" cannot occur in owner or repository names, so keys never collide.
const prefix = (owner: string, name: string) => `${owner.toLowerCase()}~${name.toLowerCase()}~`;
const keyFor = (owner: string, name: string, id: string) => `${prefix(owner, name)}${id}~v${ANALYSIS_VERSION}.json.gz`;

async function read(key: string): Promise<Analysis | null> {
  const hit = memory.get(key);
  if (hit) return hit;
  const data = await backend.get(key);
  if (!data) return null;
  try {
    const a = JSON.parse((await unzip(data)).toString()) as Analysis;
    remember(key, a);
    return a;
  } catch { return null; }
}

export async function saveAnalysis(a: Analysis) {
  const key = keyFor(a.meta.owner, a.meta.name, a.meta.id);
  remember(key, a);
  await backend.put(key, await zip(JSON.stringify(a), { level: 4 }));
}

export async function loadAnalysis(owner: string, name: string, sha?: string | null): Promise<Analysis | null> {
  if (sha) return read(keyFor(owner, name, sha));
  const latest = await backend.latest(prefix(owner, name));
  return latest?.endsWith(`~v${ANALYSIS_VERSION}.json.gz`) ? read(latest) : null;
}

// Tours use their own suffix, so the pruning of old analyses never deletes a shared link.
const TOUR_ID = /^[0-9a-f]{24}$/;
export async function saveTour(tour: { id: string }) {
  if ((await backend.count('.tour')) >= MAX_TOURS) throw new RepoError('This server has reached its limit of saved tours.', 'too_large', 507);
  await backend.put(`${tour.id}.tour`, await zip(JSON.stringify(tour)));
}
export async function loadTour<T>(id: string): Promise<T | null> {
  if (!TOUR_ID.test(id)) return null;
  const data = await backend.get(`${id}.tour`);
  return data ? (JSON.parse((await unzip(data)).toString()) as T) : null;
}

export interface Recent { owner: string; name: string; sha: string; dir?: string; lang: string; at: number; saved?: boolean }
const KEY = 'xray.recent';
export function readRecent(): Recent[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function writeRecent(list: Recent[]) {
  const saved = list.filter((r) => r.saved), other = list.filter((r) => !r.saved).slice(0, 8);
  try { localStorage.setItem(KEY, JSON.stringify([...saved, ...other].sort((a, b) => b.at - a.at))); } catch { /* storage unavailable */ }
}
export function touchRecent(r: Omit<Recent, 'saved'>) {
  const list = readRecent();
  const prev = list.find((x) => x.owner === r.owner && x.name === r.name);
  writeRecent([{ ...r, saved: prev?.saved }, ...list.filter((x) => x !== prev)]);
}

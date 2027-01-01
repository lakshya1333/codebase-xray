/** Validation for tours written by people. Everything here arrives from the browser. */
import { redact } from './analysis/secrets';
import { RepoError } from './github/url';
import type { Analysis, Evidence, SourceRef } from './types';

export interface SharedStep { title: string; body: string; files: SourceRef[]; evidence?: Evidence }
export interface SharedTour { id: string; title: string; owner: string; name: string; sha: string; createdAt: string; steps: SharedStep[] }
export const TOUR_LIMITS = { steps: 30, title: 120, body: 2000, files: 8 };

const text = (v: unknown, max: number) => redact(String(typeof v === 'string' ? v : '').slice(0, max).trim()).text;

export function cleanTour(a: Analysis, input: { title?: unknown; steps?: unknown }): Pick<SharedTour, 'title' | 'steps'> {
  if (!Array.isArray(input.steps) || !input.steps.length) throw new RepoError('A tour needs at least one step.', 'invalid');
  if (input.steps.length > TOUR_LIMITS.steps) throw new RepoError(`A tour can have up to ${TOUR_LIMITS.steps} steps.`, 'invalid');
  const auto = new Map(a.tour.map((s) => [`${s.title}\n${s.body}`, s.evidence]));
  const steps = input.steps.map((raw): SharedStep => {
    const s = (raw ?? {}) as { title?: unknown; body?: unknown; files?: unknown };
    const title = text(s.title, TOUR_LIMITS.title), body = text(s.body, TOUR_LIMITS.body);
    if (!title) throw new RepoError('Every step needs a title.', 'invalid');
    const files = (Array.isArray(s.files) ? s.files : []).slice(0, TOUR_LIMITS.files).flatMap((f: SourceRef) => {
      if (!f || typeof f.path !== 'string' || !Object.prototype.hasOwnProperty.call(a.contents, f.path)) return [];
      const line = Number.isInteger(f.line) && f.line! > 0 && f.line! <= a.files[f.path].lines ? f.line : undefined;
      return [{ path: f.path, line }];
    });
    // The evidence label survives only when the generated text was left untouched.
    return { title, body, files, evidence: auto.get(`${title}\n${body}`) };
  });
  return { title: text(input.title, TOUR_LIMITS.title) || `Welcome to ${a.meta.name}`, steps };
}

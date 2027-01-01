'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, GitBranch } from 'lucide-react';
import { parseRepoUrl } from '@/lib/github/url';

export const DEMO = { owner: 'fastapi', name: 'full-stack-fastapi-template' };

export function RepoInput({ id = 'repo', demo = true }: { id?: string; demo?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = parseRepoUrl(value);
      setBusy(true);
      // A pull request link opens straight into the pull request view.
      const pr = /github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/i.exec(value)?.[1];
      router.push(`/r/${r.owner}/${r.name}${pr ? `?view=pr&pr=${pr}` : r.branch ? `?branch=${encodeURIComponent(r.branch)}` : ''}`);
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="w-full">
      <form onSubmit={go} noValidate className="flex flex-col gap-2 rounded-2xl border border-line2 bg-bg2 p-2 shadow-[0_20px_80px_-30px_rgb(139_108_255/0.55)] focus-within:border-violet sm:flex-row">
        <label htmlFor={id} className="sr-only">GitHub repository URL</label>
        <div className="flex min-w-0 flex-1 items-center gap-3 px-3">
          <GitBranch size={18} className="shrink-0 text-faint" />
          <input id={id} value={value} onChange={(e) => { setValue(e.target.value); setError(''); }} placeholder="Paste a GitHub repository URL..."
            className="h-11 w-full min-w-0 bg-transparent font-mono text-sm outline-none placeholder:text-faint" autoComplete="off" spellCheck={false} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} />
        </div>
        <button type="submit" className="btn btn-primary h-11 px-5 text-sm" disabled={busy}>{busy ? 'Opening…' : <>Analyze Repository <ArrowRight size={15} /></>}</button>
      </form>
      {error && <p id={`${id}-err`} role="alert" className="mt-2 text-left text-sm text-bad">{error}</p>}
      {demo && (
        <button type="button" onClick={() => router.push(`/r/${DEMO.owner}/${DEMO.name}`)} className="mt-3 text-sm text-mute hover:text-fg">
          Explore a demo repository <span className="font-mono text-xs text-faint">{DEMO.owner}/{DEMO.name}</span>
        </button>
      )}
    </div>
  );
}

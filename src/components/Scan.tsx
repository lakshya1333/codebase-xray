'use client';
import { Check } from 'lucide-react';
import { motion } from 'motion/react';
import { STAGES, type Progress } from '@/lib/types';

const WHY: Record<string, string> = {
  connect: 'Finding the branch and the exact commit to analyse.',
  tree: 'Downloading the snapshot and skipping binaries, vendored and generated files. This is usually the slowest step for large repositories.',
  detect: 'Reading package manifests.', parse: 'Extracting imports, symbols and calls from each source file.', trace: 'Matching every import to a file in the repository.',
  entry: 'Locating where execution begins and which routes exist.', graph: 'Grouping modules by their role.', explain: 'Tracing request flows and writing the onboarding guide.',
};

export function Scan({ repo, progress }: { repo: string; progress: Record<string, Progress> }) {
  const current = STAGES.findIndex(([id]) => !progress[id]?.done);
  const active = STAGES.findIndex(([id]) => progress[id] && !progress[id].done);
  const at = active >= 0 ? active : Math.max(0, current);
  return (
    <main className="grid-bg flex min-h-screen items-center justify-center p-5">
      <div className="w-full max-w-lg">
        <p className="eyebrow">Scanning</p>
        <h1 className="mt-1 break-all font-mono text-xl">{repo}</h1>
        <p className="mt-2 text-xs text-faint">Large repositories can take a few minutes. Keep this tab open.</p>
        <div className="panel relative mt-5 overflow-hidden">
          <motion.div aria-hidden className="pointer-events-none absolute inset-x-0 h-10 border-b border-ice/60 bg-gradient-to-b from-transparent to-ice/10" initial={{ top: '-10%' }} animate={{ top: '100%' }} transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }} />
          <ol aria-live="polite">
            {STAGES.map(([id, label], i) => {
              const p = progress[id];
              const done = !!p?.done, on = i === at && !done;
              return (
                <li key={id} className={`border-b border-line px-4 py-3 last:border-0 ${!done && !on ? 'opacity-40' : ''}`}>
                  <div className="flex items-center gap-3 text-sm">
                    <span className="flex size-4 items-center justify-center">{done ? <Check size={14} className="text-ok" /> : <span className={`size-2 rounded-full ${on ? 'pulse bg-ice' : 'bg-line2'}`} />}</span>
                    <span className="flex-1">{label}</span>
                  </div>
                  {p && <p className="mt-0.5 pl-7 font-mono text-xs text-faint">{p.detail}</p>}
                  {on && <p className="mt-1 pl-7 text-xs text-mute">{WHY[id]}</p>}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </main>
  );
}

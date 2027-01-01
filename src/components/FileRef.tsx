'use client';
import { useWs } from './context';
import { CopyButton } from './ui';
import type { SourceRef } from '@/lib/types';

export function FileRef({ r, copy, short }: { r: SourceRef; copy?: boolean; short?: boolean }) {
  const { openFile, a } = useWs();
  const label = `${short ? r.path.split('/').slice(-2).join('/') : r.path}${r.line ? `:${r.line}` : ''}`;
  if (!a.files[r.path]) return <span className="break-all font-mono text-xs text-faint">{label}</span>;
  return (
    <span className="inline-flex max-w-full items-center gap-0.5">
      <button type="button" className="link min-w-0 break-all font-mono text-xs" onClick={() => openFile(r.path, r.line, r.endLine)} title={`Open ${r.path}`}>{label}</button>
      {copy && <CopyButton text={r.path} />}
    </span>
  );
}

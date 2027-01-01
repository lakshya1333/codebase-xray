'use client';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { Category, Evidence } from '@/lib/types';

export const CAT: Record<Category, { label: string; color: string }> = {
  frontend: { label: 'Frontend', color: '#7cd8ff' }, api: { label: 'API routes', color: '#8b6cff' }, backend: { label: 'Backend', color: '#6f8cff' },
  service: { label: 'Services', color: '#d68bff' }, database: { label: 'Data layer', color: '#3fbf8f' }, auth: { label: 'Auth', color: '#f0b24b' },
  integration: { label: 'Integrations', color: '#ff8fab' }, shared: { label: 'Shared', color: '#9fb3c8' }, config: { label: 'Config', color: '#8d93a5' },
  test: { label: 'Tests & examples', color: '#66707f' }, module: { label: 'Modules', color: '#aab2c3' },
};

const EVIDENCE: Record<Evidence, [label: string, hint: string, cls: string]> = {
  verified: ['verified', 'Read directly from a file or repository metadata.', 'text-ok border-ok/30'],
  static: ['static analysis', 'Derived by parsing the source code.', 'text-ice border-ice/30'],
  inferred: ['inferred', 'Based on names or conventions. Check before relying on it.', 'text-warn border-warn/30'],
  ai: ['AI interpretation', 'Written by a language model from retrieved code.', 'text-violet border-violet/40'],
  unknown: ['unknown', 'Could not be determined from the source.', 'text-faint border-line2'],
};

export function Badge({ e }: { e: Evidence }) {
  const [label, hint, cls] = EVIDENCE[e];
  return <span title={hint} className={`inline-block shrink-0 whitespace-nowrap rounded border px-1.5 py-px font-mono text-[10px] leading-4 ${cls}`}>{label}</span>;
}

export const Dot = ({ c }: { c: Category }) => <span className="inline-block size-2 shrink-0 rounded-[2px]" style={{ background: CAT[c].color }} aria-hidden />;

export function CopyButton({ text, label, className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={label ? `btn ${className}` : `inline-flex p-1 text-faint hover:text-fg ${className}`} title={label ?? 'Copy path'} aria-label={label ?? 'Copy path'}
      onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); }).catch(() => window.prompt('Copy', text)); }}>
      {done ? <Check size={13} className="text-ok" /> : <Copy size={13} />}{label}
    </button>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="panel grid-bg flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-mute">{children}</div>}
    </div>
  );
}

export const Logo = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <path d="M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4" stroke="#7cd8ff" strokeWidth="1.6" />
    <path d="M8 8l8 8M16 8l-8 8" stroke="#8b6cff" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

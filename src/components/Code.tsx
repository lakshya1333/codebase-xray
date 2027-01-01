'use client';
import { useEffect, useRef, useState } from 'react';
import type { ThemedToken } from 'shiki';

const LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'tsx', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript', py: 'python', java: 'java', go: 'go', rs: 'rust',
  c: 'c', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', cs: 'csharp', rb: 'ruby', php: 'php', kt: 'kotlin', swift: 'swift', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml',
  toml: 'toml', sql: 'sql', prisma: 'prisma', html: 'html', css: 'css', scss: 'scss', sh: 'shellscript', xml: 'xml', vue: 'vue', svelte: 'svelte',
};
const MAX_HIGHLIGHT = 4000;

/** Tokens are rendered as React text nodes, so repository content can never become markup. */
export function Code({ path, content, from = 1, mark, scroll = true }: { path: string; content: string; from?: number; mark?: [number, number]; scroll?: boolean }) {
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  const target = useRef<HTMLDivElement>(null);
  const lines = content.split('\n');
  useEffect(() => {
    let live = true;
    setTokens(null);
    const lang = LANG[path.split('.').pop()!.toLowerCase()];
    if (!lang || lines.length > MAX_HIGHLIGHT || content.length > 180_000) return;
    import('shiki').then(({ codeToTokens }) => codeToTokens(content, { lang: lang as never, theme: 'github-dark-default' }))
      .then((r) => { if (live) setTokens(r.tokens); }).catch(() => {});
    return () => { live = false; };
  }, [path, content]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!scroll) return;
    const el = target.current;
    if (!el) return;
    const box = el.closest('[data-scroll]');
    if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 60;
  }, [path, mark?.[0], scroll]);
  return (
    <pre className="min-w-max py-2 font-mono text-[12px] leading-5">
      {lines.map((l, i) => {
        const n = from + i;
        const on = mark && n >= mark[0] && n <= mark[1];
        return (
          <div key={i} ref={mark && n === mark[0] ? target : undefined} className={`flex pr-4 ${on ? 'bg-violet/15' : ''}`}>
            <span className={`w-12 shrink-0 select-none border-l-2 pr-3 text-right ${on ? 'border-violet text-fg' : 'border-transparent text-faint/70'}`}>{n}</span>
            <code>{tokens?.[i] ? tokens[i].map((t, j) => <span key={j} style={{ color: t.color }}>{t.content}</span>) : l || ' '}</code>
          </div>
        );
      })}
    </pre>
  );
}

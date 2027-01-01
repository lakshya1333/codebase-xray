'use client';
import { Play } from 'lucide-react';
import { useWs } from '../context';
import { FileRef } from '../FileRef';
import { Block, Findings, Heading } from './shared';

function Numbered({ list }: { list: { path: string; why: string }[] }) {
  if (!list.length) return <p className="text-sm text-faint">No candidates were found.</p>;
  return (
    <ol className="panel divide-y divide-line">
      {list.map((f, i) => <li key={f.path} className="flex gap-3 px-4 py-3"><span className="font-mono text-sm text-violet">{i + 1}</span><div className="min-w-0"><FileRef r={{ path: f.path }} copy /><p className="text-xs text-mute">{f.why}</p></div></li>)}
    </ol>
  );
}

export function Start() {
  const { a, startTour, go } = useWs();
  const o = a.onboarding;
  return (
    <>
      <Heading title="Start here" sub={`Your first day with ${a.meta.name}, in the order a senior developer might walk you through it.`}>
        <button className="btn btn-primary" onClick={startTour} disabled={!a.tour.length}><Play size={14} />Take the guided walkthrough</button>
      </Heading>
      <Block title="1. What the project does"><Findings list={o.what} /></Block>
      <Block title="2. Prerequisites and setup"><Findings list={o.setup} empty="No manifests, environment examples or container files were found. Check the README." /></Block>
      <Block title="3. Important folders">
        {o.folders.length ? <ul className="panel divide-y divide-line">{o.folders.map((f) => <li key={f.path} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:justify-between"><code className="break-all font-mono text-xs">{f.path}/</code><span className="text-xs text-mute">{f.why}</span></li>)}</ul> : <p className="text-sm text-faint">The source is flat: there are no folders to describe.</p>}
      </Block>
      <Block title="4. Five files to understand first"><Numbered list={o.firstFiles} /></Block>
      <Block title="5. How the application starts"><Findings list={o.startup} empty="No entry point was identified." />{a.flows.some((f) => f.kind === 'startup') && <button className="btn mt-2" onClick={() => go('flow')}>See the startup sequence →</button>}</Block>
      <Block title="6. How the major components communicate"><Findings list={o.communication} empty="No relationships between areas were found." /></Block>
      <Block title="7. Where the main business logic lives"><Numbered list={o.logic} /></Block>
      <Block title="8. Suggested reading order"><Numbered list={o.readingOrder} /></Block>
      <Block title="9. Beginner-friendly exploration tasks"><Findings list={o.tasks} /></Block>
    </>
  );
}

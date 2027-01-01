import { notFound } from 'next/navigation';
import { validRef } from '@/lib/github/url';
import { Workspace } from '@/components/Workspace';

export async function generateMetadata({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  return { title: `${owner}/${repo} — Codebase X-Ray` };
}

export default async function Page({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  if (!validRef(owner, repo)) notFound();
  return <Workspace key={`${owner}/${repo}`} owner={owner} repo={repo} />;
}

export interface RepoRef { owner: string; name: string; branch?: string }

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;

export class RepoError extends Error {
  constructor(message: string, public code: 'invalid' | 'not_found' | 'rate_limited' | 'empty' | 'too_large' | 'upstream' | 'timeout', public status = 400) {
    super(message);
  }
}

export function validRef(owner: string, name: string, branch?: string): boolean {
  return OWNER.test(owner) && NAME.test(name) && name !== '.' && name !== '..' && (!branch || BRANCH.test(branch));
}

/** Accepts https URLs, ssh remotes, `github.com/o/r` and `o/r`. Only github.com is allowed. */
export function parseRepoUrl(input: string): RepoRef {
  const bad = () => new RepoError('Enter a public GitHub repository, like https://github.com/owner/repo.', 'invalid');
  let s = (input ?? '').trim();
  if (!s || s.length > 400) throw bad();
  s = s.replace(/^git@github\.com:/i, '').replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '');
  if (/^[a-z]+:\/\//i.test(s) || s.includes('@')) throw bad();
  s = s.split(/[?#]/)[0].replace(/\/+$/, '');
  const parts = s.split('/');
  if (parts.length < 2) throw bad();
  const [owner, rawName, kind, ...rest] = parts;
  const name = rawName.replace(/\.git$/i, '');
  let branch: string | undefined;
  if (kind === 'tree' && rest.length) branch = rest.join('/');
  // Commit pages (also a pull request's or a history link) and release tags name a point in history too.
  else if ((kind === 'commit' || kind === 'commits') && rest.length) branch = rest.join('/');
  else if (kind === 'releases' && rest[0] === 'tag' && rest.length > 1) branch = rest.slice(1).join('/');
  else if (kind && kind !== 'blob') { if (!['issues', 'pulls', 'pull', 'wiki', 'actions', 'releases', 'tags', 'branches', 'commits', 'compare'].includes(kind)) throw bad(); }
  if (!validRef(owner, name, branch)) throw bad();
  return { owner, name, branch };
}

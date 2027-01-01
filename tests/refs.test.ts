import { describe, expect, it } from 'vitest';
import { parseRefs } from '@/lib/github/client';
import { parseRepoUrl } from '@/lib/github/url';

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const text = `${A} refs/heads/main\n${B} refs/tags/v1.0\n${C} refs/tags/v1.0^{}\n${B} refs/tags/light\n`;

describe('branches, tags and commits', () => {
  it('resolves a tag to the commit it points to', () => {
    expect(parseRefs(text, 'v1.0').sha).toBe(C);
    expect(parseRefs(text, 'light').sha).toBe(B);
    expect(parseRefs(text).sha).toBe(A);
    expect(() => parseRefs(text, 'nope')).toThrow(/No branch, tag or commit/);
  });
  it('reads commit and release links', () => {
    expect(parseRepoUrl(`github.com/o/r/commit/${A}`).branch).toBe(A);
    expect(parseRepoUrl('https://github.com/o/r/commits/dev').branch).toBe('dev');
    expect(parseRepoUrl('https://github.com/o/r/releases/tag/v1.0').branch).toBe('v1.0');
    expect(parseRepoUrl('https://github.com/o/r/releases').branch).toBeUndefined();
  });
});

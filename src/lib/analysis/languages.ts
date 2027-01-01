const BY_EXT: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust', c: 'C', h: 'C/C++ header', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  cs: 'C#', rb: 'Ruby', php: 'PHP', swift: 'Swift', scala: 'Scala', vue: 'Vue', svelte: 'Svelte', astro: 'Astro', sql: 'SQL', prisma: 'Prisma',
  html: 'HTML', css: 'CSS', scss: 'SCSS', sh: 'Shell', md: 'Markdown', mdx: 'Markdown', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML',
};
const NOT_PROGRAMMING = new Set(['Markdown', 'JSON', 'YAML', 'TOML', 'XML', 'Text']);

export const languageOf = (path: string) => BY_EXT[path.split('.').pop()!.toLowerCase()] ?? 'Text';
export const isProgramming = (l: string) => !NOT_PROGRAMMING.has(l);
/** Languages for which imports and symbols are parsed. */
export const PARSED = new Set(['TypeScript', 'JavaScript', 'Python', 'Java', 'Go', 'Rust', 'C++', 'C', 'C/C++ header', 'C#', 'PHP', 'Ruby', 'Vue', 'Svelte', 'Astro']);

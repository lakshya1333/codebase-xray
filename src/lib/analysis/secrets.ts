/** Redacts likely secrets before anything is stored, displayed, logged or sent to a model. */
const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{50,}\b/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/g,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/g,
];
// `password = "..."`-style literals and credentials embedded in connection URLs.
const ASSIGN = /((?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password|passwd|private[_-]?key)["']?\s*[:=]\s*["'])([^"'\s]{8,})(["'])/gi;
const URL_CRED = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:)([^\s@/'"$<{]{3,})(@)/gi;
const PLACEHOLDER = /^(\$|<|\{|process\.|os\.|env\.|your|change|example|xxx|\*)/i;

export function redact(text: string): { text: string; count: number } {
  let count = 0;
  for (const re of PATTERNS) {
    text = text.replace(re, (m) => { count++; return '[REDACTED]' + '\n'.repeat((m.match(/\n/g) ?? []).length); });
  }
  const keep = (m: string, a: string, v: string, z: string) => {
    if (PLACEHOLDER.test(v)) return m;
    count++;
    return `${a}[REDACTED]${z}`;
  };
  text = text.replace(ASSIGN, keep).replace(URL_CRED, keep);
  return { text, count };
}

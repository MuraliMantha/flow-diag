/** "path[:line[-end]]", as written in the map. */
export function parseRef(ref: string): { file: string; line?: number; end?: number } {
  const m = ref.trim().match(/^(.+?)(?::(\d+)(?:-(\d+))?)?$/);
  if (!m) return { file: ref.trim() };
  return { file: m[1]!, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { end: Number(m[3]) } : {}) };
}

/** Code names in prose: CamelCase, snake_case, `Service.grant` and `provision()`. */
export function symbolsIn(text: string): string[] {
  const out = new Set<string>();
  // One plain word counts when it is written as code: called, or a member of a class.
  const plain = new Set([...text.matchAll(/\b([A-Za-z_]\w{2,})\(/g), ...text.matchAll(/\b[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*\.([a-z_]\w{2,})\b/g)].map((m) => m[1]!));
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g)) {
    for (const part of m[0].split(".")) {
      const isCode = /_/.test(part) || /[a-z][A-Z]/.test(part) || /^[A-Z][a-z0-9]+[A-Z]/.test(part);
      if ((isCode && part.length >= 4) || plain.has(part)) out.add(part);
    }
  }
  return [...out];
}

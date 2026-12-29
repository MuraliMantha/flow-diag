/** "path[:line[-end]]", as written in the map. */
export function parseRef(ref: string): { file: string; line?: number; end?: number } {
  const m = ref.trim().match(/^(.+?)(?::(\d+)(?:-(\d+))?)?$/);
  if (!m) return { file: ref.trim() };
  return { file: m[1]!, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { end: Number(m[3]) } : {}) };
}

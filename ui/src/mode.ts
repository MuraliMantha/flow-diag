/** Simple: everyday words, no code. Technical: everything. Remembered per browser. */
export type Mode = "simple" | "technical";
const KEY = "flow-diag:mode";

export function storedMode(): Mode {
  try {
    return localStorage.getItem(KEY) === "technical" ? "technical" : "simple";
  } catch {
    return "simple";
  }
}
export function storeMode(mode: Mode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* storage off: it lasts for this page */
  }
}

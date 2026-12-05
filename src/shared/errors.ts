/**
 * Make validation errors easier to act on: `containers[3].kind: …` becomes
 * `containers[3].kind (container 'billing-api'): …`, so a person or an agent
 * can find the item without counting array entries. Pure; shared by the
 * server, the CLI, the MCP tools and the viewer.
 */

const SECTIONS: Record<string, string> = {
  actors: "actor",
  containers: "container",
  domains: "domain",
  modules: "module",
  edges: "edge",
  traces: "trace",
  processes: "process",
  inventory: "entry",
};

const PATH = /^(actors|containers|domains|modules|edges|traces|processes|inventory)\[(\d+)\]([^\s:]*):\s?/;

function itemName(section: string, item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  if (section === "inventory") return typeof o.kind === "string" && typeof o.name === "string" ? `${o.kind} ${o.name}` : null;
  if (section === "edges") return typeof o.from === "string" && typeof o.to === "string" ? `${o.from} → ${o.to}` : null;
  return typeof o.id === "string" && o.id ? o.id : null;
}

export function nameErrors(json: unknown, errors: string[]): string[] {
  if (!json || typeof json !== "object") return errors;
  const root = json as Record<string, unknown>;
  return errors.map((e) => {
    const m = e.match(PATH);
    if (!m) return e;
    const list = root[m[1]!];
    const name = Array.isArray(list) ? itemName(m[1]!, list[Number(m[2])]) : null;
    if (!name) return e;
    return `${m[1]}[${m[2]}]${m[3]} (${SECTIONS[m[1]!]} '${name}'): ${e.slice(m[0].length)}`;
  });
}

export interface ErrorGroup {
  /** "containers[0]", or "map" for errors that are not about one item. */
  key: string;
  /** "Container 'api'", "Container 1", or "The whole map". */
  title: string;
  items: Array<{ path: string; message: string }>;
}

/** Group errors by the item they are about, in first-seen order. */
export function groupErrors(errors: string[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const e of errors) {
    const m = e.match(/^([a-z]+)\[(\d+)\]/i);
    const named = e.match(/^\S+ \((\w+) '([^']*)'\):/);
    const colon = e.search(/:\s/);
    const path = colon > 0 ? e.slice(0, colon).replace(/ \(\w+ '[^']*'\)$/, "") : "";
    const message = colon > 0 ? e.slice(colon + 1).trim() : e;
    const key = m ? `${m[1]}[${m[2]}]` : "map";
    let g = groups.get(key);
    if (!g) {
      const kind = m ? SECTIONS[m[1]!] ?? m[1]! : "";
      const cap = kind.charAt(0).toUpperCase() + kind.slice(1);
      const title = !m ? "The whole map" : named ? `${cap} '${named[2]}'` : `${cap} ${Number(m[2]) + 1}`;
      g = { key, title, items: [] };
      groups.set(key, g);
    }
    g.items.push({ path, message });
  }
  return [...groups.values()];
}

/** The text the viewer's "Copy for agent" button puts on the clipboard. */
export function agentFixPrompt(file: string, errors: string[]): string {
  return [
    `The flow-diag map at ${file} fails validation (${errors.length} error${errors.length === 1 ? "" : "s"}).`,
    "Fix exactly these problems, keep every existing id stable, and do not invent anything that is not in the code.",
    "Save with the flow-diag MCP tools (save_architecture, save_inventory, save_trace, save_process) or by editing the file directly.",
    "",
    ...errors.map((e) => `- ${e}`),
    "",
    `Then confirm with: npx flow-diag validate "${file}"`,
  ].join("\n");
}

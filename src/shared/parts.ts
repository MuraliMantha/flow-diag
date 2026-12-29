/** "How it is built" as a handful of boxes with the reasons they talk to each other. Pure. */
import { architectureGraph } from "./arch.js";
import type { EdgeKind } from "./model.js";
import type { FlowMap } from "./schema.js";

/** What goes along a line. */
const GOES: Record<EdgeKind, string> = {
  http: "requests and answers",
  ws: "live news",
  queue: "work to do in the background",
  event: "news of what happened",
  webhook: "news from outside",
  db: "information to save or read",
  cache: "saved copies",
  storage: "files",
  call: "work to do now",
  email: "emails",
  sms: "text messages",
  push: "notifications",
  return: "answers",
};

/** Most boxes in the first picture. */
export const MAX_BOXES = 8;

export interface PartBox {
  id: string;
  /** Which kind of part: people, apps, main, jobs, data or outside. */
  group: string;
  name: string;
  text: string;
  /** Row, top to bottom. */
  row: number;
  icon: { type: string; kind: string };
  /** What is inside, when the box stands for several parts. */
  inside: Array<{ name: string; text: string }>;
}
export interface PartLine {
  from: string;
  to: string;
  /** "emails", "files", ... */
  says: string[];
}

const GROUPS: Array<{ id: string; name: string; text: string; row: number; kinds: string[]; keep: number }> = [
  { id: "people", name: "People", text: "Everyone who uses the app.", row: 0, kinds: ["person"], keep: 1 },
  { id: "apps", name: "Websites and apps", text: "What people see and click.", row: 1, kinds: ["frontend"], keep: 2 },
  { id: "main", name: "Main server", text: "Does the work behind the screens and checks every request.", row: 2, kinds: ["service", "realtime"], keep: 1 },
  { id: "jobs", name: "Background jobs", text: "Work that is done without anyone waiting for it, or at set times.", row: 2, kinds: ["worker", "scheduler", "system"], keep: 1 },
  { id: "data", name: "Where information is kept", text: "The app's memory: information, files and lists of work to do.", row: 3, kinds: ["database", "cache", "queue", "storage"], keep: 1 },
  { id: "outside", name: "Outside services", text: "Services from other companies that the app uses.", row: 3, kinds: ["external"], keep: 2 },
];

/** `map` is the simplified map, so every name is already plain. */
export function partsPicture(map: FlowMap, all: boolean): { boxes: PartBox[]; lines: PartLine[] } {
  const graph = architectureGraph(map, 1);
  const text = new Map<string, string>([...map.actors.map((a) => [`a:${a.id}`, a.summary] as const), ...map.containers.map((c) => [`c:${c.id}`, c.summary] as const)]);
  const nodes = graph.nodes.filter((n) => !n.group);
  const boxOf = new Map<string, string>();
  const boxes: PartBox[] = [];
  // How much of the app goes through a part: the busiest outside services are shown by name.
  const use = new Map<string, number>();
  for (const e of graph.edges) for (const id of [e.from, e.to]) use.set(id, (use.get(id) ?? 0) + e.traces.length);
  for (const g of GROUPS) {
    let mine = nodes.filter((n) => g.kinds.includes(n.external || n.kind === "external" ? "external" : n.kind));
    if (!mine.length) continue;
    const room = MAX_BOXES - boxes.length;
    if (g.id === "outside" && !all && mine.length > room && room > 1) {
      const top = [...mine].sort((a, b) => (use.get(b.id) ?? 0) - (use.get(a.id) ?? 0) || a.name.localeCompare(b.name)).slice(0, room - 1);
      for (const n of top) {
        boxOf.set(n.id, n.id);
        boxes.push({ id: n.id, group: g.id, name: n.name, text: text.get(n.id) ?? "", row: g.row, icon: { type: n.type, kind: n.kind }, inside: [] });
      }
      mine = mine.filter((n) => !top.includes(n));
      for (const n of mine) boxOf.set(n.id, g.id);
      boxes.push({ id: g.id, group: g.id, name: "Other outside services", text: g.text, row: g.row, icon: { type: mine[0]!.type, kind: mine[0]!.kind }, inside: mine.map((n) => ({ name: n.name, text: text.get(n.id) ?? "" })) });
      continue;
    }
    if (all || mine.length <= (g.id === "outside" ? room : g.keep)) {
      for (const n of mine) {
        boxOf.set(n.id, n.id);
        boxes.push({ id: n.id, group: g.id, name: n.name, text: text.get(n.id) ?? "", row: g.row, icon: { type: n.type, kind: n.kind }, inside: [] });
      }
    } else {
      for (const n of mine) boxOf.set(n.id, g.id);
      boxes.push({ id: g.id, group: g.id, name: g.name, text: g.text, row: g.row, icon: { type: mine[0]!.type, kind: mine[0]!.kind }, inside: [...new Map(mine.map((n) => [n.name, { name: n.name, text: text.get(n.id) ?? "" }])).values()] });
    }
  }
  const lines = new Map<string, PartLine>();
  for (const e of graph.edges) {
    const from = boxOf.get(e.from);
    const to = boxOf.get(e.to);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    const l = lines.get(key) ?? { from, to, says: [] };
    const say = GOES[e.kind];
    if (!l.says.includes(say)) l.says.push(say);
    lines.set(key, l);
  }
  return { boxes, lines: [...lines.values()] };
}

/** The route most of the app takes: person, app, server, data. Drawn before anything is clicked. */
export function mainRoute(boxes: PartBox[], lines: PartLine[]): PartLine[] {
  const out: PartLine[] = [];
  let at = boxes.filter((b) => b.group === "people");
  for (const next of ["apps", "main", "data"]) {
    const to = boxes.filter((b) => b.group === next);
    const line = lines.find((l) => at.some((b) => b.id === l.from) && to.some((b) => b.id === l.to));
    if (!line) continue;
    out.push(line);
    at = to.filter((b) => b.id === line.to);
  }
  return out;
}

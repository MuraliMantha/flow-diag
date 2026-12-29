/**
 * The plain-language layer: what a reader who does not code sees. Text written
 * for it lives in the map (`plain`, `plainName`, `detail`, `why`). Where it is
 * missing, a simple phrase is built from what the thing is, so no code name or
 * technology word is ever shown in the Simple view. Pure, no dependencies.
 */
import type { Actor, Container, FlowMap, InventoryEntry, TraceStep } from "./schema.js";
import type { ContainerKind, EdgeKind } from "./model.js";

// --- is this plain? ----------------------------------------------------------------

const CODE: Array<[RegExp, string]> = [
  [/`[^`]*`/, "code in backquotes"],
  [/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\//, "a web address"],
  [/(?:^|\s)\/[\w[\]{}:-]+(?:\/[\w[\]{}:.-]*)+/, "a web address"],
  [/\b[A-Za-z_]\w*\.[A-Za-z_]\w*\s*\(/, "a method call"],
  [/\b[A-Za-z_]\w*\(\)/, "a function call"],
  [/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\.[a-z_]\w*/, "a function name"],
  [/\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/, "a code name"],
  [/\b[a-z]+:[a-z]\w*/, "a code name"],
  [/\b[a-z]+(?:[A-Z][a-z0-9]+)+\b(?<!\b(?:iPhone|iPad|iOS|iCloud|eBay|macOS|eBook|eLearning|eSign|eSignature|iTunes|iMessage))/, "a code name"],
  [/\b[\w-]+\/[\w./-]+\.(?:py|ts|tsx|js|jsx|rb|go|java|kt|php|cs)\b/, "a file path"],
];

/** Code in a text for readers who do not code, or null. */
export function codeInPlain(text: string): string | null {
  for (const [re, what] of CODE) {
    const m = text.match(re);
    if (m) return `${what} ('${m[0].trim()}')`;
  }
  return null;
}

/** Technical words and what to say instead. */
const WORDS: Array<[RegExp, string]> = [
  [/\bendpoints?\b/i, "server action"],
  [/\bpayloads?\b/i, "information"],
  [/\bwebhooks?\b/i, "message from an outside service"],
  [/\b(?:en)?queued?s?\b/i, "waiting list, or 'done in the background'"],
  [/\bcach(?:e[ds]?|ing)\b/i, "saved copy"],
  [/\b(?:JWT|token)s?\b/i, "sign-in pass, or secret link"],
  [/\bsync(?:s|ed|hron\w*)?\b/i, "copy, or keep the same"],
  [/\bcapabilit(?:y|ies)\b/i, "permission"],
  [/\bscoped?\b/i, "limit"],
  [/\bidempoten\w*/i, "safe to repeat"],
  [/\bbackend\b/i, "main server"],
  [/\bfrontend\b/i, "website or app"],
  [/\bAPIs?\b/, "main server"],
  [/\bJSON\b/, "information"],
  [/\bHTTPS?\b|\bREST\b/, "request"],
  [/\bSQL\b|\bORM\b/, "database"],
  [/\b(?:web)?sockets?\b/i, "live updates"],
  [/\bcron\b/i, "timer"],
  [/\bcallbacks?\b/i, "answer"],
  [/\bserial[iy][sz]\w*/i, "prepare"],
  [/\bmiddleware\b/i, "check"],
  [/\bUUIDs?\b/, "number"],
  [/\bidempotency\b/i, "safe to repeat"],
  [/\bDjango\b|\bDRF\b|\bASGI\b|\bWSGI\b|\bFlask\b|\bFastAPI\b|\bRails\b|\bLaravel\b|\bExpress\.?js\b|\bNest\.?JS\b|\bSpring Boot\b/i, "main server"],
  [/\bCelery\b|\bSidekiq\b|\bBullMQ\b|\bRQ\b/, "background jobs"],
  [/\bRedis\b|\bMemcached\b/i, "fast storage"],
  [/\bPostgres(?:QL)?\b|\bMySQL\b|\bMongoDB\b|\bSQLite\b|\bDynamoDB\b/i, "database"],
  [/\bNext\.?js\b|\bReact\b|\bVue\b|\bAngular\b|\bSvelte\b/, "website"],
  [/\bRabbitMQ\b|\bKafka\b|\bSQS\b/, "waiting list for jobs"],
  [/\bKubernetes\b|\bDocker\b|\bECS\b/, "server"],
];

export interface Jargon {
  word: string;
  use: string;
}

export function jargonIn(text: string): Jargon[] {
  return WORDS.flatMap(([re, use]) => {
    const m = text.match(re);
    return m ? [{ word: m[0], use }] : [];
  });
}

export const isPlain = (text: string): boolean => !codeInPlain(text) && jargonIn(text).length === 0;

// --- plain phrases for what has no plain text yet -----------------------------------

const PART: Record<ContainerKind, { name: string; text: string }> = {
  frontend: { name: "Website", text: "What people see and click." },
  service: { name: "Main server", text: "Does the work behind the screens and checks every request." },
  worker: { name: "Background jobs", text: "Does slower work in the background, so people do not wait." },
  scheduler: { name: "Timer", text: "Starts jobs at set times." },
  realtime: { name: "Live updates", text: "Sends news to open screens at once." },
  database: { name: "Database", text: "Where the app keeps its information." },
  cache: { name: "Quick memory", text: "Keeps often used information close, so pages open faster." },
  queue: { name: "Job list", text: "Holds background work until it is done." },
  storage: { name: "File storage", text: "Where files, pictures and videos are kept." },
  external: { name: "Outside service", text: "A service from another company that the app uses." },
};

/** "Celery worker (email)" → "email". */
function qualifier(name: string): string {
  const inside = name.match(/\(([^)]{2,24})\)/)?.[1] ?? name.match(/\bworker[\s:-]+([\w -]{2,24})$/i)?.[1] ?? name.match(/^([\w -]{2,24}?)[\s-]+worker$/i)?.[1] ?? "";
  return inside && isPlain(inside) && !/^(?:io|cpu|default|main|web)$/i.test(inside.trim()) ? inside.trim().toLowerCase() : "";
}

/** Several parts of one kind get different names. */
function plainNames(containers: Container[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set(containers.flatMap((c) => (c.plainName ? [c.plainName.toLowerCase()] : [])));
  for (const c of containers) {
    if (c.plainName) {
      out.set(c.id, c.plainName);
      continue;
    }
    const outside = c.kind === "external" || c.external;
    const own = c.name.replace(/\s*\([^)]*\)/g, "").trim();
    const q = c.kind === "worker" ? qualifier(c.name) : "";
    const base = isPlain(own) && (outside || c.kind === "frontend" || c.kind === "service") ? own : outside && codeInPlain(own) === null ? own : `${PART[c.kind].name}${q ? `: ${q}` : ""}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    out.set(c.id, name);
  }
  return out;
}

const actorName = (a: Actor): string => {
  if (a.plainName) return a.plainName;
  if (isPlain(a.name)) return a.name;
  if (a.kind === "system") return "Timer";
  return a.kind === "external" ? "Outside service" : "Person";
};
const ACTOR_TEXT: Record<Actor["kind"], string> = { person: "", system: "Starts things by itself, at set times.", external: "An outside service that sends news to the app." };

const ASKS: Record<EdgeKind, (to: string) => string> = {
  http: (to) => `asks ${to}`,
  ws: (to) => `sends live news to ${to}`,
  queue: (to) => `leaves work for ${to}, to be done in the background`,
  event: (to) => `tells ${to} what happened`,
  webhook: (to) => `sends news to ${to}`,
  db: (to) => `saves or reads information in ${to}`,
  cache: (to) => `uses the saved copy in ${to}`,
  storage: (to) => `saves or opens files in ${to}`,
  call: (to) => `uses ${to}`,
  email: (to) => `sends an email through ${to}`,
  sms: (to) => `sends a text message through ${to}`,
  push: (to) => `sends a notification through ${to}`,
  return: (to) => `answers ${to}`,
};
const lower = (s: string) => (/^(?:Main server|Background jobs|Database|Quick memory|Job list|File storage|Timer|Live updates|Website|Outside service|Person)\b/.test(s) ? `the ${s[0]!.toLowerCase()}${s.slice(1)}` : s);
const upper = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Name of any box a step can point at, in plain words. */
export function boxNames(map: FlowMap): Map<string, string> {
  const parts = plainNames(map.containers);
  const out = new Map(map.actors.map((a) => [a.id, actorName(a)]));
  for (const [id, n] of parts) out.set(id, n);
  for (const m of map.modules) out.set(m.id, parts.get(m.container) ?? "the app");
  return out;
}

export function plainStep(s: TraceStep, names: Map<string, string>): string {
  if (s.plain) return s.plain;
  const from = lower(names.get(s.from) ?? "the app");
  const to = lower(names.get(s.to) ?? "the app");
  return upper(from === to ? `${from} does its part of the work.` : `${from} ${ASKS[s.kind](to)}.`);
}

const ENTRY: Record<InventoryEntry["kind"], string> = {
  page: "A page people open",
  endpoint: "Something the server does when asked",
  task: "Work done in the background",
  schedule: "Work that starts at a set time",
  webhook: "News from an outside service",
  consumer: "Live updates",
  command: "Upkeep that staff start by hand",
  signal: "Something that happens by itself after a change",
  other: "Another way something can start",
};
export const plainEntry = (e: InventoryEntry): string => e.plain ?? ENTRY[e.kind];

/** The first sentences that are plain, or nothing. */
function plainPart(text: string | undefined): string {
  if (!text) return "";
  const said: string[] = [];
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    if (!isPlain(s)) break;
    said.push(s);
  }
  return said.join(" ");
}

/** The sentences without code in them. */
const clean = (text: string): string => (codeInPlain(text) ? text.split(/(?<=[.!?])\s+/).filter((s) => !codeInPlain(s)).join(" ") : text);
const STARTS: Record<string, string> = { schedule: "At a set time.", webhook: "News arrives from an outside service.", event: "Something changes in the app.", command: "Staff start it by hand.", "user-action": "Someone starts it." };

/** What the project is, in plain words; empty when the map does not say it plainly. */
export const plainProject = (map: FlowMap): string => map.project.plain ?? plainPart(map.project.description);

/** The same map, told in plain words. Everything drawn in the Simple view comes from this. */
export function simplify(map: FlowMap): FlowMap {
  const names = plainNames(map.containers);
  const boxes = boxNames(map);
  const people = map.actors.filter((a) => a.kind === "person").map(actorName);
  const about = plainProject(map) || (people.length ? `Used by: ${people.join(", ")}.` : "");
  const { description: _d, ...project } = map.project;
  return {
    ...map,
    project: { ...project, ...(about ? { description: about } : {}) },
    actors: map.actors.map((a) => ({ ...a, name: actorName(a), summary: a.plain ?? (plainPart(a.summary) || ACTOR_TEXT[a.kind] || a.name) })),
    containers: map.containers.map(({ tech: _t, runtime: _r, paths: _p, ...c }) => ({ ...c, name: names.get(c.id)!, summary: c.plain ?? ((c.kind === "frontend" && plainPart(c.summary)) || PART[c.kind].text) })),
    domains: map.domains.map((d) => ({ ...d, summary: d.plain ?? plainPart(d.summary) })),
    processes: map.processes.map((p) => ({
      ...p,
      outcome: clean(p.outcome) || "It is done.",
      trigger: { ...p.trigger, description: clean(p.trigger.description) || STARTS[p.trigger.kind] || "Someone starts it." },
      ...(p.summary ? { summary: clean(p.summary) } : {}),
      ...(p.rules ? { rules: p.rules.filter((r) => !codeInPlain(r)) } : {}),
    })),
    traces: map.traces.map((t) => ({ ...t, steps: t.steps.map((s) => ({ ...s, label: plainStep(s, boxes) })) })),
  };
}

// --- how much is written, and what is left -------------------------------------------

export interface PlainCoverage {
  steps: { done: number; total: number };
  boxes: { done: number; total: number };
  parts: { done: number; total: number };
  entries: { done: number; total: number };
  project: boolean;
  /** 0 to 100, over journey boxes, code steps and parts. */
  percent: number;
}

const needsName = (a: Actor) => a.kind !== "person";

export function plainCoverage(map: FlowMap): PlainCoverage {
  const steps = map.traces.flatMap((t) => t.steps);
  const boxes = map.processes.flatMap((p) => p.nodes);
  const parts = [...map.containers, ...map.actors.filter(needsName)];
  const count = (list: Array<unknown>, done: number) => ({ done, total: list.length });
  const c = {
    steps: count(steps, steps.filter((s) => s.plain).length),
    boxes: count(boxes, boxes.filter((n) => n.detail).length),
    parts: count(parts, parts.filter((p) => p.plainName && p.plain).length),
    entries: count(map.inventory, map.inventory.filter((e) => e.plain).length),
    project: !!map.project.plain,
  };
  const all = c.steps.total + c.boxes.total + c.parts.total;
  return { ...c, percent: all ? Math.floor(((c.steps.done + c.boxes.done + c.parts.done) / all) * 100) : 0 };
}

/** What still has no plain text, with the words needed to write it. One business area at a time. */
export function plainTodo(map: FlowMap, area?: string, limit = 60): { left: number; areas: Array<{ area: string; left: number }>; work: Record<string, unknown> } {
  const names = boxNames(map);
  const parts = [
    ...map.containers.filter((c) => !c.plainName || !c.plain).map((c) => ({ id: c.id, name: c.name, kind: c.kind, summary: c.summary })),
    ...map.actors.filter((a) => needsName(a) && (!a.plainName || !a.plain)).map((a) => ({ id: a.id, name: a.name, kind: a.kind, summary: a.summary })),
  ];
  const areas = new Map<string, { nodes: unknown[]; steps: unknown[]; entries: unknown[]; domains: unknown[] }>();
  const at = (id: string) => {
    let a = areas.get(id);
    if (!a) areas.set(id, (a = { nodes: [], steps: [], entries: [], domains: [] }));
    return a;
  };
  for (const d of map.domains) if (!d.plain) at(d.id).domains.push({ id: d.id, name: d.name, summary: d.summary });
  const traces = new Map(map.traces.map((t) => [t.id, t]));
  // Decided once for the whole project: per area, everything looks important.
  const who = new Map(map.actors.map((a) => [a.id, a.name]));
  const importance = map.processes.filter((p) => !p.importance).map((p) => ({ process: p.id, who: who.get(p.actor) ?? p.actor, name: p.name, area: p.area }));
  for (const p of map.processes) {
    for (const n of p.nodes)
      if (!n.detail)
        at(p.area).nodes.push({
          process: p.id,
          node: n.id,
          type: n.type,
          label: n.label,
          code: (n.implementedBy ?? []).flatMap((i) => (i.steps ?? []).map((k) => traces.get(i.trace)?.steps[k - 1]?.action)).filter(Boolean).slice(0, 3),
          ...(p.rules?.length ? { rules_of_journey: p.rules.slice(0, 6) } : {}),
        });
  }
  for (const t of map.traces) t.steps.forEach((s, i) => !s.plain && at(t.area).steps.push({ trace: t.id, step: i + 1, from: names.get(s.from), to: names.get(s.to), label: s.label, action: s.action, ...(s.returns ? { returns: s.returns } : {}) }));
  for (const e of map.inventory) if (!e.plain && !e.ignored) at(e.area ?? "Other").entries.push({ kind: e.kind, name: e.name });
  const size = (a: { nodes: unknown[]; steps: unknown[]; entries: unknown[]; domains: unknown[] }) => a.nodes.length + a.steps.length + a.entries.length + a.domains.length;
  const list = [...areas].map(([id, a]) => ({ area: id, left: size(a) })).filter((a) => a.left).sort((a, b) => a.area.localeCompare(b.area));
  const left = list.reduce((n, a) => n + a.left, 0) + parts.length + importance.length + (map.project.plain ? 0 : 1);
  const work: Record<string, unknown> = {};
  if (!area && (!map.project.plain || parts.length || importance.length)) {
    if (!map.project.plain) work.project = map.project;
    if (parts.length) work.parts = parts;
    if (importance.length) {
      work.importance = importance;
      const chosen = map.processes.filter((p) => p.importance === 1).map((p) => ({ process: p.id, who: who.get(p.actor) ?? p.actor }));
      if (chosen.length) work.already_most_important = chosen;
    }
    return { left, areas: list, work };
  }
  const chosen = area ?? list[0]?.area;
  const a = chosen ? areas.get(chosen) : undefined;
  if (a) {
    let room = limit;
    work.area = chosen;
    for (const k of ["domains", "nodes", "steps", "entries"] as const) {
      const part = a[k].slice(0, room);
      room -= part.length;
      if (part.length) work[k] = part;
    }
  }
  return { left, areas: list, work };
}

/** Words that make plain text hard to read, and sentences that are too long. Advice, not errors. */
export function plainAdvice(where: string, text: string, kind: "name" | "text"): string[] {
  const out = jargonIn(text).map((j) => `${where}: '${j.word}' is a technical word; say '${j.use}'`);
  const max = kind === "name" ? 5 : 20;
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    const n = s.split(/\s+/).filter(Boolean).length;
    if (n > max) out.push(`${where}: ${n} words; keep ${kind === "name" ? "names to 5" : "sentences to 20"}`);
  }
  return out;
}

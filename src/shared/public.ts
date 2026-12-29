/**
 * The map for people outside the team. Built field by field from the plain
 * version: what is not named here is not in it, so a field added to the map
 * later stays private until somebody decides otherwise. Pure.
 */
import { SYSTEM_LANE } from "./model.js";
import { codeInPlain, simplify } from "./plain.js";
import type { FlowMap } from "./schema.js";

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";

/** New ids: the old ones are often made from code names or addresses. */
function renamer(prefix: string, ids: string[]): Map<string, string> {
  return new Map(ids.map((id, i) => [id, `${prefix}${i + 1}`]));
}

export function publicMap(full: FlowMap): FlowMap {
  const map = simplify(full);
  const actors = renamer("person-", map.actors.map((a) => a.id));
  const parts = renamer("part-", map.containers.map((c) => c.id));
  const areas = renamer("area-", map.domains.map((d) => d.id));
  const runsIn = new Map(map.modules.map((m) => [m.id, m.container]));
  const box = (id: string) => actors.get(id) ?? parts.get(runsIn.get(id) ?? id);
  const lane = (id: string) => (id === SYSTEM_LANE ? id : (actors.get(id) ?? SYSTEM_LANE));
  const area = (id: string) => areas.get(id) ?? (codeInPlain(id) ? "Other" : id);

  // Links go by the journey's name, so they stay the same when the page is made again.
  const taken = new Set<string>();
  const journeys = new Map(
    map.processes.map((p) => {
      let id = slug(p.name);
      for (let n = 2; taken.has(id); n++) id = `${slug(p.name)}-${n}`;
      taken.add(id);
      return [p.id, id];
    }),
  );
  const traces = renamer("path-", map.traces.map((t) => t.id));

  return {
    schemaVersion: map.schemaVersion,
    project: {
      name: map.project.name,
      ...(map.project.description ? { description: map.project.description } : {}),
      ...(map.project.glossary ? { glossary: map.project.glossary.map(({ word, meaning }) => ({ word, meaning })) } : {}),
    },
    actors: map.actors.map((a) => ({ id: actors.get(a.id)!, name: a.name, kind: a.kind, summary: a.summary })),
    containers: map.containers.map((c) => ({ id: parts.get(c.id)!, name: c.name, kind: c.kind, summary: c.summary, ...(c.external ? { external: true } : {}) })),
    domains: map.domains.map((d) => ({ id: areas.get(d.id)!, name: d.name, summary: d.summary, containers: d.containers.flatMap((c) => parts.get(c) ?? []) })),
    modules: [],
    edges: map.edges.flatMap((e) => {
      const [from, to] = [box(e.from), box(e.to)];
      return from && to && from !== to ? [{ from, to, kind: e.kind }] : [];
    }),
    processes: map.processes.map((p) => {
      const nodes = renamer("step-", p.nodes.map((n) => n.id));
      return {
        id: journeys.get(p.id)!,
        name: p.name,
        area: area(p.area),
        actor: lane(p.actor),
        trigger: { kind: p.trigger.kind, description: p.trigger.description },
        outcome: p.outcome,
        ...(p.summary ? { summary: p.summary } : {}),
        ...(p.rules?.length ? { rules: p.rules } : {}),
        ...(p.importance ? { importance: p.importance } : {}),
        nodes: p.nodes.map((n) => ({
          id: nodes.get(n.id)!,
          type: n.type,
          label: n.label,
          ...(n.actor ? { actor: lane(n.actor) } : {}),
          ...(n.next ? { next: n.next.map((x) => (typeof x === "string" ? nodes.get(x)! : { when: x.when, to: nodes.get(x.to)! })) as typeof n.next } : {}),
          ...(n.implementedBy ? { implementedBy: n.implementedBy.flatMap((i) => (traces.has(i.trace) ? [{ trace: traces.get(i.trace)!, ...(i.steps ? { steps: i.steps } : {}) }] : [])) } : {}),
          ...(n.sla ? { sla: n.sla } : {}),
          ...(n.detail ? { detail: n.detail } : {}),
          ...(n.why ? { why: n.why } : {}),
        })),
      };
    }),
    traces: map.traces.map((t, i) => ({
      id: traces.get(t.id)!,
      name: `Path ${i + 1}`,
      area: area(t.area),
      covers: [],
      steps: t.steps.map((s) => ({ from: box(s.from) ?? SYSTEM_LANE, to: box(s.to) ?? SYSTEM_LANE, kind: s.kind, async: s.async, label: s.label, action: s.label, confidence: "likely" as const })),
    })),
    inventory: [],
  };
}

export interface Finding {
  where: string;
  what: string;
  /** What was found; a key is never shown whole. */
  shown: string;
  /** A password or key: such a page is never written. */
  secret?: boolean;
}

const SECRET: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, "an Amazon key"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_[A-Za-z0-9]{30,})/, "an access key"],
  [/\b(?:sk|rk|pk)[-_](?:live|test|proj|ant)[-_][\w-]{8,}|\bsk-[A-Za-z0-9]{20,}|\bwhsec_\w{8,}/, "an access key"],
  [/\bxox[abeoprs]-[\w-]{10,}/, "a Slack key"],
  [/\bAIza[\w-]{30,}/, "a Google key"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/, "a sign-in pass"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:[^\s/@]+@\S+/i, "an address with a password"],
  [/\b(?:password|passwd|secret|api[ _-]?key|token)\s*(?:=|:|is)\s*['"]?(?=\S*\d)[^\s'"]{8,}/i, "a password or key"],
];
const PRIVATE: Array<[RegExp, string]> = [
  [/\b(?:10(?:\.\d{1,3}){3}|127(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/, "an internal address"],
  [/\blocalhost\b(?::\d+)?/i, "an internal address"],
  [/\b(?:[a-z0-9-]+\.)+(?:internal|local|corp|lan|intranet)\b/i, "an internal address"],
  [/\bhttps?:\/\/\S+/i, "a web address"],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/, "an email address"],
  [/(?<![\w.])\+\d[\d ()-]{7,}\d\b/, "a phone number"],
  [/\b(?:\d[ -]?){13,18}\d\b/, "a long number, such as a card number"],
];

/** "Share safely": every text on the page, looked at for what should not leave the team. */
export function shareFindings(map: FlowMap): Finding[] {
  const out: Finding[] = [];
  const look = (where: string, ...texts: Array<string | undefined>) => {
    for (const t of texts) {
      if (!t) continue;
      const secret = SECRET.find(([re]) => re.test(t));
      if (secret) {
        const found = t.match(secret[0])![0];
        out.push({ where, what: secret[1], shown: `${found.slice(0, 4)}...`, secret: true });
        continue;
      }
      const hit = PRIVATE.find(([re]) => re.test(t));
      const code = hit ? null : codeInPlain(t);
      if (hit) out.push({ where, what: hit[1], shown: t.match(hit[0])![0] });
      else if (code) out.push({ where, what: "code in the text", shown: code.replace(/^.*?\('|'\)$/g, "") });
    }
  };
  look("The project", map.project.name, map.project.description);
  for (const g of map.project.glossary ?? []) look(`The word '${g.word.slice(0, 40)}'`, g.word, g.meaning);
  for (const a of map.actors) look("A person or caller", a.name, a.summary);
  for (const c of map.containers) look("A part of the app", c.name, c.summary);
  for (const d of map.domains) look("A business area", d.name, d.summary);
  for (const p of map.processes) {
    look("The name of a journey", p.name);
    look(`Journey '${p.id}'`, p.area, p.summary, p.outcome, p.trigger.description, ...(p.rules ?? []));
    for (const n of p.nodes) look(`Journey '${p.id}'`, n.label, n.detail, n.why, n.sla, ...(n.next ?? []).map((x) => (typeof x === "string" ? undefined : x.when)));
  }
  for (const t of map.traces) for (const s of t.steps) look("Behind the scenes", s.label);
  const seen = new Set<string>();
  return out.filter((f) => {
    const key = `${f.where}|${f.what}|${f.shown}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

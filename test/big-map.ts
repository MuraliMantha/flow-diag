import { SCHEMA_VERSION, validateMap, type FlowMap } from "../src/shared/schema.js";

/**
 * A made-up large project, about the size of a real one: 20 running parts, 14
 * business areas, 120 journeys, 200 traces and 800 entry points, with long
 * labels. Same output every time. Used by the layout tests and the browser tests.
 */
export function bigMap(): FlowMap {
  let seed = 7;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const pick = <T,>(list: readonly T[]) => list[rnd(list.length)]!;
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const actors = [
    ["Visitor", "person"], ["Member", "person"], ["Shop owner", "person"], ["Support agent", "person"], ["Finance team", "person"],
    ["Payment provider events", "external"], ["Partner system", "external"], ["Nightly schedule", "system"],
  ].map(([name, kind]) => ({ id: slug(name!), name: name!, kind: kind as "person", summary: `${name} uses the platform.` }));
  const containers = (
    [
      ["Shop website", "frontend", "Next.js App Router"], ["Admin portal", "frontend", "React single page app"], ["Main API", "service", "Django · DRF · ASGI (gunicorn + uvicorn)"],
      ["Live updates server", "realtime", "WebSockets"], ["Email worker", "worker", "Celery"], ["Media worker", "worker", "Celery"], ["Urgent worker", "worker", "Celery"], ["Report worker", "worker", "Celery"],
      ["Scheduler", "scheduler", "Celery beat"], ["Main database", "database", "Postgres 16"], ["Cache and job queue", "cache", "Redis"], ["File storage", "storage", "S3"], ["Search index", "database", "OpenSearch"],
      ["Payment provider", "external", "SaaS"], ["Email provider", "external", "SaaS"], ["Text message provider", "external", "SaaS"], ["Sign-in provider", "external", "OpenID Connect"], ["Maps and addresses", "external", "SaaS"],
      ["Help desk", "external", "SaaS"], ["Video hosting", "external", "SaaS"],
    ] as const
  ).map(([name, kind, tech]) => ({ id: slug(name), name, kind, tech, summary: `${name} of the platform.` }));
  const areas = ["Accounts & Sign-in", "Billing & Subscriptions", "Orders & Returns", "Catalogue", "Search & Discovery", "Messages", "Support", "Reports & Insights", "Marketing", "Shipping", "Content", "Loyalty", "Partners", "Platform & Health"];
  const domains = areas.map((name) => ({ id: slug(name), name, summary: `Everything about ${name.toLowerCase()}.`, containers: ["main-api"] }));
  const modules = domains.flatMap((d, i) =>
    ["core", "rules", ...(i % 3 ? [] : ["jobs"])].map((k) => ({
      id: `${d.id}-${k}`,
      name: `${d.name} ${k}`,
      summary: `The ${k} part of ${d.name}.`,
      domain: d.id,
      container: k === "jobs" ? "report-worker" : "main-api",
      tech: "Django app",
      paths: [`apps/${d.id}/${k}`],
    })),
  );

  const inventory: FlowMap["inventory"] = [];
  const traces: FlowMap["traces"] = [];
  const things = ["plan", "order", "invoice", "message", "report", "profile", "address", "coupon", "refund", "product", "review", "delivery"];
  const verbs = ["create", "change", "cancel", "approve", "export", "share", "archive", "restore"];
  for (let i = 0; i < 200; i++) {
    const d = domains[i % domains.length]!;
    const mine = modules.filter((m) => m.domain === d.id);
    const what = `${pick(verbs)} ${pick(things)}`;
    const covers = Array.from({ length: 4 }, (_, k) => ({ kind: (["endpoint", "page", "task", "endpoint"] as const)[k]!, name: `${["POST /api/v1", "/app", "task", "GET /api/v1"][k]}/${d.id}/${slug(what)}/${i}-${k}` }));
    inventory.push(...covers.map((c, k) => ({ ...c, area: d.id, module: mine[0]!.id, code: `apps/${d.id}/core/views.py:${i * 4 + k + 1}`, ...(i % 2 || k ? {} : { plain: `People ${what} here.` }) })));
    const front = pick(["shop-website", "admin-portal"]);
    const s = (from: string, to: string, kind: "http" | "call" | "db" | "queue" | "email", label: string, extra: object = {}) => ({
      from, to, kind, async: kind === "queue" || kind === "email", label, action: `The ${what} request is handled.`, code: [`apps/${d.id}/core/views.py:${i + 1}`], confidence: "verified" as const, ...extra,
    });
    traces.push({
      id: `trace-${i}`,
      name: `${what[0]!.toUpperCase()}${what.slice(1)} (${d.name})`,
      area: d.id,
      entry: covers[0]!,
      covers,
      // Half of the code paths also say each step in plain words.
      steps: [
        s(pick(actors.slice(0, 5)).id, front, "http", `Opens the page to ${what}`),
        s(front, mine[0]!.id, "http", covers[0]!.name),
        s(mine[0]!.id, mine[1]!.id, "call", `check that this ${what} is allowed for the account`),
        s(mine[1]!.id, mine[1]!.id, "call", "work out the new totals and the limits that apply", i % 4 ? {} : { condition: "the account has a paid plan and is not on hold" }),
        s(mine[0]!.id, "main-database", "db", `save the ${what}`, { returns: "the saved row with its new version number" }),
        s(mine[0]!.id, "cache-and-job-queue", "queue", "confirmation email job"),
        s("cache-and-job-queue", "email-worker", "queue", "confirmation email job"),
        s("email-worker", pick(["email-provider", "text-message-provider", "payment-provider", "help-desk"]), "email", "tells the person what happened"),
        ...(i % 5 ? [] : [s(mine[1]!.id, modules[(i * 7) % modules.length]!.id, "call", "lets the other area know")]),
      ].map((x, k) => (i % 2 ? x : { ...x, plain: k % 3 ? `The app takes care of the ${what} and goes on.` : `The server checks that this person may ${what}, then saves it and tells everyone who has to know about it.` })),
    });
  }

  const processes: FlowMap["processes"] = Array.from({ length: 120 }, (_, i) => {
    const d = domains[i % domains.length]!;
    const actor = pick(actors.slice(0, 5));
    const other = pick(actors.slice(0, 5));
    const what = `${pick(verbs)} ${pick(things)}`;
    const impl = [{ trace: `trace-${i}`, steps: [2, 3] }];
    const long = i % 3 === 0;
    return {
      id: `journey-${i}`,
      name: `${actor.name} can ${what}${long ? " and everyone involved hears about it" : ""}`,
      area: d.id,
      actor: actor.id,
      trigger: { kind: i % 7 ? ("user-action" as const) : ("schedule" as const), description: `${actor.name} chooses ${what} on the ${d.name} page.` },
      outcome: `The ${what} is done and confirmed.`,
      rules: ["Only the account owner can do this.", "Each request is handled once, even when it is sent twice.", "Money is never moved without a confirmation."],
      nodes: [
        { id: "start", type: "start" as const, label: `${actor.name} opens the ${d.name} page and chooses to ${what}`, actor: actor.id, next: ["allowed"] },
        { id: "allowed", type: "decision" as const, label: long ? "Is this person allowed to do this for this account, and is the account in good standing?" : "Allowed?", actor: "system", next: [{ when: "Yes", to: "save" }, { when: "No, or the account is on hold", to: "refused" }] },
        { id: "refused", type: "failure" as const, label: "The request is refused with a clear reason", actor: actor.id },
        { id: "save", type: "step" as const, label: `The ${what} is saved and a confirmation number is made`, actor: "system", next: ["tell"], implementedBy: impl },
        { id: "tell", type: "step" as const, label: long ? "A confirmation is sent by email and text message, and the page shows the new state right away" : "A confirmation is sent", actor: "system", next: ["reply"], implementedBy: [{ trace: `trace-${i}`, steps: [6, 7, 8] }] },
        { id: "reply", type: "decision" as const, label: "Does the other person agree?", actor: other.id, next: [{ when: "Yes", to: "done" }, { when: "Needs a change first", to: "fix" }, { when: "No answer in 14 days", to: "late" }] },
        { id: "fix", type: "step" as const, label: "The details are corrected", actor: actor.id, next: ["save"] },
        { id: "late", type: "wait" as const, label: "A reminder is sent", actor: "system", next: ["expired"], sla: "14 days" },
        { id: "expired", type: "failure" as const, label: "The request expires", actor: "system" },
        { id: "done", type: "end" as const, label: `The ${what} is complete`, actor: actor.id },
      ],
    };
  });

  const result = validateMap({
    schemaVersion: SCHEMA_VERSION,
    project: { name: "Big Example", description: "A made-up online shop with members, subscriptions and partners. Used to test large maps." },
    actors, containers, domains, modules, edges: [], processes, traces, inventory,
  });
  if (!result.ok) throw new Error(`The big example map is invalid:\n${result.errors.slice(0, 10).join("\n")}`);
  return result.map;
}

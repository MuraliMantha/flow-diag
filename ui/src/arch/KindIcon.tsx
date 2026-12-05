import type { ReactNode } from "react";

/** One small stroke icon per box kind, so colour is never the only cue. */
const PATHS: Record<string, ReactNode> = {
  // browser window
  frontend: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M7 6.5h.01M10 6.5h.01" />
    </>
  ),
  // server
  service: (
    <>
      <rect x="4" y="3" width="16" height="7" rx="1.5" />
      <rect x="4" y="14" width="16" height="7" rx="1.5" />
      <path d="M8 6.5h.01M8 17.5h.01" />
    </>
  ),
  // bolt
  realtime: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  // gear
  worker: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" />
    </>
  ),
  // clock
  scheduler: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  // cylinder
  database: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </>
  ),
  // stacked layers
  cache: <path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" />,
  // queue: three bars and an arrow
  queue: <path d="M4 6h10M4 12h10M4 18h10M17 9l3 3-3 3" />,
  // box
  storage: (
    <>
      <path d="M3 7l9-4 9 4v10l-9 4-9-4z" />
      <path d="M3 7l9 4 9-4M12 11v10" />
    </>
  ),
  // cloud
  external: <path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z" />,
  // person
  person: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  // plug (a third party calling in)
  "actor-external": <path d="M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0zM12 17v5" />,
  // grid (domain)
  domain: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <rect x="13" y="13" width="8" height="8" rx="1.5" />
    </>
  ),
  // cube (module)
  module: (
    <>
      <path d="M12 2 3 7v10l9 5 9-5V7z" />
      <path d="M3 7l9 5 9-5M12 12v10" />
    </>
  ),
  // the whole system
  system: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M8 8h8v8H8z" />
    </>
  ),
};

/** The icon key for a node: container kinds, actor kinds, domain, module, system. */
export function iconKey(type: string, kind: string): string {
  if (type === "actor") return kind === "system" ? "scheduler" : kind === "external" ? "actor-external" : "person";
  if (type === "domain" || type === "module" || type === "system") return type;
  return kind in PATHS ? kind : "service";
}

export function KindIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="kind-icon"
    >
      {PATHS[name] ?? PATHS.service}
    </svg>
  );
}

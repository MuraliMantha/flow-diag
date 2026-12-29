/** One honest answer to "can I trust this map today?". Every screen, command and tool uses this. */

export interface Health {
  state: "good" | "review" | "unknown";
  /** A few plain words. */
  text: string;
  /** What to do, or what it was compared with. */
  detail: string;
  /** Journeys that may be out of date. */
  journeys: number;
}

export function health(changes: { tracked: boolean; why?: string; since?: string; impact: { journeys: Array<{ reach: string }>; traces: Array<{ reach: string }> } }, links: { noSource: boolean }): Health {
  if (links.noSource) return { state: "unknown", text: "Not checked against the code", detail: "The code this map describes is not in this folder.", journeys: 0 };
  if (!changes.tracked) return { state: "unknown", text: "Not checked against the code", detail: changes.why ?? "There is nothing to compare with.", journeys: 0 };
  const journeys = changes.impact.journeys.filter((j) => j.reach === "lines").length;
  const loose = changes.impact.traces.filter((t) => t.reach === "lines").length;
  if (journeys) return { state: "review", text: `${journeys} journey${journeys === 1 ? "" : "s"} may be out of date`, detail: "The code behind them changed since they were last checked. Ask your agent to run /flow-diag:refresh.", journeys };
  if (loose) return { state: "review", text: "Some details may be out of date", detail: `${loose} code path${loose === 1 ? "" : "s"} changed since the last check. Ask your agent to run /flow-diag:refresh.`, journeys: 0 };
  return { state: "good", text: "Up to date", detail: "The code behind every journey is the same as when it was last checked.", journeys: 0 };
}

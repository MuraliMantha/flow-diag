import { useState } from "react";
import { api, type RepairPlan } from "../api";

const SHOWN = 50;

/** Moves outdated links to where the code is now: shows every move first, saves on a second click. */
export function RepairLinks({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [plan, setPlan] = useState<RepairPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const run = (work: () => Promise<void>) => async () => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setPlan(null);
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const look = run(async () => setPlan(await api.repairPlan(projectId)));
  const save = run(async () => {
    const done = await api.repair(projectId, plan!);
    setPlan(null);
    setNote(`Moved ${done.moves.length} link${done.moves.length === 1 ? "" : "s"}.`);
    onDone();
  });
  const n = plan?.moves.length ?? 0;
  return (
    <div className="repair">
      {plan ? (
        n ? (
          <>
            <p className="body">
              {n} link{n === 1 ? " has" : "s have"} one certain new place.{plan.review ? ` ${plan.review} need${plan.review === 1 ? "s" : ""} a look and stay${plan.review === 1 ? "s" : ""} as ${plan.review === 1 ? "it is" : "they are"}.` : ""}
            </p>
            <ul className="repair-list" tabIndex={0} aria-label="Links to move">
              {plan.moves.slice(0, SHOWN).map((m, i) => (
                <li key={i}>
                  <code>{m.from}</code> <span aria-label="moves to">→</span> <code>{m.to.startsWith(m.from.replace(/:.*$/, "")) ? m.to.slice(m.from.replace(/:.*$/, "").length + 1) : m.to}</code> <span className="muted small">{m.why}</span>
                </li>
              ))}
              {n > SHOWN ? <li className="muted small">…and {n - SHOWN} more</li> : null}
            </ul>
            <div className="repair-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                Move {n} link{n === 1 ? "" : "s"}
              </button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setPlan(null)}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <p className="body">None of these can be moved with certainty. Ask your agent to run <code>/flow-diag:refresh</code>.</p>
        )
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={look}>
          {busy ? "Looking…" : "Repair links"}
        </button>
      )}
      <p className="muted small" role="status">
        {note ?? ""}
      </p>
    </div>
  );
}

import type { SailPlanItem } from "../view";

export interface SailPlanListProps {
  /** The calibration source and the timing caveat, shown once at the top. */
  readonly header: readonly string[];
  readonly items: readonly SailPlanItem[];
}

/** The reefing schedule for the selected departure: what to do, when, and why. No colour judgement. */
export function SailPlanList({ header, items }: SailPlanListProps) {
  return (
    <section class="sail-plan" aria-label="Sail plan">
      <h3>Sail plan</h3>
      {header.map((h) => (
        <p class="hint" key={h}>
          {h}
        </p>
      ))}
      {items.length === 0 ? (
        <p class="hint">Nothing to plan.</p>
      ) : (
        <ol class="sail-items">
          {items.map((i, n) => (
            <li key={n}>
              <span class="sail-when">{i.time}</span> <span class="sail-segment">segment {i.segment}</span>{" "}
              <span class="sail-text">{i.text}</span>
              {i.flags.map((f) => (
                <span class="chip sail-flag" key={f}>
                  {f}
                </span>
              ))}
              {i.reason !== "" && <span class="reason">{i.reason}</span>}
              {i.suggestion !== null && <span class="reason sail-suggestion">{i.suggestion}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

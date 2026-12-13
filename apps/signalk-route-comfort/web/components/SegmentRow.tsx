import { useState } from "preact/hooks";
import type { SegmentRow as Row, WorkingLine } from "../view";

export interface SegmentRowProps {
  readonly row: Row;
  readonly onChooseTack: (segmentIndex: number, option: number) => void;
}

const COLUMNS = 8;
const GROUPS = ["Wind", "Waves", "Boat", "Current", "Sail", "Envelope"] as const;

const linesOf = (lines: readonly WorkingLine[], group: WorkingLine["group"]): readonly WorkingLine[] =>
  lines.filter((l) => l.group === group);

/** Every discomfort badge is unknown (no forecast): one badge says so rather than five. */
const allUnknown = (row: Row): boolean => row.discomfort.length > 0 && row.discomfort.every((b) => b.level === "unknown");

export function SegmentRow({ row, onChooseTack }: SegmentRowProps) {
  // Whether the working is open is page state only, so it lives with the row.
  const [open, setOpen] = useState(false);
  const workingId = `working-${row.index}`;
  const { alternative } = row;

  return (
    <>
      <tr class={row.hazards.length > 0 || row.otherTack.length > 0 ? "has-hazard" : undefined}>
        <td>{row.number}</td>
        <td>{row.eta}</td>
        <td>{row.legLabel}</td>
        <td>
          <span>{row.tackLabel}</span>
          {alternative !== null && (
            <button type="button" aria-label={`Switch tack on segment ${row.number}`} onClick={() => onChooseTack(row.index, alternative)}>
              Switch
            </button>
          )}
        </td>
        <td class="on-board">{row.onBoard}</td>
        <td class={row.safetyClass}>
          {row.safetyLabel}
          {row.otherTack.map((t) => (
            <p key={t} class={`other-tack other-tack-${row.otherTackSeverity ?? "caution"}`}>
              {t}
            </p>
          ))}
        </td>
        <td>
          {allUnknown(row) ? (
            <span class="badge level-unknown">Unknown</span>
          ) : (
            row.discomfort.map((b) => (
              <span key={b.kind} class={`badge level-${b.level}`}>
                {b.text}
              </span>
            ))
          )}
        </td>
        <td>
          <button
            type="button"
            aria-label={`Why for segment ${row.number}`}
            aria-expanded={open}
            aria-controls={workingId}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide" : "Why"}
          </button>
        </td>
      </tr>
      {open && (
        <tr id={workingId} class="working">
          <td colSpan={COLUMNS}>
            {GROUPS.map((g) => {
              const lines = linesOf(row.working, g);
              return (
                lines.length > 0 && (
                  <section key={g}>
                    <h4>{g}</h4>
                    <dl>
                      {lines.map((l) => (
                        <div key={`${l.label}-${l.value}`}>
                          <dt>{l.label}</dt>
                          <dd>
                            {l.value} <span class="provenance">({l.provenance})</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )
              );
            })}
            {row.notes.length > 0 && (
              <section>
                <h4>Notes</h4>
                <ul>
                  {row.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </section>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

import { MAX_OPENED, type WeekCell, type WeekColumn, type WeekGrid as Grid } from "../week";

export interface WeekGridProps {
  readonly grid: Grid;
  readonly advisory: string;
  readonly warnings: readonly string[];
  /** Departures opened as full cards below. */
  readonly opened: readonly string[];
  /** An assessment or survey is running: nothing can be opened. */
  readonly busy: boolean;
  readonly onToggle: (departureIso: string) => void;
}

const VERDICT_CLASS: Readonly<Record<WeekCell["verdict"], string>> = { within: "", over: "cell-over", cantTell: "cell-cant-tell" };

const MEETS_LABEL: Readonly<Record<WeekColumn["meetsGlyph"], string>> = {
  "✓": "Meets your limits",
  "?": "Can't tell",
  "·": "Doesn't meet your limits",
};

const cellClass = (cell: WeekCell): string => `level-${cell.level} ${VERDICT_CLASS[cell.verdict]}`.trim();

/** The day label of each column, for the hour buttons' names. */
const dayLabels = (grid: Grid): readonly string[] => grid.days.flatMap((d) => Array.from({ length: d.span }, () => d.label));

/** Departures as narrow columns in time order, one row per kind; the limits mark each cell, and nothing is ranked. */
export function WeekGrid({ grid, advisory, warnings, opened, busy, onToggle }: WeekGridProps) {
  const labels = dayLabels(grid);
  const full = opened.length >= MAX_OPENED;
  return (
    <>
      <section class="advisory" aria-label="Week advisory">
        <p>{advisory}</p>
        {warnings.length > 0 && (
          <ul class="warnings">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </section>
      <div class="compare-scroll">
        <table class="compare-grid week-grid" aria-label="Week ahead">
          <thead>
            <tr>
              <td />
              {grid.days.map((d, i) => (
                <th key={`${d.label}-${i}`} scope="colgroup" colSpan={d.span}>
                  {d.label}
                </th>
              ))}
            </tr>
            <tr>
              <td />
              {grid.columns.map((c, i) => {
                const isOpened = opened.includes(c.departureIso);
                return (
                  <th key={c.departureIso} scope="col" class={isOpened ? "column-opened" : ""}>
                    <button
                      type="button"
                      aria-label={`Open ${labels[i] ?? ""} ${c.hour}:00`}
                      aria-pressed={isOpened}
                      disabled={busy || (full && !isOpened)}
                      onClick={() => onToggle(c.departureIso)}
                    >
                      {c.hour}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {row.cells.map((cell, i) => (
                  <td key={grid.columns[i]?.departureIso ?? i} class={cellClass(cell)} title={cell.label} aria-label={cell.label}>
                    {cell.glyph}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">Limits</th>
              {grid.columns.map((c) => (
                <td key={c.departureIso} aria-label={MEETS_LABEL[c.meetsGlyph]}>
                  {c.meetsGlyph}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

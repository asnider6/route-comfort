import type { DepartureCard } from "../view";

export interface DepartureCardsProps {
  /** In time order. */
  readonly cards: readonly DepartureCard[];
  readonly selected: string | null;
  readonly onSelect: (departureIso: string) => void;
  /** Chart drawing is on: each card gets a "Show on chart" button. */
  readonly chartDrawing: boolean;
  readonly onShowOnChart: (departureIso: string) => void;
}

const Fact = ({ label, value }: { readonly label: string; readonly value: string }) => (
  <span class="fact">
    <span class="label">{label}</span> <span class="value">{value}</span>
  </span>
);

export function DepartureCards({ cards, selected, onSelect, chartDrawing, onShowOnChart }: DepartureCardsProps) {
  if (cards.length === 0) return <p class="hint">No departures to show</p>;
  return (
    <ol class="cards" aria-label="Departures">
      {cards.map((c) => (
        <li key={c.departureIso} class={c.hasHazard ? "has-hazard" : undefined}>
          <button
            type="button"
            class={c.complete ? "card" : "card incomplete"}
            aria-pressed={c.departureIso === selected}
            onClick={() => onSelect(c.departureIso)}
          >
            <span class="when">{c.departure}</span>
            <span class="badges">
              <span class={`badge ${c.safetyBadge.className}`} title={c.safetyBadge.reason}>
                {c.safetyBadge.label}
              </span>
              {c.gapsBadge !== null && <span class="badge badge-gaps">{c.gapsBadge.label}</span>}
            </span>
            <span class="reason">{c.safetyBadge.reason}</span>
            <span class="headline">{c.headline}</span>
            {c.chips.length > 0 && (
              <span class="chips">
                {c.chips.map((chip) => (
                  <span key={chip.text} class={`chip ${chip.className}`} title={chip.reason}>
                    {chip.text}
                  </span>
                ))}
              </span>
            )}
            {c.discomfortLines.map((l) => (
              <span class="discomfort-line" key={l}>
                {l}
              </span>
            ))}
            {c.chips.map((chip) => (
              <span class="reason" key={chip.text}>
                {chip.reason}
              </span>
            ))}
            <span class="sail-plan-line">{c.sailPlanLine}</span>
            <Fact label="Total" value={c.totalLabel} />
            <Fact label={c.comparison.label} value={c.comparison.value} />
            <Fact label="At night" value={c.nightLabel} />
            <Fact label="Forecast" value={c.forecastLabel} />
          </button>
          {chartDrawing && (
            <button type="button" class="chart-button" onClick={() => onShowOnChart(c.departureIso)}>
              Show on chart
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

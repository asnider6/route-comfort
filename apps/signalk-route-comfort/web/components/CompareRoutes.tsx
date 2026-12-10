import { MAX_ROUTES } from "../compare";
import type { RouteChoice } from "../api";

export interface CompareRoutesProps {
  readonly routes: readonly RouteChoice[];
  /** Route ids in the order they were ticked. */
  readonly ticked: readonly string[];
  /** Whether the boat has a position, so "From here" can be offered. */
  readonly hasPosition: boolean;
  readonly startChoice: "here" | "time";
  /** A datetime-local value in `timeZone`. */
  readonly departureInput: string;
  readonly timeZone: string;
  readonly busy: boolean;
  readonly onToggle: (routeId: string) => void;
  readonly onStartChoice: (choice: "here" | "time") => void;
  readonly onDepartureInput: (value: string) => void;
  readonly onRun: () => void;
}

export function CompareRoutes(p: CompareRoutesProps) {
  const full = p.ticked.length >= MAX_ROUTES;
  const fromTime = !p.hasPosition || p.startChoice === "time";
  return (
    <form
      class="picker"
      aria-label="Compare routes"
      onSubmit={(e) => {
        e.preventDefault();
        p.onRun();
      }}
    >
      <fieldset>
        <legend>Routes (up to {MAX_ROUTES})</legend>
        {p.routes.map((r) => (
          <label key={r.id}>
            <input
              type="checkbox"
              checked={p.ticked.includes(r.id)}
              disabled={p.busy || (full && !p.ticked.includes(r.id))}
              onChange={() => p.onToggle(r.id)}
            />{" "}
            {r.name}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Start</legend>
        {p.hasPosition && (
          <label>
            <input type="radio" name="compare-start" checked={!fromTime} onChange={() => p.onStartChoice("here")} /> From here
          </label>
        )}
        {p.hasPosition && (
          <label>
            <input type="radio" name="compare-start" checked={fromTime} onChange={() => p.onStartChoice("time")} /> Depart at
          </label>
        )}
        {fromTime && (
          <input
            type="datetime-local"
            aria-label={`Departure (${p.timeZone})`}
            value={p.departureInput}
            onInput={(e) => p.onDepartureInput(e.currentTarget.value)}
          />
        )}
      </fieldset>
      <button type="submit" disabled={p.busy || p.ticked.length === 0}>
        {p.busy ? "Comparing…" : "Compare"}
      </button>
    </form>
  );
}

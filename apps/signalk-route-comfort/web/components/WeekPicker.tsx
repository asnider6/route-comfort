import type { RouteChoice } from "../api";

export interface WeekPickerProps {
  readonly routes: readonly RouteChoice[];
  readonly routeId: string;
  /** What the week will cover, or why it can't be shown. */
  readonly planText: string;
  /** The plan has departures to survey. */
  readonly canRun: boolean;
  readonly busy: boolean;
  readonly onRouteChange: (routeId: string) => void;
  readonly onRun: () => void;
}

export function WeekPicker(p: WeekPickerProps) {
  return (
    <form
      class="picker"
      aria-label="Week ahead"
      onSubmit={(e) => {
        e.preventDefault();
        p.onRun();
      }}
    >
      <label>
        Route{" "}
        <select value={p.routeId} disabled={p.busy} onChange={(e) => p.onRouteChange(e.currentTarget.value)}>
          {p.routes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <p class="hint">{p.planText}</p>
      <button type="submit" disabled={p.busy || !p.canRun || p.routeId === ""}>
        {p.busy ? "Working…" : "Show the week"}
      </button>
    </form>
  );
}

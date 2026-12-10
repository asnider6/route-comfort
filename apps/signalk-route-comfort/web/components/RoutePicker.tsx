import type { RouteChoice } from "../api";

export interface RoutePickerProps {
  readonly routes: readonly RouteChoice[];
  readonly routeId: string;
  /** datetime-local values in `timeZone`; blanks are ignored. */
  readonly inputs: readonly string[];
  readonly timeZone: string;
  readonly busy: boolean;
  readonly onRouteChange: (routeId: string) => void;
  readonly onInputsChange: (inputs: readonly string[]) => void;
  readonly onRun: () => void;
}

export function RoutePicker({ routes, routeId, inputs, timeZone, busy, onRouteChange, onInputsChange, onRun }: RoutePickerProps) {
  return (
    <form
      class="picker"
      aria-label="Assessment"
      onSubmit={(e) => {
        e.preventDefault();
        onRun();
      }}
    >
      <label>
        Route{" "}
        <select value={routeId} disabled={busy} onChange={(e) => onRouteChange(e.currentTarget.value)}>
          {routes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>Departures ({timeZone})</legend>
        {inputs.map((value, i) => (
          <div class="departure" key={i}>
            <input
              type="datetime-local"
              aria-label={`Departure ${i + 1}`}
              value={value}
              onInput={(e) => onInputsChange(inputs.map((v, j) => (j === i ? e.currentTarget.value : v)))}
            />
            <button type="button" aria-label={`Remove departure ${i + 1}`} onClick={() => onInputsChange(inputs.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        {inputs.length === 0 && <p class="hint">No departures given: the plugin's configured offsets from now are used.</p>}
        <button type="button" onClick={() => onInputsChange([...inputs, ""])}>
          Add departure
        </button>
      </fieldset>
      <button type="submit" disabled={busy || routeId === ""}>
        {busy ? "Running…" : "Run assessment"}
      </button>
    </form>
  );
}

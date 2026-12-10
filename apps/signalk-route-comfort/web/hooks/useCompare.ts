/** The Compare routes state: which routes are ticked, where the comparison starts, and the survey it produced. */
import { useMemo, useState } from "preact/hooks";
import type { Limits } from "../../src/core/limits";
import type { Here } from "../../src/plugin/here";
import type { Survey } from "../../src/plugin/survey";
import type { Api, RouteChoice } from "../api";
import { compareColumns, compareStart, initialTicked, surveyBody, toggleRoute, type CompareColumn, type CompareStart } from "../compare";
import { hereRouteChoices } from "../fromHere";
import { defaultDepartureInputs, localInputToIso } from "../view";
import type { Runner } from "./useRunner";

export interface CompareState {
  readonly ticked: readonly string[];
  toggle(routeId: string): void;
  readonly startChoice: "here" | "time";
  setStartChoice(choice: "here" | "time"): void;
  readonly departureInput: string;
  setDepartureInput(value: string): void;
  readonly compared: { readonly survey: Survey; readonly start: CompareStart } | null;
  readonly columns: readonly CompareColumn[];
  /** Whether the start is valid, so run() will make a request. */
  readonly canRun: boolean;
  run(): Promise<void>;
  clear(): void;
}

export function useCompare(o: {
  readonly api: Api;
  readonly runner: Runner;
  readonly limits: Limits;
  readonly routes: readonly RouteChoice[];
  readonly here: Here | null;
  readonly timeZone: string;
  readonly nowMs: number;
}): CompareState {
  const { api, runner, limits, routes, here, timeZone, nowMs } = o;
  /** The routes ticked to compare; until the skipper ticks one, the active route. */
  const [tickedChoice, setTickedChoice] = useState<readonly string[] | null>(null);
  const [startChoice, setStartChoice] = useState<"here" | "time">("here");
  const [departureInput, setDepartureInput] = useState(() => defaultDepartureInputs(nowMs, [0], timeZone)[0] ?? "");
  const [compared, setCompared] = useState<CompareState["compared"]>(null);

  const ticked = tickedChoice ?? initialTicked(here?.activeRoute?.routeId ?? "");
  const start = compareStart({
    hasPosition: (here?.position ?? null) !== null,
    choice: startChoice,
    departureIso: localInputToIso(departureInput, timeZone),
  });

  const run = async (): Promise<void> => {
    if (start === null) {
      runner.setError("Give a valid departure time.");
      return;
    }
    await runner.run(async () => {
      setCompared({ survey: await api.survey(surveyBody(ticked, start)), start });
    });
  };

  const columns = useMemo(
    () =>
      compared === null
        ? []
        : compareColumns(
            compared.survey,
            limits,
            Object.fromEntries(hereRouteChoices(routes, here?.activeRoute ?? null).map((r) => [r.id, r.name])),
          ),
    [compared, limits, routes, here],
  );

  return {
    ticked,
    toggle: (routeId) => {
      setTickedChoice(toggleRoute(ticked, routeId));
    },
    startChoice,
    setStartChoice,
    departureInput,
    setDepartureInput,
    compared,
    columns,
    canRun: start !== null,
    run,
    clear: () => {
      setCompared(null);
    },
  };
}

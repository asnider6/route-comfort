/**
 * The page: pick a route and departures, run, then compare departures and read each segment.
 * App owns the page's shared state and composes the per-mode hooks; what to show comes from the pure view model.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Limits } from "../../src/core/limits";
import type { Here } from "../../src/plugin/here";
import type { Assessment } from "../../src/plugin/store";
import type { Api, AssessBody, RouteChoice } from "../api";
import { compareHeading } from "../compare";
import { assessBody, fromHereHeading, hereRouteChoices, runText, type Mode } from "../fromHere";
import { overLimitLines } from "../limitsView";
import { loadLimits, saveLimits } from "../limitsStore";
import {
  DEFAULT_OFFSETS_HOURS,
  defaultDepartureInputs,
  boatSourcesLines,
  departureCards,
  estimatesBanner,
  requestDepartures,
  resultHeading,
  sailPlanView,
  segmentRows,
  type TackSelection,
} from "../view";
import { useCompare } from "../hooks/useCompare";
import { message, useRunner } from "../hooks/useRunner";
import { useWeek } from "../hooks/useWeek";
import { AdvisoryBanner } from "./AdvisoryBanner";
import { CompareGrid } from "./CompareGrid";
import { CompareRoutes } from "./CompareRoutes";
import { Credit } from "./Credit";
import { DepartureCards } from "./DepartureCards";
import { DiscomfortStrip } from "./DiscomfortStrip";
import { LimitsPanel } from "./LimitsPanel";
import { OverLimits } from "./OverLimits";
import { RoutePicker } from "./RoutePicker";
import { SailPlanList } from "./SailPlanList";
import { SegmentTable } from "./SegmentTable";
import { WeekGrid } from "./WeekGrid";
import { WeekPicker } from "./WeekPicker";

export interface AppProps {
  readonly api: Api;
  /** When the page opened; the departure inputs start from here. */
  readonly nowMs: number;
  /** The clock, for the week's plan; read when the plan is shown and when the week is run. */
  readonly now: () => number;
  readonly timeZone: string;
  /** Where the skipper's limits are remembered. */
  readonly storage: Pick<Storage, "getItem" | "setItem">;
}

interface OnChart {
  readonly label: string;
  readonly assessmentId: string;
  readonly routeId: string;
}

export function App({ api, nowMs, now, timeZone, storage }: AppProps) {
  const [routes, setRoutes] = useState<readonly RouteChoice[]>([]);
  const [routeId, setRouteId] = useState("");
  const [here, setHere] = useState<Here | null>(null);
  /** Whether the boat has been read yet; the mode-dependent inputs wait for it, so the opening mode is decided once. */
  const [hereSettled, setHereSettled] = useState(false);
  /** The skipper's choice of mode; until one is made, From here when a route is active. */
  const [chosenMode, setChosenMode] = useState<Mode | null>(null);
  /** The route picked for From here when it is not the active one; "" means the active route. */
  const [hereRouteId, setHereRouteId] = useState("");
  /** Whether the shown result started from the boat's position. */
  const [resultFromHere, setResultFromHere] = useState(false);
  /** The compared route whose full assessment is shown. */
  const [openedRouteId, setOpenedRouteId] = useState<string | null>(null);
  const [limits, setLimits] = useState<Limits>(() => loadLimits(storage));
  const [inputs, setInputs] = useState(() => defaultDepartureInputs(nowMs, DEFAULT_OFFSETS_HOURS, timeZone));
  const runner = useRunner();
  const { busy, error } = runner;
  const compare = useCompare({ api, runner, limits, routes, here, timeZone, nowMs });
  const [result, setResult] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tacks, setTacks] = useState<TackSelection>({});
  const [chartDrawing, setChartDrawing] = useState(false);
  /** The speed the plugin assumes for a passage's length; null until known, or when it can't be read. */
  const [speedMps, setSpeedMps] = useState<number | null>(null);
  /**
   * What was last drawn on the chart: the departure's label, and which assessment and route it came from. A new run
   * does not undraw it, so it is kept until the chart is cleared.
   */
  const [onChart, setOnChart] = useState<OnChart | null>(null);

  // What the plugin allows: asked once. A failed call just means no chart buttons.
  useEffect(() => {
    // eslint-disable-next-line functional/no-let -- effect cancellation flag
    let live = true;
    api.capabilities().then(
      (c) => {
        if (!live) return;
        setChartDrawing(c.chartDrawing);
        setSpeedMps(c.fallbackSpeedMps);
      },
      () => {
        if (!live) return;
        setChartDrawing(false);
        setSpeedMps(null);
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  // Where the boat is and what it is following: a failed call just means Plan a departure.
  useEffect(() => {
    // eslint-disable-next-line functional/no-let -- effect cancellation flag
    let live = true;
    api.here().then(
      (h) => {
        if (!live) return;
        setHere(h);
        setHereSettled(true);
      },
      () => {
        if (!live) return;
        setHere(null);
        setHereSettled(true);
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    // eslint-disable-next-line functional/no-let -- effect cancellation flag
    let live = true;
    api.listRoutes().then(
      (list) => {
        if (!live) return;
        setRoutes(list);
        setRouteId((current) => (current === "" ? (list[0]?.id ?? "") : current));
      },
      (e: unknown) => {
        if (live) runner.setError(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  /** Results belong to one route and one run: never leave them up under another. */
  const clearResult = (): void => {
    setResult(null);
    setSelected(null);
    setTacks({});
    compare.clear();
    setOpenedRouteId(null);
  };

  const chooseRoute = (id: string): void => {
    setRouteId(id);
    clearResult();
  };

  const activeRouteId = here?.activeRoute?.routeId ?? "";
  const mode: Mode = chosenMode ?? (activeRouteId === "" ? "plan" : "here");
  const hereChoices = hereRouteChoices(routes, here?.activeRoute ?? null);
  /** The inputs wait for the boat, unless the skipper has already chosen a mode. */
  const inputsShown = hereSettled || chosenMode !== null;
  const hereRoute = hereRouteId || activeRouteId || routeId;

  const chooseMode = (m: Mode): void => {
    setChosenMode(m);
    runner.setError(null);
    clearResult();
    week.clear();
    if (m === "week") week.refreshPlan();
  };

  /**
   * Assess one route as the request says; a result under a comparison leaves the comparison in place. Resolves to whether it
   * succeeded. With `keepOnFailure`, a failed run puts the earlier result back instead of leaving none.
   */
  const runAssess = (body: AssessBody, openedId: string | null = null, keepOnFailure = false): Promise<boolean> =>
    runner.run(async () => {
      const before = { result, selected, tacks, openedRouteId };
      setOpenedRouteId(null);
      setResult(null);
      setSelected(null);
      setTacks({});
      const a = await api.assess(body).catch((e: unknown) => {
        if (keepOnFailure) {
          setResult(before.result);
          setSelected(before.selected);
          setTacks(before.tacks);
          setOpenedRouteId(before.openedRouteId);
        }
        throw e;
      });
      setResultFromHere(body.from !== undefined);
      setResult(a);
      setOpenedRouteId(openedId);
      setSelected(departureCards(a, timeZone)[0]?.departureIso ?? null);
    });

  const weekRoutes = hereChoices;
  const week = useWeek({
    api,
    runner,
    limits,
    routes: weekRoutes,
    defaultRouteId: activeRouteId === "" ? routeId : activeRouteId,
    speedMps,
    timeZone,
    now,
    runAssess: (body) => runAssess(body, null, true),
    clearResult: () => clearResult(),
  });

  const run = async (): Promise<void> => {
    await runAssess(
      assessBody({ mode, chosen: hereRoute, activeRouteId, planRouteId: routeId, departures: requestDepartures(inputs, timeZone) }),
    );
  };

  const hasPosition = (here?.position ?? null) !== null;

  const runCompare = (): Promise<void> => {
    if (compare.canRun) clearResult();
    return compare.run();
  };

  const { columns, compared } = compare;
  const openedName = columns.find((c) => c.routeId === openedRouteId)?.name;

  const select = (departureIso: string): void => {
    setSelected(departureIso);
    setTacks({});
  };

  const cards = useMemo(() => (result === null ? [] : departureCards(result, timeZone)), [result, timeZone]);

  const showOnChart = async (departureIso: string): Promise<void> => {
    if (result === null) return;
    runner.setError(null);
    try {
      await api.showOnChart(result.id, departureIso);
      setOnChart({
        label: cards.find((c) => c.departureIso === departureIso)?.departure ?? departureIso,
        assessmentId: result.id,
        routeId: result.routeId,
      });
    } catch (e) {
      runner.setError(message(e));
    }
  };

  const clearChart = async (): Promise<void> => {
    if (result === null) return;
    runner.setError(null);
    try {
      // What is on the chart may be from another route than the one now shown.
      await api.clearChart(onChart?.routeId ?? result.routeId);
      setOnChart(null);
    } catch (e) {
      runner.setError(message(e));
    }
  };

  const departure = result?.departures.find((d) => d.summary.departure === selected);
  const boat = result?.boat;
  const rows = useMemo(
    () => (departure === undefined || boat === undefined ? [] : segmentRows(departure, tacks, timeZone, boat)),
    [departure, tacks, timeZone, boat],
  );

  const changeLimits = (next: Limits): void => {
    setLimits(next);
    saveLimits(storage, next);
  };

  return (
    <main class="route-comfort">
      <h1>Route Comfort</h1>
      <div class="mode-switch" role="group" aria-label="Mode">
        <button type="button" aria-pressed={mode === "here"} disabled={busy} onClick={() => chooseMode("here")}>
          From here
        </button>
        <button type="button" aria-pressed={mode === "plan"} disabled={busy} onClick={() => chooseMode("plan")}>
          Plan a departure
        </button>
        <button type="button" aria-pressed={mode === "compare"} disabled={busy} onClick={() => chooseMode("compare")}>
          Compare routes
        </button>
        <button type="button" aria-pressed={mode === "week"} disabled={busy} onClick={() => chooseMode("week")}>
          Week ahead
        </button>
      </div>
      {!inputsShown && (
        <p class="hint" role="status">
          Reading the boat…
        </p>
      )}
      {inputsShown && mode === "plan" && (
        <RoutePicker
          routes={routes}
          routeId={routeId}
          inputs={inputs}
          timeZone={timeZone}
          busy={busy}
          onRouteChange={chooseRoute}
          onInputsChange={setInputs}
          onRun={() => void run()}
        />
      )}
      {inputsShown && mode === "here" && (
        <form
          class="picker"
          aria-label="From here"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <label>
            Route{" "}
            <select
              value={hereRoute}
              disabled={busy}
              onChange={(e) => {
                setHereRouteId(e.currentTarget.value);
                clearResult();
              }}
            >
              {hereChoices.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || hereRoute === ""}>
            {busy ? "Running…" : "Run from here"}
          </button>
        </form>
      )}
      {inputsShown && mode === "compare" && (
        <CompareRoutes
          routes={hereChoices}
          ticked={compare.ticked}
          hasPosition={hasPosition}
          startChoice={compare.startChoice}
          departureInput={compare.departureInput}
          timeZone={timeZone}
          busy={busy}
          onToggle={(id) => compare.toggle(id)}
          onStartChoice={(c) => compare.setStartChoice(c)}
          onDepartureInput={(v) => compare.setDepartureInput(v)}
          onRun={() => void runCompare()}
        />
      )}
      {inputsShown && mode === "week" && (
        <WeekPicker
          routes={weekRoutes}
          routeId={week.routeId}
          planText={week.plan.text}
          canRun={week.plan.departures.length > 0}
          busy={busy}
          onRouteChange={(id) => week.setRouteId(id)}
          onRun={() => void week.run()}
        />
      )}
      <LimitsPanel limits={limits} onChange={changeLimits} />
      {error !== null && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      {mode === "compare" && compared !== null && (
        <>
          <h2>{compareHeading(compared.survey, compared.start, timeZone)}</h2>
          <CompareGrid
            columns={columns}
            advisory={compared.survey.advisory}
            warnings={compared.survey.warnings}
            busy={busy}
            openedRouteId={openedRouteId}
            onOpen={(c) => void runAssess(c.open, c.routeId)}
          />
        </>
      )}
      {mode === "week" && week.survey !== null && week.grid !== null && (
        <>
          <h2>
            {weekRoutes.find((r) => r.id === week.surveyedRouteId)?.name ?? week.surveyedRouteId} · forecast run{" "}
            {runText(week.survey.forecast.runTime)}
          </h2>
          <WeekGrid
            grid={week.grid}
            advisory={week.survey.advisory}
            warnings={week.survey.warnings}
            opened={week.opened}
            busy={busy}
            onToggle={(iso) => void week.toggle(iso)}
          />
        </>
      )}
      {result !== null && (
        <>
          {mode !== "week" && openedName !== undefined && <p class="opened-route">{openedName}</p>}
          <h2>
            {resultFromHere && departure !== undefined ? fromHereHeading(result, departure, timeZone) : resultHeading(result, timeZone)}
          </h2>
          <AdvisoryBanner
            advisory={result.advisory}
            warnings={result.warnings}
            estimates={estimatesBanner(result)}
            boatLines={boatSourcesLines(result)}
            boatConflict={result.boat.conflicts.length > 0}
          />
          <DepartureCards
            cards={cards}
            selected={selected}
            onSelect={select}
            chartDrawing={chartDrawing}
            onShowOnChart={(iso) => void showOnChart(iso)}
          />
          {chartDrawing && (
            <div class="chart-actions">
              <button type="button" onClick={() => void clearChart()}>
                Clear from chart
              </button>
              {onChart !== null && (
                <p role="status" class="chart-status">
                  On the chart: departure {onChart.label}
                  {onChart.assessmentId === result.id ? "." : " (from an earlier run)."}
                </p>
              )}
            </div>
          )}
          {departure !== undefined && (
            <>
              <OverLimits lines={overLimitLines(departure, limits, timeZone)} />
              <DiscomfortStrip departure={departure} limits={limits} timeZone={timeZone} />
              <SailPlanList {...sailPlanView(departure, timeZone)} />
              <SegmentTable rows={rows} onChooseTack={(index, option) => setTacks((t) => ({ ...t, [index]: option }))} />
            </>
          )}
          <Credit models={result.forecast.models} />
        </>
      )}
    </main>
  );
}

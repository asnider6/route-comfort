/** The From here heading as text. Pure. */
import { mToNm } from "@route-comfort/kernel";
import type { AssessBody, RouteChoice } from "./api";
import type { Assessment } from "../src/plugin/store";
import { formatClock, type Departure } from "./view";

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
export const runText = (iso: string | null): string => (iso === null ? "unknown" : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`);

/** "From here · 14:20 · 12.3 nm to go · forecast run 2026-12-03 06:00 UTC" */
export const fromHereHeading = (a: Pick<Assessment, "forecast">, d: Departure, timeZone: string): string =>
  [
    "From here",
    formatClock(d.summary.departure, timeZone),
    `${mToNm(d.segments.reduce((sum, s) => sum + s.distanceM, 0)).toFixed(1)} nm to go`,
    `forecast run ${runText(a.forecast.runTime)}`,
  ].join(" · ");

export type Mode = "here" | "plan" | "compare" | "week";

/** The request for the chosen mode. From here names a route only when it is not the active one. */
export const assessBody = (o: {
  readonly mode: Mode;
  /** The route picked for From here. */
  readonly chosen: string;
  readonly activeRouteId: string;
  readonly planRouteId: string;
  readonly departures: readonly string[] | undefined;
}): AssessBody =>
  o.mode === "here"
    ? { from: "here", ...(o.chosen === o.activeRouteId ? {} : { routeId: o.chosen }) }
    : { routeId: o.planRouteId, ...(o.departures === undefined ? {} : { departures: o.departures }) };

/** The routes to pick from; the active route is added by name when the list lacks it, so it is never an empty choice. */
export const hereRouteChoices = (
  routes: readonly RouteChoice[],
  active: { readonly routeId: string; readonly name: string | null } | null,
): readonly RouteChoice[] =>
  active === null || routes.some((r) => r.id === active.routeId)
    ? routes
    : [{ id: active.routeId, name: active.name ?? active.routeId }, ...routes];

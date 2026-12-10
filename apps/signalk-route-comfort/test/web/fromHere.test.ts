import { describe, expect, it } from "vitest";
import { M_PER_NM } from "@route-comfort/kernel";
import { stripHours } from "../../web/chart";
import { assessBody, fromHereHeading, hereRouteChoices, type Mode } from "../../web/fromHere";
import { calm, T0, TZ, assessmentOf } from "../helpers/web";

const built = (runTime: string | null) => {
  const a = assessmentOf([{ startMs: T0, specs: [calm(), calm()] }]);
  const withRun = { ...a, forecast: { ...a.forecast, runTime } };
  const d = withRun.departures[0];
  if (d === undefined) throw new Error("no departure");
  return { a: withRun, d: { ...d, segments: d.segments.map((s) => ({ ...s, distanceM: 5 * M_PER_NM })) } };
};

describe("fromHereHeading", () => {
  it("gives the clock, the distance to go and the forecast run", () => {
    const { a, d } = built("2026-06-01T06:00:00.000Z");
    expect(fromHereHeading(a, d, TZ)).toBe("From here · 12:00 · 10.0 nm to go · forecast run 2026-06-01 06:00 UTC");
  });

  it("says the run is unknown when the forecast does not name one", () => {
    const { a, d } = built(null);
    expect(fromHereHeading(a, d, TZ)).toBe("From here · 12:00 · 10.0 nm to go · forecast run unknown");
  });
});

describe("assessBody", () => {
  const active = "r2";
  const dep = ["2026-06-01T19:00:00.000Z"];

  it("from here without a route when the active one is chosen", () => {
    expect(assessBody({ mode: "here", chosen: active, activeRouteId: active, planRouteId: "r1", departures: dep })).toEqual({
      from: "here",
    });
  });

  it("from here with the route when another is chosen", () => {
    expect(assessBody({ mode: "here", chosen: "r1", activeRouteId: active, planRouteId: "r1", departures: dep })).toEqual({
      from: "here",
      routeId: "r1",
    });
  });

  it("plan sends the route and the departures, or no departures when there are none", () => {
    expect(assessBody({ mode: "plan", chosen: "", activeRouteId: active, planRouteId: "r1", departures: dep })).toEqual({
      routeId: "r1",
      departures: dep,
    });
    expect(assessBody({ mode: "plan", chosen: "", activeRouteId: active, planRouteId: "r1", departures: undefined })).toEqual({
      routeId: "r1",
    });
  });
});

describe("hereRouteChoices", () => {
  const routes = [{ id: "r1", name: "One" }];
  it("adds the active route by name when the list lacks it", () => {
    expect(hereRouteChoices(routes, { routeId: "r9", name: "Nine" })).toEqual([{ id: "r9", name: "Nine" }, ...routes]);
    expect(hereRouteChoices(routes, { routeId: "r9", name: null })).toEqual([{ id: "r9", name: "r9" }, ...routes]);
  });
  it("leaves the list alone when it has it, or there is no active route", () => {
    expect(hereRouteChoices(routes, { routeId: "r1", name: "One" })).toEqual(routes);
    expect(hereRouteChoices(routes, null)).toEqual(routes);
  });
});

describe("stripHours", () => {
  it("is the span from the first start to the last end", () => {
    const { d } = built(null);
    expect(stripHours(d.segments)).toBe(2);
    expect(stripHours([])).toBe(0);
  });
});

describe("Mode", () => {
  it("includes compare", () => {
    const modes: readonly Mode[] = ["here", "plan", "compare"];
    expect(modes).toHaveLength(3);
  });
});

import { describe, expect, it } from "vitest";
import { distanceM } from "../../src/core/geo";
import { isRouteError, routeError, segmentMaxLengthM, segmentRoute } from "../../src/core/segment";
import type { LatLon } from "../../src/core/types";
import { nmToM } from "../../src/core/units";
import { loadFixtureRoute } from "../helpers/routes";

const M_PER_DEG_LAT = 111195.08;
const north = (from: LatLon, nm: number): LatLon => ({ lat: from.lat + nmToM(nm) / M_PER_DEG_LAT, lon: from.lon });
const origin = { lat: 47.7, lon: -122.4 };

describe("segmentRoute", () => {
  it("splits a 10 nm leg into two 5 nm segments", () => {
    const segs = segmentRoute([origin, north(origin, 10)], nmToM(5));
    expect(segs).toHaveLength(2);
    for (const s of segs) expect(s.distanceM).toBeCloseTo(nmToM(5), 0);
  });

  it("splits an 11 nm leg into three equal segments", () => {
    const segs = segmentRoute([origin, north(origin, 11)], nmToM(5));
    expect(segs).toHaveLength(3);
    for (const s of segs) expect(s.distanceM).toBeCloseTo(nmToM(11 / 3), 0);
  });

  it("chains segments end to start and numbers them in order", () => {
    const b = north(origin, 7);
    const c = { lat: b.lat, lon: b.lon + 0.2 };
    const segs = segmentRoute([origin, b, c], nmToM(3));
    segs.forEach((s, i) => {
      expect(s.index).toBe(i);
      const next = segs[i + 1];
      if (next) expect(next.start).toEqual(s.end);
    });
    expect(segs[0]?.start).toEqual(origin);
    expect(segs.at(-1)?.end).toEqual(c);
  });

  it("gives each segment its midpoint and initial bearing", () => {
    const [s] = segmentRoute([origin, north(origin, 4)], nmToM(5));
    expect(s?.bearingRad).toBeCloseTo(0, 9);
    expect(distanceM(s?.start ?? origin, s?.mid ?? origin)).toBeCloseTo(nmToM(2), 0);
  });

  it("skips a duplicated waypoint without using up a leg index", () => {
    const b = north(origin, 4);
    const c = { lat: b.lat, lon: b.lon + 0.1 };
    const segs = segmentRoute([origin, b, { ...b }, c], nmToM(5));
    expect(segs).toHaveLength(2);
    expect(segs.map((s) => s.legIndex)).toEqual([0, 1]);
  });

  it("rejects a one-point route", () => {
    expect(() => segmentRoute([origin], nmToM(5))).toThrow(expect.objectContaining({ name: "RouteError" }));
  });

  it("rejects a route whose points are all the same", () => {
    expect(() => segmentRoute([origin, { ...origin }], nmToM(5))).toThrow("route needs at least two distinct points");
  });

  it("rejects a non-positive segment length", () => {
    expect(() => segmentRoute([origin, north(origin, 4)], 0)).toThrow(RangeError);
  });

  it("keeps the Puget Sound fixture route length", () => {
    const route = loadFixtureRoute("puget-sound");
    const segs = segmentRoute(route, nmToM(5));
    const total = segs.reduce((sum, s) => sum + s.distanceM, 0);
    const direct = route.slice(1).reduce((sum, p, i) => sum + distanceM(route[i] ?? p, p), 0);
    expect(Math.abs(total - direct) / direct).toBeLessThan(0.01);
    expect(new Set(segs.map((s) => s.legIndex))).toEqual(new Set([0, 1, 2, 3]));
  });
});

describe("segmentMaxLengthM", () => {
  it("uses the distance cap when it is shorter", () => {
    expect(segmentMaxLengthM(5, 5, 60)).toBeCloseTo(nmToM(5), 9);
  });

  it("uses the time cap at the fallback speed when it is shorter", () => {
    expect(segmentMaxLengthM(5, 4, 60)).toBeCloseTo(nmToM(4), 9);
  });
});

describe("segmentRoute: invalid positions", () => {
  it.each([
    ["NaN latitude", { lat: NaN, lon: -122.4 }],
    ["latitude above 90°", { lat: 91, lon: -122.4 }],
    ["infinite longitude", { lat: 47.8, lon: Infinity }],
  ])("rejects a waypoint with %s instead of dropping its legs", (_label, bad) => {
    expect(() => segmentRoute([origin, bad, north(origin, 10)], nmToM(5))).toThrow(/waypoint 2 has an invalid position/);
  });
});

describe("routeError", () => {
  it("is recognised by its guard and is still an Error", () => {
    const e = routeError("x");
    expect(isRouteError(e)).toBe(true);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("x");
    expect(isRouteError(new Error("x"))).toBe(false);
    expect(isRouteError("x")).toBe(false);
  });
});

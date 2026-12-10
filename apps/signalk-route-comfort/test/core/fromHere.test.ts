import { describe, expect, it } from "vitest";
import { routeFromHere } from "../../src/core/fromHere";
import type { LatLon } from "@route-comfort/kernel";

const at = (i: number): LatLon => ({ lat: 47.6, lon: -122.4 + 0.1 * i });
const route: readonly [LatLon, LatLon, LatLon, LatLon, LatLon] = [at(0), at(1), at(2), at(3), at(4)];
const boat: LatLon = { lat: 47.55, lon: -122.25 };
const noisy = (p: LatLon): LatLon => ({ lat: p.lat + 0.0001, lon: p.lon - 0.0001 });
const nearP = (p: LatLon, northM: number): LatLon => ({ lat: p.lat + northM / 111_195, lon: p.lon });

describe("routeFromHere", () => {
  it("joins the active route at the waypoint being steered for", () => {
    const r = routeFromHere(boat, route, { kind: "nextPoint", nextPoint: noisy(route[2]), reverse: false });
    expect(r.points).toEqual([boat, route[2], route[3], route[4]]);
    expect(r.join).toEqual({ routePointIndex: 2, reverse: false });
  });

  it("walks a reversed route backwards from its next point", () => {
    const r = routeFromHere(boat, route, { kind: "nextPoint", nextPoint: route[2], reverse: true });
    expect(r.points).toEqual([boat, route[2], route[1], route[0]]);
    expect(r.join).toEqual({ routePointIndex: 2, reverse: true });
  });

  it("joins another route at the waypoint nearest the boat", () => {
    const r = routeFromHere(noisy(route[3]), route, { kind: "nearest" });
    expect(r.join).toEqual({ routePointIndex: 3, reverse: false });
    expect(r.points).toEqual([noisy(route[3]), route[3], route[4]]);
  });

  it("replays a fixed start by index", () => {
    const first = routeFromHere(boat, route, { kind: "nextPoint", nextPoint: route[2], reverse: true });
    const again = routeFromHere(boat, route, { kind: "index", ...first.join });
    expect(again).toEqual(first);
  });

  it("a boat sitting on the waypoint does not make a zero-length leg", () => {
    const r = routeFromHere(nearP(route[2], 5), route, { kind: "nextPoint", nextPoint: route[2], reverse: false });
    expect(r.points).toEqual([route[2], route[3], route[4]]);
  });

  it("at the last waypoint there is nothing left to assess", () => {
    const rule = { kind: "nextPoint", nextPoint: route[4], reverse: false } as const;
    expect(() => routeFromHere(route[4], route, rule)).toThrow(RangeError);
    expect(() => routeFromHere(route[4], route, rule)).toThrow(/Already at the end of the route/);
    expect(() => routeFromHere(nearP(route[4], 5), route, rule)).toThrow(/Already at the end of the route/);
  });

  it("an index outside the route is refused", () => {
    expect(() => routeFromHere(boat, route, { kind: "index", routePointIndex: 5, reverse: false })).toThrow(RangeError);
    expect(() => routeFromHere(boat, route, { kind: "index", routePointIndex: -1, reverse: false })).toThrow(/outside the route/);
    expect(() => routeFromHere(boat, route, { kind: "index", routePointIndex: 1.5, reverse: false })).toThrow(RangeError);
  });

  it("an empty route is refused", () => {
    expect(() => routeFromHere(boat, [], { kind: "nearest" })).toThrow("The route has no points");
  });

  it("ties on distance pick the lowest index", () => {
    const dup: readonly LatLon[] = [route[0], route[1], route[1], route[3]];
    const offTrack = nearP(route[1], 1000);
    expect(routeFromHere(boat, dup, { kind: "nextPoint", nextPoint: route[1], reverse: false }).join.routePointIndex).toBe(1);
    expect(routeFromHere(offTrack, dup, { kind: "nearest" }).join.routePointIndex).toBe(1);
  });

  it("a repeated waypoint at the join is not the end of the route", () => {
    const repeated: readonly LatLon[] = [route[0], route[1], route[2], nearP(route[2], 3), route[3]];
    const r = routeFromHere(nearP(route[2], 5), repeated, { kind: "nextPoint", nextPoint: route[2], reverse: false });
    expect(r.points).toEqual([route[2], route[3]]);
  });

  it("a reversed route at its first point has nothing left to assess", () => {
    expect(() => routeFromHere(route[0], route, { kind: "nextPoint", nextPoint: route[0], reverse: true })).toThrow(
      /Already at the end of the route/,
    );
  });
});

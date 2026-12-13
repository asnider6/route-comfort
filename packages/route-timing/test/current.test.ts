import { describe, expect, it } from "vitest";
import { degToRad, knToMps, mpsToKn } from "@route-comfort/kernel";
import { currentLookupFrom, madeGoodWithCurrent, type CurrentSeries, type CurrentSource } from "../src/current";

const north = 0;
const east = Math.PI / 2;
const south = Math.PI;
const minHeadwayMps = knToMps(1);

const held = (throughKn: number, setRad: number, driftKn: number, legBearingRad = north) =>
  madeGoodWithCurrent({
    kind: "held",
    throughWaterMps: knToMps(throughKn),
    sailedAlongLegMps: 0,
    legBearingRad,
    current: { setRad, driftMps: knToMps(driftKn) },
    minHeadwayMps,
  });

const tacked = (sailedKn: number, setRad: number, driftKn: number) =>
  madeGoodWithCurrent({
    kind: "tacked",
    throughWaterMps: 0,
    sailedAlongLegMps: knToMps(sailedKn),
    legBearingRad: north,
    current: { setRad, driftMps: knToMps(driftKn) },
    minHeadwayMps,
  });

describe("madeGoodWithCurrent", () => {
  it("adds a current setting with the leg", () => {
    const r = held(6, north, 2);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(8, 9);
    expect(r.floored).toBe(false);
  });

  it("subtracts a current setting against the leg", () => {
    expect(mpsToKn(held(6, south, 2).alongLegMps)).toBeCloseTo(4, 9);
  });

  it("loses speed to a cross current", () => {
    const r = held(6, east, 3);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(Math.sqrt(27), 9);
    expect(mpsToKn(r.acrossCurrentMps)).toBeCloseTo(3, 9);
    expect(r.alongCurrentMps).toBeCloseTo(0, 9);
    expect(r.floored).toBe(false);
  });

  it("floors the speed when the boat cannot hold the leg across the current", () => {
    const r = held(2, east, 3);
    expect(r.floored).toBe(true);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(1, 9);
  });

  it("floors the speed when the headwind current leaves less than the minimum", () => {
    const r = held(3, south, 2.5);
    expect(r.floored).toBe(true);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(1, 9);
  });

  it("adds the along-leg current to the sailed speed when tacked", () => {
    const r = tacked(4.1, south, 1);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(3.1, 9);
    expect(r.floored).toBe(false);
  });

  it("floors a tacked speed that a strong head current would reverse", () => {
    const r = tacked(4.1, south, 5);
    expect(r.floored).toBe(true);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(1, 9);
  });

  it("uses the leg bearing to find the component along the leg", () => {
    const r = held(6, east, 2, east);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(8, 9);
    expect(r.acrossCurrentMps).toBeCloseTo(0, 9);
  });

  it("handles a current at a bearing wrapped past a full turn", () => {
    const r = held(6, degToRad(360 + 180), 2);
    expect(mpsToKn(r.alongLegMps)).toBeCloseTo(4, 9);
  });

  it("never returns NaN for a still current or zero speed", () => {
    const a = held(0, north, 0);
    const b = held(6, north, 0);
    expect([a.alongLegMps, b.alongLegMps].every(Number.isFinite)).toBe(true);
    expect(a.floored).toBe(true);
    expect(b.floored).toBe(false);
  });
});

const source: CurrentSource = { stationId: "s1", stationName: "Station One", distanceM: 1200, estimated: false };
const mid = { lat: 47.5, lon: -122.5 };
const t0 = Date.UTC(2026, 11, 10, 12);
const hour = 3_600_000;

const series = (samples: CurrentSeries["samples"]): CurrentSeries => ({ mid, source, samples });

describe("currentLookupFrom", () => {
  const lookup = currentLookupFrom([
    series([
      { timeMs: t0, uMps: 0, vMps: 1 },
      { timeMs: t0 + hour, uMps: 0, vMps: 3 },
    ]),
  ]);

  it("interpolates between samples", () => {
    const r = lookup(mid, t0 + hour / 2);
    expect(r?.driftMps).toBeCloseTo(2, 12);
    expect(r?.setRad).toBeCloseTo(0, 12);
    expect(r?.source).toBe(source);
  });

  it("returns the sample at the exact sample times", () => {
    expect(lookup(mid, t0)?.driftMps).toBeCloseTo(1, 12);
    expect(lookup(mid, t0 + hour)?.driftMps).toBeCloseTo(3, 12);
  });

  it("answers undefined outside the sampled interval", () => {
    expect(lookup(mid, t0 - 1)).toBeUndefined();
    expect(lookup(mid, t0 + hour + 1)).toBeUndefined();
  });

  it("answers undefined for a position that is not a midpoint", () => {
    expect(lookup({ lat: 47.5, lon: -122.4 }, t0)).toBeUndefined();
  });

  it("interpolates u and v separately", () => {
    const l = currentLookupFrom([
      series([
        { timeMs: t0, uMps: 0, vMps: 1 },
        { timeMs: t0 + hour, uMps: 2, vMps: 1 },
      ]),
    ]);
    const r = l(mid, t0 + hour / 2);
    expect(r?.driftMps).toBeCloseTo(Math.SQRT2, 12);
    expect(r?.setRad).toBeCloseTo(Math.PI / 4, 12);
  });

  it("finds the right interval in a longer series", () => {
    const l = currentLookupFrom([
      series([
        { timeMs: t0, uMps: 0, vMps: 0 },
        { timeMs: t0 + hour, uMps: 0, vMps: 1 },
        { timeMs: t0 + 2 * hour, uMps: 0, vMps: 5 },
      ]),
    ]);
    expect(l(mid, t0 + 1.5 * hour)?.driftMps).toBeCloseTo(3, 12);
  });

  it("answers undefined when an interval end has a missing component", () => {
    const l = currentLookupFrom([
      series([
        { timeMs: t0, uMps: 0, vMps: 1 },
        { timeMs: t0 + hour, uMps: null, vMps: 3 },
        { timeMs: t0 + 2 * hour, uMps: 0, vMps: 3 },
      ]),
    ]);
    expect(l(mid, t0 + hour / 2)).toBeUndefined();
    expect(l(mid, t0 + 1.5 * hour)).toBeUndefined();
    expect(l(mid, t0)?.driftMps).toBeCloseTo(1, 12);
  });

  it("answers undefined for a series with no samples and for no series", () => {
    expect(currentLookupFrom([series([])])(mid, t0)).toBeUndefined();
    expect(currentLookupFrom([])(mid, t0)).toBeUndefined();
  });

  it("picks the series whose midpoint matches", () => {
    const other = { lat: 48, lon: -123 };
    const l = currentLookupFrom([
      series([{ timeMs: t0, uMps: 0, vMps: 1 }]),
      { mid: other, source: { ...source, stationId: "s2" }, samples: [{ timeMs: t0, uMps: 1, vMps: 0 }] },
    ]);
    expect(l(other, t0)?.source.stationId).toBe("s2");
    expect(l(other, t0)?.setRad).toBeCloseTo(Math.PI / 2, 12);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  wrapPi,
  type ConditionsLookup,
  type LatLon,
  type PointConditions,
  degToRad,
  knToMps,
  mpsToKn,
  nmToM,
  radToDeg,
} from "@route-comfort/kernel";
import { parsePolar, polarSpeedModel } from "../src/polar";
import { segmentRoute, type Segment } from "../src/segment";
import { buildTimeline, type SailingParams } from "../src/timeline";

const polar = parsePolar(readFileSync(join(__dirname, "./fixtures/polars/test.csv"), "utf8"));
const params: SailingParams = { speedModel: polarSpeedModel(polar), fallbackSpeedMps: knToMps(5), minSailSpeedMps: knToMps(3) };
const T0 = Date.UTC(2026, 11, 3, 8, 0, 0);
const HOUR = 3600_000;

const origin: LatLon = { lat: 47.7, lon: -122.4 };
const north = (from: LatLon, nm: number): LatLon => ({ lat: from.lat + nmToM(nm) / 111195.08, lon: from.lon });
/** One or more 5 nm segments heading due north. */
const northLeg = (nm: number): Segment[] => segmentRoute([origin, north(origin, nm)], nmToM(5));

const wind = (twsKn: number, twdDeg: number): PointConditions => ({
  twsMps: knToMps(twsKn),
  twdRad: degToRad(twdDeg),
  gustMps: null,
  combinedHsM: null,
  waves: null,
});
const constant =
  (c: PointConditions): ConditionsLookup =>
  () =>
    c;

const headingsDeg = (opts: { headingRad: number }[]): number[] => opts.map((o) => Math.round(radToDeg(o.headingRad)));

describe("buildTimeline: sailing modes", () => {
  it("sails a beam reach directly at polar speed", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 90)), params);
    expect(s?.mode).toBe("direct");
    expect(s?.options).toHaveLength(1);
    expect(s?.options[0]?.tack).toBe("direct");
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(6.9, 6);
    expect(radToDeg(s?.options[0]?.twaRad ?? NaN)).toBeCloseTo(90, 6);
  });

  it("tacks dead upwind at the best VMG angle", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 0)), params);
    expect(s?.mode).toBe("tacking");
    const stbd = s?.options.find((o) => o.tack === "starboard");
    const port = s?.options.find((o) => o.tack === "port");
    expect(headingsDeg([stbd ?? { headingRad: NaN }])).toEqual([315]);
    expect(headingsDeg([port ?? { headingRad: NaN }])).toEqual([45]);
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(4.1, 2);
    expect(((s?.endMs ?? 0) - T0) / HOUR).toBeCloseTo(5 / mpsToKn(s?.alongLegSpeedMps ?? NaN), 6);
  });

  it("makes VMG / cos TWA along a leg 20° off the wind and marks the longer tack", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 20)), params);
    expect(s?.mode).toBe("tacking");
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(4.101 / Math.cos(degToRad(20)), 2);
    const port = s?.options.find((o) => o.tack === "port");
    const stbd = s?.options.find((o) => o.tack === "starboard");
    expect(headingsDeg([port ?? { headingRad: NaN }, stbd ?? { headingRad: NaN }])).toEqual([65, 335]);
    expect(stbd?.longerTack).toBe(true);
    expect(port?.longerTack).toBe(false);
    // Starboard tack: wind on the starboard side, so a positive TWA.
    expect(radToDeg(stbd?.twaRad ?? NaN)).toBeCloseTo(45, 6);
    expect(radToDeg(port?.twaRad ?? NaN)).toBeCloseTo(-45, 6);
  });

  it("marks starboard as the longer tack when the wind is dead ahead", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 0)), params);
    expect(s?.options.filter((o) => o.longerTack).map((o) => o.tack)).toEqual(["starboard"]);
  });

  it("gybes dead downwind at the best downwind angle", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 180)), params);
    expect(s?.mode).toBe("gybing");
    expect(s?.options.map((o) => Math.round(Math.abs(radToDeg(o.twaRad))))).toEqual([163, 163]);
    const stbd = s?.options.find((o) => o.tack === "starboard");
    expect(headingsDeg([stbd ?? { headingRad: NaN }])).toEqual([17]);
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(5.41, 2);
  });

  it("motors in light wind and says so", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(2, 90)), params);
    expect(s?.mode).toBe("motoring");
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(5, 9);
    expect(s?.options).toHaveLength(1);
    expect(radToDeg(wrapPi(s?.options[0]?.headingRad ?? NaN))).toBeCloseTo(0, 6);
    expect(s?.notes.join(" ")).toMatch(/Light wind \(2\.0 kn\): motoring at 5\.0 kn assumed/);
  });

  it("never stalls in a dead calm", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(0, 90)), params);
    expect(s?.mode).toBe("motoring");
    expect(Number.isFinite(s?.endMs)).toBe(true);
  });

  it("uses the fixed speed without a polar", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 90)), { ...params, speedModel: null });
    expect(s?.mode).toBe("motoring");
    expect(s?.notes.join(" ")).toMatch(/No polar: fixed 5\.0 kn/);
  });

  it("treats a forecast with waves but no wind as unknown, like past the forecast", () => {
    const noWind = { ...wind(10, 90), twsMps: null, waves: [] };
    const [s] = buildTimeline(northLeg(5), T0, constant(noWind), params);
    expect(s?.mode).toBe("noForecast");
    expect(s?.options).toEqual([]);
    expect(s?.notes).toEqual(["No wind forecast for this time"]);
  });
});

describe("buildTimeline: time", () => {
  it("marks segments past the forecast as noForecast", () => {
    const lookup: ConditionsLookup = (_p, t) => (t < T0 + 3 * HOUR ? wind(10, 90) : undefined);
    const segs = buildTimeline(northLeg(40), T0, lookup, params);
    const late = segs.filter((s) => s.startMs >= T0 + 3 * HOUR);
    expect(late.length).toBeGreaterThan(0);
    for (const s of late) {
      expect(s.mode).toBe("noForecast");
      expect(s.conditions).toBeUndefined();
      expect(s.notes).toContain("No forecast for this time");
      expect(mpsToKn(s.alongLegSpeedMps)).toBeCloseTo(5, 9);
    }
    expect(segs[0]?.mode).toBe("direct");
  });

  it("chains ETAs so a slow segment delays the next one", () => {
    const legs = northLeg(10);
    const fast = buildTimeline(legs, T0, constant(wind(10, 90)), params);
    const slowFirst: ConditionsLookup = (p) => (p.lat < (legs[0]?.end.lat ?? 0) ? wind(2, 90) : wind(10, 90));
    const slow = buildTimeline(legs, T0, slowFirst, params);
    expect(slow[0]?.startMs).toBe(T0);
    expect(slow[1]?.startMs).toBe(slow[0]?.endMs);
    expect(slow[1]?.startMs ?? 0).toBeGreaterThan(fast[1]?.startMs ?? Infinity);
  });

  it("looks up the wind again at the segment midpoint time", () => {
    const asked: number[] = [];
    const recording: ConditionsLookup = (_p, t) => {
      asked.push(t);
      return wind(10, 90);
    };
    const [s] = buildTimeline(northLeg(5), T0, recording, params);
    expect(asked[0]).toBe(T0);
    expect(asked[1]).toBeCloseTo((T0 + (s?.endMs ?? NaN)) / 2, -1);
    expect(s?.lookupMs).toBe(asked[1]);
  });
});

describe("buildTimeline: never an infinite ETA", () => {
  it("motors in a dead calm even when minSailSpeedMps is 0", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(0, 90)), { ...params, minSailSpeedMps: 0 });
    expect(s?.mode).toBe("motoring");
    expect(Number.isFinite(s?.endMs)).toBe(true);
  });

  it.each([0, -1, NaN, Infinity])("rejects fallbackSpeedMps %s", (v) => {
    expect(() => buildTimeline(northLeg(5), T0, constant(wind(10, 90)), { ...params, fallbackSpeedMps: v })).toThrow(RangeError);
  });
});

describe("buildTimeline: no data is no forecast", () => {
  const empty: PointConditions = { twsMps: null, twdRad: null, gustMps: null, combinedHsM: null, waves: null };

  it("treats a point with no wind and no wave data as past the forecast", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(empty), params);
    expect(s?.mode).toBe("noForecast");
    expect(s?.conditions).toBeUndefined();
    expect(s?.options).toEqual([]);
  });

  it("treats waves without wind as unknown too, saying the wind is what is missing", () => {
    const wavesOnly = { ...empty, waves: [] };
    const [s] = buildTimeline(northLeg(5), T0, constant(wavesOnly), params);
    expect(s?.mode).toBe("noForecast");
    expect(s?.notes).toEqual(["No wind forecast for this time"]);
  });

  it('says "no forecast" when there is no data at all', () => {
    expect(buildTimeline(northLeg(5), T0, constant(empty), params)[0]?.notes).toEqual(["No forecast for this time"]);
  });

  it("uses the start conditions when the midpoint has no data", () => {
    const lookup: ConditionsLookup = (_p, t) => (t === T0 ? wind(10, 90) : empty);
    const [s] = buildTimeline(northLeg(5), T0, lookup, params);
    expect(s?.mode).toBe("direct");
    expect(s?.lookupMs).toBe(T0);
  });
});

describe("buildTimeline: motoring check on made-good speed", () => {
  const truncated = parsePolar("twa/tws;6;10;15\n45;4.5;5.8;6.4\n60;5;6.4;7\n100;5.4;6.6;7.4\n");

  it("motors dead downwind when gybing at 100° makes under 3 kn toward the mark", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 180)), { ...params, speedModel: polarSpeedModel(truncated) });
    expect(s?.mode).toBe("motoring");
    expect(mpsToKn(s?.alongLegSpeedMps ?? NaN)).toBeCloseTo(5, 9);
    expect(s?.notes.join(" ")).toMatch(/1\.1 kn made good gybing at 100° TWA in 10\.0 kn: motoring at 5\.0 kn assumed/);
  });

  it("still tacks when the made-good speed is above the minimum", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(6, 0)), params);
    expect(s?.mode).toBe("tacking");
  });
});

describe("buildTimeline: notes tell the truth", () => {
  it("treats NaN wind speed from the source as no wind forecast", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant({ ...wind(10, 90), twsMps: NaN, waves: [] }), params);
    expect(s?.mode).toBe("noForecast");
    expect(s?.notes).toEqual(["No wind forecast for this time"]);
  });

  it("treats a NaN wind direction as no wind forecast", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant({ ...wind(10, 90), twdRad: NaN, waves: [] }), params);
    expect(s?.mode).toBe("noForecast");
    expect(s?.notes).toEqual(["No wind forecast for this time"]);
  });

  it("does not blame light wind when the polar has no speed at this angle in a breeze", () => {
    const noUpwind = parsePolar("twa/tws;6;10;15\n90;5;6.9;7.5\n135;4.5;6;7\n");
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(15, 30)), { ...params, speedModel: polarSpeedModel(noUpwind) });
    expect(s?.mode).toBe("motoring");
    expect(s?.notes.join(" ")).not.toMatch(/Light wind/);
    expect(s?.notes.join(" ")).toMatch(/Polar gives 0\.0 kn at 30° TWA in 15\.0 kn: motoring at 5\.0 kn assumed/);
  });
});

describe("buildTimeline: a speed model that failed", () => {
  const failed = {
    speedAt: () => 0,
    bestVmg: (_tws: number, dir: "up" | "down") => ({ angleRad: dir === "up" ? 0 : Math.PI, boatSpeedMps: 0 }),
    lightestTwsMps: 0,
  };

  it("gives the model's reason before the motoring assumption", () => {
    const speedModel = { ...failed, unavailableReason: () => "provider_stopped" };
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 90)), { ...params, speedModel });
    expect(s?.mode).toBe("motoring");
    expect(s?.alongLegSpeedMps).toBe(params.fallbackSpeedMps);
    expect(s?.notes[0]).toContain("provider_stopped");
    expect(s?.notes[0]).toContain("motoring at 5.0 kn assumed");
  });

  it("keeps the polar wording when the model gives no reason", () => {
    const [s] = buildTimeline(northLeg(5), T0, constant(wind(10, 90)), { ...params, speedModel: failed });
    expect(s?.notes[0]).toMatch(/^Polar gives 0\.0 kn/);
  });
});

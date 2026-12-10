import { describe, expect, it } from "vitest";
import { destinationPoint, distanceM, initialBearingRad, intermediatePoint } from "../../src/core/geo";
import { degToRad, radToDeg } from "@route-comfort/kernel";

describe("distanceM", () => {
  it("gives about 111 195 m for one degree of latitude", () => {
    expect(distanceM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111195, 0);
  });

  it("is zero for the same point", () => {
    expect(distanceM({ lat: 47.7, lon: -122.4 }, { lat: 47.7, lon: -122.4 })).toBe(0);
  });
});

describe("initialBearingRad", () => {
  it("points east along the equator", () => {
    expect(initialBearingRad({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(Math.PI / 2, 12);
  });

  it("points north", () => {
    expect(initialBearingRad({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(0, 12);
  });

  it("points south", () => {
    expect(initialBearingRad({ lat: 0, lon: 0 }, { lat: -1, lon: 0 })).toBeCloseTo(Math.PI, 12);
  });

  it("points west within [0, 2π)", () => {
    expect(initialBearingRad({ lat: 0, lon: 0 }, { lat: 0, lon: -1 })).toBeCloseTo((3 * Math.PI) / 2, 12);
  });
});

describe("intermediatePoint", () => {
  const a = { lat: 48.375, lon: -124.61 };
  const b = { lat: 44.615, lon: -124.08 };

  it("returns the start at fraction 0 and the end at fraction 1", () => {
    const p0 = intermediatePoint(a, b, 0);
    const p1 = intermediatePoint(a, b, 1);
    expect(p0.lat).toBeCloseTo(a.lat, 6);
    expect(p0.lon).toBeCloseTo(a.lon, 6);
    expect(p1.lat).toBeCloseTo(b.lat, 6);
    expect(p1.lon).toBeCloseTo(b.lon, 6);
  });

  it("finds the midpoint along the equator", () => {
    const m = intermediatePoint({ lat: 0, lon: 0 }, { lat: 0, lon: 2 }, 0.5);
    expect(m.lat).toBeCloseTo(0, 9);
    expect(m.lon).toBeCloseTo(1, 9);
  });

  it("returns the point itself when both ends are the same", () => {
    const m = intermediatePoint(a, a, 0.5);
    expect(m.lat).toBeCloseTo(a.lat, 9);
    expect(m.lon).toBeCloseTo(a.lon, 9);
  });

  it("splits a distance in proportion to the fraction", () => {
    const q = intermediatePoint(a, b, 0.25);
    expect(distanceM(a, q)).toBeCloseTo(0.25 * distanceM(a, b), 3);
  });
});

describe("destinationPoint", () => {
  const start = { lat: 48.1, lon: -123.4 };

  it("lands the given distance away on the given initial bearing", () => {
    for (const deg of [0, 45, 90, 200, 315]) {
      const p = destinationPoint(start, degToRad(deg), 926);
      expect(distanceM(start, p)).toBeCloseTo(926, 6);
      expect(radToDeg(initialBearingRad(start, p))).toBeCloseTo(deg, 6);
    }
  });

  it("goes nowhere for 0 m", () => {
    expect(destinationPoint(start, 1, 0)).toEqual(start);
  });

  it("wraps across the antimeridian", () => {
    expect(destinationPoint({ lat: 0, lon: 179.999 }, degToRad(90), 1000).lon).toBeLessThan(-179.99);
  });
});

import { describe, expect, it } from "vitest";
import { ANGLE_TOL_RAD } from "../../src/core/angles";
import { apparentWind, pointOfSail, POINT_OF_SAIL_LABEL } from "../../src/core/wind";
import { degToRad, radToDeg } from "../../src/core/units";

describe("apparentWind", () => {
  it("computes AWS and AWA for a beam true wind", () => {
    const w = apparentWind(10, Math.PI / 2, 5);
    expect(w.awsMps).toBeCloseTo(11.18, 3);
    expect(radToDeg(w.awaRad)).toBeCloseTo(63.43, 2);
  });

  it("keeps the sign for wind on the port side", () => {
    expect(apparentWind(10, -Math.PI / 2, 5).awaRad).toBeLessThan(0);
  });

  it("adds boat speed to a head wind", () => {
    const w = apparentWind(10, 0, 5);
    expect(w.awsMps).toBeCloseTo(15, 9);
    expect(w.awaRad).toBeCloseTo(0, 9);
  });

  it("is the boat's own speed, dead ahead, in no true wind", () => {
    const w = apparentWind(0, 0, 4);
    expect(w.awsMps).toBeCloseTo(4, 9);
    expect(w.awaRad).toBeCloseTo(0, 9);
  });

  it("is nothing at all with neither wind nor boat speed", () => {
    expect(apparentWind(0, 1, 0).awsMps).toBe(0);
  });

  it("equals true wind when the boat is stopped", () => {
    const w = apparentWind(10, 1.2, 0);
    expect(w.awsMps).toBeCloseTo(10, 9);
    expect(w.awaRad).toBeCloseTo(1.2, 9);
  });
});

describe("pointOfSail", () => {
  it.each([
    [45, "closeHauled"],
    [60, "closeReach"],
    [80, "beamReach"],
    [110, "beamReach"],
    [150, "broadReach"],
    [170, "running"],
    [-45, "closeHauled"],
  ] as const)("%d deg is %s", (deg, expected) => {
    expect(pointOfSail(degToRad(deg))).toBe(expected);
  });

  it("is on the edge's side within the angle tolerance, and past it beyond", () => {
    expect(pointOfSail(degToRad(60) - ANGLE_TOL_RAD / 2)).toBe("closeReach");
    expect(pointOfSail(degToRad(60) - 2 * ANGLE_TOL_RAD)).toBe("closeHauled");
    expect(pointOfSail(degToRad(110) + ANGLE_TOL_RAD / 2)).toBe("beamReach");
    expect(pointOfSail(degToRad(110) + 2 * ANGLE_TOL_RAD)).toBe("broadReach");
    expect(pointOfSail(degToRad(150) + ANGLE_TOL_RAD / 2)).toBe("broadReach");
    expect(pointOfSail(degToRad(150) + 2 * ANGLE_TOL_RAD)).toBe("running");
  });

  it("reads the same on either side and across the wrap", () => {
    expect(pointOfSail(degToRad(-100))).toBe("beamReach");
    expect(pointOfSail(degToRad(260))).toBe("beamReach");
    expect(pointOfSail(degToRad(-180))).toBe("running");
    expect(pointOfSail(degToRad(180))).toBe("running");
  });

  it("has a label for every point of sail", () => {
    expect(POINT_OF_SAIL_LABEL).toEqual({
      closeHauled: "Close-hauled",
      closeReach: "Close reach",
      beamReach: "Beam reach",
      broadReach: "Broad reach",
      running: "Running",
    });
  });
});

import { describe, expect, it } from "vitest";
import { surfRidingSpeedMps } from "../../src/core/seakeepingBoat";
import { degToRad } from "@route-comfort/kernel";

describe("seakeeping boat physics", () => {
  it("computes surf-riding speed, only for following seas", () => {
    const astern = surfRidingSpeedMps(8.46, Math.PI);
    expect(astern).toBeCloseTo(2.6934, 4);
    expect(surfRidingSpeedMps(8.46, degToRad(120))).toBeNull();
    expect(surfRidingSpeedMps(8.46, degToRad(135.5))).not.toBeNull();
    expect(surfRidingSpeedMps(8.46, degToRad(150))).toBeCloseTo((astern ?? Number.NaN) / Math.cos(degToRad(30)), 6);
  });
});

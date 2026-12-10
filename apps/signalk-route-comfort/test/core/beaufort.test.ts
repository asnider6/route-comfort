import { describe, expect, it } from "vitest";
import { beaufortForce } from "../../src/core/beaufort";
import { knToMps } from "@route-comfort/kernel";

describe("beaufortForce", () => {
  it("maps typical speeds", () => {
    expect(beaufortForce(knToMps(26))).toBe(6);
    expect(beaufortForce(knToMps(34))).toBe(8);
  });

  it("clamps the ends", () => {
    expect(beaufortForce(0)).toBe(0);
    expect(beaufortForce(40)).toBe(12);
  });

  it("treats the upper limit as inclusive", () => {
    expect(beaufortForce(13.8)).toBe(6);
    expect(beaufortForce(13.81)).toBe(7);
  });
});

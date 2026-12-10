import { describe, expect, it } from "vitest";
import { isNight } from "../../src/core/night";
import type { LatLon } from "@route-comfort/kernel";

const SEATTLE: LatLon = { lat: 47.68, lon: -122.41 };
/** 2026-12-02 20:00Z is noon in Seattle; 10:00Z is 2 am. */
const NOON = Date.UTC(2026, 11, 2, 20);
const TWO_AM = Date.UTC(2026, 11, 2, 10);

describe("isNight", () => {
  it("is night in Seattle at 2 am local", () => {
    expect(isNight(SEATTLE, TWO_AM)).toBe(true);
  });

  it("is day in Seattle at noon local", () => {
    expect(isNight(SEATTLE, NOON)).toBe(false);
  });
});

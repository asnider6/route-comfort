import { describe, expect, it } from "vitest";
import { rollWindows, SEA_STATE_MODERATE as MODERATE } from "../src/seaStateThresholds";

describe("rollWindows", () => {
  it("uses the windows as set for a roll period timed at the dock", () => {
    expect(rollWindows(MODERATE, false)).toEqual({ high: 0.2, moderate: 0.4 });
  });

  it("widens both windows by the estimate's uncertainty, added as an independent error", () => {
    const w = rollWindows(MODERATE, true);
    expect(w.high).toBeCloseTo(Math.hypot(0.2, 0.25), 12);
    expect(w.moderate).toBeCloseTo(Math.hypot(0.4, 0.25), 12);
  });
});

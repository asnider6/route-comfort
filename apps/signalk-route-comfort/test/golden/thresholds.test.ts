import { describe, it } from "vitest";
import type { Preset, Thresholds } from "../../src/core/thresholds";
import { resolveThresholds } from "../../src/core/thresholds";
import { overridesToSi, retiredOverrideWarnings } from "../../src/plugin/settings";
import { matchBaseline, sortKeys, useFakeWallClock } from "./support";

const PRESETS: readonly Preset[] = ["conservative", "moderate", "bold"];
/** A scaled field, a field no preset scales, and both. */
const OVERRIDES: Readonly<Record<string, Partial<Thresholds>>> = {
  none: {},
  scaled: { windWarningMps: 15 },
  unscaled: { rollWindow: 0.2 },
  both: { windWarningMps: 15, rollWindow: 0.2 },
};
/** One current name and two retired ones (the SI name and its user-unit form). */
const MIXED = { windWarningKn: 25, heelHighAwsMps: 12, heelHighAwsKn: 23 };

describe("thresholds", () => {
  useFakeWallClock();

  it("thresholds", () => {
    // Sorted, so a re-record does not depend on the order the threshold parts are composed in.
    const recorded = {
      resolved: Object.fromEntries(
        PRESETS.map((preset) => [
          preset,
          Object.fromEntries(Object.entries(OVERRIDES).map(([name, overrides]) => [name, resolveThresholds(preset, overrides)])),
        ]),
      ),
      overridesToSi: overridesToSi(MIXED),
      retiredOverrideWarnings: retiredOverrideWarnings(MIXED),
    };
    matchBaseline("thresholds", sortKeys(recorded));
  });
});

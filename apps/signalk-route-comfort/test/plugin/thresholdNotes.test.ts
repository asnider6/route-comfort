import { describe, expect, it } from "vitest";
import { MODERATE, resolveThresholds, type Thresholds } from "../../src/core/thresholds";
import { settingsSchema } from "../../src/plugin/settings";
import { THRESHOLD_NOTES, thresholdDescription } from "../../src/plugin/thresholdNotes";

const KEYS = Object.keys(MODERATE) as (keyof Thresholds)[];

describe("thresholdDescription", () => {
  it("says what a scaled limit means, what each preset sets it to and where it comes from", () => {
    expect(thresholdDescription("heelToleranceRad")).toBe(
      "The heel angle you will carry before reefing; the sail plan reefs to stay within it. Presets: conservative 15 · moderate 20 · bold 25. Judgement (practitioner sources): tune it to your boat and crew. Leave blank to use your preset.",
    );
  });

  it("says a limit the presets leave alone is the same in every preset, and that it is a published limit", () => {
    const text = thresholdDescription("knockdownLoaRatio");
    expect(text).toContain("0.3 in every preset");
    expect(text).toContain("Published limit");
    expect(text.endsWith("Leave blank to use it.")).toBe(true);
  });

  it("shows each preset in user units, rounded to two decimals", () => {
    expect(thresholdDescription("seasickHighPct")).toContain("conservative 22.5 · moderate 30 · bold 37.5");
    expect(thresholdDescription("crossSeaMinAngleRad")).toContain("60 in every preset");
    expect(thresholdDescription("breakingSteepness")).toContain("0.04 in every preset");
  });

  it("calls the breaking steepness a judgement from observed seas, not a published limit", () => {
    expect(THRESHOLD_NOTES.breakingSteepness.basis).toBe(
      "Judgement: real seas reach a significant steepness of about 0.02-0.06 (Banner et al. 2000; fully developed sea spectra); the theoretical 1/7 limit applied to the largest wave almost never fires.",
    );
  });

  it("is computed from the thresholds: a changed preset value changes the text", () => {
    const changed = thresholdDescription("wetMinHsM", (preset) => resolveThresholds(preset, { wetMinHsM: 1.4 }));
    expect(changed).toContain("moderate 1.4");
    expect(thresholdDescription("wetMinHsM")).toContain("moderate 1 ");
  });

  it("has a note for every threshold, each saying what kind of limit it is", () => {
    expect(Object.keys(THRESHOLD_NOTES).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(THRESHOLD_NOTES[key].basis).toMatch(
        /^(Judgement|Published limit|Derived from|The prediction is|A data filter|A numerical cut-off)/,
      );
      // The computed part only: the wording itself may say "undefined" (the riding-with-waves note does).
      const computed = thresholdDescription(key).replace(THRESHOLD_NOTES[key].meaning, "").replace(THRESHOLD_NOTES[key].basis, "");
      expect(computed).not.toMatch(/NaN|undefined/);
    }
  });
});

const SCHEMA = settingsSchema([]);

describe("settingsSchema descriptions", () => {
  const tolerance = SCHEMA.properties.tolerance.properties;

  it("gives every override a description that says how to use the preset", () => {
    const overrides = Object.values(tolerance.overrides.properties) as { description: string }[];
    expect(overrides).toHaveLength(KEYS.length);
    for (const o of overrides) expect(o.description).toMatch(/Leave blank to use (your preset|it)\.$/);
  });

  it("says in the preset description that published limits stay the same", () => {
    expect(tolerance.preset.description).toBe(
      "Conservative flags earlier (×0.75), bold later (×1.25). Published safety limits and modelling constants stay the same in every preset; each limit below says which it is.",
    );
  });
});

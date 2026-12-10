import { describe, expect, it } from "vitest";
import { assessOption, chooseOption, isForecastGap, recordFor, scheduleSegments, withCarriedSail } from "../../src/core/report";
import { buildConditions } from "../../src/core/conditions";
import { DISCOMFORT_KINDS } from "../../src/core/discomfortSet";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { MODERATE } from "../../src/core/thresholds";
import { knToMps } from "@route-comfort/kernel";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { hazard, noForecast, quietInput, rated, segment } from "../helpers/reports";
import type { AssessedOption } from "../../src/core/report";

describe("assessOption", () => {
  it("composes the record, hazards, discomfort and description for the same input", () => {
    const a = assessOption(quietInput(), MODERATE, defaultSailPlanConfig());
    expect(a.option).toEqual(quietInput().option);
    // The boat is stored once, at assessment.boat, not copied into every option's record.
    expect("boat" in a.conditions).toBe(false);
    expect(a.hazards).toEqual([]);
    expect(Object.keys(a.discomfort)).toEqual([...DISCOMFORT_KINDS]);
    expect(a.onBoard.length).toBeGreaterThan(0);
  });
});

describe("recordFor", () => {
  it.each(["direct", "motoring"] as const)("puts back the record a %s segment's option was assessed from", (mode) => {
    const input = { ...quietInput(), mode };
    const stored = assessOption(input, MODERATE, defaultSailPlanConfig());
    expect(recordFor({ mode }, stored, input.boat)).toEqual(buildConditions(input, MODERATE));
  });

  it("puts back a tacking option's own tack, heading and speed", () => {
    const input = { ...quietInput({ tack: "port", headingRad: 1.2, boatSpeedMps: 3.1 }), mode: "tacking" as const };
    const stored = assessOption(input, MODERATE, defaultSailPlanConfig());
    expect(recordFor({ mode: "tacking" }, stored, input.boat)).toEqual(buildConditions(input, MODERATE));
  });
});

describe("chooseOption", () => {
  it("returns -1 for no options", () => {
    expect(chooseOption([])).toBe(-1);
  });

  it("prefers the option with no hazard over one with a caution", () => {
    expect(chooseOption([rated({ hazards: [hazard("caution")] }), rated({ tack: "port" })])).toBe(1);
  });

  it("prefers a caution over a warning even when the warning is alone", () => {
    expect(
      chooseOption([rated({ hazards: [hazard("warning")] }), rated({ hazards: [hazard("caution"), hazard("caution", "broaching")] })]),
    ).toBe(1);
  });

  it("with equal worst severity, prefers fewer hazards", () => {
    expect(
      chooseOption([
        rated({ hazards: [hazard("caution"), hazard("caution", "broaching")] }),
        rated({ hazards: [hazard("caution")], tack: "port" }),
      ]),
    ).toBe(1);
  });

  it("with equal hazards, a high heel loses to a moderate one", () => {
    expect(chooseOption([rated({ heel: "high" }), rated({ heel: "moderate", tack: "port" })])).toBe(1);
  });

  it("hazards outrank discomfort", () => {
    expect(chooseOption([rated({ hazards: [hazard("caution")], heel: "none" }), rated({ heel: "high", tack: "port" })])).toBe(1);
  });

  it("with everything else equal, takes the longer tack", () => {
    expect(chooseOption([rated({ tack: "starboard", longerTack: false }), rated({ tack: "port", longerTack: true })])).toBe(1);
  });

  it("with everything equal, takes starboard", () => {
    expect(chooseOption([rated({ tack: "port" }), rated({ tack: "starboard" })])).toBe(1);
    expect(chooseOption([rated({ tack: "starboard" }), rated({ tack: "port" })])).toBe(0);
  });

  it("keeps the first of two identical options", () => {
    expect(chooseOption([rated({}), rated({})])).toBe(0);
  });
});

describe("isForecastGap", () => {
  const unknownAll = rated({
    levels: { seasickness: "unknown", slamming: "unknown", roll: "unknown", heel: "unknown", confusedSea: "unknown" },
  });

  it("is true for a segment with no forecast", () => {
    expect(isForecastGap(noForecast(0))).toBe(true);
  });

  it("is true when every discomfort kind is unknown and there is no hazard", () => {
    expect(isForecastGap(segment(0, { options: [unknownAll] }))).toBe(true);
  });

  it("is false when one kind is known", () => {
    expect(
      isForecastGap(
        segment(0, {
          options: [rated({ levels: { seasickness: "unknown", slamming: "unknown", roll: "unknown", confusedSea: "unknown" } })],
        }),
      ),
    ).toBe(false);
  });

  it("is false for a segment with a hazard, even with every kind unknown", () => {
    expect(isForecastGap(segment(0, { options: [{ ...unknownAll, hazards: [hazard("caution")] }] }))).toBe(false);
  });

  it("judges the recommended option", () => {
    expect(isForecastGap(segment(0, { options: [rated({}), unknownAll], recommended: 1 }))).toBe(true);
    expect(isForecastGap(segment(0, { options: [rated({}), unknownAll], recommended: 0 }))).toBe(false);
  });
});

describe("withCarriedSail", () => {
  const plan = defaultSailPlanConfig();
  const at = (twsKn: number, twdRad: number) => {
    const input = quietInput({ twaRad: twdRad });
    return assessOption({ ...input, conditions: { ...input.conditions, twsMps: knToMps(twsKn), twdRad } }, MODERATE, plan);
  };
  const carried = (o: ReturnType<typeof at>, step: number) =>
    withCarriedSail(segment(0, { options: [o] }), step, { boat: PS37_PROFILE, sailPlan: plan, thresholds: MODERATE }).options[0];

  it("explains a deeper carried step to windward: the heel at that step, and what the segment needs on its own", () => {
    const o = at(10, 0);
    expect(o.sail.step).toBe(0);
    const c = carried(o, 1);
    expect(c?.sail.step).toBe(1);
    expect(c?.sail.reason).toMatch(/^Heeling about \d+° with the First reef in /);
    expect(c?.sail.reason).toContain("; on its own this segment needs the Full sail");
    expect(c?.discomfort.heel.reason).toBe(c?.sail.reason);
  });

  it("explains a deeper carried step downwind, keeping the requirement's numbers", () => {
    const o = at(22, Math.PI);
    expect(o.sail).toMatchObject({ basis: "downwind", step: 0 });
    const c = carried(o, 1);
    expect(c?.sail).toMatchObject({ basis: "downwind", step: 1, stepName: "First reef" });
    expect(c?.sail.reason).toMatch(
      /^Carrying the First reef from the sail plan; on its own this segment needs the Full sail: Running in 22 kn true, below the 25 kn downwind reef point/,
    );
  });

  it("falls back to the required step when the carried step is lighter", () => {
    const o = at(22, Math.PI);
    const needy = { ...o, sail: { ...o.sail, step: 2, stepName: "Second reef" } };
    expect(carried(needy, 1)).toBe(needy);
    expect(carried(needy, 0)).toBe(needy);
  });

  it("leaves the sail alone when the plan carries the step required", () => {
    const o = at(22, Math.PI);
    expect(carried(o, 0)).toBe(o);
  });
});

describe("scheduleSegments", () => {
  it("knows the wind on a segment with wind but no wave forecast", () => {
    const input = quietInput();
    const windOnly = assessOption(
      { ...input, conditions: { ...input.conditions, waves: null, combinedHsM: null } },
      MODERATE,
      defaultSailPlanConfig(),
    );
    const [s] = scheduleSegments([segment(0, { options: [windOnly] })]);
    expect(s).toMatchObject({ sailing: true, windKnown: true, required: 0 });
  });
});

describe("scheduleSegments windPhrase", () => {
  const at = (twsKn: number, twdRad: number) => {
    const input = quietInput({ twaRad: twdRad });
    return assessOption(
      { ...input, conditions: { ...input.conditions, twsMps: knToMps(twsKn), twdRad } },
      MODERATE,
      defaultSailPlanConfig(),
    );
  };

  it("gives the apparent wind to windward and the true wind downwind, as the sail rule reads them", () => {
    const [up] = scheduleSegments([segment(0, { options: [at(12, 0)] })]);
    expect(up?.windPhrase).toMatch(/^\d+ kn apparent$/);
    const [down] = scheduleSegments([segment(0, { options: [at(22, Math.PI)] })]);
    expect(down?.windPhrase).toBe("22 kn true");
  });

  it("is null with no wind forecast", () => {
    const [s] = scheduleSegments([noForecast(0)]);
    expect(s?.windPhrase).toBeNull();
  });
});

describe("scheduleSegments windHazard", () => {
  const strong = {
    kind: "strongWind",
    severity: "warning",
    reason: "Wind 37 kn gusting 45 kn; hard on the rig",
    magnitude: 1,
    source: "s",
  } as const;

  it("is set from a strong wind hazard on the other tack, and null without one", () => {
    const shown = rated({ tack: "port" });
    const other = rated({ tack: "starboard", hazards: [strong] });
    const [s] = scheduleSegments([segment(0, { mode: "tacking", options: [shown, other], recommended: 0 })]);
    expect(s?.windHazard).toBe("wind 37 kn gusting 45 kn");
    const gusty = { ...strong, reason: "Gusts 37 kn are above the 35 kn limit (wind 24 kn) (judgement)" } as const;
    const [g] = scheduleSegments([segment(0, { options: [rated({ hazards: [gusty] })] })]);
    expect(g?.windHazard).toBe("gusts 37 kn are above the 35 kn limit (wind 24 kn) (judgement)");
    expect(g?.flags).toContainEqual({
      kind: "hazard",
      text: "safety warning: strong wind, gusts 37 kn are above the 35 kn limit (wind 24 kn) (judgement)",
    });
    const [q] = scheduleSegments([segment(0, { options: [rated({})] })]);
    expect(q?.windHazard).toBeNull();
  });
});

describe("scheduleSegments flags", () => {
  const withSea = (o: AssessedOption, totalHsM: number): AssessedOption => ({ ...o, conditions: { ...o.conditions, totalHsM } });
  const broaching = {
    kind: "broaching",
    severity: "caution",
    reason: "Following sea 2.1 m at 6.0 s; boat 7 kn",
    magnitude: 1,
    source: "s",
  } as const;

  it("flags night, the worst sea and every hazard across both tacks, each with its numbers", () => {
    const shown = withSea(rated({ night: true, tack: "port", levels: { roll: "moderate" } }), 1.2);
    const other = withSea(rated({ tack: "starboard", levels: { roll: "high", confusedSea: "moderate" }, hazards: [broaching] }), 3.4);
    const [s] = scheduleSegments([segment(0, { mode: "tacking", options: [shown, other], recommended: 0 })]);
    expect(s?.flags).toEqual([
      { kind: "night", text: "at night" },
      { kind: "bigSea", text: "in a 3.4 m sea (rolling high, confused sea moderate)" },
      { kind: "hazard", text: "safety caution: broaching (following sea 2.1 m at 6.0 s)" },
    ]);
  });

  it("does not flag a sea below moderate", () => {
    const [s] = scheduleSegments([segment(0, { options: [withSea(rated({ levels: { roll: "low", confusedSea: "low" } }), 3.4)] })]);
    expect(s?.flags).toEqual([]);
  });

  it("names a sea with no height known by its rating's own reason", () => {
    const o = rated({ levels: { roll: "moderate" } });
    const noHeight: AssessedOption = { ...o, conditions: { ...o.conditions, totalHsM: null, combinedOnly: null } };
    const [s] = scheduleSegments([segment(0, { options: [noHeight] })]);
    expect(s?.flags[0]?.kind).toBe("bigSea");
    expect(s?.flags[0]?.text).toContain(o.discomfort.roll.reason.charAt(0).toLowerCase() + o.discomfort.roll.reason.slice(1));
  });
});

import { describe, expect, it } from "vitest";
import { MODERATE, resolveThresholds } from "../../src/core/thresholds";
import { degToRad, knToMps, nmToM } from "@route-comfort/kernel";
import { DEFAULT_SAIL_STEPS } from "@route-comfort/sail-plan";
import {
  DEFAULT_SETTINGS,
  overridesToSi,
  retiredSettingWarnings,
  settingsSchema,
  toAssessConfig,
  withDefaults,
} from "../../src/plugin/settings";
import { fakePolarService } from "../helpers/polarManagement";
import { readSpeedModel } from "../../src/plugin/polarManagement";

/** The defaults plus the one thing a boat must give: its length. */
const WITH_LOA = withDefaults({ boat: { loaM: 11.25 } });
const NO_SOURCES = { signalK: {}, model: null, warnings: [] } as const;

describe("toAssessConfig", () => {
  it("turns the defaults into moderate thresholds and 5 nm segments", () => {
    const { config, warnings } = toAssessConfig(WITH_LOA, null, NO_SOURCES);
    expect(config.thresholds).toEqual(MODERATE);
    // min(5 nm, 5 kn × 60 min) = 5 nm.
    expect(config.segmentMaxLengthM).toBeCloseTo(nmToM(5), 6);
    expect(config.sailing).toMatchObject({ speedModel: null, fallbackSpeedMps: knToMps(5), minSailSpeedMps: knToMps(3) });
    expect(config.boat.loaM).toEqual({ value: 11.25, provenance: { kind: "entered" } });
    expect(config.boat.rollPeriodS.provenance.kind).toBe("estimated");
    expect(warnings).toEqual([]);
  });

  it("converts user-unit overrides to SI", () => {
    const s = withDefaults({
      boat: { loaM: 11.25 },
      tolerance: { preset: "moderate", overrides: { windWarningKn: 20, crossSeaMinAngleDeg: 45 } },
    });
    const t = toAssessConfig(s, null, NO_SOURCES).config.thresholds;
    expect(t.windWarningMps).toBeCloseTo(knToMps(20), 9);
    expect(t.crossSeaMinAngleRad).toBeCloseTo(degToRad(45), 9);
    expect(t.headCautionHsM).toBe(MODERATE.headCautionHsM);
  });

  it("applies the preset under the overrides", () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, tolerance: { preset: "conservative", overrides: { headWarningHsM: 2 } } });
    expect(toAssessConfig(s, null, NO_SOURCES).config.thresholds).toEqual(resolveThresholds("conservative", { headWarningHsM: 2 }));
  });

  it("rejects an override it does not know", () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, tolerance: { overrides: { bogusKn: 10 } } });
    expect(() => toAssessConfig(s, null, NO_SOURCES)).toThrow(/unknown threshold "bogusKn"/);
  });

  it("skips retired overrides with a warning naming each, and still uses the rest", () => {
    const s = withDefaults({
      boat: { loaM: 11.25 },
      tolerance: { overrides: { windCautionKn: 20, steepCaution: 0.05, heelHighAwsKn: 22, wetAwsKn: 22 } },
    });
    const { config, warnings } = toAssessConfig(s, null, NO_SOURCES);
    expect(warnings).toEqual([
      "Threshold override windCautionKn is no longer used and was ignored",
      "Threshold override steepCaution is no longer used and was ignored",
      "Threshold override heelHighAwsKn is no longer used and was ignored",
    ]);
    expect(config.thresholds.wetAwsMps).toBe(knToMps(22));
  });

  it("warns about a saved override of either retired heel wind limit", () => {
    const s = withDefaults({
      boat: { loaM: 11.25 },
      tolerance: { overrides: { heelModerateAwsKn: 18 } },
    });
    expect(toAssessConfig(s, null, NO_SOURCES).warnings).toEqual([
      "Threshold override heelModerateAwsKn is no longer used and was ignored",
    ]);
  });

  it("converts overrides without throwing on a retired key", () => {
    expect(overridesToSi({ windCautionKn: 20, wetMinHsM: 2 } as never)).toEqual({ wetMinHsM: 2 });
  });

  it("throws the LOA message when no length is set", () => {
    expect(() => toAssessConfig(withDefaults({}), null, NO_SOURCES)).toThrow(/Boat length overall \(LOA\) is not set/);
  });

  it("resolves the boat from the settings, with the assumed GM", () => {
    const s = withDefaults({ boat: { loaM: 11.25, draftM: 1.68, designCategory: "B", assumedGmM: 0.8 } });
    const { boat } = toAssessConfig(s, null, NO_SOURCES).config;
    expect(boat.draftM).toEqual({ value: 1.68, provenance: { kind: "entered" } });
    expect(boat.designCategory.value).toBe("B");
    expect(boat.rollPeriodS.provenance).toMatchObject({ kind: "estimated" });
    expect(JSON.stringify(boat.rollPeriodS.provenance)).toContain("assumed GM of 0.8 m");
  });

  it("carries a speed model into the sailing config", () => {
    const { model } = readSpeedModel(fakePolarService(), 5);
    const { config, warnings } = toAssessConfig(WITH_LOA, model, NO_SOURCES);
    expect(config.sailing.speedModel).toBe(model);
    expect(config.sailing.speedModel?.speedAt(knToMps(10), degToRad(90))).toBeGreaterThan(0);
    expect(warnings).toEqual([]);
  });

  it("passes the roll period through as entered", () => {
    const s = withDefaults({ boat: { loaM: 11.25, rollPeriodS: 4.2 } });
    expect(toAssessConfig(s, null, NO_SOURCES).config.boat.rollPeriodS).toEqual({ value: 4.2, provenance: { kind: "entered" } });
  });

  it("caps segments by fallback speed × minutes", () => {
    const s = withDefaults({ boat: { loaM: 11.25, fallbackSpeedKn: 4 }, segmentMaxMinutes: 30 });
    expect(toAssessConfig(s, null, NO_SOURCES).config.segmentMaxLengthM).toBeCloseTo(nmToM(2), 6);
  });

  it.each<[string, Record<string, unknown>]>([
    ["boat.fallbackSpeedKn", { boat: { fallbackSpeedKn: 0 } }],
    ["boat.minSailSpeedKn", { boat: { minSailSpeedKn: -1 } }],
    ["boat.rollPeriodS", { boat: { rollPeriodS: 0 } }],
    ["boat.loaM", { boat: { loaM: 0 } }],
    ["boat.lwlM", { boat: { lwlM: -1 } }],
    ["boat.beamM", { boat: { beamM: 0 } }],
    ["boat.draftM", { boat: { draftM: 0 } }],
    ["boat.displacementKg", { boat: { displacementKg: 0 } }],
    ["boat.ballastKg", { boat: { ballastKg: 0 } }],
    ["boat.assumedGmM", { boat: { assumedGmM: 0 } }],
    ["boat.designYear", { boat: { designYear: 1700 } }],
    ["boat.designYear", { boat: { designYear: 2101 } }],
    ["boat.designYear", { boat: { designYear: 1978.5 } }],
    ["boat.designCategory", { boat: { designCategory: "E" } }],
    ["boat.keelType", { boat: { keelType: "keel" } }],
    ["segmentMaxNm", { segmentMaxNm: Number.NaN }],
    ["segmentMaxMinutes", { segmentMaxMinutes: 0 }],
    ["maxPassageHours", { maxPassageHours: 0 }],
    ["maxJoinNm", { maxJoinNm: 0 }],
    ["currents.maxStationDistanceNm", { currents: { maxStationDistanceNm: 0 } }],
    ["currents.maxStationDistanceNm", { currents: { maxStationDistanceNm: -1 } }],
    ["currents.minHeadwayKn", { currents: { minHeadwayKn: 0 } }],
    ["currents.minHeadwayKn", { currents: { minHeadwayKn: -0.5 } }],
    ["cacheMinutes", { cacheMinutes: -5 }],
    ["departureOffsetsHours", { departureOffsetsHours: [0, -6] }],
    ["departureOffsetsHours", { departureOffsetsHours: Array.from({ length: 13 }, (_, i) => i) }],
    ["segmentMaxNm", { segmentMaxNm: 0.05 }],
  ])("rejects a bad %s, naming it", (name, raw) => {
    const withBoat = withDefaults({ ...raw, boat: { loaM: 11.25, ...(raw.boat as object | undefined) } });
    expect(() => toAssessConfig(withBoat, null, NO_SOURCES)).toThrow(new RegExp(`^Setting ${name.replace(".", "\\.")} `));
    expect(() => toAssessConfig(withBoat, null, NO_SOURCES)).toThrow(RangeError);
  });
});

describe("withDefaults", () => {
  it("fills everything from nothing", () => {
    expect(withDefaults(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(withDefaults({})).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps what was set and fills the rest, nested too", () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, cacheMinutes: 0, windModel: "ecmwf_ifs025" });
    expect(s.boat).toEqual({ ...DEFAULT_SETTINGS.boat, loaM: 11.25 });
    expect(s.cacheMinutes).toBe(0);
    expect(s.windModel).toBe("ecmwf_ifs025");
    expect(s.tolerance).toEqual(DEFAULT_SETTINGS.tolerance);
  });

  it("ignores a saved polarPath", () => {
    const s = withDefaults({ boat: { loaM: 11.25, polarPath: "/polars/boat.csv" } });
    expect(s.boat).toEqual({ ...DEFAULT_SETTINGS.boat, loaM: 11.25 });
    expect("polarPath" in s.boat).toBe(false);
  });

  it("does not share arrays with the defaults", () => {
    withDefaults({}).departureOffsetsHours.push(99);
    expect(DEFAULT_SETTINGS.departureOffsetsHours).toEqual([0, 6, 12, 24]);
  });
});

const SCHEMA = settingsSchema([]);

describe("the boat model choice", () => {
  const model = (names: readonly string[]) =>
    settingsSchema(names).properties.boat.properties.model as { enum?: string[]; description: string };

  it("counts a long list with a thousands separator", () => {
    expect(model(Array.from({ length: 1243 }, (_, i) => `M${i}`)).description).toContain("from a list of 1,243 boats");
  });

  it("has no empty choice list when the models could not be read", () => {
    const m = model([]);
    expect(m).not.toHaveProperty("enum");
    expect(m.description).toMatch(/could not be read/);
  });
});

describe("settingsSchema", () => {
  /** Collect the defaults the schema declares, in the shape of the settings. */
  function schemaDefaults(node: Record<string, unknown>): unknown {
    if (node.type === "object" && typeof node.properties === "object" && node.properties !== null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node.properties as Record<string, Record<string, unknown>>)) {
        const d = schemaDefaults(v);
        if (d !== undefined) out[k] = d;
      }
      return Object.keys(out).length > 0 ? out : undefined;
    }
    return node.default;
  }

  it("declares the same defaults as the code", () => {
    const declared = schemaDefaults(SCHEMA);
    // Optional settings (no default) are absent from both.
    expect(declared).toEqual(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  });

  it("tells the owner how to time the roll period at the dock", () => {
    expect(SCHEMA.properties.boat.properties.rollPeriodS.description).toContain("time 10 full rolls and divide by 10");
  });

  it("titles the sustained wind limit as the caution it raises", () => {
    expect(SCHEMA.properties.tolerance.properties.overrides.properties.windWarningKn?.title).toBe("Strong wind caution, sustained (kn)");
  });

  it("puts units in the titles of user-unit settings", () => {
    const text = JSON.stringify(SCHEMA);
    for (const unit of ["(kn)", "(nm)", "(minutes)", "(hours)", "(s)", "(m)", "(kg)", "(°)"]) {
      expect(text).toContain(unit);
    }
  });

  it("offers the boat profile fields, an enum for the keel and category, and says Monohull", () => {
    const boat = SCHEMA.properties.boat;
    expect(boat.title).toBe("Monohull");
    expect(boat.properties).toHaveProperty("draftM");
    expect(boat.properties.keelType.enum).toEqual(["fin", "bulb", "wing", "long", "lifting"]);
    expect(boat.properties.designCategory.enum).toEqual(["A", "B", "C", "D"]);
    expect(boat.properties.assumedGmM.default).toBe(0.5);
    expect(SCHEMA.properties.writeFreeboard.title).toBe("Allow drawing an assessed departure on the chart (Freeboard notes and regions)");
  });

  it("offers an override for every threshold", () => {
    const overrides = SCHEMA.properties.tolerance.properties.overrides.properties;
    expect(Object.keys(overrides)).toHaveLength(Object.keys(MODERATE).length);
    expect(overrides).toHaveProperty("windWarningKn");
    expect(overrides).toHaveProperty("crossSeaMinAngleDeg");
    expect(overrides).toHaveProperty("crossSeaMinHsM");
  });
});

describe("settingsSchema(modelNames)", () => {
  it("offers the model names as an enum and does not require LOA", () => {
    const schema = settingsSchema(["A", "B"]);
    const model = schema.properties.boat.properties.model;
    expect(model.enum).toEqual(["A", "B"]);
    expect(model.title).toBe("Boat model");
    expect(model.description).toContain("from a list of 2 boats");
    expect(schema.properties.boat).not.toHaveProperty("required");
    expect(schema).not.toHaveProperty("required");
  });

  it("lists the source order in the boat section", () => {
    expect(settingsSchema([]).properties.boat.description).toMatch(/settings.*Signal K.*model.*estimate/);
  });
});

describe("toAssessConfig boat sources", () => {
  it("passes Signal K and model figures to the boat profile, with settings winning", () => {
    const { config } = toAssessConfig(withDefaults({ boat: { loaM: 10 } }), null, {
      signalK: { draftM: { value: 1.4, path: "design.draft" }, loaM: { value: 9, path: "design.length" } },
      model: { name: "M", fields: { draftM: 1.9, lwlM: 8 } },
      warnings: [],
    });
    expect(config.boat.loaM.value).toBe(10);
    expect(config.boat.draftM.provenance).toEqual({ kind: "signalK", path: "design.draft" });
    expect(config.boat.lwlM.provenance).toEqual({ kind: "model", model: "M" });
  });

  it("adds the source warnings and one line per conflict", () => {
    const { warnings } = toAssessConfig(withDefaults({ boat: { loaM: 10 } }), null, {
      signalK: { loaM: { value: 12, path: "design.length" } },
      model: null,
      warnings: ["hello"],
    });
    expect(warnings).toEqual(["hello", "Boat length overall: settings say 10, Signal K design.length says 12"]);
  });
});

describe("boat.model validation", () => {
  it.each([5, true, {}, ["A"]])("rejects a model that is %j, naming boat.model", (bad) => {
    const s = withDefaults({ boat: { loaM: 11.25, model: bad } });
    expect(() => toAssessConfig(s, null, NO_SOURCES)).toThrow(/^Setting boat\.model /);
    expect(() => toAssessConfig(s, null, NO_SOURCES)).toThrow(RangeError);
  });

  it("accepts a string or no model", () => {
    expect(() => toAssessConfig(withDefaults({ boat: { loaM: 11.25, model: "X" } }), null, NO_SOURCES)).not.toThrow();
  });
});

describe("null in an optional boat setting", () => {
  // The Admin UI can save a cleared field as null; it must read as not entered, not break start-up.
  const OPTIONAL = [
    "loaM",
    "lwlM",
    "beamM",
    "draftM",
    "displacementKg",
    "ballastKg",
    "designYear",
    "keelType",
    "designCategory",
    "model",
    "rollPeriodS",
  ] as const;

  it.each(OPTIONAL)("treats boat.%s: null as absent", (key) => {
    const s = withDefaults({ boat: { loaM: 11.25, [key]: null } });
    expect(key === "loaM" ? s.boat.loaM : key in s.boat).toBe(key === "loaM" ? undefined : false);
    const sources = key === "loaM" ? { ...NO_SOURCES, signalK: { loaM: { value: 11.25, path: "design.length" } } } : NO_SOURCES;
    expect(() => toAssessConfig(s, null, sources)).not.toThrow();
  });

  it("still rejects a bad value that is not null", () => {
    expect(() => toAssessConfig(withDefaults({ boat: { loaM: 11.25, draftM: 0 } }), null, NO_SOURCES)).toThrow(/boat.draftM/);
  });
});

describe("sail plan settings", () => {
  const plan = (sailPlan: Record<string, unknown>) => withDefaults({ boat: { loaM: 11.25, sailPlan } });
  const run = (sailPlan: Record<string, unknown>) => toAssessConfig(plan(sailPlan), null, NO_SOURCES).config.sailPlan;

  it("fills the defaults", () => {
    expect(withDefaults({}).boat.sailPlan).toEqual({ minHoldHours: 2, duskLeadHours: 4, holdReefsUntilDaylight: true });
    const p = toAssessConfig(WITH_LOA, null, NO_SOURCES).config.sailPlan;
    expect(p.calibration.label).toBe("default reef point (no owner reef point set)");
    expect(p.steps).toEqual(DEFAULT_SAIL_STEPS);
    expect(p.steps).toHaveLength(5);
    expect(p.steps.at(-1)).toEqual({ name: "Third reef or storm jib", areaFraction: 0.4 });
    expect(p.downwindReefTwsMps).toEqual([25, 32, 38, 44].map(knToMps));
  });

  it("calibrates from the owner reef point, heel defaulting to 20°", () => {
    const c = run({ reefPointAwsKn: 20 }).calibration;
    expect(c.label).toContain("owner's reef point");
    expect(c.awsMps).toBeCloseTo(knToMps(20), 9);
    expect(c.heelRad).toBeCloseTo(degToRad(20), 9);
    expect(run({ reefPointAwsKn: 20, reefPointHeelDeg: 25 }).calibration.heelRad).toBeCloseTo(degToRad(25), 9);
  });

  it("ignores a reef point heel given without a reef point wind", () => {
    const c = run({ reefPointHeelDeg: 30 }).calibration;
    expect(c.source).toBe("default");
    expect(c.heelRad).toBeCloseTo(degToRad(20), 9);
  });

  it("treats null optionals as absent", () => {
    const p = run({ reefPointAwsKn: null, reefPointHeelDeg: null, steps: null, downwindReefTwsKn: null });
    expect(p.calibration.source).toBe("default");
    expect(p.steps).toEqual(DEFAULT_SAIL_STEPS);
  });

  it("takes the owner steps and derives downwind limits for them", () => {
    const two = [
      { name: "Full", areaFraction: 1 },
      { name: "Reefed", areaFraction: 0.6 },
    ];
    expect(run({ steps: two }).downwindReefTwsMps).toEqual([knToMps(25)]);
    const five = [...DEFAULT_SAIL_STEPS, { name: "Storm jib", areaFraction: 0.2 }];
    expect(run({ steps: five }).downwindReefTwsMps).toEqual([25, 32, 38, 44, 50].map(knToMps));
    expect(run({ steps: two, downwindReefTwsKn: [22] }).downwindReefTwsMps).toEqual([knToMps(22)]);
  });

  it.each([
    ["reefPointAwsKn", { reefPointAwsKn: 0 }],
    ["reefPointHeelDeg", { reefPointHeelDeg: 0 }],
    ["reefPointHeelDeg", { reefPointHeelDeg: 45 }],
    ["steps", { steps: [] }],
    ["steps", { steps: [{ name: "", areaFraction: 1 }] }],
    ["steps", { steps: [{ name: "A", areaFraction: 1.2 }] }],
    [
      "steps",
      {
        steps: [
          { name: "A", areaFraction: 1 },
          { name: "B", areaFraction: 1 },
        ],
      },
    ],
    ["downwindReefTwsKn", { downwindReefTwsKn: [25, 32] }],
    ["downwindReefTwsKn", { downwindReefTwsKn: [25, 20, 38] }],
    ["downwindReefTwsKn", { downwindReefTwsKn: [0, 32, 38] }],
    ["minHoldHours", { minHoldHours: -1 }],
    ["duskLeadHours", { duskLeadHours: -1 }],
  ])("rejects a bad %s", (name, sailPlan) => {
    expect(() => run(sailPlan)).toThrow(new RegExp(`boat\\.sailPlan\\.${name}`));
  });

  it("is in the Admin UI schema, in user units", () => {
    const props = JSON.stringify(settingsSchema([]).properties.boat.properties.sailPlan.properties);
    expect(props).toContain("Reef point: apparent wind (kn)");
    expect(props).toContain("(°)");
    expect(props).toContain("at least (h)");
  });

  it("rejects a 45° reef point heel in the Admin UI too, as validation does", () => {
    const heel: Record<string, unknown> = settingsSchema([]).properties.boat.properties.sailPlan.properties.reefPointHeelDeg;
    expect(heel.exclusiveMaximum).toBe(45);
    expect(heel.maximum).toBeUndefined();
  });
});

describe("retiredSettingWarnings", () => {
  it("says a saved polar file path is no longer read", () => {
    expect(retiredSettingWarnings({ boat: { polarPath: "/p.csv" } })).toEqual([
      "polarPath is no longer read: import the file into Polar Management and select it.",
    ]);
  });

  it.each<[string, unknown]>([
    ["no settings", undefined],
    ["no boat", {}],
    ["no polar path", { boat: { loaM: 11.25 } }],
    ["a cleared polar path", { boat: { polarPath: null } }],
    ["an empty polar path", { boat: { polarPath: "" } }],
  ])("is silent for %s", (_, raw) => {
    expect(retiredSettingWarnings(raw)).toEqual([]);
  });
});

describe("settingsSchema without a polar path", () => {
  it("has no polarPath property", () => {
    const schema = settingsSchema([]) as { properties: { boat: { properties: Record<string, unknown> } } };
    expect(schema.properties.boat.properties).not.toHaveProperty("polarPath");
  });
});

describe("the currents settings", () => {
  it("defaults to a 2 nm station distance and a 1 kn minimum headway", () => {
    expect(DEFAULT_SETTINGS.currents).toEqual({ maxStationDistanceNm: 2, minHeadwayKn: 1 });
    expect(withDefaults({}).currents).toEqual({ maxStationDistanceNm: 2, minHeadwayKn: 1 });
  });

  it("fills the figures left out", () => {
    expect(withDefaults({ currents: { minHeadwayKn: 2 } }).currents).toEqual({ maxStationDistanceNm: 2, minHeadwayKn: 2 });
  });

  it("gives the defaults for settings saved before the group existed", () => {
    expect(withDefaults({ boat: { loaM: 11.25 }, maxJoinNm: 30 }).currents).toEqual({ maxStationDistanceNm: 2, minHeadwayKn: 1 });
  });

  it("is in the Admin UI schema with its defaults, titles and descriptions", () => {
    const { currents } = settingsSchema([]).properties;
    expect(currents.properties.maxStationDistanceNm).toMatchObject({ type: "number", default: 2, exclusiveMinimum: 0 });
    expect(currents.properties.minHeadwayKn).toMatchObject({ type: "number", default: 1, exclusiveMinimum: 0 });
    expect(currents.properties.maxStationDistanceNm.description).toBeTruthy();
    expect(currents.properties.minHeadwayKn.description).toBeTruthy();
  });
});

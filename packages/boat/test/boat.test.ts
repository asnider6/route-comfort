import { describe, expect, it } from "vitest";
import {
  capsizeScreening,
  estimatedFields,
  imoRollPeriodS,
  isBoatLengthMissing,
  mapSignalKKeel,
  resolveBoat,
  type BoatFields,
  type BoatSources,
} from "../src/boat";

/** The plugin's default assumed GM, m. */
const DEFAULT_ASSUMED_GM_M = 0.5;
import { DIMENSION_FITS, KEEL_DUMMIES, type DimensionFit, type Predictor } from "../src/boatFits";
import type { Valued } from "@route-comfort/kernel";

const PS37: BoatFields = {
  loaM: 11.25,
  lwlM: 8.46,
  beamM: 3.3,
  draftM: 1.68,
  displacementKg: 7257,
  ballastKg: 2812,
  designYear: 1978,
  keelType: "fin",
  designCategory: "A",
};

const sources = (settings: BoatFields, rest: Partial<BoatSources> = {}): BoatSources => ({
  settings,
  signalK: {},
  model: null,
  assumedGmM: 1,
  ...rest,
});

const estimatedFrom = (v: Valued<unknown>): string => (v.provenance.kind === "estimated" ? v.provenance.from : "");

describe("boat formulas", () => {
  it("computes the IMO roll period", () => {
    expect(imoRollPeriodS(3.3, 1.68, 8.46, 1)).toBeCloseTo(2.736, 3);
  });

  it("matches a measured yacht's roll period with the default GM of 0.5 m", () => {
    // Van de Stadt 34, free roll decay with the rig up: 3.82 s (Klaka, CMST Curtin Report 2000-21).
    expect(imoRollPeriodS(3.3, 1.85, 8.0, DEFAULT_ASSUMED_GM_M)).toBeCloseTo(3.82, 1);
  });

  it("computes the capsize screening formula", () => {
    expect(capsizeScreening(3.3, 7257)).toBeCloseTo(1.719, 3);
  });
});

describe("resolveBoat from settings only", () => {
  it("keeps entered values and estimates only the roll period", () => {
    const b = resolveBoat(sources(PS37));
    expect(b.loaM.provenance.kind).toBe("entered");
    expect(b.lwlM.provenance.kind).toBe("entered");
    expect(b.beamM.provenance.kind).toBe("entered");
    expect(b.draftM.provenance.kind).toBe("entered");
    expect(b.displacementKg.provenance.kind).toBe("entered");
    expect(b.designCategory.provenance.kind).toBe("entered");
    expect(b.rollPeriodS.value).toBeCloseTo(2.736, 3);
    const from = estimatedFrom(b.rollPeriodS);
    expect(from).toContain("IMO A.562");
    expect(from).toContain("assumed GM of 1 m");
    expect(from).toContain("time it at the dock");
    expect(from).not.toContain("from estimated");
    expect(estimatedFields(b)).toEqual(["roll period"]);
    expect(b.conflicts).toEqual([]);
  });

  it("estimates from LOA alone, never from another estimate", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(b.lwlM.value).toBeCloseTo(9.231, 2);
    expect(b.beamM.value).toBeCloseTo(3.546, 2);
    expect(b.draftM.value).toBeCloseTo(1.751, 2);
    expect(b.displacementKg.value).toBeCloseTo(6315, -1);
    expect(estimatedFrom(b.lwlM)).toBe("estimated 9.23 m (typically ±7.6%), from LOA, fitted to 515 production boats");
    expect(b.lwlM.provenance).toMatchObject({ kind: "estimated", typicalErrorPct: expect.closeTo(7.6, 1) as unknown });
    // The roll period is worked out from a formula, not fitted: it has no typical error.
    expect(b.rollPeriodS.provenance).not.toHaveProperty("typicalErrorPct");
    const pattern = /^estimated \d+(\.\d+)? (m|kg) \(typically ±\d+\.\d%\), from LOA, fitted to \d+ production boats$/;
    expect(estimatedFrom(b.beamM)).toMatch(pattern);
    expect(estimatedFrom(b.draftM)).toMatch(pattern);
    expect(estimatedFrom(b.displacementKg)).toMatch(pattern);
    expect(estimatedFrom(b.draftM)).not.toContain("keel down");
    expect(estimatedFields(b)).toContain("displacement");
  });

  it("uses design year when it is known", () => {
    const loaOnly = resolveBoat(sources({ loaM: 11.25 }));
    const withYear = resolveBoat(sources({ loaM: 11.25, designYear: 1978 }));
    expect(estimatedFrom(withYear.lwlM)).toContain("from LOA and design year");
    expect(withYear.lwlM.value).toBeLessThan(loaOnly.lwlM.value);
  });

  it("uses a sourced waterline for beam but not an estimated one", () => {
    const b = resolveBoat(sources({ loaM: 11.25, lwlM: 8.46 }));
    expect(estimatedFrom(b.beamM)).toContain("from LOA and waterline length");
  });

  it('lists the inputs with commas and "and"', () => {
    const b = resolveBoat(sources({ loaM: 11.25, ballastKg: 2812, designYear: 1978, keelType: "fin" }));
    expect(estimatedFrom(b.displacementKg)).toContain("from LOA, ballast, design year and keel type");
  });

  it("flags a lifting keel draft as keel down", () => {
    const b = resolveBoat(sources({ loaM: 11.25, keelType: "lifting" }));
    expect(estimatedFrom(b.draftM)).toContain("keel down");
  });

  it("throws when LOA is missing everywhere", () => {
    expect(() => resolveBoat(sources({ beamM: 3 }))).toThrow(RangeError);
    expect(() => resolveBoat(sources({ beamM: 3 }))).toThrow(
      "Boat length overall (LOA) is not set: enter it in the plugin settings, pick your boat model, or set design.length.overall in Signal K",
    );
  });

  it("marks the missing length so a caller can tell it from a broken setting", () => {
    const missing = (() => {
      try {
        return resolveBoat(sources({ beamM: 3 }));
      } catch (e) {
        return e;
      }
    })();
    expect(isBoatLengthMissing(missing)).toBe(true);
    expect(isBoatLengthMissing(new RangeError("loaM must be greater than 0 (got 0)"))).toBe(false);
    expect(isBoatLengthMissing("Boat length overall (LOA) is not set")).toBe(false);
  });

  it("rejects non-positive LOA and GM", () => {
    expect(() => resolveBoat(sources({ loaM: 0 }))).toThrow(/loaM/);
    expect(() => resolveBoat(sources({ loaM: 11 }, { assumedGmM: 0 }))).toThrow(/assumedGmM/);
  });

  it.each(["lwlM", "beamM", "draftM", "displacementKg", "ballastKg", "rollPeriodS"] as const)("rejects a zero %s", (field) => {
    expect(() => resolveBoat(sources({ ...PS37, [field]: 0 }))).toThrow(new RegExp(field));
  });

  it("rejects a negative or non-finite entered figure", () => {
    expect(() => resolveBoat(sources({ ...PS37, draftM: -1 }))).toThrow(/draftM/);
    expect(() => resolveBoat(sources({ ...PS37, beamM: Number.NaN }))).toThrow(/beamM/);
  });

  it("never gives an infinite or NaN roll period", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(Number.isFinite(b.rollPeriodS.value)).toBe(true);
    expect(() => imoRollPeriodS(3.3, 0, 8.46, 1)).toThrow(/draftM/);
  });

  it("estimates the design category from the capsize screening rule", () => {
    const { designCategory: _omitted, ...noCategory } = PS37;
    const b = resolveBoat(sources(noCategory));
    expect(b.designCategory.value).toBe("B");
    expect(b.csf).toBeCloseTo(1.72, 2);
    expect(estimatedFrom(b.designCategory)).toContain("capsize screening");
    expect(estimatedFrom(b.designCategory)).toContain("coarse");
    expect(resolveBoat(sources({ ...noCategory, beamM: 4.5 })).designCategory.value).toBe("C");
  });

  it("says estimated only for the inputs that were, when sourced and estimated figures mix", () => {
    const { displacementKg: _omitted, designCategory: _category, draftM: _draft, ...noDisplacement } = PS37;
    const b = resolveBoat(sources(noDisplacement));
    expect(estimatedFrom(b.designCategory)).toContain("from beam and estimated displacement");
    expect(estimatedFrom(b.rollPeriodS)).toContain("from beam, estimated draft and waterline");
  });

  it('says "from estimated" when a roll period input was estimated', () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(estimatedFrom(b.rollPeriodS)).toContain("from estimated");
    expect(estimatedFrom(b.designCategory)).toContain("from estimated");
  });
});

describe("resolveBoat provenance of the optional figures", () => {
  it("keeps ballast, design year and keel type with where each came from", () => {
    const b = resolveBoat(
      sources(
        { loaM: 11.25, ballastKg: 2812 },
        {
          signalK: { keelType: { value: "bulb", path: "design.keel.type" } },
          model: { name: "PS37", fields: { designYear: 1978 } },
        },
      ),
    );
    expect(b.ballastKg).toEqual({ value: 2812, provenance: { kind: "entered" } });
    expect(b.keelType).toEqual({ value: "bulb", provenance: { kind: "signalK", path: "design.keel.type" } });
    expect(b.designYear).toEqual({ value: 1978, provenance: { kind: "model", model: "PS37" } });
  });

  it("leaves them null when no source has them", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect([b.ballastKg, b.designYear, b.keelType]).toEqual([null, null, null]);
  });
});

describe("estimates by keel type", () => {
  const fitFor = (target: DimensionFit["target"], inputs: readonly Predictor[]): DimensionFit => {
    const fit = DIMENSION_FITS.find((f) => f.target === target && f.inputs.join() === inputs.join());
    if (fit === undefined) throw new Error(`no fit for ${target}`);
    return fit;
  };

  // Draft from LOA and keel type, worked out by hand from the committed coefficients: guards the dummy order.
  it.each([
    ["fin", -1],
    ["bulb", 0],
    ["wing", 1],
    ["long", 2],
    ["lifting", 3],
  ] as const)("a %s keel adds its own coefficient to the draft estimate", (keel, dummy) => {
    const fit = fitFor("draftM", ["loaM", "keelType"]);
    const [c0 = 0, cLoa = 0, ...dummies] = fit.coef;
    expect(KEEL_DUMMIES).toEqual(["bulb", "wing", "long", "lifting"]);
    const keelTerm = dummy < 0 ? 0 : (dummies[dummy] ?? 0);
    const b = resolveBoat(sources({ loaM: 11.25, keelType: keel }));
    expect(b.draftM.value).toBeCloseTo(Math.exp(c0 + cLoa * Math.log(11.25) + keelTerm), 9);
  });
});

describe("resolveBoat across sources", () => {
  it("prefers settings and records the conflict", () => {
    const b = resolveBoat(sources(PS37, { signalK: { lwlM: { value: 8.9, path: "design.length.waterline" } } }));
    expect(b.lwlM.value).toBe(8.46);
    expect(b.lwlM.provenance.kind).toBe("entered");
    expect(b.conflicts).toEqual([
      {
        field: "lwlM",
        values: [
          { source: "settings", value: 8.46 },
          { source: "Signal K design.length.waterline", value: 8.9 },
        ],
      },
    ]);
  });

  it("reads Signal K draft with its path", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }, { signalK: { draftM: { value: 1.7, path: "design.draft.maximum" } } }));
    expect(b.draftM.value).toBe(1.7);
    expect(b.draftM.provenance).toEqual({ kind: "signalK", path: "design.draft.maximum" });
  });

  it("takes the rest from the model when settings are empty", () => {
    const { designCategory: _omitted, ...noCategory } = PS37;
    const model = { name: "Crealock 37", fields: { ...noCategory, loaM: 11.3 } };
    const b = resolveBoat(sources({}, { signalK: { loaM: { value: 11.25, path: "design.length.overall" } }, model }));
    expect(b.loaM.provenance).toEqual({ kind: "signalK", path: "design.length.overall" });
    expect(b.lwlM.provenance).toEqual({ kind: "model", model: "Crealock 37" });
    expect(b.displacementKg.provenance).toEqual({ kind: "model", model: "Crealock 37" });
    expect(b.conflicts).toEqual([]);
  });

  it("ignores a difference under the conflict fraction", () => {
    const b = resolveBoat(sources({ ...PS37, beamM: 3.3 }, { model: { name: "PS37", fields: { beamM: 3.298 } } }));
    expect(b.conflicts).toEqual([]);
  });
});

describe("mapSignalKKeel", () => {
  it("maps Signal K keel types", () => {
    expect(mapSignalKKeel("centerboard")).toBe("lifting");
    expect(mapSignalKKeel("daggerboard")).toBe("lifting");
    expect(mapSignalKKeel("lifting")).toBe("lifting");
    expect(mapSignalKKeel("kanting")).toBe("fin");
    expect(mapSignalKKeel("flare")).toBe("wing");
    expect(mapSignalKKeel("fin")).toBe("fin");
    expect(mapSignalKKeel("bulb")).toBe("bulb");
    expect(mapSignalKKeel("long")).toBe("long");
    expect(mapSignalKKeel("wing")).toBe("wing");
    expect(mapSignalKKeel("something else")).toBeNull();
    expect(mapSignalKKeel("catamaran")).toBeNull();
  });
});

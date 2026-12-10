import { describe, expect, it } from "vitest";
import {
  analyzeWave,
  angleClass,
  celerityMps,
  encounterPeriod,
  isValidWaveSystem,
  relativeWaveAngle,
  steepness,
  wavelengthM,
} from "../../src/core/waves";
import { ANGLE_TOL_RAD, wrap2Pi } from "../../src/core/angles";
import { degToRad, knToMps } from "../../src/core/units";

const EPS = 0.1;

describe("deep-water wave quantities", () => {
  it("computes celerity c = gT/2π", () => {
    expect(celerityMps(8)).toBeCloseTo(12.486, 3);
  });

  it("computes wavelength L = gT²/2π", () => {
    expect(wavelengthM(8)).toBeCloseTo(99.89, 2);
  });

  it("computes steepness Hs/L, matching the worked example (2.4 m at 6 s → 0.043)", () => {
    expect(steepness(2.4, 6)).toBeCloseTo(0.0427, 4);
  });
});

describe("encounterPeriod", () => {
  it("worked example: an 8 s sea at 6 kn heading into it gives Te ≈ 6.4 s", () => {
    expect(encounterPeriod(8, knToMps(6), 0, EPS).periodS).toBeCloseTo(6.4, 1);
  });

  it("worked example: an 8 s sea at 6 kn running with it gives Te ≈ 10.6 s", () => {
    expect(encounterPeriod(8, knToMps(6), Math.PI, EPS).periodS).toBeCloseTo(10.6, 1);
  });

  it("leaves the period unchanged on the beam", () => {
    expect(encounterPeriod(8, 3, Math.PI / 2, EPS).periodS).toBeCloseTo(8, 9);
  });

  it("marks riding with the waves when boat speed matches following waves", () => {
    expect(encounterPeriod(3, celerityMps(3), Math.PI, EPS)).toEqual({ periodS: null, ridingWithWaves: true });
  });

  it("marks riding with the waves inside the epsilon band", () => {
    expect(encounterPeriod(3, 0.92 * celerityMps(3), Math.PI, EPS).ridingWithWaves).toBe(true);
  });

  it("does not mark riding with the waves at half wave speed", () => {
    const r = encounterPeriod(3, 0.5 * celerityMps(3), Math.PI, EPS);
    expect(r.ridingWithWaves).toBe(false);
    expect(r.periodS).toBeCloseTo(6, 9);
  });

  it("gives a positive period when the boat overtakes following waves", () => {
    const r = encounterPeriod(2, 4, Math.PI, EPS);
    expect(r.periodS).not.toBeNull();
    expect(r.periodS).toBeGreaterThan(0);
  });
});

describe("relativeWaveAngle", () => {
  it("is 0 and ahead for waves from dead ahead", () => {
    expect(relativeWaveAngle(0, 0)).toEqual({ muRad: 0, side: "ahead" });
  });

  it("is π and astern for waves from dead astern", () => {
    const r = relativeWaveAngle(Math.PI, 0);
    expect(r.muRad).toBeCloseTo(Math.PI, 12);
    expect(r.side).toBe("astern");
  });

  it("measures across north: heading 350°, waves from 10° → 20° on the starboard side", () => {
    const r = relativeWaveAngle(degToRad(10), degToRad(350));
    expect(r.muRad).toBeCloseTo(degToRad(20), 12);
    expect(r.side).toBe("starboard");
  });

  it("heading east with waves from the north puts them on the port side", () => {
    const r = relativeWaveAngle(0, degToRad(90));
    expect(r.muRad).toBeCloseTo(degToRad(90), 12);
    expect(r.side).toBe("port");
  });
});

describe("angleClass", () => {
  it.each([
    [0, "head"],
    [44.9, "head"],
    [45, "bow"],
    [69.9, "bow"],
    [70, "beam"],
    [110, "beam"],
    [110.1, "quarter"],
    [160, "quarter"],
    [160.1, "following"],
    [180, "following"],
  ] as const)("%f° is %s", (deg, cls) => {
    expect(angleClass(degToRad(deg))).toBe(cls);
  });
});

describe("band edges with computed headings (float noise)", () => {
  // Tack headings are twd ∓ θ* with whole-degree inputs, so μ often lands exactly on a band edge.

  // The class the bands give in exact whole degrees.
  const exactClass = (muDeg: number): string =>
    muDeg < 45 ? "head" : muDeg < 70 ? "bow" : muDeg <= 110 ? "beam" : muDeg <= 160 ? "quarter" : "following";

  it("classifies every whole-degree tack heading with waves exactly on a band edge", () => {
    const wrong: string[] = [];
    for (let twd = 0; twd < 360; twd++) {
      for (let theta = 35; theta <= 50; theta++) {
        for (const side of [1, -1]) {
          const headingDeg = twd - side * theta;
          for (const edge of [45, 70, 110, 160]) {
            for (const dir of [1, -1]) {
              const fromDeg = headingDeg + dir * edge;
              const heading = wrap2Pi(degToRad(twd) - side * degToRad(theta));
              const got = angleClass(relativeWaveAngle(wrap2Pi(degToRad(fromDeg)), heading).muRad);
              if (got !== exactClass(edge)) wrong.push(`twd ${twd} θ ${theta} from ${fromDeg}: ${got}`);
            }
          }
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("labels waves from dead astern as astern despite round-off", () => {
    expect(relativeWaveAngle(degToRad(190), degToRad(10)).side).toBe("astern");
  });

  it("labels waves from dead ahead as ahead despite round-off", () => {
    expect(relativeWaveAngle(degToRad(370), degToRad(10)).side).toBe("ahead");
  });

  it("classifies the plan’s μ examples", () => {
    expect(angleClass(relativeWaveAngle(0, 0).muRad)).toBe("head");
    expect(angleClass(relativeWaveAngle(Math.PI, 0).muRad)).toBe("following");
    expect(angleClass(relativeWaveAngle(degToRad(10), degToRad(350)).muRad)).toBe("head");
    expect(angleClass(relativeWaveAngle(0, degToRad(90)).muRad)).toBe("beam");
  });
});

describe("band edges and the angle tolerance", () => {
  const TOL = ANGLE_TOL_RAD;

  it("counts an angle within the tolerance of an edge as on it, and one just beyond as past it", () => {
    expect(angleClass(degToRad(45) - TOL / 2)).toBe("bow");
    expect(angleClass(degToRad(45) - 2 * TOL)).toBe("head");
    expect(angleClass(degToRad(110) + TOL / 2)).toBe("beam");
    expect(angleClass(degToRad(110) + 2 * TOL)).toBe("quarter");
    expect(angleClass(degToRad(160) + TOL / 2)).toBe("quarter");
    expect(angleClass(degToRad(160) + 2 * TOL)).toBe("following");
  });

  it("is ahead within the tolerance of dead ahead and astern within it of dead astern", () => {
    expect(relativeWaveAngle(TOL / 2, 0)).toEqual({ muRad: 0, side: "ahead" });
    expect(relativeWaveAngle(Math.PI - TOL / 2, 0)).toEqual({ muRad: Math.PI, side: "astern" });
    expect(relativeWaveAngle(2 * TOL, 0).side).toBe("starboard");
  });

  it("treats +180° and -180° as the same: dead astern", () => {
    expect(relativeWaveAngle(degToRad(180), 0).side).toBe("astern");
    expect(relativeWaveAngle(degToRad(-180), 0).side).toBe("astern");
    expect(relativeWaveAngle(0, degToRad(-180)).side).toBe("astern");
  });

  it("puts waves from the port side at the same angle as from the starboard side", () => {
    const port = relativeWaveAngle(degToRad(-60), 0);
    const starboard = relativeWaveAngle(degToRad(60), 0);
    expect(port.side).toBe("port");
    expect(starboard.side).toBe("starboard");
    expect(port.muRad).toBeCloseTo(starboard.muRad, 12);
  });
});

describe("isValidWaveSystem", () => {
  const ok = { kind: "primarySwell", heightM: 1.2, periodS: 9, fromRad: 1 } as const;

  it("accepts a normal system", () => {
    expect(isValidWaveSystem(ok)).toBe(true);
  });

  it.each([
    ["zero period", { ...ok, periodS: 0 }],
    ["negative period", { ...ok, periodS: -3 }],
    ["NaN period", { ...ok, periodS: NaN }],
    ["negative height", { ...ok, heightM: -0.1 }],
    ["infinite height", { ...ok, heightM: Infinity }],
    ["NaN direction", { ...ok, fromRad: NaN }],
  ])("rejects %s", (_label, s) => {
    expect(isValidWaveSystem(s)).toBe(false);
  });
});

describe("riding with the waves at an exact match", () => {
  it("still reports riding when epsilon is 0", () => {
    expect(encounterPeriod(3, celerityMps(3), Math.PI, 0)).toEqual({ periodS: null, ridingWithWaves: true });
  });
});

describe("analyzeWave", () => {
  it("describes a 2.4 m / 6 s swell on the starboard beam", () => {
    const a = analyzeWave({ kind: "primarySwell", heightM: 2.4, periodS: 6, fromRad: degToRad(90) }, 0, 3, EPS);
    expect(a.kind).toBe("primarySwell");
    expect(a.side).toBe("starboard");
    expect(a.angleClass).toBe("beam");
    expect(a.steepness).toBeCloseTo(0.0427, 4);
    expect(a.celerityMps).toBeCloseTo(celerityMps(6), 12);
    expect(a.wavelengthM).toBeCloseTo(wavelengthM(6), 12);
    expect(a.ridingWithWaves).toBe(false);
    expect(a.encounterPeriodS).not.toBeNull();
    expect(a.encounterFreqHz).toBeCloseTo(1 / (a.encounterPeriodS ?? NaN), 12);
  });

  it("has no encounter frequency when riding with the waves", () => {
    const a = analyzeWave({ kind: "windSea", heightM: 1, periodS: 3, fromRad: Math.PI }, 0, celerityMps(3), EPS);
    expect(a.ridingWithWaves).toBe(true);
    expect(a.encounterPeriodS).toBeNull();
    expect(a.encounterFreqHz).toBeNull();
  });
});

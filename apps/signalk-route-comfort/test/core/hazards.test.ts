import { describe, expect, it } from "vitest";
import {
  HAZARD_LABEL,
  HAZARD_ORDER,
  HAZARD_SOURCE,
  SEVERITY_RANK,
  evaluateHazards,
  type Hazard,
  type HazardKind,
} from "../../src/core/hazards";
import { celerityMps } from "../../src/core/waves";
import { entered, estimated } from "../../src/core/provenance";
import { MODERATE } from "../../src/core/thresholds";
import type { WaveKind, WaveSystem } from "../../src/core/types";
import { degToRad, knToMps } from "../../src/core/units";
import { PS37_CAT_B, PS37_PROFILE, record, type RecordOverrides } from "../helpers/records";

const wave = (heightM: number, periodS: number, fromDeg: number, kind: WaveKind = "primarySwell"): WaveSystem => ({
  kind,
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

/** Heading is 0, so 0° is ahead, 60° the bow, 90° the beam, 180° astern. */
const hazards = (over: RecordOverrides = {}): readonly Hazard[] => evaluateHazards(record(over), MODERATE);

const ofKind = (kind: HazardKind, over: RecordOverrides = {}): Hazard | undefined => hazards(over).find((h) => h.kind === kind);

describe("evaluateHazards: design envelope", () => {
  it("warns when the total sea is above the category limit", () => {
    const h = ofKind("outsideDesignEnvelope", {
      boat: PS37_CAT_B,
      waves: [wave(4.2, 10, 0), wave(1.2, 8, 180, "windSea")],
    });
    expect(h?.severity).toBe("warning");
    expect(h?.reason).toContain("design category B");
    expect(h?.reason).toContain("4.4 m");
    expect(HAZARD_SOURCE.outsideDesignEnvelope).toBe("ISO 12217-2 design categories");
  });

  it("cautions above 75% of the limit, and is silent below it", () => {
    expect(
      ofKind("outsideDesignEnvelope", {
        boat: PS37_CAT_B,
        waves: [wave(3.1, 10, 0)],
      })?.severity,
    ).toBe("caution");
    expect(
      ofKind("outsideDesignEnvelope", {
        boat: PS37_CAT_B,
        waves: [wave(2.9, 10, 0)],
      }),
    ).toBeUndefined();
  });

  it("cautions within one force of the Beaufort limit and warns above it", () => {
    const wind = (kn: number): RecordOverrides => ({
      boat: PS37_CAT_B,
      wind: { twsMps: knToMps(kn) },
    });
    expect(ofKind("outsideDesignEnvelope", wind(30))?.severity).toBe("caution"); // Bft 7
    expect(ofKind("outsideDesignEnvelope", wind(45))?.severity).toBe("warning"); // Bft 9
    expect(ofKind("outsideDesignEnvelope", wind(45))?.reason).toContain("force 9");
  });

  it("applies to a combined-only sea", () => {
    const h = ofKind("outsideDesignEnvelope", {
      boat: PS37_CAT_B,
      waves: null,
      combinedHsM: 4.5,
    });
    expect(h?.severity).toBe("warning");
    expect(h?.reason).toContain("4.5 m");
  });

  it("never fires for category A", () => {
    expect(
      ofKind("outsideDesignEnvelope", {
        waves: [wave(5, 10, 0)],
        wind: { twsMps: knToMps(50) },
      }),
    ).toBeUndefined();
  });

  it("says the category was assumed when it is estimated", () => {
    const h = ofKind("outsideDesignEnvelope", {
      boat: {
        ...PS37_PROFILE,
        designCategory: estimated("B", "capsize screening"),
      },
      waves: [wave(4.5, 10, 0)],
    });
    expect(h?.reason).toContain("assumed from the capsize screening rule");
  });
});

describe("evaluateHazards: breaking seas", () => {
  it("ignores a long, gentle beam sea even when it is big", () => {
    expect(ofKind("breakingSeas", { waves: [wave(4, 14, 90)] })).toBeUndefined();
  });

  it("reads a 2.6 m sea at 6.3 s on the beam as a caution on an 11.25 m boat, and a 3 m 14 s swell as none", () => {
    expect(ofKind("breakingSeas", { waves: [wave(2.6, 6.3, 90)] })?.severity).toBe("caution");
    expect(ofKind("breakingSeas", { waves: [wave(3, 14, 90)] })).toBeUndefined();
  });

  it("warns for a steep beam sea of 30% of LOA or more", () => {
    const h = ofKind("breakingSeas", { waves: [wave(4, 5.5, 90)] });
    expect(h?.severity).toBe("warning");
    expect(h?.wave).toBe("primarySwell");
    expect(h?.reason).toContain("3.4 m");
    expect(HAZARD_SOURCE.breakingSeas).toContain("Fastnet");
    expect(HAZARD_SOURCE.breakingSeas).toContain("30% of LOA");
    expect(h?.reason).toContain("capsized some yachts");
  });

  it("cautions when only the largest expected wave reaches 30% of LOA", () => {
    expect(ofKind("breakingSeas", { waves: [wave(2.2, 4, 90)] })?.severity).toBe("caution");
  });

  it("cautions at 30% of LOA where 35% would be silent (1.9 m at 3.6 s: largest 3.53 m >= 3.375 m)", () => {
    const h = ofKind("breakingSeas", { waves: [wave(1.9, 3.6, 90)] });
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("3.4 m");
    expect(h?.reason).toContain("capsized some yachts");
  });

  it("is one severity lower on the bow", () => {
    expect(ofKind("breakingSeas", { waves: [wave(4, 5.5, 60)] })?.severity).toBe("caution");
    expect(ofKind("breakingSeas", { waves: [wave(2.2, 4, 60)] })).toBeUndefined();
  });

  it("treats following seas like the beam", () => {
    expect(ofKind("breakingSeas", { waves: [wave(4, 5.5, 180)] })?.severity).toBe("warning");
  });
});

describe("evaluateHazards: broaching", () => {
  const stern = (h: number, t: number, speedMps: number): RecordOverrides => ({
    waves: [wave(h, t, 180)],
    option: { boatSpeedMps: speedMps },
  });

  it("is silent when the boat is slower than 0.6 of the wave speed", () => {
    expect(ofKind("broaching", stern(2, 5, 2.7))).toBeUndefined();
  });

  it("cautions when fast enough in steep following seas", () => {
    const h = ofKind("broaching", stern(1.5, 4, 4));
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("8 kn");
    expect(HAZARD_SOURCE.broaching).toContain("Circ.1228");
  });

  it("cautions when riding with the waves, even below the surf-riding speed", () => {
    // 2.5 m/s is below the IMO surf speed (about 2.7 m/s) but equals this wave's speed.
    const h = ofKind("broaching", stern(0.4, 1.6, celerityMps(1.6)));
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("riding with the waves");
  });

  it("is silent when both speed tests pass but the sea is gentle", () => {
    expect(ofKind("broaching", stern(1.5, 5, 5))).toBeUndefined();
  });

  it("warns above the following-sea Hs limit", () => {
    expect(ofKind("broaching", stern(3.5, 6, 6))?.severity).toBe("warning");
  });

  it("is silent for gentle following seas and for seas ahead", () => {
    expect(ofKind("broaching", stern(1.5, 12, 4))).toBeUndefined();
    expect(
      ofKind("broaching", {
        waves: [wave(1.5, 4, 0)],
        option: { boatSpeedMps: 4 },
      }),
    ).toBeUndefined();
  });
});

describe("evaluateHazards: limits are exceeded, not merely reached", () => {
  it("broaching is a caution at exactly the following-sea height limit and a warning just above it", () => {
    const stern = (h: number): RecordOverrides => ({ waves: [wave(h, 6, 180)], option: { boatSpeedMps: 6 } });
    expect(ofKind("broaching", stern(MODERATE.followingWarningHsM))?.severity).toBe("caution");
    expect(ofKind("broaching", stern(MODERATE.followingWarningHsM + 0.01))?.severity).toBe("warning");
  });

  it("wind and gusts exactly at their limits are not hazards", () => {
    expect(ofKind("strongWind", { wind: { twsMps: MODERATE.windWarningMps, gustMps: null } })).toBeUndefined();
    expect(ofKind("strongWind", { wind: { twsMps: knToMps(28), gustMps: MODERATE.gustWarningMps } })).toBeUndefined();
    expect(ofKind("strongWind", { wind: { twsMps: knToMps(28), gustMps: MODERATE.gustWarningMps + 0.01 } })?.severity).toBe("warning");
  });

  it("the design envelope is silent at exactly 75% of the wave limit", () => {
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, waves: [wave(3, 10, 0)] })).toBeUndefined();
  });

  it("the design envelope warns above the wave limit and cautions at exactly the limit", () => {
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, waves: [wave(4, 10, 0)] })?.severity).toBe("caution");
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, waves: [wave(4.01, 10, 0)] })?.severity).toBe("warning");
  });

  it("breaking seas warn at exactly the knockdown length, and a wind exactly at the Beaufort limit is a caution", () => {
    const limitM = MODERATE.knockdownLoaRatio * PS37_PROFILE.loaM.value;
    expect(ofKind("breakingSeas", { waves: [wave(limitM, 5.5, 90)] })?.severity).toBe("warning");
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, wind: { twsMps: knToMps(36) } })?.reason).toContain(
      "within 1 force of the force 8 limit",
    );
  });

  it("the design envelope cautions one force below the wind limit and is silent two below", () => {
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, wind: { twsMps: knToMps(30) } })?.reason).toContain(
      "within 1 force of the force 8 limit",
    );
    expect(ofKind("outsideDesignEnvelope", { boat: PS37_CAT_B, wind: { twsMps: knToMps(25) } })).toBeUndefined();
  });

  it("an unknown-direction sea is a caution at exactly the lowest warning height and none at the lowest caution height", () => {
    const sea = (hsM: number): RecordOverrides => ({ waves: null, combinedHsM: hsM });
    expect(ofKind("bigSeaDirectionUnknown", sea(2.5))?.severity).toBe("caution");
    expect(ofKind("bigSeaDirectionUnknown", sea(2.51))?.severity).toBe("warning");
    expect(ofKind("bigSeaDirectionUnknown", sea(1.5))).toBeUndefined();
  });
});

describe("evaluateHazards: heavy rolling", () => {
  // A 6 s roll period, so a resonant sea can be big enough to matter: 2.5 m at 6 s on the beam is steep (0.045)
  // and its largest wave (about 4.7 m) reaches 30% of the 11.25 m length.
  const slowRoller = { ...PS37_PROFILE, rollPeriodS: estimated(6, "test") };
  const beam = { boat: slowRoller, waves: [wave(2.5, 6, 90)] };

  it("cautions when the roll period is estimated", () => {
    const h = ofKind("heavyRolling", beam);
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("roll period is estimated; time it at the dock");
    expect(h?.reason).toContain("adapted from ships");
    expect(h?.reason).toContain("largest wave about 4.7 m");
  });

  it("warns when the roll period was entered", () => {
    const h = ofKind("heavyRolling", { ...beam, boat: { ...PS37_PROFILE, rollPeriodS: entered(6) } });
    expect(h?.severity).toBe("warning");
    expect(h?.reason).not.toContain("estimated");
  });

  it("needs a steep sea", () => {
    expect(ofKind("heavyRolling", { boat: slowRoller, waves: [wave(1.9, 6, 90)] })).toBeUndefined();
  });

  it("needs a sea big enough to knock the boat down: small resonant chop is discomfort, not a hazard", () => {
    // 1.2 m at 2.8 s is steep and matches the estimated 2.7 s roll period, but its largest wave is about 2.2 m.
    expect(ofKind("heavyRolling", { waves: [wave(1.2, 2.8, 90)] })).toBeUndefined();
  });

  it("widens the window when the roll period is estimated: a sea 30% off still cautions, and says why", () => {
    // 4 m at 7.8 s on the beam: 30% off the estimated 6 s, steep (0.042) and big (largest wave about 7.4 m).
    const h = ofKind("heavyRolling", { boat: slowRoller, waves: [wave(4, 7.8, 90)] });
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("within 32% of the roll period");
    expect(h?.reason).toContain("wider because the roll period is estimated");
  });

  it("keeps the 20% window when the roll period was entered", () => {
    expect(ofKind("heavyRolling", { boat: { ...PS37_PROFILE, rollPeriodS: entered(6) }, waves: [wave(4, 7.8, 90)] })).toBeUndefined();
  });

  it("catches parametric rolling at half the roll period from any angle", () => {
    // Head seas at 4.2 s meet the boat about every 3 s, half the 6 s roll period.
    const h = ofKind("heavyRolling", { boat: slowRoller, waves: [wave(1.9, 4.2, 0)] });
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("parametric");
  });
});

describe("evaluateHazards: strong wind", () => {
  it("warns on gusts above the limit", () => {
    const h = ofKind("strongWind", {
      wind: { twsMps: knToMps(28), gustMps: knToMps(36) },
    });
    expect(h?.severity).toBe("warning");
    expect(h?.reason).toContain("36 kn");
    expect(h?.reason).toContain("(judgement)");
  });

  it("shows a decimal when the rounded gust would equal the limit", () => {
    const h = ofKind("strongWind", { wind: { twsMps: knToMps(28), gustMps: knToMps(35.4) } });
    expect(h?.reason).toContain("Gusts 35.4 kn are above the 35 kn limit");
  });

  it("shows a decimal when the rounded wind would equal the limit", () => {
    const h = ofKind("strongWind", { wind: { twsMps: knToMps(30.4), gustMps: null } });
    expect(h?.reason).toContain("Wind 30.4 kn is above the 30 kn limit");
  });

  it("cautions on sustained wind above the limit", () => {
    const h = ofKind("strongWind", {
      wind: { twsMps: knToMps(31), gustMps: knToMps(33) },
    });
    expect(h?.severity).toBe("caution");
    expect(h?.reason).toContain("31 kn");
  });

  it("is silent in moderate wind", () => {
    expect(
      ofKind("strongWind", {
        wind: { twsMps: knToMps(20), gustMps: knToMps(25) },
      }),
    ).toBeUndefined();
  });
});

describe("evaluateHazards: big sea, direction unknown", () => {
  const combined = (hsM: number): RecordOverrides => ({
    waves: null,
    combinedHsM: hsM,
  });

  it("warns, cautions or stays quiet by height alone", () => {
    expect(ofKind("bigSeaDirectionUnknown", combined(2.6))?.severity).toBe("warning");
    expect(ofKind("bigSeaDirectionUnknown", combined(1.6))?.severity).toBe("caution");
    expect(ofKind("bigSeaDirectionUnknown", combined(1))).toBeUndefined();
  });

  it("says which height it crossed and where the combined height came from", () => {
    const warning = ofKind("bigSeaDirectionUnknown", { ...combined(2.6), combinedHsSource: "meteofrance_wave" });
    expect(warning?.reason).toBe(
      "Combined sea 2.6 m (meteofrance_wave) with no direction or period is above the 2.5 m warning height; it could meet the boat on the bow or beam, so it is rated on height alone",
    );
    expect(ofKind("bigSeaDirectionUnknown", combined(1.6))?.reason).toContain("is above the 1.5 m caution height");
    expect(ofKind("bigSeaDirectionUnknown", combined(1.6))?.reason).not.toContain("(");
  });

  it("has a reason with the height and its source", () => {
    const h = ofKind("bigSeaDirectionUnknown", combined(2.6));
    expect(h?.reason).toContain("2.6 m");
    expect(HAZARD_SOURCE.bigSeaDirectionUnknown).toBe("Judgement: without wave directions, the angle to the boat cannot be checked");
  });
});

describe("evaluateHazards: what is no longer a hazard", () => {
  it("a big swell dead ahead is none", () => {
    expect(hazards({ waves: [wave(3.4, 10.6, 0)] })).toEqual([]);
  });

  it("a cross sea is none", () => {
    expect(hazards({ waves: [wave(1.5, 8, 0), wave(1.5, 8, 90, "windSea")] })).toEqual([]);
  });

  it("no wave data and calm wind is none", () => {
    expect(hazards({ waves: null })).toEqual([]);
  });
});

describe("evaluateHazards: output", () => {
  const mixed: RecordOverrides = {
    boat: PS37_CAT_B,
    waves: [wave(3.1, 10, 0)], // envelope caution
    wind: { twsMps: knToMps(28), gustMps: knToMps(36) }, // wind warning
  };

  it("lists warnings before cautions", () => {
    const out = hazards(mixed);
    expect(out.map((h) => h.severity)).toEqual(["warning", "caution"]);
    expect(out[0]?.kind).toBe("strongWind");
  });

  it("gives at most one hazard per kind, the worst, and the first on a tie", () => {
    const out = hazards({
      waves: [wave(2.2, 4, 90), wave(4, 5.5, 90, "windSea")],
    }).filter((h) => h.kind === "breakingSeas");
    expect(out).toHaveLength(1);
    expect(out[0]?.severity).toBe("warning");
    expect(out[0]?.wave).toBe("windSea");
    const tie = hazards({
      waves: [wave(2.2, 4, 90, "windSea"), wave(2.3, 4, 90)],
    }).filter((h) => h.kind === "breakingSeas");
    expect(tie[0]?.wave).toBe("windSea");
  });

  it("gives every hazard a reason with numbers and a source", () => {
    const out = hazards({
      ...mixed,
      waves: [wave(4, 5.5, 90), wave(3.5, 6, 180, "windSea")],
      option: { boatSpeedMps: 6 },
    });
    expect(out.length).toBeGreaterThan(2);
    out.forEach((h) => {
      expect(h.reason).toMatch(/\d/);
      expect(HAZARD_SOURCE[h.kind].length).toBeGreaterThan(0);
    });
  });

  it("has labels and ranks for every kind and severity", () => {
    expect(HAZARD_LABEL.bigSeaDirectionUnknown).toBe("big sea, direction unknown");
    expect(HAZARD_LABEL.outsideDesignEnvelope).toBe("outside the design envelope");
    expect(SEVERITY_RANK).toEqual({ caution: 1, warning: 2 });
  });
});

describe("HAZARD_SOURCE", () => {
  it("names a source for every kind", () => {
    HAZARD_ORDER.forEach((kind) => {
      expect(HAZARD_SOURCE[kind].length).toBeGreaterThan(0);
    });
    expect(Object.keys(HAZARD_SOURCE).sort()).toEqual([...HAZARD_ORDER].sort());
  });
});

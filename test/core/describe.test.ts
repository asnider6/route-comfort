import { describe, expect, it } from "vitest";
import type { ConditionsRecord } from "../../src/core/conditions";
import { describeOnBoard } from "../../src/core/describe";
import { evaluateDiscomfort, type DiscomfortSet } from "../../src/core/discomfort";
import { fmtKn, fmtS } from "../../src/core/format";
import { fmtHeel } from "../../src/core/heel";
import type { SailAtSegment } from "../../src/core/sailPlan";
import { MODERATE } from "../../src/core/thresholds";
import type { WaveKind, WaveSystem } from "../../src/core/types";
import { degToRad, knToMps } from "../../src/core/units";
import { analyzeWave } from "../../src/core/waves";
import { record, type RecordOverrides } from "../helpers/records";
import { sailFor } from "../helpers/sailRecords";

const wave = (heightM: number, periodS: number, fromDeg: number, kind: WaveKind = "primarySwell"): WaveSystem => ({
  kind,
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

/** Heading is 0, so 0° is ahead, 90° the beam, 135° the quarter, 180° astern. */
const CALM: RecordOverrides["wind"] = { twsMps: knToMps(5), twdRad: 0 };
const describeRecord = (r: ConditionsRecord, d?: DiscomfortSet, sail: SailAtSegment = sailFor(r)): string =>
  describeOnBoard(r, d ?? evaluateDiscomfort(r, MODERATE, sail), MODERATE, sail);
const describeOf = (over: RecordOverrides): string => describeRecord(record(over));
const motion = (text: string): string | null => /Motion: ([^.]*)\./.exec(text)?.[1] ?? null;

describe("describeOnBoard: the pinned template", () => {
  it("writes all five sentences for a hard close-hauled night", () => {
    const heading = 0;
    const r = record({
      wind: { twsMps: knToMps(26), gustMps: knToMps(34), twdRad: degToRad(40) },
      waves: [wave(1, 3.6, 90, "windSea"), wave(3.4, 10.5, 180)],
      option: { tack: "starboard", headingRad: heading },
      night: true,
    });
    const te = (w: WaveSystem): string =>
      fmtS(analyzeWave(w, heading, 2.5, MODERATE.ridingWithWavesEpsilon).encounterPeriodS ?? Number.NaN);
    const aws = fmtKn(r.wind?.awsMps ?? Number.NaN);
    const sail = sailFor(r);
    expect(describeRecord(r)).toBe(
      `Close-hauled on starboard in 26 kn gusting 34 kn (Beaufort 6), apparent ${aws}, ${sail.stepName}: heeling about ${fmtHeel(sail.heelRad ?? Number.NaN)}. ` +
        `3.4 m primary swell astern every ${te(wave(3.4, 10.5, 180))}; 1 m wind sea on the starboard beam every ${te(wave(1, 3.6, 90, "windSea"))}. ` +
        `Motion: rolling, surging. At night.`,
    );
  });
});

describe("describeOnBoard: sentence 1", () => {
  it("says heeling over 45°, never about over 45°", () => {
    const r = record({ wind: { twsMps: knToMps(20), twdRad: degToRad(40) } });
    const sail: SailAtSegment = { ...sailFor(r), heelRad: degToRad(50) };
    const text = describeRecord(r, undefined, sail);
    expect(text).toContain(`${sail.stepName}: heeling over 45°.`);
    expect(text).not.toContain("about over");
  });

  it("says motoring with no wind forecast", () => {
    const r = {
      ...record({ wind: { twsMps: null, twdRad: null } }),
      mode: "motoring" as const,
    };
    expect(describeRecord(r)).toMatch(/^Motoring; no wind forecast here\./);
  });

  it("opens a motoring segment with the wind and the apparent wind, no point of sail and no heel", () => {
    const r = { ...record({ wind: { twsMps: knToMps(12), twdRad: degToRad(30) } }), mode: "motoring" as const };
    const aws = fmtKn(r.wind?.awsMps ?? Number.NaN);
    expect(describeRecord(r)).toMatch(new RegExp(`^Motoring in 12 kn \\(Beaufort 4\\), apparent ${aws}\\. `));
  });

  it("says gusting only when the gust is above the wind, and nothing when there is no gust", () => {
    const text = (gustKn: number | null): string =>
      describeOf({ wind: { twsMps: knToMps(10), twdRad: degToRad(90), gustMps: gustKn === null ? null : knToMps(gustKn) } });
    expect(text(null)).not.toContain("gusting");
    expect(text(8)).not.toContain("gusting");
    expect(text(10.5)).toContain("in 10 kn gusting 11 kn");
    expect(text(16)).toContain("in 10 kn gusting 16 kn");
  });

  it("says there is no wind forecast when sailing without wind", () => {
    expect(describeOf({ wind: { twsMps: null, twdRad: null } })).toMatch(/^No wind forecast here\./);
  });

  it("leaves out the tack for a direct leg and the gust when it is not above the wind", () => {
    const text = describeOf({
      wind: { twsMps: knToMps(10), twdRad: degToRad(90), gustMps: knToMps(10) },
    });
    expect(text).toMatch(/^Beam reach in 10 kn \(Beaufort 3\), apparent /);
    expect(text).not.toContain("gusting");
    expect(text).not.toContain(" on ");
  });

  it("names the step carried and the heel in the mean apparent wind", () => {
    const r = record({
      wind: { twsMps: knToMps(22), gustMps: knToMps(27), twdRad: degToRad(45) },
      option: { tack: "port" },
    });
    const sail: SailAtSegment = {
      step: 1,
      stepName: "First reef",
      heelRad: degToRad(19.2),
      gustHeelRad: degToRad(23),
      gustAwsMps: knToMps(31),
      basis: "heel",
      reason: "r",
    };
    const text = describeRecord(r, evaluateDiscomfort(r, MODERATE, sail), sail);
    expect(text).toMatch(/^Close-hauled on port in 22 kn gusting 27 kn \(Beaufort 6\), apparent \d+ kn, First reef: heeling about 19°\. /);
  });

  it("says nothing of heel off the wind, and never 'reef likely'", () => {
    const running = describeOf({ wind: { twsMps: knToMps(30), twdRad: Math.PI } });
    expect(running).not.toContain("heeling");
    const hard = describeOf({ wind: { twsMps: knToMps(40), gustMps: knToMps(50), twdRad: degToRad(45) } });
    expect(hard).toContain("heeling");
    for (const text of [running, hard]) expect(text).not.toContain("reef likely");
  });

  it("does not talk of heel when motoring", () => {
    const r = {
      ...record({ wind: { twsMps: knToMps(30), twdRad: degToRad(30) } }),
      mode: "motoring" as const,
    };
    expect(describeRecord(r)).not.toContain("heel");
  });
});

describe("describeOnBoard: sentence 2, the seas", () => {
  it("says combined only when there is no breakdown", () => {
    expect(describeOf({ waves: null, combinedHsM: 2.1 })).toContain(
      "Only a combined 2.1 m sea is known; its direction and period are not.",
    );
  });

  it("says there is no wave forecast with neither", () => {
    expect(describeOf({ waves: null })).toContain("No wave forecast here.");
  });

  it("reads a quiet record as quiet, not empty", () => {
    const text = describeOf({
      wind: { twsMps: knToMps(8), twdRad: degToRad(90) },
      waves: [wave(0.2, 4, 90, "windSea")],
    });
    expect(text).toContain("Seas under 0.3 m");
    expect(text).not.toContain("Motion");
  });

  it("lists the largest first and keeps the record's order on a tie", () => {
    const text = describeOf({
      wind: CALM,
      waves: [wave(0.8, 6, 90, "windSea"), wave(1.2, 8, 180, "secondarySwell"), wave(1.2, 9, 0, "primarySwell")],
    });
    const sea = /\. ([^.]*)\. Motion/.exec(text)?.[1] ?? text;
    expect(sea.indexOf("secondary swell")).toBeGreaterThan(-1);
    expect(sea.indexOf("secondary swell")).toBeLessThan(sea.indexOf("primary swell"));
    expect(sea.indexOf("primary swell")).toBeLessThan(sea.indexOf("wind sea"));
  });

  it("says riding with the boat when there is no encounter period", () => {
    // A following sea moving as fast as the boat: Te is null.
    const celerity = (9.80665 * 6) / (2 * Math.PI);
    const r = record({
      wind: CALM,
      waves: [wave(1, 6, 180)],
      option: { boatSpeedMps: celerity },
    });
    expect(r.waves?.[0]?.encounterPeriodS).toBeNull();
    expect(describeRecord(r)).toContain("1 m primary swell astern riding with the boat");
  });
});

describe("describeOnBoard: motion", () => {
  it("pitching: the largest system is head or bow (a bigger beam sea hides it)", () => {
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.5, 3, 0)] }))).toBe("pitching");
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.5, 3, 45)] }))).toBe("pitching");
    // Would fail if pitching looked at any system rather than the largest: head 0.6 m, beam 0.9 m.
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.6, 3, 0), wave(0.9, 6, 90)] }))).toBeNull();
  });

  it("rolling: only when the roll rating is moderate or worse, so the row never says rolling over roll none", () => {
    // A 2 m beam sea: whatever its size, the word follows the roll rating.
    const r = record({ wind: CALM, waves: [wave(2, 6, 90)] });
    const d = evaluateDiscomfort(r, MODERATE, sailFor(r));
    const at = (level: "none" | "low" | "moderate" | "high") => describeRecord(r, { ...d, roll: { ...d.roll, level } });
    expect(motion(at("none"))).toBeNull();
    expect(motion(at("low"))).toBeNull();
    expect(motion(at("moderate"))).toBe("rolling");
    expect(motion(at("high"))).toBe("rolling");
  });

  it("still describes a beam or quarter system, its size, side and period, when the roll rating is none", () => {
    const r = record({ wind: CALM, waves: [wave(2, 6, 135)] });
    const d = evaluateDiscomfort(r, MODERATE, sailFor(r));
    const text = describeRecord(r, { ...d, roll: { ...d.roll, level: "none" } });
    expect(text).toMatch(/2 m primary swell on the starboard quarter every [\d.]+ s\./);
    expect(text).not.toContain("rolling");
  });

  it("rolling: a roll rating of moderate counts even for a small sea", () => {
    const r = record({ wind: CALM, waves: [wave(0.4, 6, 90)] });
    const d = evaluateDiscomfort(r, MODERATE, sailFor(r));
    expect(motion(describeRecord(r, d))).toBeNull();
    expect(motion(describeRecord(r, { ...d, roll: { ...d.roll, level: "moderate" } }))).toBe("rolling");
    expect(motion(describeRecord(r, { ...d, roll: { ...d.roll, level: "low" } }))).toBeNull();
  });

  it("corkscrewing: a bow and a quarter system, both from 1 m", () => {
    // Quarter is the larger so pitching stays out of it.
    // These seas rate roll below moderate, so "rolling" is not among the words.
    expect(motion(describeOf({ wind: CALM, waves: [wave(1.5, 8, 135), wave(1, 6, 45)] }))).toBe("corkscrewing");
    expect(motion(describeOf({ wind: CALM, waves: [wave(1.5, 8, 135), wave(0.9, 6, 45)] }))).toBeNull();
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.9, 8, 135), wave(1.5, 6, 45)] }))).toBe("pitching");
  });

  it("slamming: slamming at least moderate, whatever the seas", () => {
    const r = record({ wind: CALM, waves: [] });
    const d = evaluateDiscomfort(r, MODERATE, sailFor(r));
    expect(motion(describeRecord(r, { ...d, slamming: { ...d.slamming, level: "moderate" } }))).toBe("slamming");
    expect(motion(describeRecord(r, { ...d, slamming: { ...d.slamming, level: "low" } }))).toBeNull();
  });

  it("surging: a following system from 1 m (not from 0.9 m)", () => {
    expect(motion(describeOf({ wind: CALM, waves: [wave(1, 8, 180)] }))).toBe("surging");
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.9, 8, 180)] }))).toBeNull();
  });

  it("takes the size that counts from the motionMinHsM threshold", () => {
    const r = record({ wind: CALM, waves: [wave(0.6, 8, 180)] });
    const t = { ...MODERATE, motionMinHsM: 0.5 };
    const sail = sailFor(r, t);
    expect(motion(describeOnBoard(r, evaluateDiscomfort(r, t, sail), t, sail))).toBe("surging");
    expect(motion(describeOf({ wind: CALM, waves: [wave(0.6, 8, 180)] }))).toBeNull();
  });

  it("is silent about motion when no wave data is known", () => {
    expect(describeOf({ wind: CALM, waves: null })).not.toContain("Motion");
  });
});

describe("describeOnBoard: wet and night", () => {
  const headSea = (twsKn: number, hs = 1.5): string =>
    describeOf({
      wind: { twsMps: knToMps(twsKn), twdRad: 0 },
      waves: [wave(hs, 3.2, 0)],
    });

  it("a 1.5 m head sea at 3.2 s in 20 kn apparent pitches, slams and is wet", () => {
    const text = headSea(15);
    expect(text).toContain("Motion: pitching, slamming");
    expect(text).toContain("Wet on deck.");
  });

  it("is dry when the apparent wind is below the wet limit", () => {
    expect(headSea(3)).not.toContain("Wet on deck");
  });

  it("is dry when the head sea is below the wet height", () => {
    expect(headSea(15, 0.8)).not.toContain("Wet on deck");
  });

  it("is dry with no wind forecast, never assumed wet", () => {
    expect(
      describeOf({
        wind: { twsMps: null, twdRad: null },
        waves: [wave(1.5, 3.2, 0)],
      }),
    ).not.toContain("Wet on deck");
  });

  it("is dry when the big sea is on the beam", () => {
    expect(
      describeOf({
        wind: { twsMps: knToMps(15), twdRad: 0 },
        waves: [wave(1.5, 3.2, 90)],
      }),
    ).not.toContain("Wet on deck");
  });

  it("says At night only at night", () => {
    expect(describeOf({ wind: CALM, night: true })).toMatch(/At night\.$/);
    expect(describeOf({ wind: CALM, night: false })).not.toContain("At night");
  });
});

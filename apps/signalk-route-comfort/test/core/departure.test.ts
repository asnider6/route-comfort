import { describe, expect, it } from "vitest";
import {
  departureStatus,
  hasTiming,
  headline,
  summarizeDeparture,
  withTimeDifferences,
  type DepartureSummary,
} from "../../src/core/departure";
import { DISCOMFORT_KINDS } from "../../src/core/discomfortSet";
import { MODERATE, resolveThresholds } from "../../src/core/thresholds";
import { HOUR_MS, NOON, hazard, noForecast, quiet, rated, segment, windOnly } from "../helpers/reports";

const heelSeg = (i: number, level: "moderate" | "high", hours = 1) => segment(i, { hours, options: [rated({ heel: level })] });
const quietSeg = (i: number, hours = 1) => segment(i, { hours });
const summarize = (segs: ReturnType<typeof segment>[]) => summarizeDeparture(NOON, segs);

describe("summarizeDeparture", () => {
  it("reports departure, arrival, total time and completeness", () => {
    const s = summarize([quietSeg(0), quietSeg(1, 2.5)]);
    expect(s.departure).toBe(new Date(NOON).toISOString());
    expect(s.arrival).toBe(new Date(NOON + 3.5 * HOUR_MS).toISOString());
    expect(s.totalHours).toBeCloseTo(3.5, 9);
    expect(s.complete).toBe(true);
    expect(s.slowerThanFastestHours).toBeNull();
  });

  it("is incomplete with any noForecast segment", () => {
    expect(summarize([quietSeg(0), noForecast(1)]).complete).toBe(false);
  });

  it("sums moderate and high hours per kind, from the recommended option", () => {
    const s = summarize([heelSeg(0, "moderate"), heelSeg(1, "moderate"), heelSeg(2, "high", 0.5), quietSeg(3)]);
    expect(s.discomfortHours.heel.moderate).toBe(2);
    expect(s.discomfortHours.heel.high).toBe(0.5);
    expect(s.discomfortHours.roll.moderate).toBe(0);
  });

  it("reads the recommended option, not the others", () => {
    const seg = segment(0, { options: [rated({ heel: "high" }), rated({ heel: "none", tack: "port" })], recommended: 1 });
    expect(summarize([seg]).discomfortHours.heel.high).toBe(0);
  });

  it("measures the passage from the departure to the arrival, not from the first segment", () => {
    // The segments run from NOON to NOON + 2.5 h; leaving an hour earlier makes the passage 3.5 h.
    const s = summarizeDeparture(NOON - HOUR_MS, [quietSeg(0, 1), quietSeg(1, 1.5)]);
    expect(s.arrival).toBe(new Date(NOON + 2.5 * HOUR_MS).toISOString());
    expect(s.totalHours).toBeCloseTo(3.5, 9);
    expect(s.departure).toBe(new Date(NOON - HOUR_MS).toISOString());
  });

  it("counts night hours from the recommended option's record", () => {
    const s = summarize([segment(0, { hours: 2, options: [rated({ night: true })] }), quietSeg(2)]);
    expect(s.nightHours).toBe(2);
  });

  it("lists hazards with segment index and start time", () => {
    const h = hazard("caution");
    const s = summarize([quietSeg(0), segment(1, { options: [rated({ hazards: [h] })] })]);
    expect(s.hazards).toEqual([
      { ...h, tack: "starboard", otherTackOnly: false, segmentIndex: 1, startTime: new Date(NOON + HOUR_MS).toISOString() },
    ]);
  });

  it("counts noForecast hours as unknown, in total and for each kind", () => {
    const s = summarize([quietSeg(0), noForecast(1, 2)]);
    expect(s.unknownHours).toBe(2);
    expect(s.discomfortHours.heel.unknown).toBe(2);
  });

  it("counts a segment with wind but no wave data as unknown hours, and unknown only for the kinds that need waves", () => {
    const s = summarize([segment(0, { hours: 3, options: [windOnly()] })]);
    expect(s.unknownHours).toBe(3);
    expect(s.gapHours).toEqual({ missing: 0, noSeaState: 3, noWaveDirections: 0 });
    expect(s.complete).toBe(false);
    expect(s.discomfortHours.seasickness.unknown).toBe(3);
    expect(s.discomfortHours.heel.unknown).toBe(0);
  });

  it("reports the tack recommended over the most distance on each tacking leg", () => {
    const tk = (
      i: number,
      legIndex: number,
      tack: "port" | "starboard",
      distanceM: number,
      mode: "tacking" | "gybing" | "direct" = "tacking",
    ) => segment(i, { legIndex, mode, distanceM, options: [quiet({ tack })] });
    const s = summarize([
      tk(0, 0, "port", 5000),
      tk(1, 0, "starboard", 3000),
      tk(2, 1, "starboard", 1000, "direct"),
      tk(3, 2, "starboard", 1000, "gybing"),
    ]);
    expect(s.legTacks).toEqual([
      { legIndex: 0, tack: "port", mixed: true },
      { legIndex: 2, tack: "starboard", mixed: false },
    ]);
  });

  it("gives the same tack on an exact distance tie as starboard", () => {
    const tk = (i: number, tack: "port" | "starboard") => segment(i, { mode: "tacking", distanceM: 1000, options: [quiet({ tack })] });
    expect(summarize([tk(0, "port"), tk(1, "starboard")]).legTacks).toEqual([{ legIndex: 0, tack: "starboard", mixed: true }]);
  });

  it("does not rank: no score or rank fields", () => {
    expect(Object.keys(summarize([quietSeg(0)])).sort()).toEqual([
      "arrival",
      "complete",
      "departure",
      "discomfortHours",
      "gapHours",
      "hazards",
      "headline",
      "legTacks",
      "nightHours",
      "slowerThanFastestHours",
      "totalHours",
      "unknownHours",
    ]);
  });
});

describe("headline", () => {
  const of = (segs: ReturnType<typeof segment>[]) => summarize(segs).headline;

  it("says No hazards found throughout for quiet segments", () => {
    expect(of([quietSeg(0), quietSeg(1), quietSeg(2)])).toBe("No hazards found throughout. No moderate or worse discomfort.");
  });

  it("names hazards and the longest stretch", () => {
    const segs = [
      ...Array.from({ length: 8 }, (_, i) => quietSeg(i)),
      segment(8, { options: [rated({ heel: "high", hazards: [hazard("caution")] })] }),
      segment(9, { options: [rated({ heel: "high", hazards: [hazard("caution")] })] }),
    ];
    expect(of(segs)).toBe("Safety hazards on 2 segments: strong wind. High heel for 2 h from segment 9.");
  });

  it("uses the singular for one segment and lists distinct labels in first-seen order", () => {
    const a = segment(0, { options: [rated({ hazards: [hazard("warning", "broaching"), hazard("caution", "strongWind")] })] });
    expect(of([a])).toBe("Safety hazards on 1 segment: broaching, strong wind. No moderate or worse discomfort.");
  });

  it("never says No hazards found throughout over unknown hours", () => {
    expect(of([quietSeg(0), quietSeg(1), noForecast(2), noForecast(3)])).toBe(
      "No hazards where the forecast is complete. No forecast for 2 h. No moderate or worse discomfort where the forecast is complete.",
    );
  });

  it("does not say No hazards found throughout over unknown time that rounds to nothing", () => {
    expect(of([quietSeg(0, 5), noForecast(1, 0.4)])).toBe(
      "No hazards where the forecast is complete. No forecast for under 1 h. No moderate or worse discomfort where the forecast is complete.",
    );
  });

  it("says only that there is no forecast to assess when every hour is missing: no hazard or discomfort sentence", () => {
    expect(of([noForecast(0, 2), noForecast(1, 1)])).toBe("No forecast to assess for the whole passage.");
  });

  it("says moderate or worse discomfort occurred when no stretch reaches an hour", () => {
    expect(of([segment(0, { hours: 0.4, options: [rated({ levels: { slamming: "high" } })] }), quietSeg(1)])).toBe(
      "No hazards found throughout. Moderate or worse discomfort, but never for an hour at a stretch.",
    );
  });

  it("does not read No hazards found throughout for no segments", () => {
    const s = summarize([]);
    expect(s.headline).toBe("No segments to assess.");
    expect(s.complete).toBe(false);
  });

  it("reads Nothing to assess, never No hazards found, in the status of an empty summary", () => {
    const status = departureStatus(summarize([]), MODERATE);
    expect(status).toMatchObject({ safety: "none", safetyLabel: "Nothing to assess", chips: [], gapsLabel: null });
  });

  it("reports unknown hours with hazards present too", () => {
    expect(of([segment(0, { options: [rated({ hazards: [hazard("caution")] })] }), noForecast(1)])).toBe(
      "Safety hazards on 1 segment: strong wind. No forecast for 1 h. No moderate or worse discomfort where the forecast is complete.",
    );
  });

  it("names a mixed run as moderate to high, with the hours that are high", () => {
    expect(of([heelSeg(0, "moderate"), heelSeg(1, "high")])).toBe(
      "No hazards found throughout. Moderate to high heel for 2 h from segment 1, 1 h of it high.",
    );
  });

  it("calls a run of only high segments high", () => {
    expect(of([heelSeg(0, "high"), heelSeg(1, "high")])).toBe("No hazards found throughout. High heel for 2 h from segment 1.");
  });

  it("a noForecast segment breaks a run", () => {
    // 1 h + gap + 1 h: two runs of 1 h; the first is kept (longest, first on a tie). The gap hour is unknown.
    expect(of([heelSeg(0, "moderate"), noForecast(1), heelSeg(2, "moderate")])).toBe(
      "No hazards where the forecast is complete. No forecast for 1 h. Moderate heel for 1 h from segment 1.",
    );
  });

  it("a quiet segment breaks a run, and the longest run of a kind wins", () => {
    expect(of([heelSeg(0, "moderate"), quietSeg(1), heelSeg(2, "moderate"), heelSeg(3, "moderate")])).toBe(
      "No hazards found throughout. Moderate heel for 2 h from segment 3.",
    );
  });

  it("takes the longest run of a kind whatever its level", () => {
    expect(of([heelSeg(0, "moderate"), heelSeg(1, "moderate"), quietSeg(2), heelSeg(3, "high")])).toBe(
      "No hazards found throughout. Moderate heel for 2 h from segment 1.",
    );
  });

  it("compares runs by their rounded hours, so 1.2 h and 1.4 h tie and the first wins", () => {
    expect(of([heelSeg(0, "moderate", 1.2), quietSeg(1), heelSeg(2, "moderate", 1.4)])).toBe(
      "No hazards found throughout. Moderate heel for 1 h from segment 1.",
    );
  });

  it("keeps the first of equal runs within a kind", () => {
    expect(of([heelSeg(0, "moderate"), quietSeg(1), heelSeg(2, "high")])).toBe(
      "No hazards found throughout. Moderate heel for 1 h from segment 1.",
    );
  });

  it("drops runs under 1 h after rounding, and keeps 0.5 h", () => {
    expect(of([heelSeg(0, "moderate", 0.4)])).toBe(
      "No hazards found throughout. Moderate or worse discomfort, but never for an hour at a stretch.",
    );
    expect(of([heelSeg(0, "moderate", 0.5)])).toBe("No hazards found throughout. Moderate heel for 1 h from segment 1.");
  });

  const seg = (i: number, kind: "seasickness" | "slamming" | "roll" | "heel", hours: number) =>
    segment(i, { hours, options: [rated({ levels: { [kind]: "moderate" } })] });

  it("takes the three longest across kinds and orders them by start", () => {
    const segs = [
      seg(0, "heel", 1),
      quietSeg(1),
      seg(2, "roll", 5),
      quietSeg(3),
      seg(4, "slamming", 3),
      quietSeg(5),
      seg(6, "seasickness", 4),
    ];
    expect(of(segs)).toBe(
      "No hazards found throughout. Moderate rolling for 5 h from segment 3; moderate slamming for 3 h from segment 5; moderate seasickness for 4 h from segment 7.",
    );
  });

  it("breaks a tie for the third place by start index before kind order", () => {
    const segs = [
      seg(0, "heel", 1),
      quietSeg(1),
      seg(2, "slamming", 1),
      quietSeg(3),
      seg(4, "roll", 3),
      quietSeg(5),
      seg(6, "seasickness", 3),
    ];
    expect(of(segs)).toBe(
      "No hazards found throughout. Moderate heel for 1 h from segment 1; moderate rolling for 3 h from segment 5; moderate seasickness for 3 h from segment 7.",
    );
  });

  it("breaks ties between kinds by start index, then kind order", () => {
    const both = segment(0, {
      options: [rated({ levels: { roll: "moderate", seasickness: "moderate", heel: "moderate", slamming: "moderate" } })],
    });
    expect(of([both])).toBe(
      "No hazards found throughout. Moderate seasickness for 1 h from segment 1; moderate slamming for 1 h from segment 1; moderate rolling for 1 h from segment 1.",
    );
  });

  it("is a pure function of segments and the summary's hazards and unknown hours", () => {
    expect(headline([quietSeg(0)], { hazards: [], unknownHours: 0, gapHours: { missing: 0, noSeaState: 0, noWaveDirections: 0 } })).toBe(
      "No hazards found throughout. No moderate or worse discomfort.",
    );
  });
});

describe("withTimeDifferences", () => {
  const dep = (totalHours: number, complete = true): DepartureSummary => ({
    ...summarize([quietSeg(0)]),
    totalHours,
    complete,
    gapHours: { missing: complete ? 0 : totalHours, noSeaState: 0, noWaveDirections: 0 },
  });

  it("compares a departure whose waves are unknown but whose wind is known: its timing is real", () => {
    const windOnlyRun: DepartureSummary = {
      ...dep(12),
      complete: false,
      gapHours: { missing: 0, noSeaState: 12, noWaveDirections: 0 },
    };
    expect(withTimeDifferences([dep(10), windOnlyRun]).map((d) => d.slowerThanFastestHours)).toEqual([0, 2]);
    expect(hasTiming(windOnlyRun)).toBe(true);
    expect(hasTiming(dep(5, false))).toBe(false);
  });

  it("gives hours slower than the fastest departure with real timing; null for one without", () => {
    const out = withTimeDifferences([dep(10), dep(12), dep(8, false)]);
    expect(out.map((d) => d.slowerThanFastestHours)).toEqual([0, 2, null]);
  });

  it("is all null when no departure is complete", () => {
    expect(withTimeDifferences([dep(10, false)]).map((d) => d.slowerThanFastestHours)).toEqual([null]);
  });

  it("keeps the order and does not mutate", () => {
    const input = [dep(12), dep(10)];
    expect(withTimeDifferences(input).map((d) => d.totalHours)).toEqual([12, 10]);
    expect(input[0]?.slowerThanFastestHours).toBeNull();
  });
});

describe("departureStatus", () => {
  const base: DepartureSummary = {
    departure: "2026-01-01T12:00:00.000Z",
    arrival: "2026-01-01T22:00:00.000Z",
    totalHours: 10,
    complete: true,
    slowerThanFastestHours: null,
    hazards: [],
    discomfortHours: Object.fromEntries(
      DISCOMFORT_KINDS.map((k) => [k, { moderate: 0, high: 0, unknown: 0 }]),
    ) as DepartureSummary["discomfortHours"],
    nightHours: 0,
    unknownHours: 0,
    gapHours: { missing: 0, noSeaState: 0, noWaveDirections: 0 },
    headline: "",
    legTacks: [],
  };
  /** Gap hours with no forecast at all. */
  const noForecastFor = (hours: number): Pick<DepartureSummary, "unknownHours" | "gapHours"> => ({
    unknownHours: hours,
    gapHours: { missing: hours, noSeaState: 0, noWaveDirections: 0 },
  });
  const hz = (severity: "warning" | "caution", kind: "strongWind" | "breakingSeas", segmentIndex: number) => ({
    ...hazard(severity, kind),
    tack: "direct" as const,
    otherTackOnly: false,
    segmentIndex,
    startTime: base.departure,
  });
  const withHeel = (moderate: number, high: number, over: Partial<DepartureSummary> = {}): DepartureSummary => ({
    ...base,
    ...over,
    discomfortHours: { ...base.discomfortHours, heel: { moderate, high, unknown: 0 } },
  });
  const heelChip = (s: DepartureSummary, t = MODERATE) => departureStatus(s, t).chips[0];

  it("is a warning when any hazard is a warning, and the reason counts only warnings", () => {
    const r = departureStatus(
      {
        ...base,
        hazards: [
          hz("warning", "strongWind", 0),
          hz("caution", "breakingSeas", 1),
          hz("warning", "breakingSeas", 2),
          hz("warning", "strongWind", 2),
        ],
      },
      MODERATE,
    );
    expect(r.safety).toBe("warning");
    expect(r.safetyLabel).toBe("Safety warning");
    expect(r.safetyReason).toBe("3 warnings on 2 segments: strong wind, breaking seas");
  });

  it("uses singular forms", () => {
    expect(departureStatus({ ...base, hazards: [hz("warning", "strongWind", 4)] }, MODERATE).safetyReason).toBe(
      "1 warning on 1 segment: strong wind",
    );
  });

  it("is a caution with cautions only", () => {
    const r = departureStatus({ ...base, hazards: [hz("caution", "strongWind", 0), hz("caution", "strongWind", 1)] }, MODERATE);
    expect(r.safety).toBe("caution");
    expect(r.safetyLabel).toBe("Safety caution");
    expect(r.safetyReason).toBe("2 cautions on 2 segments: strong wind");
  });

  it("finds no hazards with a complete forecast", () => {
    const r = departureStatus(base, MODERATE);
    expect(r).toMatchObject({
      safety: "none",
      safetyLabel: "No hazards found",
      safetyReason: "No hazards in the forecast",
      forecastGaps: false,
      gapsLabel: null,
    });
  });

  it("flags short gaps as under 1 h and says where the forecast is complete", () => {
    const r = departureStatus({ ...base, ...noForecastFor(0.4) }, MODERATE);
    expect(r.safety).toBe("none");
    expect(r.forecastGaps).toBe(true);
    expect(r.gapsLabel).toBe("Forecast gaps: under 1 h");
    expect(r.safetyReason).toBe("No hazards where the forecast is complete");
  });

  it("rounds whole gap hours", () => {
    expect(departureStatus({ ...base, ...noForecastFor(2) }, MODERATE).gapsLabel).toBe("Forecast gaps: 2 h");
    expect(departureStatus({ ...base, ...noForecastFor(1.6) }, MODERATE).gapsLabel).toBe("Forecast gaps: 2 h");
  });

  it("never says safe in a label or reason", () => {
    const all = [
      base,
      { ...base, ...noForecastFor(3) },
      { ...base, hazards: [hz("caution", "strongWind", 0)] },
      { ...base, hazards: [hz("warning", "strongWind", 0)] },
    ].flatMap((s) => {
      const r = departureStatus(withHeel(5, 2, s), MODERATE);
      return [r.safetyLabel, r.safetyReason, r.gapsLabel ?? "", ...r.chips.flatMap((c) => [c.text, c.reason])];
    });
    all.forEach((x) => {
      expect(x).not.toMatch(/\bsafe\b/i);
    });
  });

  it("says nothing to assess for no segments, never no hazards found", () => {
    [0, NaN, Infinity, -1].forEach((totalHours) => {
      const r = departureStatus({ ...base, totalHours, ...noForecastFor(3) }, MODERATE);
      expect(r).toMatchObject({
        safety: "none",
        safetyLabel: "Nothing to assess",
        safetyReason: "No segments to assess",
        gapsLabel: null,
        chips: [],
      });
    });
  });

  it("marks noData for the three no-data states and for nothing else", () => {
    expect(departureStatus({ ...base, totalHours: 0 }, MODERATE).noData).toBe(true);
    expect(departureStatus({ ...base, ...noForecastFor(10) }, MODERATE).noData).toBe(true);
    expect(
      departureStatus({ ...base, unknownHours: 10, gapHours: { missing: 0, noSeaState: 10, noWaveDirections: 0 } }, MODERATE).noData,
    ).toBe(true);
    expect(departureStatus(base, MODERATE).noData).toBe(false);
    expect(departureStatus({ ...base, ...noForecastFor(3) }, MODERATE).noData).toBe(false);
    // A hazard found by the checks that could run is still a hazard, not "no data".
    expect(departureStatus({ ...base, ...noForecastFor(10), hazards: [hz("warning", "strongWind", 0)] }, MODERATE).noData).toBe(false);
  });

  it("says no forecast to assess when every hour is unknown", () => {
    const r = departureStatus({ ...base, ...noForecastFor(10) }, MODERATE);
    expect(r).toMatchObject({
      safety: "none",
      safetyLabel: "No forecast to assess",
      safetyReason: "No forecast for the whole passage",
      forecastGaps: true,
      gapsLabel: "Forecast gaps: 10 h",
    });
    expect(r.safetyReason).not.toMatch(/where the forecast is complete/);
    expect(departureStatus({ ...base, ...noForecastFor(12) }, MODERATE).safetyLabel).toBe("No forecast to assess");
  });

  it("reads a wholly unknown passage as unknown despite float noise in the hour sums", () => {
    const stepMs = 360_000; // 0.1 h; 74 of them sum a hair below 7.4 h in float
    const segs = Array.from({ length: 74 }, (_, i) => ({
      ...noForecast(i),
      startTime: new Date(NOON + i * stepMs).toISOString(),
      endTime: new Date(NOON + (i + 1) * stepMs).toISOString(),
    }));
    const s = summarizeDeparture(NOON, segs);
    expect(s.unknownHours).toBeLessThan(s.totalHours);
    expect(departureStatus(s, MODERATE).safetyLabel).toBe("No forecast to assess");
    expect(s.headline).not.toMatch(/discomfort/);
  });

  it("still reads partial gaps as no hazards where the forecast is complete", () => {
    expect(departureStatus({ ...base, ...noForecastFor(9.9) }, MODERATE).safetyLabel).toBe("No hazards found");
  });

  it("never puts NaN in a chip or label", () => {
    const r = departureStatus(withHeel(NaN, 1, { ...noForecastFor(NaN) }), MODERATE);
    expect(JSON.stringify(r)).not.toMatch(/NaN|null.*NaN/);
    expect(r.gapsLabel).toBeNull();
    expect(r.forecastGaps).toBe(false);
    expect(departureStatus(withHeel(NaN, 0), MODERATE).chips).toEqual([]);
    expect(departureStatus(withHeel(Infinity, 0), MODERATE).chips).toEqual([]);
  });

  it("words a short chip stretch as under 1 h", () => {
    const c = heelChip(withHeel(0.3, 0, { totalHours: 30 }));
    expect(c?.reason).toBe("under 1 h at moderate or worse, 1% of the 30 h passage");
    expect(heelChip(withHeel(2, 0.3))?.reason).toContain("(high for under 1 h)");
  });

  it("calls a short share briefly", () => {
    expect(heelChip(withHeel(1, 0))).toMatchObject({ kind: "heel", level: "moderate", extent: "briefly", hours: 1, share: 0.1 });
  });

  it("calls a middle share part, with the text and reason", () => {
    const c = heelChip(withHeel(3, 0));
    expect(c).toMatchObject({ extent: "part", text: "heel: moderate, for part of the trip" });
    expect(c?.reason).toBe("3 h at moderate or worse, 30% of the 10 h passage");
  });

  it("is high with any high hour, and most at a large share, with the high hours in the reason", () => {
    const c = heelChip(withHeel(2, 5));
    expect(c).toMatchObject({ level: "high", extent: "most", hours: 7, text: "heel: high, most of the trip" });
    expect(c?.reason).toBe("7 h at moderate or worse, 70% of the 10 h passage (high for 5 h)");
  });

  it("takes a share of exactly 0.2 as part and exactly 0.6 as most", () => {
    expect(heelChip(withHeel(2, 0))?.extent).toBe("part");
    expect(heelChip(withHeel(6, 0))?.extent).toBe("most");
    expect(heelChip(withHeel(1.99, 0))?.extent).toBe("briefly");
    expect(heelChip(withHeel(5.99, 0))?.extent).toBe("part");
  });

  it("gives no chip for kinds without moderate or high hours, or from unknown hours alone", () => {
    const s: DepartureSummary = {
      ...base,
      ...noForecastFor(10),
      discomfortHours: { ...base.discomfortHours, heel: { moderate: 0, high: 0, unknown: 10 } },
    };
    expect(departureStatus(s, MODERATE).chips).toEqual([]);
    expect(departureStatus(base, MODERATE).chips).toEqual([]);
  });

  it("orders chips by DISCOMFORT_KINDS, not by severity", () => {
    const [first, ...rest] = DISCOMFORT_KINDS;
    const last = DISCOMFORT_KINDS[DISCOMFORT_KINDS.length - 1] as (typeof DISCOMFORT_KINDS)[number];
    const s: DepartureSummary = {
      ...base,
      discomfortHours: {
        ...base.discomfortHours,
        [last]: { moderate: 0, high: 5, unknown: 0 },
        [first as string]: { moderate: 1, high: 0, unknown: 0 },
      },
    };
    expect(rest.length).toBeGreaterThan(0);
    expect(departureStatus(s, MODERATE).chips.map((c) => c.kind)).toEqual([first, last]);
  });

  it("applies the same extent edges to every kind", () => {
    DISCOMFORT_KINDS.forEach((kind) => {
      const chip = (hours: number) =>
        departureStatus(
          { ...base, discomfortHours: { ...base.discomfortHours, [kind]: { moderate: hours, high: 0, unknown: 0 } } },
          MODERATE,
        ).chips[0];
      expect([kind, chip(1.99)?.extent]).toEqual([kind, "briefly"]);
      expect([kind, chip(2)?.extent]).toEqual([kind, "part"]);
      expect([kind, chip(5.99)?.extent]).toEqual([kind, "part"]);
      expect([kind, chip(6)?.extent]).toEqual([kind, "most"]);
    });
  });

  it("never reports a share above 100% if the hours disagree with the passage length", () => {
    const c = heelChip(withHeel(5, 0, { totalHours: 4 }));
    expect(c?.share).toBe(1);
    expect(c?.extent).toBe("most");
    expect(c?.reason).toContain("100% of the 4 h passage");
  });

  it("reads the share against the whole passage, forecast gaps included", () => {
    const c = heelChip(withHeel(3, 0, { ...noForecastFor(5) }));
    expect(c?.share).toBeCloseTo(0.3, 9);
  });

  it("does not move the extent cut-offs with the preset", () => {
    ["conservative", "bold"].forEach((preset) => {
      expect(heelChip(withHeel(2, 0), resolveThresholds(preset as "conservative" | "bold"))?.extent).toBe("part");
      expect(heelChip(withHeel(1.99, 0), resolveThresholds(preset as "conservative" | "bold"))?.extent).toBe("briefly");
      expect(heelChip(withHeel(6, 0), resolveThresholds(preset as "conservative" | "bold"))?.extent).toBe("most");
    });
  });

  it("gives no chips when the passage has no hours", () => {
    expect(departureStatus(withHeel(2, 1, { totalHours: 0 }), MODERATE).chips).toEqual([]);
  });

  it("reads the cut-offs from the thresholds", () => {
    expect(heelChip(withHeel(3, 0))?.extent).toBe("part");
    expect(heelChip(withHeel(3, 0), resolveThresholds("moderate", { discomfortBrieflyShare: 0.5 }))?.extent).toBe("briefly");
    expect(heelChip(withHeel(3, 0), resolveThresholds("moderate", { discomfortMostShare: 0.3 }))?.extent).toBe("most");
  });

  it("puts numbers in every chip and in hazard reasons", () => {
    const r = departureStatus(withHeel(2, 1, { hazards: [hz("caution", "strongWind", 0)] }), MODERATE);
    expect(r.safetyReason).toMatch(/\d/);
    r.chips.forEach((c) => {
      expect(c.reason).toMatch(/\d/);
    });
  });
});

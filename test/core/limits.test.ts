import { describe, expect, it } from "vitest";
import { summarizeDeparture, type DepartureSummary } from "../../src/core/departure";
import { DISCOMFORT_KINDS, type DiscomfortKind } from "../../src/core/discomfortSet";
import { DEFAULT_LIMITS, checkLimits, limitRuns, type Limits } from "../../src/core/limits";
import { GAP_TEXT } from "../../src/core/report";
import { NOON, combinedOnly, hazard, noForecast, rated, segment, windOnly } from "../helpers/reports";

const limitsOf = (over: Partial<Limits["discomfort"]> = {}, hazards: Limits["hazards"] = "none"): Limits => ({
  hazards,
  discomfort: { ...DEFAULT_LIMITS.discomfort, ...over },
});

const heelSeg = (i: number, level: "moderate" | "high" | "unknown" | "none", hours = 1) =>
  segment(i, { hours, options: [rated({ heel: level })] });
const summarize = (segs: ReturnType<typeof segment>[]): DepartureSummary => summarizeDeparture(NOON, segs);
const withHours = (
  kind: DiscomfortKind,
  h: Partial<DepartureSummary["discomfortHours"][DiscomfortKind]>,
  s: DepartureSummary,
): DepartureSummary => ({
  ...s,
  discomfortHours: { ...s.discomfortHours, [kind]: { ...s.discomfortHours[kind], ...h } },
});
const quietSummary = summarize([segment(0), segment(1)]);

describe("checkLimits", () => {
  it("within when every row is known and under its limit", () => {
    const v = checkLimits(quietSummary, DEFAULT_LIMITS);
    expect(v.meets).toBe(true);
    expect(v.hazards).toEqual({ verdict: "within" });
    expect(DISCOMFORT_KINDS.every((k) => v.discomfort[k].verdict === "within")).toBe(true);
  });

  it("moderate seasickness is over a low limit and within a moderate one", () => {
    const s = withHours("seasickness", { moderate: 2, high: 1 }, quietSummary);
    expect(checkLimits(s, limitsOf({ seasickness: "low" })).discomfort.seasickness).toEqual({ verdict: "over", hours: 3 });
    const v = checkLimits(withHours("seasickness", { moderate: 2, high: 0 }, quietSummary), limitsOf({ seasickness: "moderate" }));
    expect(v.discomfort.seasickness).toEqual({ verdict: "within" });
    expect(v.meets).toBe(true);
  });

  it("a high level is over a moderate limit", () => {
    const s = withHours("roll", { moderate: 2, high: 1.5 }, quietSummary);
    const v = checkLimits(s, limitsOf({ roll: "moderate" }));
    expect(v.discomfort.roll).toEqual({ verdict: "over", hours: 1.5 });
    expect(v.meets).toBe(false);
  });

  it("any accepts every level but not unknown hours", () => {
    const high = withHours("heel", { high: 4 }, quietSummary);
    expect(checkLimits(high, limitsOf({ heel: "any" })).discomfort.heel).toEqual({ verdict: "within" });
    const gap = withHours("heel", { high: 4, unknown: 2 }, quietSummary);
    expect(checkLimits(gap, limitsOf({ heel: "any" })).discomfort.heel).toEqual({ verdict: "cantTell", unknownHours: 2 });
  });

  it("over beats can't tell", () => {
    const s = withHours("slamming", { moderate: 3, unknown: 2 }, quietSummary);
    expect(checkLimits(s, limitsOf({ slamming: "low" })).discomfort.slamming).toEqual({ verdict: "over", hours: 3 });
  });

  it("a caution passes 'cautions' and fails 'none'", () => {
    const s = summarize([segment(0, { options: [rated({ hazards: [hazard("caution")] })] })]);
    expect(checkLimits(s, limitsOf({}, "cautions")).hazards).toEqual({ verdict: "within" });
    expect(checkLimits(s, limitsOf({}, "none")).hazards).toEqual({ verdict: "over", count: 1 });
  });

  it("a warning fails 'cautions'", () => {
    const s = summarize([segment(0, { options: [rated({ hazards: [hazard("warning")] })] })]);
    expect(checkLimits(s, limitsOf({}, "cautions")).hazards).toEqual({ verdict: "over", count: 1 });
  });

  it("the hazards row can't tell over any forecast gap", () => {
    const s = summarize([segment(0), noForecast(1)]);
    expect(s.hazards).toHaveLength(0);
    expect(checkLimits(s, DEFAULT_LIMITS).hazards).toEqual({ verdict: "cantTell", unknownHours: 1 });
  });

  it("a known hazard is over even with gaps", () => {
    const s = summarize([segment(0, { options: [rated({ hazards: [hazard("caution")] })] }), noForecast(1)]);
    expect(checkLimits(s, DEFAULT_LIMITS).hazards).toEqual({ verdict: "over", count: 1 });
  });
});

describe("limitRuns hazard merging", () => {
  const hz = (i: number, severity: "warning" | "caution", magnitude: number, reason: string) =>
    segment(i, { options: [rated({ hazards: [hazard(severity, "strongWind", magnitude, reason)] })] });
  const hazardRuns = (segs: ReturnType<typeof segment>[], limits = limitsOf()) => limitRuns(segs, limits).filter((r) => r.row === "hazard");

  it("consecutive segments of one kind and severity make one run, shown by its worst segment", () => {
    const runs = hazardRuns([hz(0, "warning", 10, "a"), hz(1, "warning", 14, "b"), hz(2, "warning", 12, "c")]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ segmentCount: 3, hazard: { reason: "b", segmentIndex: 1 } });
  });

  it("the first segment wins a tie", () => {
    const runs = hazardRuns([hz(0, "warning", 10, "a"), hz(1, "warning", 10, "b")]);
    expect(runs[0]).toMatchObject({ hazard: { reason: "a" } });
  });

  it("a segment without the hazard splits the run", () => {
    expect(hazardRuns([hz(0, "warning", 1, "a"), segment(1), hz(2, "warning", 1, "c")])).toHaveLength(2);
  });

  it("a warning and a caution stay apart", () => {
    expect(hazardRuns([hz(0, "warning", 1, "a"), hz(1, "caution", 1, "b")], limitsOf({}, "none"))).toHaveLength(2);
  });
});

describe("limitRuns", () => {
  const low = limitsOf({ heel: "low" });

  it("a forecast gap ends a run", () => {
    const runs = limitRuns([heelSeg(0, "moderate"), noForecast(1), heelSeg(2, "moderate")], low);
    expect(runs.filter((r) => r.row === "heel").map((r) => [r.row, r.status])).toEqual([
      ["heel", "over"],
      ["heel", "unknown"],
      ["heel", "over"],
    ]);
  });

  it("runs are in time order with hazards first at equal times", () => {
    const withHazard = segment(0, { options: [rated({ heel: "moderate", levels: { roll: "moderate" }, hazards: [hazard("caution")] })] });
    const runs = limitRuns([withHazard, heelSeg(1, "moderate")], limitsOf({ heel: "low", roll: "low" }));
    expect(runs.map((r) => r.row)).toEqual(["hazard", "roll", "heel"]);
    expect(runs.map((r) => r.startTime)).toEqual([...runs.map((r) => r.startTime)].sort());
  });

  it("the reason comes from the first segment at the run's worst level", () => {
    const seg = (i: number, level: "moderate" | "high", reason: string) => {
      const o = rated({ heel: level });
      return segment(i, { options: [{ ...o, discomfort: { ...o.discomfort, heel: { ...o.discomfort.heel, reason } } }] });
    };
    const runs = limitRuns([seg(0, "moderate", "a"), seg(1, "high", "b"), seg(2, "high", "c")], low);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ row: "heel", status: "over", worst: "high", reason: "b" });
    expect(runs[0]?.endTime).toBe(new Date(NOON + 3 * 3600_000).toISOString());
  });

  it("within segments make no run", () => {
    expect(limitRuns([heelSeg(0, "none"), heelSeg(1, "moderate")], limitsOf({ heel: "moderate" }))).toEqual([]);
  });

  it("a hazard run spans its segment and a caution under 'cautions' makes none", () => {
    const s = segment(0, { hours: 2, options: [rated({ hazards: [hazard("caution")] })] });
    const runs = limitRuns([s], limitsOf({}, "none"));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ row: "hazard", status: "over", startTime: s.startTime, endTime: s.endTime });
    expect(limitRuns([s], limitsOf({}, "cautions"))).toEqual([]);
  });

  it("a stretch with wave directions unknown is one unknown hazard run with the gap's reason", () => {
    const gap = (i: number) => segment(i, { options: [combinedOnly(0.5)] });
    const runs = limitRuns([segment(0), gap(1), gap(2), segment(3)], limitsOf());
    expect(runs.filter((r) => r.row === "hazard")).toEqual([
      {
        row: "hazard",
        status: "unknown",
        startTime: new Date(NOON + 3600_000).toISOString(),
        endTime: new Date(NOON + 3 * 3600_000).toISOString(),
        reason: GAP_TEXT.noWaveDirections,
      },
    ]);
  });

  it("a change of gap kind splits the hazard unknown runs", () => {
    const runs = limitRuns(
      [segment(0, { options: [combinedOnly(0.5)] }), segment(1, { options: [windOnly()] }), noForecast(2)],
      limitsOf(),
    ).filter((r) => r.row === "hazard");
    expect(runs.map((r) => (r.status === "unknown" ? r.reason : r.status))).toEqual([
      GAP_TEXT.noWaveDirections,
      GAP_TEXT.noSeaState,
      GAP_TEXT.missing,
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { DISCOMFORT_KINDS } from "../../src/core/discomfortSet";
import { clockTicks, discomfortLanes, sailLane, stripWidthCss } from "../../web/chart";
import type { Departure } from "../../web/view";
import { hazard } from "../helpers/reports";
import { assessmentOf, calm, rated, run, T0, TZ } from "../helpers/web";

const lane = (lanes: ReturnType<typeof discomfortLanes>["lanes"], kind: string) => lanes.find((l) => l.kind === kind);

describe("discomfortLanes", () => {
  it("makes one lane per kind, in kind order, labelled", () => {
    const { lanes } = discomfortLanes(run(T0, [calm()]), 600);
    expect(lanes.map((l) => l.kind)).toEqual([...DISCOMFORT_KINDS]);
    expect(lanes.map((l) => l.label)).toEqual(["Seasickness", "Slamming", "Rolling", "Heel", "Confused sea"]);
  });

  it("maps time linearly across the width: two equal segments make cells at 0 and width/2, with the data levels", () => {
    const { lanes } = discomfortLanes(run(T0, [rated({ heel: "moderate" }), rated({ heel: "high" })]), 400);
    expect(lane(lanes, "heel")?.cells).toEqual([
      { x: 0, width: 200, level: "moderate" },
      { x: 200, width: 200, level: "high" },
    ]);
    expect(lane(lanes, "slamming")?.cells.map((c) => c.level)).toEqual(["none", "none"]);
  });

  it("gives a longer segment a proportionally wider cell", () => {
    const segs = run(T0, [calm(), calm()]).map((s, i) => (i === 1 ? { ...s, endTime: new Date(T0 + 3 * 3600_000).toISOString() } : s));
    expect(lane(discomfortLanes(segs, 300).lanes, "heel")?.cells).toEqual([
      { x: 0, width: 100, level: "none" },
      { x: 100, width: 200, level: "none" },
    ]);
  });

  it("gives a segment with no forecast the level unknown in every lane, never none", () => {
    const { lanes } = discomfortLanes(run(T0, [calm(), "noForecast"]), 100);
    expect(lanes.map((l) => l.cells[1]?.level)).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
    expect(lanes.map((l) => l.cells[0]?.level)).not.toContain("unknown");
  });

  it("puts a hazard mark at the start of its segment with its severity and reason", () => {
    const strong = { ...hazard("warning", "broaching"), reason: "Following 3.1 m sea at 6.2 s, surf-riding speed 8.4 kn" };
    const { hazards } = discomfortLanes(run(T0, [calm(), rated({ hazards: [strong] })]), 400);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({ x: 200, severity: "warning" });
    expect(hazards[0]?.title).toContain("broaching");
    expect(hazards[0]?.title).toContain("Following 3.1 m sea at 6.2 s, surf-riding speed 8.4 kn");
  });

  it("says the hazard lane in words: none, unknown over a gap, or the hazard with its severity", () => {
    const rolling = hazard("warning", "heavyRolling");
    const { hazardSummary } = discomfortLanes(run(T0, [calm(), calm(), "noForecast", rated({ hazards: [rolling] })]), 400);
    expect(hazardSummary).toBe("Hazards by segment: segments 1–2 none, 3 unknown, 4 warning heavy rolling");
  });

  it("says no segments for an empty passage", () => {
    expect(discomfortLanes([], 400).hazardSummary).toBe("Hazards by segment: no segments");
  });

  it("returns the forecast gaps as spans, merging neighbours, so the hazard lane can say unknown over them", () => {
    const allUnknown = rated({
      levels: { seasickness: "unknown", slamming: "unknown", roll: "unknown", heel: "unknown", confusedSea: "unknown" },
    });
    const { gaps, hazards } = discomfortLanes(
      run(T0, [calm(), "noForecast", allUnknown, rated({ hazards: [hazard("caution")] }), "noForecast"]),
      500,
    );
    expect(gaps).toEqual([
      { x: 100, width: 200 },
      { x: 400, width: 100 },
    ]);
    // A gap beside a hazard tick: the tick is at its own segment, not inside a gap.
    expect(hazards.map((h) => h.x)).toEqual([300]);
  });

  it("has no gaps when every segment has a forecast", () => {
    expect(discomfortLanes(run(T0, [calm(), calm()]), 100).gaps).toEqual([]);
  });

  it("summarises each lane in words by segment number, merging runs of one level", () => {
    const segs = run(T0, [rated({ heel: "low" }), rated({ heel: "low" }), rated({ heel: "high" }), "noForecast", rated({ heel: "high" })]);
    const { lanes } = discomfortLanes(segs, 100);
    expect(lane(lanes, "heel")?.summary).toBe("Heel by segment: segments 1–2 low, 3 high, 4 unknown, 5 high");
    expect(lane(lanes, "slamming")?.summary).toBe("Slamming by segment: segments 1–3 none, 4 unknown, 5 none");
    expect(discomfortLanes([], 100).lanes[0]?.summary).toBe("Seasickness by segment: no segments");
  });

  it("has no cells and no marks for no segments, and does not divide by zero", () => {
    expect(discomfortLanes([], 100).lanes.every((l) => l.cells.length === 0)).toBe(true);
    expect(discomfortLanes([], 100).hazards).toEqual([]);
  });
});

describe("sailLane", () => {
  const base = assessmentOf([{ startMs: T0, specs: [calm(), calm(), calm(), "noForecast"] }]).departures[0] as Departure;
  const planned = (carried: readonly (number | null)[]): Departure => ({
    ...base,
    sailPlan: {
      ...base.sailPlan,
      steps: [
        { name: "Full sail", areaFraction: 1 },
        { name: "First reef", areaFraction: 0.85 },
        { name: "Second reef", areaFraction: 0.72 },
      ],
      carried,
    },
  });

  it("makes one cell per segment with the step name and a class per depth", () => {
    const lane = sailLane(planned([0, 1, 2, null]), 400);
    expect(lane.cells).toEqual([
      { x: 0, width: 100, label: "Full sail", className: "sail-0" },
      { x: 100, width: 100, label: "First reef", className: "sail-1" },
      { x: 200, width: 100, label: "Second reef", className: "sail-2" },
      { x: 300, width: 100, label: "Wind unknown", className: "level-unknown" },
    ]);
  });

  it("hatches an unknown-wind segment with the existing gap class, and marks motoring apart from it", () => {
    const d = planned([null, null, 0, null]);
    const motoring = {
      ...d,
      segments: d.segments.map((s, i) =>
        i === 0
          ? { ...s, options: s.options.map((o) => ({ ...o, sail: { ...o.sail, step: null, stepName: null, basis: "motoring" as const } })) }
          : s,
      ),
    };
    const lane = sailLane(motoring, 400);
    expect(lane.cells.map((c) => c.className)).toEqual(["sail-motoring", "level-unknown", "sail-0", "level-unknown"]);
    expect(lane.cells[0]?.label).toBe("Motoring");
  });

  it("summarises by segment number in words, merging runs, and never uses a green class", () => {
    const lane = sailLane(planned([0, 0, 1, null]), 400);
    expect(lane.summary).toBe("Sail by segment: segments 1–2 Full sail, 3 First reef, 4 wind unknown");
    expect(lane.cells.every((c) => !/green/.test(c.className))).toBe(true);
  });

  it("cycles the patterns past the sixth step, so no step looks like the one before it", () => {
    const ladder = ["A", "B", "C", "D", "E", "F", "G", "H"].map((name, i) => ({ name, areaFraction: 1 - i * 0.1 }));
    const d = { ...planned([0, 1, 2, 3]), sailPlan: { ...base.sailPlan, steps: ladder, carried: [0, 1, 2, 3, 4, 5, 6, 7] } };
    const classes = sailLane({ ...d, segments: [...d.segments, ...d.segments] }, 100).cells.map((c) => c.className);
    expect(classes).toEqual(["sail-0", "sail-1", "sail-2", "sail-3", "sail-4", "sail-5", "sail-1", "sail-2"]);
    expect(sailLane(d, 100).steps.map((s) => s.className)).toEqual(classes);
    expect(classes.slice(1).every((c, i) => c !== classes[i])).toBe(true);
  });

  it("has no cells for no segments", () => {
    expect(sailLane({ ...base, segments: [], sailPlan: { ...base.sailPlan, carried: [] } }, 100).cells).toEqual([]);
  });
});

describe("clockTicks", () => {
  it("ticks fall on local three-hour marks", () => {
    const start = Date.UTC(2026, 5, 1, 10, 0, 0); // 22:00 in Auckland (UTC+12)
    const segs = run(start, [calm(), calm(), calm(), calm(), calm(), calm()]);
    expect(clockTicks(segs, 600, "Pacific/Auckland")).toEqual([
      { x: 200, label: "00" },
      { x: 500, label: "03" },
    ]);
  });

  it("finds the marks in a half-hour-offset zone", () => {
    const start = Date.UTC(2026, 5, 1, 4, 30, 0); // 10:00 in Kolkata (UTC+5:30)
    const segs = run(start, [calm(), calm(), calm(), calm(), calm(), calm()]);
    expect(clockTicks(segs, 600, "Asia/Kolkata")).toEqual([
      { x: 200, label: "12" },
      { x: 500, label: "15" },
    ]);
  });

  it("has none for no segments", () => {
    expect(clockTicks([], 600, TZ)).toEqual([]);
  });
});

describe("stripWidthCss", () => {
  const css = (days: number, px: number): string => `max(calc((100% - 7.5rem) * ${days} + 7.5rem), calc(${px}px + 7.5rem))`;
  it("fills the view for 24 hours or less, and scales with a longer passage", () => {
    expect(stripWidthCss(12, "7.5rem")).toBe(css(1, 320));
    expect(stripWidthCss(24, "7.5rem")).toBe(css(1, 320));
    expect(stripWidthCss(48, "7.5rem")).toBe(css(2, 640));
  });
});

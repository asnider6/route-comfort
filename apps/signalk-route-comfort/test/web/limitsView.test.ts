import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/core/limits";
import { limitsLine, overCells, overLimitLines } from "../../web/limitsView";
import { combinedOnly, hazard } from "../helpers/reports";
import { assessmentOf, calm, rated, T0, TZ } from "../helpers/web";

const departureOf = (specs: Parameters<typeof assessmentOf>[0][number]["specs"]) => {
  const d = assessmentOf([{ startMs: T0, specs }]).departures[0];
  if (d === undefined) throw new Error("no departure");
  return d;
};

describe("limitsLine", () => {
  it("reads the defaults", () => {
    expect(limitsLine(DEFAULT_LIMITS)).toBe(
      "Hazards: none · Seasickness: up to moderate · Slamming: up to moderate · Rolling: up to moderate · Heel: up to moderate · Confused sea: up to moderate",
    );
  });

  it("names the other choices", () => {
    expect(limitsLine({ hazards: "cautions", discomfort: { ...DEFAULT_LIMITS.discomfort, roll: "low", heel: "any" } })).toBe(
      "Hazards: cautions accepted · Seasickness: up to moderate · Slamming: up to moderate · Rolling: low · Heel: any · Confused sea: up to moderate",
    );
  });
});

describe("overLimitLines", () => {
  it("says what is over, with its hours and reason", () => {
    const d = departureOf([calm(), calm(), calm(), rated({ levels: { roll: "high" } }), rated({ levels: { roll: "high" } })]);
    const lines = overLimitLines(d, DEFAULT_LIMITS, TZ);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^15:00–17:00 Rolling high: .+/);
  });

  it("says a safety warning at its time", () => {
    const d = departureOf([calm(), calm(), calm(), calm(), calm(), calm(), rated({ hazards: [hazard("warning")] })]);
    expect(overLimitLines(d, DEFAULT_LIMITS, TZ)).toEqual(["18:00 Safety warning, strong wind: r"]);
  });

  it("merges a run of hazard segments into one line with its worst reason", () => {
    const hz = (m: number, reason: string) => rated({ hazards: [hazard("warning", "strongWind", m, reason)] });
    const d = departureOf([calm(), calm(), calm(), calm(), calm(), calm(), hz(1, "mild"), hz(3, "worst"), hz(2, "other")]);
    expect(overLimitLines(d, DEFAULT_LIMITS, TZ)).toEqual(["18:00–21:00 Safety warning, strong wind, 3 segments; worst: worst"]);
  });

  it("says nothing is over when it is not", () => {
    expect(overLimitLines(departureOf([calm(), calm()]), DEFAULT_LIMITS, TZ)).toEqual(["Nothing over your limits."]);
  });

  it("a passage running past the forecast lists the unknown hours and never says nothing is over", () => {
    const lines = overLimitLines(departureOf([calm(), "noForecast", "noForecast"]), DEFAULT_LIMITS, TZ);
    expect(lines).not.toContain("Nothing over your limits.");
    expect(lines.filter((l) => /^13:00–15:00 .+ unknown: /.test(l))).toHaveLength(6);
    expect(lines[0]).toBe("13:00–15:00 Safety checks unknown: No forecast");
    expect(lines[1]).toMatch(/^13:00–15:00 Seasickness unknown: /);
  });

  it("a time on the next day carries its weekday", () => {
    const d = departureOf([...Array.from({ length: 13 }, () => calm()), rated({ levels: { roll: "high" } })]);
    expect(overLimitLines(d, DEFAULT_LIMITS, TZ)[0]).toMatch(/^Tue 01:00–Tue 02:00 Rolling high: /);
  });

  it("a stretch with wave directions unknown lists the safety checks as unknown, never nothing over", () => {
    const d = departureOf([calm(), combinedOnly(0.5), combinedOnly(0.5), calm()]);
    const lines = overLimitLines(d, DEFAULT_LIMITS, TZ);
    expect(lines).toContain("13:00–15:00 Safety checks unknown: Wave directions unknown (wind and height checks only)");
    expect(lines).not.toContain("Nothing over your limits.");
  });
});

describe("overCells", () => {
  it("lists the segments of each kind that sit in a run over the limit", () => {
    const d = departureOf([calm(), rated({ levels: { roll: "high" } }), rated({ levels: { roll: "high" } }), calm()]);
    expect([...overCells(d.segments, DEFAULT_LIMITS)].sort()).toEqual(["roll:1", "roll:2"]);
  });

  it("is empty when the limit is any, and leaves unknown stretches out", () => {
    const d = departureOf([rated({ levels: { roll: "high" } }), "noForecast"]);
    expect(overCells(d.segments, { ...DEFAULT_LIMITS, discomfort: { ...DEFAULT_LIMITS.discomfort, roll: "any" } }).size).toBe(0);
  });
});

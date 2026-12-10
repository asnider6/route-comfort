import { describe, expect, it } from "vitest";
import { summarizeDeparture, withTimeDifferences, type DepartureSummary } from "../../src/core/departure";
import { DEFAULT_LIMITS, type Limits } from "../../src/core/limits";
import type { FixedStart } from "../../src/plugin/inputs";
import type { Survey, SurveyCell } from "../../src/plugin/survey";
import {
  compareColumns,
  compareHeading,
  discomfortLevel,
  hazardLevel,
  initialTicked,
  MAX_ROUTES,
  surveyBody,
  toggleRoute,
  type CompareColumn,
} from "../../web/compare";
import { MAX_SURVEY_ROUTES } from "../../src/plugin/survey";
import { calm, rated, run, T0, TZ, type SegmentSpec } from "../helpers/web";
import { hazard } from "../helpers/reports";

const summaryOf = (specs: readonly SegmentSpec[], slower: number | null = 0): DepartureSummary => ({
  ...(withTimeDifferences([summarizeDeparture(T0, run(T0, specs))])[0] as DepartureSummary),
  slowerThanFastestHours: slower,
});

const cellOf = (summary: DepartureSummary, over: Partial<Extract<SurveyCell, { summary: DepartureSummary }>> = {}): SurveyCell => ({
  routeId: "r1",
  routeName: "Route one",
  departure: summary.departure,
  start: null,
  summary,
  ...over,
});

const surveyOf = (cells: readonly SurveyCell[], runTime: string | null = "2026-12-08T00:00:00.000Z"): Survey => ({
  forecast: { provider: "p", models: [], runs: [], runTime, fetchedAt: "2026-12-08T01:00:00.000Z" },
  advisory: "",
  warnings: [],
  cells,
});

const only = (cell: SurveyCell, limits: Limits = DEFAULT_LIMITS): Extract<CompareColumn, { kind: "assessed" }> => {
  const c = compareColumns(surveyOf([cell]), limits)[0];
  if (c === undefined || c.kind !== "assessed") throw new Error("no assessed column");
  return c;
};

const hours = (n: number, spec: SegmentSpec): readonly SegmentSpec[] => Array.from({ length: n }, () => spec);

describe("compareColumns", () => {
  it("gives the passage time and what it costs against the fastest", () => {
    const fast = only(cellOf(summaryOf(hours(10, calm()), 0)));
    expect(fast.passage).toEqual({ text: "10 h 00 min", note: null, verdict: null });
    expect(only(cellOf(summaryOf(hours(10, calm()), 3))).passage.note).toBe("+3 h 00 min");
    expect(only(cellOf(summaryOf(hours(10, calm()), null))).passage.note).toBe("forecast incomplete");
  });

  it("counts hazards by severity", () => {
    const text = (specs: readonly SegmentSpec[]) => only(cellOf(summaryOf(specs))).hazards.text;
    expect(text(hours(2, calm()))).toBe("none");
    expect(text([rated({ hazards: [hazard("caution")] }), rated({ hazards: [hazard("caution")] })])).toBe("2 cautions");
    expect(text([rated({ hazards: [hazard("warning")] }), rated({ hazards: [hazard("caution", "breakingSeas")] })])).toBe(
      "1 warning, 1 caution",
    );
  });

  it("marks hazards against the hazard limit", () => {
    const s = summaryOf([rated({ hazards: [hazard("caution")] }), rated({ hazards: [hazard("caution", "breakingSeas")] })]);
    const lenient: Limits = { ...DEFAULT_LIMITS, hazards: "cautions" };
    expect(only(cellOf(s), lenient).hazards).toEqual({ text: "2 cautions", note: null, verdict: "within" });
    const w = summaryOf([rated({ hazards: [hazard("warning")] })]);
    expect(only(cellOf(w), lenient).hazards).toMatchObject({ note: "over your limit", verdict: "over" });
  });

  it("names each discomfort row by its worst level and marks it", () => {
    const high = only(cellOf(summaryOf(hours(6, rated({ levels: { seasickness: "high" } })))));
    expect(high.discomfort.seasickness).toEqual({ text: "high 6 h 00 min", note: "over your limit", verdict: "over" });
    const moderate = only(cellOf(summaryOf(hours(9, rated({ levels: { slamming: "moderate" } })))));
    expect(moderate.discomfort.slamming).toMatchObject({ text: "moderate 9 h 00 min", verdict: "within", note: null });
    expect(moderate.discomfort.roll.text).toBe("low");
  });

  it("can't tell where the forecast is missing, even under an 'any' limit", () => {
    const s = summaryOf([...hours(5, "noForecast"), calm()]);
    const col = only(cellOf(s));
    expect(col.discomfort.seasickness).toMatchObject({ verdict: "cantTell", note: "unknown 5 h 00 min" });
    const any: Limits = { ...DEFAULT_LIMITS, discomfort: { ...DEFAULT_LIMITS.discomfort, seasickness: "any" } };
    expect(only(cellOf(s), any).discomfort.seasickness.verdict).toBe("cantTell");
  });

  it("meets only when every row is within", () => {
    expect(only(cellOf(summaryOf(hours(3, calm())))).meets).toBe(true);
    const base = summaryOf(hours(3, calm()));
    const unknown: DepartureSummary = {
      ...base,
      discomfortHours: { ...base.discomfortHours, seasickness: { ...base.discomfortHours.seasickness, unknown: 1 } },
    };
    expect(only(cellOf(unknown)).meets).toBe(false);
  });

  it("a route whose forecast runs out partway never meets", () => {
    expect(only(cellOf(summaryOf([calm(), calm(), "noForecast"]))).meets).toBe(false);
  });

  it("changing limits re-marks without a new survey", () => {
    const survey = surveyOf([cellOf(summaryOf(hours(6, rated({ levels: { seasickness: "high" } }))))]);
    const loose: Limits = { ...DEFAULT_LIMITS, discomfort: { ...DEFAULT_LIMITS.discomfort, seasickness: "any" } };
    const verdict = (l: Limits) =>
      (compareColumns(survey, l)[0] as Extract<CompareColumn, { kind: "assessed" }>).discomfort.seasickness.verdict;
    expect([verdict(DEFAULT_LIMITS), verdict(loose)]).toEqual(["over", "within"]);
  });

  it("an error cell is an error column in its place", () => {
    const ok = cellOf(summaryOf(hours(2, calm())), { routeId: "a" });
    const bad: SurveyCell = { routeId: "b", routeName: null, departure: ok.departure, error: "no forecast" };
    const cols = compareColumns(surveyOf([bad, ok]), DEFAULT_LIMITS);
    expect(cols.map((c) => [c.kind, c.routeId, c.name])).toEqual([
      ["error", "b", "b"],
      ["assessed", "a", "Route one"],
    ]);
    expect(cols[0]).toMatchObject({ error: "no forecast" });
  });

  it("names an error column from the names the app knows when the server gives none", () => {
    const ok = cellOf(summaryOf(hours(2, calm())), { routeId: "a" });
    const gone: SurveyCell = { routeId: "b", routeName: null, departure: ok.departure, error: "gone" };
    const unknown: SurveyCell = { routeId: "c", routeName: null, departure: ok.departure, error: "gone" };
    const cols = compareColumns(surveyOf([gone, unknown, ok]), DEFAULT_LIMITS, { b: "Known route", a: "Ignored" });
    expect(cols.map((c) => c.name)).toEqual(["Known route", "c", "Route one"]);
  });

  it("says unknown, not a level, for a row with no known hour", () => {
    const col = only(cellOf(summaryOf(hours(4, "noForecast"))));
    expect(col.discomfort.roll).toEqual({ text: "unknown", note: "unknown 4 h 00 min", verdict: "cantTell" });
    expect(col.hazards).toEqual({ text: "unknown", note: "unknown 4 h 00 min", verdict: "cantTell" });
  });

  it("keeps naming the level where some hours are known", () => {
    const col = only(cellOf(summaryOf([...hours(2, "noForecast"), calm()])));
    expect(col.discomfort.roll.text).toBe("low");
    expect(col.hazards.text).toBe("none");
  });

  it("opens a here column from its start and an in-port column at its departure", () => {
    const start: FixedStart = {
      position: { lat: 47.6, lon: -122.4 },
      departure: "2026-06-01T19:10:00.000Z",
      routePointIndex: 1,
      reverse: false,
    };
    const s = summaryOf(hours(2, calm()));
    expect(only(cellOf(s, { start })).open).toEqual({ routeId: "r1", from: start });
    expect(only(cellOf(s)).open).toEqual({ routeId: "r1", departures: [s.departure] });
  });
});

describe("surveyBody", () => {
  it("asks from here, or from one departure", () => {
    expect(surveyBody(["a", "b"], "here")).toEqual({ routeIds: ["a", "b"], from: "here" });
    expect(surveyBody(["a"], { departureIso: "2026-12-08T14:00:00.000Z" })).toEqual({
      routeIds: ["a"],
      from: { departures: ["2026-12-08T14:00:00.000Z"] },
    });
  });
});

describe("compareHeading", () => {
  const cell = cellOf(summaryOf(hours(2, calm())), { departure: "2026-12-08T14:10:00.000Z" });
  it("names the start and the forecast run", () => {
    expect(compareHeading(surveyOf([cell]), "here", TZ)).toBe("From here · 06:10 · forecast run 2026-12-08 00:00 UTC");
    expect(compareHeading(surveyOf([cell]), { departureIso: "2026-12-08T14:00:00.000Z" }, TZ)).toBe(
      "Departing Tue, Dec 8, 06:00 · forecast run 2026-12-08 00:00 UTC",
    );
  });
  it("says the run is unknown when the forecast does not name one", () => {
    expect(compareHeading(surveyOf([cell], null), "here", TZ)).toBe("From here · 06:10 · forecast run unknown");
  });
});

describe("toggleRoute", () => {
  it("ticks at the end, unticks, and ignores a ninth", () => {
    expect(toggleRoute(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleRoute(["a", "b"], "a")).toEqual(["b"]);
    const eight = ["1", "2", "3", "4", "5", "6", "7", "8"];
    expect(toggleRoute(eight, "9")).toEqual(eight);
    expect(toggleRoute(eight, "8")).toHaveLength(7);
  });
  it("starts with the active route, if any", () => {
    expect(initialTicked("")).toEqual([]);
    expect(initialTicked("a")).toEqual(["a"]);
  });
});

describe("MAX_ROUTES", () => {
  it("matches the most routes the plugin surveys", () => {
    expect(MAX_ROUTES).toBe(MAX_SURVEY_ROUTES);
  });
});

describe("hazardLevel and discomfortLevel", () => {
  it("name the worst hazard, and unknown when no hour is known", () => {
    expect(hazardLevel(summaryOf(hours(2, calm())))).toBe("none");
    expect(hazardLevel(summaryOf([rated({ hazards: [hazard("caution")] })]))).toBe("caution");
    expect(hazardLevel(summaryOf([rated({ hazards: [hazard("caution")] }), rated({ hazards: [hazard("warning")] })]))).toBe("warning");
    expect(hazardLevel(summaryOf(hours(3, "noForecast")))).toBe("unknown");
    expect(hazardLevel(summaryOf([...hours(2, "noForecast"), calm()]))).toBe("none");
  });

  it("name the worst discomfort level, and unknown when no hour is known", () => {
    const level = (specs: readonly SegmentSpec[]) => {
      const s = summaryOf(specs);
      return discomfortLevel(s.discomfortHours.seasickness, s.totalHours);
    };
    expect(level(hours(3, calm()))).toBe("low");
    expect(level([calm(), rated({ levels: { seasickness: "moderate" } })])).toBe("moderate");
    expect(level([rated({ levels: { seasickness: "moderate" } }), rated({ levels: { seasickness: "high" } })])).toBe("high");
    expect(level(hours(3, "noForecast"))).toBe("unknown");
  });
});

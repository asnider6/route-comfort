import { describe, expect, it } from "vitest";
import { summarizeDeparture, withTimeDifferences, type DepartureSummary } from "../../src/core/departure";
import { DEFAULT_LIMITS, type Limits } from "../../src/core/limits";
import { MAX_DEPARTURES } from "../../src/plugin/settings";
import { MAX_SURVEY_CELLS, type Survey, type SurveyCell } from "../../src/plugin/survey";
import { marineForecastEndMs } from "../../src/sources/openMeteo";
import { formatTime, localInputToIso } from "../../web/view";
import { MAX_OPENED, MAX_WEEK_DEPARTURES, toggleOpened, weekGrid, weekOpenBody, weekPlan, WEEK_STEP_HOURS } from "../../web/week";
import { hazard } from "../helpers/reports";
import { calm, rated, run, T0, TZ, type SegmentSpec } from "../helpers/web";

const HOUR = 3_600_000;
const KN_MPS = 1852 / 3600;
const iso = (local: string, tz: string = TZ): string => localInputToIso(local, tz) ?? "invalid";
const ms = (local: string, tz: string = TZ): number => Date.parse(iso(local, tz));
/** A route that takes `hours` at 5 kn. */
const passage = (hours: number) => ({ lengthM: hours * 5 * 1852, speedMps: 5 * KN_MPS });

describe("weekPlan", () => {
  it("starts at the next local 3-hour boundary after now", () => {
    const at = (local: string) => weekPlan({ nowMs: ms(local), timeZone: TZ, ...passage(10) }).departures[0];
    expect(at("2026-06-03T14:20")).toBe(iso("2026-06-03T15:00"));
    expect(at("2026-06-03T15:00")).toBe(iso("2026-06-03T18:00"));
  });

  it("stops where departure plus passage passes the forecast's end", () => {
    const nowMs = ms("2026-06-03T14:20");
    const plan = weekPlan({ nowMs, timeZone: TZ, ...passage(20) });
    const last = Date.parse(plan.departures[plan.departures.length - 1] ?? "");
    const end = marineForecastEndMs(nowMs);
    expect(last + 20 * HOUR).toBeLessThanOrEqual(end);
    expect(last + WEEK_STEP_HOURS * HOUR + 20 * HOUR).toBeGreaterThan(end);
  });

  it("keeps local boundaries across a DST change", () => {
    const zone = "Europe/London";
    const plan = weekPlan({ nowMs: Date.parse("2026-10-24T19:30:00Z"), timeZone: zone, ...passage(10) });
    const hoursOf = plan.departures
      .slice(0, 4)
      .map((d) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(new Date(d)));
    expect(hoursOf).toEqual(["21", "00", "03", "06"]);
    expect(new Set(plan.departures).size).toBe(plan.departures.length);
    expect(Date.parse(plan.departures[2] ?? "") - Date.parse(plan.departures[1] ?? "")).toBe(4 * HOUR);
  });

  it("says why when the passage is longer than the forecast", () => {
    const plan = weekPlan({ nowMs: ms("2026-06-03T14:20"), timeZone: TZ, ...passage(220) });
    expect(plan.departures).toEqual([]);
    expect(plan.text).toBe("This passage takes about 220 h 00 min at 5.0 kn, longer than the forecast reaches. The week can't be shown.");
  });

  it("describes the departures found", () => {
    const plan = weekPlan({ nowMs: ms("2026-06-03T14:20"), timeZone: TZ, ...passage(41) });
    const first = plan.departures[0] ?? "";
    const last = plan.departures[plan.departures.length - 1] ?? "";
    expect(plan.text).toBe(
      `About 41 h 00 min at 5.0 kn · ${plan.departures.length} departures, ${formatTime(first, TZ)} to ${formatTime(last, TZ)}`,
    );
  });

  it("runs to the forecast's end when the speed is unknown", () => {
    const plan = weekPlan({ nowMs: ms("2026-06-03T14:20"), timeZone: TZ, lengthM: 1000, speedMps: null });
    expect(plan.text).toMatch(/^Passage time unknown: departures run to the end of the forecast · \d+ departures, /);
    expect(Date.parse(plan.departures[plan.departures.length - 1] ?? "")).toBeLessThanOrEqual(marineForecastEndMs(ms("2026-06-03T14:20")));
  });

  it("caps at 64 departures", () => {
    const nowMs = Date.parse("2026-06-03T00:01:00Z");
    const plan = weekPlan({ nowMs, timeZone: "UTC", lengthM: null, speedMps: null });
    expect(plan.departures.length).toBe(63);
    expect(plan.departures.length).toBeLessThanOrEqual(MAX_WEEK_DEPARTURES);
  });

  it("keeps its caps equal to the plugin's", () => {
    expect(MAX_WEEK_DEPARTURES).toBe(MAX_SURVEY_CELLS);
    expect(MAX_OPENED).toBe(MAX_DEPARTURES);
  });
});

const summaryOf = (specs: readonly SegmentSpec[], startMs: number = T0): DepartureSummary =>
  withTimeDifferences([summarizeDeparture(startMs, run(startMs, specs))])[0] as DepartureSummary;

const hours = (n: number, spec: SegmentSpec): readonly SegmentSpec[] => Array.from({ length: n }, () => spec);

const cellAt = (summary: DepartureSummary): SurveyCell => ({
  routeId: "r1",
  routeName: "Route one",
  departure: summary.departure,
  start: null,
  summary,
});

const surveyOf = (cells: readonly SurveyCell[]): Survey => ({
  forecast: { provider: "p", models: [], runs: [], runTime: null, fetchedAt: "2026-12-08T01:00:00.000Z" },
  advisory: "",
  warnings: [],
  cells,
});

const any: Limits = {
  hazards: "cautions",
  discomfort: { seasickness: "any", slamming: "any", roll: "any", heel: "any", confusedSea: "any" },
};

describe("weekGrid", () => {
  it("marks a row over the limit with its level and a row past the forecast with ?", () => {
    const rough = summaryOf([...hours(4, rated({ levels: { seasickness: "high" }, hazards: [hazard("caution")] }))]);
    const gap = summaryOf([...hours(5, "noForecast"), calm()], T0 + 3 * HOUR);
    const grid = weekGrid(surveyOf([cellAt(rough), cellAt(gap)]), DEFAULT_LIMITS, TZ);
    const [hazards, seasick, , , ,] = grid.rows;
    expect(grid.rows.map((r) => r.label)).toEqual(["Hazards", "Seasickness", "Slamming", "Rolling", "Heel", "Confused sea"]);
    expect(hazards?.cells[0]).toMatchObject({ glyph: "▲", verdict: "over", level: "caution" });
    expect(seasick?.cells[0]).toMatchObject({ glyph: "▓", verdict: "over", level: "high", label: "high 4 h 00 min, over your limit" });
    expect(seasick?.cells[1]).toMatchObject({ glyph: "?", verdict: "cantTell" });
    expect(grid.columns.map((c) => c.meetsGlyph)).toEqual(["·", "?"]);
  });

  it("never ticks a departure whose forecast runs out, even with every limit at any", () => {
    const gap = summaryOf([...hours(5, "noForecast"), calm()]);
    const ok = summaryOf(hours(6, calm()), T0 + 3 * HOUR);
    const grid = weekGrid(surveyOf([cellAt(gap), cellAt(ok)]), any, TZ);
    expect(grid.columns.map((c) => c.meetsGlyph)).toEqual(["?", "✓"]);
  });

  it("reads a column with an incomplete forecast and no row over as ? rather than ·", () => {
    const ok = summaryOf(hours(6, calm()));
    const grid = weekGrid(surveyOf([cellAt({ ...ok, complete: false })]), any, TZ);
    expect(grid.columns.map((c) => c.meetsGlyph)).toEqual(["?"]);
  });

  it("re-marks on new limits from the same survey", () => {
    const survey = surveyOf([cellAt(summaryOf(hours(6, rated({ levels: { slamming: "moderate" } }))))]);
    const strict: Limits = { ...DEFAULT_LIMITS, discomfort: { ...DEFAULT_LIMITS.discomfort, slamming: "low" } };
    const a = weekGrid(survey, strict, TZ);
    const b = weekGrid(survey, DEFAULT_LIMITS, TZ);
    expect(a.rows[2]?.cells[0]?.verdict).toBe("over");
    expect(b.rows[2]?.cells[0]?.verdict).toBe("within");
    expect(a.rows[2]?.cells[0]?.glyph).toBe("▒");
    expect(a.columns[0]?.meetsGlyph).toBe("·");
    expect(b.columns[0]?.meetsGlyph).toBe("✓");
  });

  it("groups columns into local days", () => {
    const starts = ["2026-06-02T18:00", "2026-06-02T21:00", "2026-06-03T00:00", "2026-06-03T03:00"].map((l) => ms(l));
    const cells = starts.map((s) => cellAt(summaryOf(hours(2, calm()), s)));
    const grid = weekGrid(surveyOf(cells), DEFAULT_LIMITS, TZ);
    expect(grid.days).toEqual([
      { label: "Tue 2", span: 2 },
      { label: "Wed 3", span: 2 },
    ]);
    expect(grid.columns.map((c) => c.hour)).toEqual(["18", "21", "00", "03"]);
  });

  it("drops cells with an error", () => {
    const err: SurveyCell = { routeId: "r1", routeName: null, departure: new Date(T0).toISOString(), error: "no route" };
    const grid = weekGrid(surveyOf([err, cellAt(summaryOf(hours(2, calm()), T0 + HOUR))]), DEFAULT_LIMITS, TZ);
    expect(grid.columns).toHaveLength(1);
  });
});

describe("toggleOpened", () => {
  const at = (h: number) => new Date(T0 + h * HOUR).toISOString();
  it("adds in time order and removes on a second call", () => {
    const added = toggleOpened(toggleOpened([], at(6)), at(3));
    expect(added).toEqual([at(3), at(6)]);
    expect(toggleOpened(added, at(3))).toEqual([at(6)]);
  });

  it("ignores a 13th", () => {
    const full = Array.from({ length: MAX_OPENED }, (_, i) => at(i));
    expect(toggleOpened(full, at(50))).toEqual(full);
  });

  it("opens the chosen departures of one route", () => {
    expect(weekOpenBody("r1", [at(3)])).toEqual({ routeId: "r1", departures: [at(3)] });
  });
});

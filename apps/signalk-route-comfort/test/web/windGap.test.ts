import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assessRoute, type AssessConfig } from "../../src/core/assess";
import { parsePolar } from "../../src/core/polar";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { isForecastGap } from "../../src/core/report";
import { segmentMaxLengthM } from "../../src/core/segment";
import { resolveThresholds } from "../../src/core/thresholds";
import type { ConditionsLookup, PointConditions } from "../../src/core/types";
import { degToRad, knToMps } from "../../src/core/units";
import { createFreeboardWriter } from "../../src/plugin/freeboard";
import { departureCards, segmentRows } from "../../web/view";
import { assessment } from "../helpers/assessment";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { loadFixtureRoute } from "../helpers/routes";
import { TZ } from "../helpers/web";

const T0 = Date.UTC(2026, 11, 3, 16);
const config: AssessConfig = {
  segmentMaxLengthM: segmentMaxLengthM(5, 5, 60),
  sailing: {
    polar: parsePolar(readFileSync(join(__dirname, "../fixtures/polars/test.csv"), "utf8")),
    fallbackSpeedMps: knToMps(5),
    minSailSpeedMps: knToMps(3),
  },
  thresholds: resolveThresholds("moderate"),
  boat: PS37_PROFILE,
  sailPlan: defaultSailPlanConfig(),
};
const westerly: PointConditions = {
  twsMps: knToMps(15),
  twdRad: degToRad(270),
  gustMps: knToMps(20),
  combinedHsM: 1.5,
  waves: [{ kind: "windSea", heightM: 1.5, periodS: 6, fromRad: degToRad(270) }],
};
const wavesOnly: ConditionsLookup = () => ({ ...westerly, twsMps: null, twdRad: null, gustMps: null });

/** A segment with a wave forecast but no wind is never read as clear, anywhere in the chain. */
describe("a forecast with waves but no wind, through the whole chain", () => {
  const routed = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, wavesOnly);
  const a = assessment({ departures: routed.departures });
  const d = routed.departures[0];

  it("is a no-forecast segment in the core, so the gap rule and unknown hours count it", () => {
    expect(d?.segments.every((s) => s.mode === "noForecast" && isForecastGap(s))).toBe(true);
    expect(d?.summary.unknownHours).toBeCloseTo(d?.summary.totalHours ?? NaN, 6);
  });

  it("shows the row unknown, and the card with a gaps badge and no all-clear label", () => {
    const stored = a.departures[0];
    const row = stored === undefined ? undefined : segmentRows(stored, {}, TZ, a.boat)[0];
    expect(row).toMatchObject({ safetyLabel: "Unknown", safetyClass: "safety-unknown" });
    const card = departureCards(a, TZ)[0];
    expect(card?.safetyBadge.label).toBe("No forecast to assess");
    expect(card?.gapsBadge).not.toBeNull();
    expect(card?.headline).toBe("No forecast to assess for the whole passage.");
    expect(card?.headline).not.toContain("No hazards found throughout");
  });

  it("is drawn as a forecast gap note in Freeboard", async () => {
    const written: { name: unknown }[] = [];
    const w = createFreeboardWriter(
      { set: (_t, _id, v) => Promise.resolve(void written.push({ name: v.name })), delete: () => Promise.resolve() },
      { load: () => Promise.resolve({}), save: () => Promise.resolve() },
    );
    await w.write(a, new Date(T0).toISOString());
    expect(written.map((n) => n.name)).toContain("Forecast unknown");
  });
});

import { describe, expect, it } from "vitest";
import { forecastCoverage } from "../../src/core/report";
import { createFreeboardWriter } from "../../src/plugin/freeboard";
import { discomfortLanes } from "../../web/chart";
import { departureCards, segmentRows } from "../../web/view";
import { combinedOnly, hazard, windOnly } from "../helpers/reports";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { assessmentOf, calm, H, T0, TZ } from "../helpers/web";
import type { Assessment } from "../../src/plugin/store";

/**
 * A segment with wind but no wave data could not run the sea checks, so it must read as a partial
 * gap everywhere, by the one shared rule, never as "None" or as a complete forecast.
 */
const windOnlyRun = () => assessmentOf([{ startMs: T0, specs: [calm(), windOnly(), windOnly(), calm()] }]);

async function notesOf(a: Assessment): Promise<{ name: unknown; description: unknown }[]> {
  const notes: { name: unknown; description: unknown }[] = [];
  const w = createFreeboardWriter(
    {
      set: (type, _id, v) => {
        if (type === "notes") notes.push({ name: v.name, description: v.description });
        return Promise.resolve();
      },
      delete: () => Promise.resolve(),
    },
    { load: () => Promise.resolve({}), save: () => Promise.resolve() },
  );
  await w.write(a, new Date(T0).toISOString());
  return notes;
}

describe("the shared gap rule", () => {
  it("calls wind with no wave data a partial gap, a combined-only sea another, and a full breakdown complete", () => {
    const [d] = assessmentOf([{ startMs: T0, specs: [calm(), windOnly(), combinedOnly(0.5), "noForecast"] }]).departures;
    expect(d?.segments.map((s) => forecastCoverage(s))).toEqual(["complete", "noSeaState", "noWaveDirections", "missing"]);
    expect(d?.summary.gapHours).toEqual({ missing: 1, noSeaState: 1, noWaveDirections: 1 });
    expect(d?.summary.unknownHours).toBe(3);
  });
});

describe("a wind-only stretch", () => {
  it("reads in the row as sea state unknown, never None", () => {
    const d = windOnlyRun().departures[0];
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[1];
    expect(row).toMatchObject({ safetyLabel: "Sea state unknown (wind checks only)", safetyClass: "safety-unknown" });
  });

  it("keeps showing a hazard found by the wind checks", () => {
    const windy = { ...windOnly(), hazards: [hazard("caution")] };
    const d = assessmentOf([{ startMs: T0, specs: [windy] }]).departures[0];
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[0];
    expect(row).toMatchObject({ safetyLabel: "Safety caution: strong wind", safetyClass: "safety-caution" });
    expect(d?.status.safetyLabel).toBe("Safety caution");
  });

  it("is hatched on the hazard lane", () => {
    const { gaps } = discomfortLanes(windOnlyRun().departures[0]?.segments ?? [], 400);
    expect(gaps).toEqual([{ x: 100, width: 200 }]);
  });

  it("counts as unknown hours, and the card never says Whole passage beside a gaps badge", () => {
    const a = windOnlyRun();
    expect(a.departures[0]?.summary.unknownHours).toBe(2);
    expect(a.departures[0]?.summary.complete).toBe(false);
    const card = departureCards(a, TZ)[0];
    expect(card?.gapsBadge).toEqual({ label: "Forecast gaps: 2 h" });
    expect(card?.forecastLabel).toBe("2 of 4 segments with the sea state unknown");
    // The wind is known, so the passage time is real and can be compared; only a stretch with no forecast cannot.
    expect(card?.comparison).toEqual({ label: "Quickest", value: "of these departures" });
    expect(card?.headline).toBe(
      "No hazards where the forecast is complete. Sea state unknown for 2 h (wind checks only). No moderate or worse discomfort where the forecast is complete.",
    );
  });

  it("gets a gap note in Freeboard, named for what is unknown, with its hours and segments", async () => {
    const notes = await notesOf(windOnlyRun());
    expect(notes).toEqual([
      {
        name: "Sea state unknown",
        description:
          "Shilshole to Neah Bay, departure 2026-06-01 19:00 UTC. Sea state unknown for 2 h, segments 2–3: only the wind checks ran.",
      },
    ]);
  });

  it("as the whole passage, has a status that does not claim no forecast, nor a vacuous all-clear", () => {
    const d = assessmentOf([{ startMs: T0, specs: [windOnly(), windOnly()] }]).departures[0];
    expect(d?.status.safetyLabel).toBe("No complete forecast");
    expect(d?.summary.headline).toBe("No hazards found by the checks that could run. Sea state unknown for 2 h (wind checks only).");
  });
});

describe("a combined-only sea", () => {
  it("reads in the row as wave directions unknown, never None", () => {
    const d = assessmentOf([{ startMs: T0, specs: [combinedOnly(0.5)] }]).departures[0];
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[0];
    expect(row).toMatchObject({ safetyLabel: "Wave directions unknown (wind and height checks only)", safetyClass: "safety-unknown" });
  });
});

describe("a wholly missing forecast", () => {
  it("headlines only that there is nothing to assess, with no sentence about hazards", () => {
    const d = assessmentOf([{ startMs: T0, specs: ["noForecast", "noForecast"] }]).departures[0];
    expect(d?.summary.headline).toBe("No forecast to assess for the whole passage.");
    expect(d?.summary.headline).not.toMatch(/hazard/i);
  });

  it("keeps the badge label for no forecast at all", () => {
    const card = departureCards(assessmentOf([{ startMs: T0 + H, specs: ["noForecast"] }]), TZ)[0];
    expect(card?.safetyBadge.label).toBe("No forecast to assess");
    expect(card?.forecastLabel).toBe("1 of 1 segments without a forecast");
  });
});

/**
 * The run of 2026-12-03 (Neah Bay to Newport via 100 nm offshore), replayed from recorded
 * forecast values. Departure index 3 is the recorded run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assessRoute, routeSummaries, type AssessConfig } from "../../src/core/assess";
import type { BoatProfile } from "../../src/core/boat";
import { LEVEL_RANK } from "../../src/core/discomfort";
import { DISCOMFORT_KINDS } from "../../src/core/discomfortSet";
import { parsePolar } from "../../src/core/polar";
import { heelRad } from "../../src/core/heel";
import { defaultSailPlanConfig, isHeelSailing } from "../../src/core/sailPlan";
import { recordFor, segmentHazards } from "../../src/core/report";
import { segmentMaxLengthM } from "../../src/core/segment";
import { resolveThresholds } from "../../src/core/thresholds";
import { knToMps } from "@route-comfort/kernel";
import { apparentWind } from "../../src/core/wind";
import { createFreeboardWriter } from "../../src/plugin/freeboard";
import { assessment } from "../helpers/assessment";
import { PS37_CAT_B, PS37_PROFILE } from "../helpers/boatProfiles";
import { loadRunFixture } from "../helpers/runFixture";

const RECORDED_RUN = 3;
const fixture = loadRunFixture();

const configFor = (boat: BoatProfile): AssessConfig => ({
  segmentMaxLengthM: segmentMaxLengthM(5, 5, 60),
  sailing: {
    polar: parsePolar(readFileSync(join(__dirname, "../fixtures/polars/test.csv"), "utf8")),
    fallbackSpeedMps: knToMps(5),
    minSailSpeedMps: knToMps(3),
  },
  thresholds: resolveThresholds("moderate"),
  boat,
  sailPlan: defaultSailPlanConfig(),
});

/** Each departure carries its own recorded forecast, so assess them one at a time. */
const assessDepartures = (boat: BoatProfile) =>
  fixture.departuresMs.map((ms, i) => assessRoute([...fixture.routePoints], [ms], configFor(boat), fixture.lookupFor(i)).departures[0]);

/** Only the recorded departure, so a test of the run does not assess the other three too. */
const runFor = (boat: BoatProfile) =>
  assessRoute(
    [...fixture.routePoints],
    [fixture.departuresMs[RECORDED_RUN] ?? Number.NaN],
    configFor(boat),
    fixture.lookupFor(RECORDED_RUN),
  ).departures[0];
const chosen = (s: NonNullable<ReturnType<typeof runFor>>["segments"][number]) => s.options[s.recommended];

describe("Neah Bay to Newport, the recorded run (departure 3)", () => {
  const run = runFor(PS37_PROFILE);
  const segments = run?.segments ?? [];

  it("stores each rule's source once, not on every rating, and no copy of what the option already holds", () => {
    const stored = JSON.stringify(run?.segments ?? []);
    expect(stored).not.toContain("ISO 2631");
    expect(stored).not.toContain("Heel model calibrated");
    const a = assessment({ departures: run === undefined ? [] : [run] });
    expect(a.sources.discomfort.seasickness).toContain("ISO 2631");
    expect(JSON.stringify(a).split("ISO 2631").length - 1).toBe(1);
    const conditions = segments[30]?.options[0]?.conditions ?? {};
    expect(Object.keys(conditions)).not.toEqual(expect.arrayContaining(["headingRad"]));
    expect(conditions).not.toHaveProperty("boatSpeedMps");
  });

  it("reconstructs the 74 segments of the run", () => {
    expect(segments).toHaveLength(74);
  });

  it("segments 1-21: no breaking seas or broaching, and seasickness never high", () => {
    for (const s of segments.slice(0, 21)) {
      const o = chosen(s);
      expect(o, `segment ${s.index + 1}`).toBeDefined();
      const kinds = (o?.hazards ?? []).map((h) => h.kind);
      expect(kinds, `segment ${s.index + 1}`).not.toContain("breakingSeas");
      expect(kinds, `segment ${s.index + 1}`).not.toContain("broaching");
      expect(["low", "moderate", "none"], `segment ${s.index + 1}`).toContain(o?.discomfort.seasickness.level);
    }
  });

  it("segments 1-21 meet the primary swell from ahead or the bow, which is what no broaching rests on", () => {
    for (const s of segments.slice(0, 21)) {
      const swell = chosen(s)?.conditions.waves?.find((w) => w.kind === "primarySwell");
      expect(swell, `segment ${s.index + 1}`).toBeDefined();
      expect(["head", "bow"], `segment ${s.index + 1}`).toContain(swell?.angleClass);
    }
  });

  it("segment 22 carries at least the first reef and its heel reason names the step", () => {
    const o = segments[21] === undefined ? undefined : chosen(segments[21]);
    expect(run?.sailPlan.carried[21]).toBeGreaterThanOrEqual(1);
    expect(o?.discomfort.heel.reason).toContain("reef");
    expect(o?.onBoard).not.toContain("reef likely");
  });

  it("segments 1-21 are not at full sail wherever the gust would heel full sail past tolerance and margin", () => {
    const t = resolveThresholds("moderate");
    const { calibration } = defaultSailPlanConfig();
    const limit = t.heelToleranceRad + t.gustMarginRad;
    const overLimit = segments.slice(0, 21).filter((s) =>
      s.options.some((o) => {
        const wind = o.conditions.wind;
        if (s.mode === "motoring" || wind === null || !isHeelSailing(wind.pointOfSail)) return false;
        if (wind.gustMps === null || wind.gustMps <= wind.twsMps) return false;
        const gustAwsMps = apparentWind(wind.gustMps, wind.twaRad, o.option.boatSpeedMps).awsMps;
        return heelRad(calibration, 1, gustAwsMps) > limit;
      }),
    );
    expect(overLimit.length).toBeGreaterThan(0);
    for (const s of overLimit) {
      expect(run?.sailPlan.carried[s.index], `segment ${s.index + 1}`).toBeGreaterThan(0);
    }
  });

  it("every sail plan reason and flag carries numbers, and no text is broken", () => {
    const broken = /NaN|undefined/;
    for (const d of assessDepartures(PS37_PROFILE)) {
      const plan = d?.sailPlan;
      for (const st of plan?.starts ?? []) expect(st.text).not.toMatch(broken);
      for (const c of plan?.changes ?? []) {
        expect(c.reason, `change at segment ${c.segmentIndex + 1}`).toMatch(/\d/);
        expect(c.reason).not.toMatch(broken);
        for (const f of c.flags) {
          if (f.kind !== "night") expect(f.text, `${f.kind} flag at segment ${c.segmentIndex + 1}`).toMatch(/\d/);
          expect(f.text).not.toMatch(broken);
        }
      }
      for (const h of plan?.holds ?? []) {
        expect(h.reason, `hold at segment ${h.segmentIndex + 1}`).toMatch(/\d/);
        expect(h.reason).not.toMatch(broken);
      }
      for (const s of d?.segments ?? []) {
        for (const o of s.options) {
          expect(o.sail.reason).not.toMatch(broken);
          if (o.sail.basis === "heel" || o.sail.basis === "downwind") {
            expect(o.sail.reason, `sail on segment ${s.index + 1}`).toMatch(/\d/);
          }
        }
      }
    }
  });

  it("the recorded run's Freeboard notes carry numbers, and none is broken", async () => {
    expect(run).toBeDefined();
    if (run === undefined) return;
    const notes: Record<string, unknown>[] = [];
    const writer = createFreeboardWriter(
      {
        set: (_type, _id, value) => Promise.resolve(void notes.push(value)),
        delete: () => Promise.resolve(),
      },
      { load: () => Promise.resolve({}), save: () => Promise.resolve() },
    );
    await writer.write(assessment({ routeName: "Neah Bay to Newport", departures: [run] }), run.summary.departure);
    const descriptions = notes.map((n) => String(n.description));
    expect(descriptions.length).toBeGreaterThan(0);
    expect(run.sailPlan.changes.length).toBeGreaterThan(0);
    for (const text of descriptions) {
      expect(text).toMatch(/\d/);
      expect(text).not.toMatch(/NaN|undefined/);
    }
  });

  it("no sail change falls inside an unknown stretch", () => {
    const plan = run?.sailPlan;
    expect(plan).toBeDefined();
    const inside = (i: number): boolean => (plan?.unknown ?? []).some((u) => i >= u.firstSegment && i <= u.lastSegment);
    for (const c of plan?.changes ?? []) {
      expect(inside(c.segmentIndex), `change at segment ${c.segmentIndex + 1}`).toBe(false);
      if (c.suggestedSegmentIndex !== null) expect(inside(c.suggestedSegmentIndex)).toBe(false);
    }
  });

  it("the downwind run (segments 42-74) shows roll, not silence", () => {
    const rolls = segments.slice(41).map((s) => chosen(s)?.discomfort.roll.level ?? "none");
    expect(rolls.some((l) => LEVEL_RANK[l] >= LEVEL_RANK.moderate)).toBe(true);
  });

  it("no headline, status label or chip text is broken", () => {
    const broken = /NaN|undefined|Infinity/;
    for (const d of assessDepartures(PS37_PROFILE)) {
      const texts = [
        d?.summary.headline,
        d?.status.safetyLabel,
        d?.status.safetyReason,
        d?.status.gapsLabel,
        ...(d?.status.chips ?? []).flatMap((c) => [c.text, c.reason]),
      ];
      for (const text of texts) expect(text ?? "").not.toMatch(broken);
      expect(d?.summary.headline.length).toBeGreaterThan(0);
    }
  });

  it("every hazard and discomfort reason carries numbers, and no description is broken", () => {
    for (const d of assessDepartures(PS37_PROFILE)) {
      for (const s of d?.segments ?? []) {
        for (const o of s.options) {
          for (const h of o.hazards) expect(h.reason, `${h.kind} on segment ${s.index + 1}`).toMatch(/\d/);
          for (const k of DISCOMFORT_KINDS) {
            const r = o.discomfort[k];
            if (r.level !== "none") expect(r.reason, `${k} on segment ${s.index + 1}`).toMatch(/\d/);
          }
          expect(o.onBoard).not.toMatch(/NaN|undefined/);
          // The description says rolling only where roll discomfort is moderate or worse.
          if (/\brolling\b/.test(o.onBoard)) {
            expect(LEVEL_RANK[o.discomfort.roll.level], `segment ${s.index + 1}: ${o.onBoard}`).toBeGreaterThanOrEqual(LEVEL_RANK.moderate);
          }
        }
      }
    }
  });

  it("every departure carries a status; category A shows heel and has no hazard", () => {
    const departures = assessDepartures(PS37_PROFILE);
    for (const d of departures) expect(d?.status.safetyLabel.length).toBeGreaterThan(0);
    const status = departures[RECORDED_RUN]?.status;
    expect(status?.chips.map((c) => c.kind)).toContain("heel");
    // Category A (the test boat): the recorded run has no hazard on either tack of any segment, and says so.
    // The hazard case is asserted unconditionally on the category B copy below.
    expect(departures[RECORDED_RUN]?.summary.hazards).toEqual([]);
    expect(status?.safety).toBe("none");
    expect(status?.safetyLabel).toBe("No hazards found");
  });

  it("reads no heavy rolling: the steep beam chop met near the roll period is under a metre, too small to knock the boat down", () => {
    const flagged = segments.filter((s) => segmentHazards(s).some((h) => h.kind === "heavyRolling"));
    expect(flagged).toEqual([]);
    const third = segments[2] as (typeof segments)[number];
    const option = third.options[0];
    const chop = option === undefined ? undefined : recordFor(third, option, PS37_PROFILE).waves?.find((w) => w.kind === "windSea");
    expect(chop?.encounterPeriodS).toBeGreaterThan(2.4);
    expect(chop?.heightM).toBeLessThan(1);
  });

  it("has no ranking", () => {
    const whole = assessRoute(
      [...fixture.routePoints],
      [...fixture.departuresMs],
      configFor(PS37_PROFILE),
      fixture.lookupFor(RECORDED_RUN),
    );
    expect(Object.keys(whole)).toEqual(["departures"]);
    expect(whole.departures).toHaveLength(4);
  });
});

describe("design category envelope", () => {
  const downwind = (boat: BoatProfile) => (runFor(boat)?.segments ?? []).slice(41);
  const envelope = (boat: BoatProfile) =>
    downwind(boat).filter((s) => (chosen(s)?.hazards ?? []).some((h) => h.kind === "outsideDesignEnvelope" && h.severity === "warning"));

  it("category B warns outside the envelope somewhere in the downwind run", () => {
    expect(envelope(PS37_CAT_B).length).toBeGreaterThan(0);
  });

  it("category B reads as a hazard in the departure status, never as no hazards found", () => {
    const d = assessDepartures(PS37_CAT_B)[RECORDED_RUN];
    expect(d?.summary.hazards.some((h) => h.kind === "outsideDesignEnvelope")).toBe(true);
    expect(d?.status.safety).toBe("warning");
    expect(d?.status.safetyLabel).not.toBe("No hazards found");
  });

  it("category A does not", () => {
    expect(envelope(PS37_PROFILE)).toHaveLength(0);
  });
});

describe("Neah Bay to Newport, a survey", () => {
  it("60 departures, summaries only, stay fast and small", () => {
    const first = fixture.departuresMs[RECORDED_RUN] ?? Number.NaN;
    const departures = Array.from({ length: 60 }, (_, i) => first + i * 3 * 3600_000);
    const started = performance.now();
    const summaries = routeSummaries([...fixture.routePoints], departures, configFor(PS37_PROFILE), fixture.lookupFor(RECORDED_RUN));
    const elapsedMs = performance.now() - started;
    const bytes = JSON.stringify(summaries).length;
    expect(summaries.length).toBe(60);
    expect(elapsedMs).toBeLessThan(2000);
    expect(bytes).toBeLessThan(200_000);
  });
});

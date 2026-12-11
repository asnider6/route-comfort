import { describe, expect, it } from "vitest";
import { type Hazard } from "@route-comfort/sea-state";
import { createFreeboardWriter } from "../../src/plugin/freeboard";
import { discomfortLanes } from "../../web/chart";
import { departureCards, segmentRows } from "../../web/view";
import { hazard } from "../helpers/reports";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { assessmentOf, calm, rated, T0, TZ } from "../helpers/web";

/**
 * on a tacking segment the boat sails both tacks, so a hazard on only one of them must reach every
 * departure readout even when the other tack is recommended.
 */
const rolling: Hazard = {
  ...hazard("warning", "heavyRolling"),
  reason: "Primary swell on the port beam: encounter period 4.1 s is within 15% of the roll period 4.2 s",
};
const quietStbd = rated({ tack: "starboard" });
const rollingPort = rated({ tack: "port", hazards: [rolling] });

/** Segment 2 tacks: starboard (no hazard) is recommended, port has a warning. */
const tackingRun = () => assessmentOf([{ startMs: T0, specs: [calm(), [quietStbd, rollingPort], calm()] }]);

async function drawn(a: ReturnType<typeof assessmentOf>) {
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

describe("a hazard on the other tack of a tacking segment", () => {
  it("reaches the departure summary, badge and headline", () => {
    const d = tackingRun().departures[0];
    expect(d?.summary.hazards).toHaveLength(1);
    expect(d?.summary.hazards[0]).toMatchObject({
      kind: "heavyRolling",
      severity: "warning",
      tack: "port",
      otherTackOnly: true,
      segmentIndex: 1,
    });
    expect(d?.status.safetyLabel).toBe("Safety warning");
    expect(d?.summary.headline).toContain("Safety hazards on 1 segment: heavy rolling");
    expect(d?.summary.headline).not.toContain("No hazards");
  });

  it("marks the card", () => {
    const card = departureCards(tackingRun(), TZ)[0];
    expect(card?.hasHazard).toBe(true);
    expect(card?.safetyBadge.reason).toContain("heavy rolling");
  });

  it("flags the segment in Freeboard, with the reason and the tack", async () => {
    const notes = await drawn(tackingRun());
    const flagged = notes.find((n) => String(n.name).startsWith("Safety"));
    expect(flagged?.name).toBe("Safety warning: heavy rolling");
    expect(flagged?.description).toContain(`on the other tack, warning: ${rolling.reason}`);
  });

  it("puts a tick on the hazard lane", () => {
    const { hazards } = discomfortLanes(tackingRun().departures[0]?.segments ?? [], 300);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({ x: 100, severity: "warning" });
    expect(hazards[0]?.title).toContain("on the other tack");
    expect(hazards[0]?.title).toContain(rolling.reason);
  });

  it("keeps the row on the recommended tack, plus a line for the other tack with its reason", () => {
    const d = tackingRun().departures[0];
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[1];
    expect(row?.hazards).toEqual([]);
    expect(row?.safetyLabel).toBe("None on this tack");
    expect(row?.safetyClass).toBe("safety-none safety-other-warning");
    expect(row?.otherTackSeverity).toBe("warning");
    expect(row?.otherTack).toEqual([`On the other tack: warning: heavy rolling: ${rolling.reason}`]);
  });

  it("shows the other line from the port side when port is chosen by hand", () => {
    const d = tackingRun().departures[0];
    const row = d === undefined ? undefined : segmentRows(d, { 1: 1 }, TZ, PS37_PROFILE)[1];
    expect(row?.safetyLabel).toBe("Safety warning: heavy rolling");
    expect(row?.otherTack).toEqual([]);
  });

  it("takes the worse severity when both tacks have the same kind", () => {
    const mild: Hazard = { ...rolling, severity: "caution", reason: "starboard reason 4.6 s" };
    const a = assessmentOf([{ startMs: T0, specs: [[rated({ tack: "starboard", hazards: [mild] }), rollingPort]] }]);
    const d = a.departures[0];
    expect(d?.summary.hazards).toEqual([expect.objectContaining({ severity: "warning", reason: rolling.reason, tack: "port" })]);
    expect(d?.status.safetyLabel).toBe("Safety warning");
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[0];
    expect(row?.safetyLabel).toBe("Safety caution: heavy rolling");
    expect(row?.otherTack).toEqual([`On the other tack: warning: heavy rolling: ${rolling.reason}`]);
  });

  it("leaves a single-option segment as it was", () => {
    const a = assessmentOf([{ startMs: T0, specs: [rated({ tack: "direct", hazards: [rolling] }), calm()] }]);
    const d = a.departures[0];
    expect(d?.summary.hazards).toEqual([
      { ...rolling, tack: "direct", otherTackOnly: false, segmentIndex: 0, startTime: new Date(T0).toISOString() },
    ]);
    const row = d === undefined ? undefined : segmentRows(d, {}, TZ, PS37_PROFILE)[0];
    expect(row?.otherTack).toEqual([]);
    expect(row?.safetyLabel).toBe("Safety warning: heavy rolling");
  });
});

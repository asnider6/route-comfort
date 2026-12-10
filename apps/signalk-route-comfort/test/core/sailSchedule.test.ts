import { describe, expect, it } from "vitest";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { sailSchedule, type SailFlag, type ScheduleSegment } from "../../src/core/sailSchedule";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 7, 12, 0);

type Spec = number | "motor" | "gap";

interface Opts {
  readonly night?: (i: number) => boolean;
  readonly flags?: (i: number) => readonly SailFlag[];
  readonly windHazard?: (i: number) => string | null;
}

const segs = (spec: readonly Spec[], o: Opts = {}): readonly ScheduleSegment[] =>
  spec.map((s, i) => ({
    index: i,
    startMs: T0 + i * HOUR,
    endMs: T0 + (i + 1) * HOUR,
    night: o.night?.(i) ?? false,
    sailing: s !== "motor",
    windKnown: s !== "motor" && s !== "gap",
    required: typeof s === "number" ? s : null,
    requiredReason: `needs step ${typeof s === "number" ? s : "none"} at segment ${i}`,
    flags: o.flags?.(i) ?? [],
    windHazard: o.windHazard?.(i) ?? null,
    windPhrase: s === "motor" || s === "gap" ? null : `${10 + s * 4} kn apparent`,
  }));

const plan = defaultSailPlanConfig();
const NIGHT: SailFlag = { kind: "night", text: "at night" };
const SEA: SailFlag = { kind: "bigSea", text: "in a 3.4 m sea (rolling moderate)" };

describe("sailSchedule", () => {
  it("gives a reef's reason without repeating the step, and no clock time anywhere", () => {
    const s = sailSchedule(segs([0, "motor", 0, 1, 0, 0, 0, 0], { night: (i) => i === 3 }), plan);
    const reef = s.changes.find((c) => c.kind === "reef");
    expect(reef?.reason).toBe("needs step 1 at segment 3");
    expect(reef?.suggestedSegmentIndex).toBe(2);
    const shake = s.changes.find((c) => c.kind === "shakeOut");
    expect(shake?.reason).toBe("needs step 0 at segment 4, holding for 2 h");
    const texts = [...s.starts.map((t) => t.text), ...s.changes.map((c) => c.reason), ...s.holds.map((h) => h.reason)];
    for (const t of texts) expect(t).not.toMatch(/UTC|\d{2}:\d{2}/);
  });

  it("never delays a reef", () => {
    const s = sailSchedule(segs([0, 0, 1, 1, 0, 0, 0]), plan);
    expect(s.changes.filter((c) => c.kind === "reef").map((c) => c.segmentIndex)).toEqual([2]);
    expect(s.changes[0]).toMatchObject({ fromStep: 0, toStep: 1 });
  });

  it("holds a reef through a short lull (hysteresis)", () => {
    const s = sailSchedule(segs([1, 0, 1, 1]), plan);
    expect(s.changes).toEqual([]);
    expect(s.carried).toEqual([1, 1, 1, 1]);
  });

  it("shakes out once the lighter step holds", () => {
    const s = sailSchedule(segs([1, 0, 0, 0, 0]), plan);
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]).toMatchObject({ kind: "shakeOut", segmentIndex: 1, fromStep: 1, toStep: 0 });
    expect(s.carried).toEqual([1, 0, 0, 0, 0]);
  });

  describe("strong wind hazard", () => {
    const gale = (at: number) => (i: number) => (i === at ? "wind 37 kn gusting 45 kn" : null);

    it("keeps the reef on a segment with a strong wind hazard, and says why", () => {
      const s = sailSchedule(segs([1, 0, 0, 0, 0], { windHazard: gale(1) }), plan);
      expect(s.changes.map((c) => c.segmentIndex)).toEqual([2]);
      expect(s.carried[1]).toBe(1);
      expect(s.holds[0]?.reason).toBe("kept: strong wind hazard: wind 37 kn gusting 45 kn");
    });

    it("keeps the reef when the hazard is inside the hold window", () => {
      const s = sailSchedule(segs([1, 0, 0, 0], { windHazard: gale(2) }), plan);
      expect(s.carried[1]).toBe(1);
      expect(s.holds[0]?.reason).toContain("kept: strong wind hazard");
    });

    it("shakes out as before with no hazard, or one past the window", () => {
      const s = sailSchedule(segs([1, 0, 0, 0, 0], { windHazard: gale(4) }), plan);
      expect(s.changes[0]).toMatchObject({ kind: "shakeOut", segmentIndex: 1 });
    });

    it("never delays a reef", () => {
      const s = sailSchedule(segs([0, 1, 1], { windHazard: gale(1) }), plan);
      expect(s.changes[0]).toMatchObject({ kind: "reef", segmentIndex: 1 });
    });
  });

  it("partial shake-out to the window's deepest step", () => {
    const s = sailSchedule(segs([2, 0, 1, 0, 0, 0]), { ...plan, minHoldHours: 3 });
    expect(s.changes[0]).toMatchObject({ kind: "shakeOut", segmentIndex: 1, fromStep: 2, toStep: 1 });
    expect(s.carried.slice(0, 3)).toEqual([2, 1, 1]);
    expect(s.changes[0]?.reason).toContain("needs step 1 at segment 2");
    expect(s.changes[0]?.reason).not.toContain("at segment 1");
  });

  it("keeps the reef when the hold window runs past the end of the passage", () => {
    const s = sailSchedule(segs([1, 0]), plan);
    expect(s.changes).toEqual([]);
    expect(s.carried).toEqual([1, 1]);
  });

  it("keeps the reef over a gap in the hold window and says why", () => {
    const s = sailSchedule(segs([1, 0, "gap", 0]), plan);
    expect(s.changes).toEqual([]);
    expect(s.carried[1]).toBe(1);
    expect(s.holds).toHaveLength(1);
    // Dated where the reef is first kept, not where it went in.
    expect(s.holds[0]?.segmentIndex).toBe(1);
    expect(s.holds[0]?.reason).toContain("unknown");
  });

  it("says when the wind comes back above the lighter step", () => {
    const s = sailSchedule(segs([1, 0, 1, 1]), plan);
    expect(s.holds[0]?.reason).toBe("kept: wind back above the Full sail limit in 1 h");
  });

  it("suggests the reef at dusk", () => {
    const s = sailSchedule(segs([0, 0, 0, 1], { night: (i) => i >= 3 }), plan);
    expect(s.changes).toHaveLength(1);
    const c = s.changes[0];
    expect(c).toMatchObject({ segmentIndex: 3, suggestedSegmentIndex: 2 });
    expect(c?.suggestedAtIso).toBe(new Date(T0 + 2 * HOUR).toISOString());
    // The time is the renderers' job (local on the page, UTC in Freeboard): the reason carries no clock and no suggestion.
    expect(c?.reason).toBe("needs step 1 at segment 3");
  });

  it("makes no dusk suggestion without recent daylight in the run", () => {
    const s = sailSchedule(segs([1, 1, 1], { night: () => true }), plan);
    expect(s.starts[0]?.text).toBe("Leave with the First reef");
    expect(s.changes).toEqual([]);

    const far = sailSchedule(segs([0, 0, 0, 0, 0, 0, 1], { night: (i) => i >= 1 }), plan);
    expect(far.changes[0]?.suggestedAtIso).toBeNull();
    expect(far.changes[0]?.suggestedSegmentIndex).toBeNull();
  });

  it("does not look back across a restart for dusk", () => {
    const s = sailSchedule(segs([0, "motor", 0, 1], { night: (i) => i >= 3 }), plan);
    expect(s.changes[0]?.suggestedSegmentIndex).toBe(2);
    const t = sailSchedule(segs([0, 0, "motor", 1], { night: (i) => i >= 3 }), plan);
    expect(t.changes).toEqual([]);
  });

  it("holds night shake-outs until first light", () => {
    const s = sailSchedule(segs([1, 0, 0, 0, 0, 0, 0], { night: (i) => i >= 1 && i <= 3 }), plan);
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]).toMatchObject({ kind: "shakeOut", segmentIndex: 4 });
    expect(s.changes[0]?.reason).toContain("held until first light");
    expect(s.carried.slice(0, 5)).toEqual([1, 1, 1, 1, 0]);
    expect(s.holds[0]?.reason).toBe("kept through the night: the Full sail would suit 10 kn apparent, shaking out at first light");
    expect(s.holds[0]?.segmentIndex).toBe(1);
  });

  it("dates a night hold at night, even when the reef went in during the day", () => {
    const s = sailSchedule(segs([1, 1, 1, 0, 0, 0, 0, 0], { night: (i) => i >= 3 && i <= 5 }), plan);
    expect(s.holds.map((h) => [h.segmentIndex, h.reason])).toEqual([
      [3, "kept through the night: the Full sail would suit 10 kn apparent, shaking out at first light"],
    ]);
  });

  it("starts the plan afresh after an unknown stretch between two sailing runs", () => {
    const s = sailSchedule(segs([1, "gap", "gap", 0, 0, 0]), plan);
    expect(s.carried).toEqual([1, null, null, 0, 0, 0]);
    expect(s.unknown).toMatchObject([{ firstSegment: 1, lastSegment: 2 }]);
    expect(s.starts.map((t) => [t.segmentIndex, t.step, t.text])).toEqual([
      [0, 1, "Leave with the First reef"],
      [3, 0, "Set sail with the Full sail"],
    ]);
    expect(s.changes).toEqual([]);
  });

  it("puts in a reef that arrives during a night hold, and drops the wait for light", () => {
    const s = sailSchedule(segs([1, 0, 0, 2, 2, 2], { night: (i) => i >= 1 && i <= 3 }), plan);
    expect(s.carried).toEqual([1, 1, 1, 2, 2, 2]);
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]).toMatchObject({ kind: "reef", segmentIndex: 3, fromStep: 1, toStep: 2 });
    expect(s.holds.map((h) => [h.segmentIndex, h.reason])).toEqual([
      [1, "kept through the night: the Full sail would suit 10 kn apparent, shaking out at first light"],
    ]);
  });

  it("says the forecast ends within the hold when the last segment is too close to the end", () => {
    const s = sailSchedule(segs([1, 0]), plan);
    expect(s.carried).toEqual([1, 1]);
    expect(s.holds[0]?.reason).toBe("kept: forecast ends within 2 h");
  });

  it("shakes out at night when holding until daylight is off", () => {
    const s = sailSchedule(segs([1, 0, 0, 0], { night: () => true }), { ...plan, holdReefsUntilDaylight: false });
    expect(s.changes[0]).toMatchObject({ kind: "shakeOut", segmentIndex: 1 });
  });

  it("restarts the plan after motoring and after gaps", () => {
    const s = sailSchedule(segs([0, "motor", 1]), plan);
    expect(s.starts).toHaveLength(2);
    expect(s.changes).toEqual([]);
    expect(s.starts[1]?.text).toBe("Set sail with the First reef");
    expect(s.starts[1]?.atIso).toBe(new Date(T0 + 2 * HOUR).toISOString());
    expect(s.carried).toEqual([0, null, 1]);

    const g = sailSchedule(segs([0, "gap", 1]), plan);
    expect(g.starts).toHaveLength(2);
    expect(g.unknown).toHaveLength(1);
  });

  it("says Set sail after leading motoring or a leading gap", () => {
    expect(sailSchedule(segs(["motor", 0]), plan).starts[0]?.text).toBe("Set sail with the Full sail");
    expect(sailSchedule(segs(["gap", 0]), plan).starts[0]?.text).toMatch(/^Set sail with/);
  });

  it("handles all motoring and all unknown", () => {
    const m = sailSchedule(segs(["motor", "motor"]), plan);
    expect(m.starts).toEqual([]);
    expect(m.changes).toEqual([]);
    expect(m.carried).toEqual([null, null]);
    expect(m.unknown).toEqual([]);

    const u = sailSchedule(segs(["gap", "gap", "gap"]), plan);
    expect(u.starts).toEqual([]);
    expect(u.carried).toEqual([null, null, null]);
    expect(u.unknown).toEqual([
      {
        fromIso: new Date(T0).toISOString(),
        toIso: new Date(T0 + 3 * HOUR).toISOString(),
        firstSegment: 0,
        lastSegment: 2,
      },
    ]);
  });

  it("carries the segment's flags onto the change", () => {
    const s = sailSchedule(
      segs([0, 1], {
        night: (i) => i === 1,
        flags: (i) => (i === 1 ? [NIGHT, SEA] : []),
      }),
      plan,
    );
    expect(s.changes[0]?.flags).toEqual([NIGHT, SEA]);
  });

  it("carries the calibration label and the timing caveat", () => {
    const s = sailSchedule(segs([0]), plan);
    expect(s.calibrationLabel).toBe(plan.calibration.label);
    expect(s.caveat).toBe("Timing assumes your polar's speeds; the effect of reefing on speed isn't modelled.");
    expect(s.steps).toBe(plan.steps);
  });
});

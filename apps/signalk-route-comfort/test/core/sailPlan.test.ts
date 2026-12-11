import { describe, expect, it } from "vitest";
import { calibrate } from "../../src/core/heel";
import { carriedSail, defaultSailPlanConfig, isHeelSailing, requiredSail } from "../../src/core/sailPlan";
import { MODERATE } from "../../src/core/thresholds";
import { degToRad, knToMps } from "@route-comfort/kernel";
import { record } from "@route-comfort/sea-state/test-support";

const plan = defaultSailPlanConfig();
const BOAT = 0; // boat speed zero so true wind = apparent wind; heading is 0, so twdRad is the TWA
const closeHauled = (twsKn: number, gustKn: number | null = null) =>
  record({
    wind: {
      twsMps: knToMps(twsKn),
      twdRad: degToRad(40),
      gustMps: gustKn === null ? null : knToMps(gustKn),
    },
    option: { boatSpeedMps: BOAT },
  });
const running = (twsKn: number, gustKn: number | null = null) =>
  record({
    wind: { twsMps: knToMps(twsKn), twdRad: Math.PI, gustMps: gustKn === null ? null : knToMps(gustKn) },
    option: { boatSpeedMps: 2.5 },
  });

describe("isHeelSailing", () => {
  it("is true up to a beam reach only", () => {
    expect(isHeelSailing("closeHauled")).toBe(true);
    expect(isHeelSailing("closeReach")).toBe(true);
    expect(isHeelSailing("beamReach")).toBe(true);
    expect(isHeelSailing("broadReach")).toBe(false);
    expect(isHeelSailing("running")).toBe(false);
  });
});

describe("requiredSail", () => {
  it("light close-hauled wind keeps full sail", () => {
    const s = requiredSail(closeHauled(10), [], plan, MODERATE);
    expect(s.step).toBe(0);
    expect(s.basis).toBe("heel");
    expect(s.heelRad).toBeLessThan(degToRad(20));
  });

  it("reefs at the default reef point", () => {
    const s = requiredSail(closeHauled(18.5), [], plan, MODERATE);
    expect(s.step).toBeGreaterThanOrEqual(1);
    expect(s.reason).toContain("default reef point (no owner reef point set)");
  });

  it("the gust check goes one step deeper", () => {
    const mean = requiredSail(closeHauled(16), [], plan, MODERATE);
    expect(mean.step).toBe(0);
    const s = requiredSail(closeHauled(16, 24), [], plan, MODERATE);
    expect(s.step).toBe(1);
    expect(s.reason).toContain("gusts");
    expect(s.reason).toMatch(/gusts of \d+ kn apparent would heel the Full sail about \d+°, so one step deeper/);
    expect(s.gustHeelRad).not.toBeNull();
    expect(s.gustAwsMps).not.toBeNull();
  });

  it("skips the gust check without a gust forecast", () => {
    const s = requiredSail(closeHauled(16), [], plan, MODERATE);
    expect(s.reason).toContain("no gust forecast");
    expect(s.reason).not.toContain("NaN");
    expect(s.gustHeelRad).toBeNull();
  });

  it("says the gust is no stronger than the mean, rather than that none is forecast", () => {
    const s = requiredSail(closeHauled(16, 16), [], plan, MODERATE);
    expect(s.reason).toContain("no gust above the mean wind");
    expect(s.reason).not.toContain("no gust forecast");
    expect(s.gustHeelRad).toBeNull();
  });

  it("never says heeling about over 45°", () => {
    const p = {
      ...plan,
      calibration: calibrate(knToMps(6), degToRad(20), "owner"),
    };
    const carried = carriedSail(closeHauled(60, 70), 0, p);
    expect(carried.reason).toMatch(/^Heeling over 45°/);
    expect(carried.reason).toContain("(over 45° in gusts of");
    expect(carried.reason).not.toContain("about over");
  });

  it("a beat in about 30 kn apparent reaches the third reef or storm jib with the default reef point", () => {
    const s = requiredSail(closeHauled(30), [], plan, MODERATE);
    expect(s.stepName).toBe("Third reef or storm jib");
    expect(s.step).toBe(4);
    expect(s.heelRad).toBeLessThanOrEqual(degToRad(20));
  });

  it("uses the last step when none is enough", () => {
    const p = {
      ...plan,
      calibration: calibrate(knToMps(6), degToRad(20), "owner"),
    };
    const s = requiredSail(closeHauled(30), [], p, MODERATE);
    expect(s.step).toBe(p.steps.length - 1);
    expect(s.reason.startsWith("Even the")).toBe(true);
    expect(s.reason).toContain("Third reef or storm jib");
  });

  it("prints heel over 45° clamped when no step is enough", () => {
    const p = {
      ...plan,
      calibration: calibrate(knToMps(6), degToRad(20), "owner"),
    };
    const s = requiredSail(closeHauled(60), [], p, MODERATE);
    expect(s.reason.startsWith("Even the")).toBe(true);
    expect(s.reason).toContain("heels over 45°");
    expect(s.reason).not.toContain("about over");
  });

  it("downwind uses true wind", () => {
    const s = requiredSail(running(27), [], plan, MODERATE);
    expect(s.step).toBe(1);
    expect(s.heelRad).toBeNull();
    expect(s.basis).toBe("downwind");
    expect(s.reason).toContain("27 kn true");
    expect(s.reason).toContain("25 kn downwind reef point");
  });

  it("a broaching hazard raises downwind to at least the first reef", () => {
    expect(requiredSail(running(15), [], plan, MODERATE).step).toBe(0);
    const s = requiredSail(running(15), ["broaching"], plan, MODERATE);
    expect(s.step).toBe(1);
    expect(s.reason.toLowerCase()).toContain("broaching");
  });

  it("says broaching was not checked downwind without a wave forecast", () => {
    const noWaves = record({
      wind: { twsMps: knToMps(15), twdRad: Math.PI, gustMps: null },
      option: { boatSpeedMps: 2.5 },
      waves: null,
    });
    expect(requiredSail(noWaves, [], plan, MODERATE).reason).toContain("; no wave forecast, so broaching not checked");
    const withWaves = record({
      wind: { twsMps: knToMps(15), twdRad: Math.PI, gustMps: null },
      option: { boatSpeedMps: 2.5 },
      waves: [{ kind: "windSea", heightM: 1, periodS: 5, fromRad: Math.PI }],
    });
    expect(withWaves.waves).not.toBeNull();
    expect(requiredSail(withWaves, [], plan, MODERATE).reason).not.toContain("broaching not checked");
  });

  it("goes deeper downwind as the true wind passes later points", () => {
    expect(requiredSail(running(33), [], plan, MODERATE).step).toBe(2);
    expect(requiredSail(running(40), [], plan, MODERATE).step).toBe(3);
  });

  it("reaches a downwind reef point at exactly its wind, not below it", () => {
    const point = plan.downwindReefTwsMps[0] ?? 0;
    const at = (mps: number, gustMps: number | null = null) =>
      record({
        wind: { twsMps: mps, twdRad: Math.PI, gustMps },
        option: { boatSpeedMps: 2.5 },
      });
    expect(requiredSail(at(point), [], plan, MODERATE).step).toBe(1);
    expect(requiredSail(at(point - 0.01), [], plan, MODERATE).step).toBe(0);
    expect(requiredSail(at(point - 1, point), [], plan, MODERATE).step).toBe(1);
    expect(requiredSail(at(point - 1, point - 0.01), [], plan, MODERATE).step).toBe(0);
  });

  describe("downwind gusts (judgement)", () => {
    it("goes a step deeper when the gust reaches the next reef point", () => {
      const s = requiredSail(running(24, 37), [], plan, MODERATE);
      expect(s.step).toBe(2);
      expect(s.reason).toContain("gusts of 37 kn true reach the 32 kn reef point, so the Second reef");
      expect(s.reason).toContain("(judgement)");
    });

    it("deepens a step chosen by the mean wind", () => {
      expect(requiredSail(running(24), [], plan, MODERATE).step).toBe(0);
      const s = requiredSail(running(24, 28), [], plan, MODERATE);
      expect(s.step).toBe(1);
      expect(s.reason).toContain("gusts of 28 kn true reach the 25 kn reef point, so the First reef");
    });

    it("keeps the step when the gust stays below the next reef point", () => {
      const s = requiredSail(running(20, 22), [], plan, MODERATE);
      expect(s.step).toBe(0);
      expect(s.reason).toContain("gusts of 22 kn true stay below the 25 kn reef point");
    });

    it("says so with no gust forecast or no gust above the mean", () => {
      expect(requiredSail(running(20), [], plan, MODERATE).reason).toContain("; no gust forecast");
      const same = requiredSail(running(20, 20), [], plan, MODERATE);
      expect(same.step).toBe(0);
      expect(same.reason).toContain("; no gust above the mean wind");
    });

    it("jumps more than one step when the gust passes several reef points, from a step above 0", () => {
      const mean = requiredSail(running(26), [], plan, MODERATE);
      expect(mean.step).toBe(1);
      expect(requiredSail(running(26, 33), [], plan, MODERATE).step).toBe(2);
      const jump = requiredSail(running(26, 40), [], plan, MODERATE);
      expect(jump.step).toBe(3);
      expect(jump.reason).toContain("gusts of 40 kn true reach the 38 kn reef point, so the Second reef, headsail reduced");
    });

    it("stands on the broaching floor, and a gust past the floor's reef point still deepens it", () => {
      const floor = requiredSail(running(15), ["broaching"], plan, MODERATE);
      expect(floor.step).toBe(1);
      expect(floor.reason).toContain("with a broaching risk: at least the First reef");
      const steady = requiredSail(running(15, 28), ["broaching"], plan, MODERATE);
      expect(steady.step).toBe(1);
      expect(steady.reason).toContain("gusts of 28 kn true stay below the 32 kn reef point");
      const gusty = requiredSail(running(15, 33), ["broaching"], plan, MODERATE);
      expect(gusty.step).toBe(2);
      expect(gusty.reason).toContain("gusts of 33 kn true reach the 32 kn reef point, so the Second reef");
    });

    it("shows a decimal when rounding would make the gust equal the reef point", () => {
      const s = requiredSail(running(20, 24.6), [], plan, MODERATE);
      expect(s.reason).toContain("gusts of 24.6 kn true stay below the 25 kn reef point");
    });

    it("shows a decimal when the mean wind rounds onto the reef point it is compared with", () => {
      const s = requiredSail(running(25.3), [], plan, MODERATE);
      expect(s.reason).toContain("Running in 25.3 kn true, above the 25 kn downwind reef point");
    });

    it("never goes past the last step", () => {
      expect(requiredSail(running(40, 60), [], plan, MODERATE).step).toBe(4);
    });
  });

  it("motoring and unknown wind give no step", () => {
    const motoring = { ...closeHauled(20), mode: "motoring" as const };
    const mo = requiredSail(motoring, [], plan, MODERATE);
    expect(mo).toMatchObject({ step: null, basis: "motoring" });
    expect(mo.reason).toBe("Motoring: no sails up");
    const unknown = { ...closeHauled(20), wind: null };
    const u = requiredSail(unknown, [], plan, MODERATE);
    expect(u).toMatchObject({ step: null, basis: "unknown", heelRad: null });
    expect(u.reason).toBe("No wind forecast here");
  });
});

describe("heel wording", () => {
  const tough = { ...plan, steps: [{ name: "Full sail", areaFraction: 1 }] };

  it("says about N° for the heel a deeper step would give in gusts", () => {
    const s = requiredSail(closeHauled(16, 24), [], plan, MODERATE);
    expect(s.reason).toMatch(/would heel the Full sail (about \d+°|over 45°), so one step deeper/);
  });

  it("shows the heel with a decimal when it rounds onto the tolerance it is compared with", () => {
    const s = requiredSail(closeHauled(18.2), [], tough, MODERATE);
    expect(s.reason).toMatch(/^Even the Full sail heels about 20\.\d° in 18 kn apparent, above your 20° tolerance/);
  });
});

describe("carriedSail", () => {
  it("gives lower heel for a deeper step than requiredSail at the same wind", () => {
    const r = closeHauled(16);
    const req = requiredSail(r, [], plan, MODERATE);
    const carried = carriedSail(r, 2, plan);
    expect(carried.step).toBe(2);
    expect(carried.heelRad).not.toBeNull();
    expect(carried.heelRad as number).toBeLessThan(req.heelRad as number);
    expect(carried.reason).toContain("Second reef");
  });
});

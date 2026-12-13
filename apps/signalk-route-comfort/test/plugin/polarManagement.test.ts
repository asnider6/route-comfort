import { degToRad, knToMps } from "@route-comfort/kernel";
import { describe, expect, it } from "vitest";
import { latestPolarService, readSpeedModel, type PolarHandle, type PolarService } from "../../src/plugin/polarManagement";
import { fakePolarService, polarHistory, polarRecord } from "../helpers/polarManagement";

const TWS = knToMps(10);

/** A service whose active polar is the given handle. */
const serviceOf = (handle: PolarHandle): PolarService => ({ apiVersion: 1, available: true, activePolar: () => handle });

const available = (over: Partial<PolarHandle> = {}): PolarHandle => ({
  speedAt: () => ({ value: 3, state: { available: true } }),
  targetsAt: () => ({
    value: { beat: { twa: 0.8, speed: 2.5 }, run: { twa: 2.6, speed: 3.1 } },
    state: { available: true },
  }),
  describe: () => ({ available: true, name: "Test polar", performanceFactor: 1, twsAxis: [3, 6, 9] }),
  ...over,
});

const stopped = { value: null, state: { available: false, reason: "provider_stopped" } } as const;

describe("latestPolarService", () => {
  const service = fakePolarService();

  it("returns the service from the last record by Polar Management", () => {
    const older = fakePolarService();
    expect(latestPolarService(polarHistory(polarRecord(older), polarRecord(service)))).toBe(service);
  });

  it("finds nothing in an empty history or one with only the initial undefined", () => {
    expect(latestPolarService([])).toBeUndefined();
    expect(latestPolarService([undefined])).toBeUndefined();
  });

  it("ignores a service of another api version", () => {
    expect(latestPolarService(polarHistory(polarRecord({ ...service, apiVersion: 2 })))).toBeUndefined();
  });

  it("ignores a service without activePolar", () => {
    expect(latestPolarService(polarHistory(polarRecord({ apiVersion: 1, available: true })))).toBeUndefined();
  });

  it("ignores a record set by another plugin", () => {
    expect(latestPolarService(polarHistory(polarRecord(service, "some-other-plugin")))).toBeUndefined();
  });

  it("lets the stop announcement hide an older, available service", () => {
    const history = polarHistory(polarRecord(service), polarRecord({ apiVersion: 1, available: false }));
    expect(latestPolarService(history)).toBeUndefined();
  });

  it("lets a restart after a stop bring the service back", () => {
    const history = polarHistory(polarRecord({ apiVersion: 1, available: false }), polarRecord(service));
    expect(latestPolarService(history)).toBe(service);
  });
});

describe("readSpeedModel without a usable polar", () => {
  it("has no model and says Polar Management is not installed when there is no service", () => {
    const read = readSpeedModel(undefined, 5);
    expect(read.model).toBeNull();
    expect(read.polar).toBeNull();
    expect(read.warnings).toEqual(["Polar Management is not installed: the boat sails at the fixed 5.0 kn"]);
    expect(read.failures()).toEqual([]);
  });

  it("names a missing active polar and the fixed speed", () => {
    const read = readSpeedModel(serviceOf(available({ describe: () => ({ available: false, reason: "no_active_polar" }) })), 5);
    expect(read.model).toBeNull();
    expect(read.polar).toBeNull();
    expect(read.warnings).toHaveLength(1);
    expect(read.warnings[0]).toMatch(/^No active polar in Polar Management/);
    expect(read.warnings[0]).toContain("5.0 kn");
  });

  it.each(["polar_not_found", "invalid_polar", "provider_stopped", "sailplan_not_found", "unsupported_math"])(
    "names the reason %s",
    (reason) => {
      const read = readSpeedModel(serviceOf(available({ describe: () => ({ available: false, reason }) })), 5);
      expect(read.model).toBeNull();
      expect(read.warnings).toHaveLength(1);
      expect(read.warnings[0]).toContain(reason);
      expect(read.warnings[0]).toContain("5.0 kn");
    },
  );
});

describe("readSpeedModel when Polar Management throws", () => {
  const boom = (): never => {
    throw new Error("boom");
  };

  it("has no model and names the problem when reading the active polar throws", () => {
    const read = readSpeedModel({ apiVersion: 1, available: true, activePolar: boom }, 5);
    expect(read.model).toBeNull();
    expect(read.polar).toBeNull();
    expect(read.warnings).toEqual(["Polar Management could not be read (boom): the boat sails at the fixed 5.0 kn"]);
    expect(read.failures()).toEqual([]);
  });

  it("has no model and names the problem when describing the polar throws", () => {
    const read = readSpeedModel(serviceOf(available({ describe: boom })), 5);
    expect(read.model).toBeNull();
    expect(read.warnings).toEqual(["Polar Management could not be read (boom): the boat sails at the fixed 5.0 kn"]);
  });

  it("names what was thrown even when it is not an Error", () => {
    const read = readSpeedModel(
      serviceOf(
        available({
          describe: () => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- a provider can throw anything
            throw "offline";
          },
        }),
      ),
      5,
    );
    expect(read.warnings).toEqual(["Polar Management could not be read (offline): the boat sails at the fixed 5.0 kn"]);
  });

  it("gives a speed of 0 and records the error when a speed lookup throws", () => {
    const read = readSpeedModel(serviceOf(available({ speedAt: boom })), 5);
    expect(read.model?.speedAt(TWS, degToRad(90))).toBe(0);
    expect(read.model?.unavailableReason?.()).toBe("error: boom");
    expect(read.failures()).toEqual(["error: boom"]);
  });

  it("gives the missing-target answers and records the error when a targets lookup throws", () => {
    const read = readSpeedModel(serviceOf(available({ targetsAt: boom })), 5);
    expect(read.model?.bestVmg(TWS, "up")).toEqual({ angleRad: 0, boatSpeedMps: 0 });
    expect(read.model?.bestVmg(TWS, "down")).toEqual({ angleRad: Math.PI, boatSpeedMps: 0 });
    expect(read.failures()).toEqual(["error: boom"]);
  });
});

describe("readSpeedModel with Polar Management's polar", () => {
  const read = readSpeedModel(fakePolarService(), 5);
  const model = read.model;
  const handle = fakePolarService().activePolar();
  const targets = handle.targetsAt({ tws: TWS }).value;

  it("gives the polar's speed for the angle, the same on either tack", () => {
    expect(model?.speedAt(TWS, degToRad(90))).toBeCloseTo(knToMps(6.9), 6);
    expect(model?.speedAt(TWS, degToRad(-90))).toBeCloseTo(knToMps(6.9), 6);
  });

  it("takes the lightest wind from the first column of the polar", () => {
    expect(model?.lightestTwsMps).toBeCloseTo(knToMps(6), 9);
  });

  it("takes the best VMG angles and speeds from the polar's own targets", () => {
    expect(model?.bestVmg(TWS, "up")).toEqual({ angleRad: targets?.beat?.twa, boatSpeedMps: targets?.beat?.speed });
    expect(model?.bestVmg(TWS, "down")).toEqual({ angleRad: targets?.run?.twa, boatSpeedMps: targets?.run?.speed });
  });

  it("names the polar, its provider and the owner's performance factor", () => {
    expect(read.polar).toEqual({ name: "Fixture polar", provider: "Polar Management", performanceFactor: 1 });
    expect(readSpeedModel(fakePolarService({ performanceFactor: 0.9 }), 5).polar?.performanceFactor).toBe(0.9);
  });

  it("applies no performance factor of its own", () => {
    const halved = readSpeedModel(fakePolarService({ performanceFactor: 0.5 }), 5).model;
    expect(halved?.speedAt(TWS, degToRad(90))).toBeCloseTo(knToMps(6.9) / 2, 6);
  });

  it("has no warnings, no failures and no unavailable reason", () => {
    expect(read.warnings).toEqual([]);
    expect(read.failures()).toEqual([]);
    expect(model?.unavailableReason?.()).toBeUndefined();
  });
});

describe("readSpeedModel with awkward answers", () => {
  it("gives a speed of 0 where the polar has no value", () => {
    const model = readSpeedModel(serviceOf(available({ speedAt: () => ({ value: null, state: { available: true } }) })), 5).model;
    expect(model?.speedAt(TWS, 0)).toBe(0);
    expect(model?.unavailableReason?.()).toBeUndefined();
  });

  it("gives zero speed straight upwind and straight downwind where a target is missing, so the boat motors", () => {
    const noTargets = available({
      targetsAt: () => ({ value: { beat: null, run: null }, state: { available: true } }),
    });
    const read = readSpeedModel(serviceOf(noTargets), 5);
    expect(read.model?.bestVmg(TWS, "up")).toEqual({ angleRad: 0, boatSpeedMps: 0 });
    expect(read.model?.bestVmg(TWS, "down")).toEqual({ angleRad: Math.PI, boatSpeedMps: 0 });
    expect(read.failures()).toEqual([]);
  });

  it("gives the same zero answers when the targets themselves are unavailable, and says why", () => {
    const model = readSpeedModel(serviceOf(available({ targetsAt: () => stopped })), 5).model;
    expect(model?.bestVmg(TWS, "up")).toEqual({ angleRad: 0, boatSpeedMps: 0 });
    expect(model?.bestVmg(TWS, "down")).toEqual({ angleRad: Math.PI, boatSpeedMps: 0 });
    expect(model?.unavailableReason?.()).toBe("provider_stopped");
  });

  it("gives a speed of 0 for an unavailable result and returns its reason", () => {
    const model = readSpeedModel(serviceOf(available({ speedAt: () => stopped })), 5).model;
    expect(model?.speedAt(TWS, degToRad(90))).toBe(0);
    expect(model?.unavailableReason?.()).toBe("provider_stopped");
  });

  it("calls an unavailable result without a reason 'unavailable'", () => {
    const read = readSpeedModel(serviceOf(available({ speedAt: () => ({ value: null, state: { available: false } }) })), 5);
    expect(read.model?.speedAt(TWS, 0)).toBe(0);
    expect(read.failures()).toEqual(["unavailable"]);
  });

  it("treats the polar's own no-data answer as a speed of 0 for that angle, not as a failure", () => {
    const model = readSpeedModel(fakePolarService(), 5).model;
    expect(model?.speedAt(knToMps(10), degToRad(20))).toBe(0);
    expect(model?.unavailableReason?.()).toBeUndefined();
  });

  it("keeps no failure for a no-data or invalid-input answer to a speed or a target query", () => {
    const queryLevel = (reason: string) => ({ value: null, state: { available: false, reason } }) as const;
    const read = (reason: string) =>
      readSpeedModel(serviceOf(available({ speedAt: () => queryLevel(reason), targetsAt: () => queryLevel(reason) })), 5);
    ["no_data", "invalid_input"].forEach((reason) => {
      const result = read(reason);
      expect(result.model?.speedAt(TWS, 0)).toBe(0);
      expect(result.model?.bestVmg(TWS, "up")).toEqual({ angleRad: 0, boatSpeedMps: 0 });
      expect(result.model?.unavailableReason?.()).toBeUndefined();
      expect(result.failures()).toEqual([]);
    });
  });

  it("still records a provider-level reason, and a reason it does not know", () => {
    const read = (reason: string) => {
      const result = readSpeedModel(serviceOf(available({ speedAt: () => ({ value: null, state: { available: false, reason } }) })), 5);
      result.model?.speedAt(TWS, 0);
      return result;
    };
    expect(read("no_active_polar").failures()).toEqual(["no_active_polar"]);
    expect(read("polar_not_found").failures()).toEqual(["polar_not_found"]);
    expect(read("something_new").failures()).toEqual(["something_new"]);
  });

  it("stops reporting a reason once a later call is answered", () => {
    const answers = [stopped, { value: 3, state: { available: true } }] as const;
    let calls = 0;
    const model = readSpeedModel(serviceOf(available({ speedAt: () => answers[Math.min(calls++, 1)] ?? stopped })), 5).model;
    model?.speedAt(TWS, 1);
    expect(model?.unavailableReason?.()).toBe("provider_stopped");
    expect(model?.speedAt(TWS, 1)).toBe(3);
    expect(model?.unavailableReason?.()).toBeUndefined();
  });
});

describe("readSpeedModel when the provider stops during the assessment", () => {
  let calls = 0;
  const handle = available({
    speedAt: () => (calls++ < 2 ? { value: 3, state: { available: true } } : stopped),
  });
  const read = readSpeedModel(serviceOf(handle), 5);

  it("gives real speeds, then 0, and reports the reason once however many calls fail", () => {
    const speeds = [1, 2, 3, 4, 5].map((n) => read.model?.speedAt(TWS, n * 0.3));
    expect(speeds).toEqual([3, 3, 0, 0, 0]);
    expect(read.failures()).toEqual(["provider_stopped"]);
  });

  it("is not a warning about having no model", () => {
    expect(read.warnings).toEqual([]);
    expect(read.model).not.toBeNull();
  });

  it("lists distinct reasons in the order they happened", () => {
    const reasons = ["a", "b", "a", "c"];
    let index = 0;
    const model = readSpeedModel(
      serviceOf(available({ speedAt: () => ({ value: null, state: { available: false, reason: reasons[index++] ?? "none" } }) })),
      5,
    );
    reasons.forEach(() => model.model?.speedAt(TWS, 1));
    expect(model.failures()).toEqual(["a", "b", "c"]);
  });
});

import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type LatLon, knToMps } from "@route-comfort/kernel";
import { createFreeboardWriter, type FreeboardWriter } from "../../src/plugin/freeboard";
import { createService, isServiceError, serviceError, type ServiceError, type ServiceDeps } from "../../src/plugin/service";
import { DEFAULT_SETTINGS, withDefaults, type PluginSettings } from "../../src/plugin/settings";
import { createStore, SCHEMA_VERSION } from "../../src/plugin/store";
import { createOpenMeteoSource } from "@route-comfort/open-meteo";
import { fakeFetch, HOUR, T0, type FakeOptions } from "@route-comfort/open-meteo/test-support";
import { assessment, departureOf, NOON_MS } from "../helpers/assessment";
import { HOUR_MS, hazard, rated, segment } from "../helpers/reports";
import { loadFixtureRoute } from "@route-comfort/route-timing/test-support";
import { readSpeedModel, type PolarService } from "../../src/plugin/polarManagement";
import { fakePolarService } from "../helpers/polarManagement";
import { fakeCurrents, steadyCurrent, type FakeStation } from "../helpers/fakeCurrents";
import { timelineStepMinutes, type CurrentsApi } from "../../src/plugin/currents";
import { segmentMaxLengthM, segmentRoute } from "@route-comfort/route-timing";
import type { SeaStateSource } from "@route-comfort/open-meteo";
import { loadBoatModels } from "@route-comfort/boat";
import type { Here } from "../../src/plugin/here";

const ROUTES: Record<string, { name: string | null; points: LatLon[] }> = {
  puget: { name: "Shilshole to Neah Bay", points: loadFixtureRoute("puget-sound") },
  single: { name: "One point", points: [{ lat: 47.68, lon: -122.41 }] },
};
/** Defaults, plus the one thing a boat must give: its length. */
const SETTINGS = withDefaults({ boat: { loaM: 11.25 } });

const PUGET = ROUTES.puget?.points ?? [];
/** A little off the track between the second and third waypoints. */
const BOAT: LatLon = {
  lat: ((PUGET[1]?.lat ?? 0) + (PUGET[2]?.lat ?? 0)) / 2 + 0.001,
  lon: ((PUGET[1]?.lon ?? 0) + (PUGET[2]?.lon ?? 0)) / 2,
};
const HERE: Here = {
  position: BOAT,
  activeRoute: { routeId: "puget", name: "Shilshole to Neah Bay", reverse: false, nextPoint: PUGET[2] ?? null },
};

function setup(over: Partial<ServiceDeps> = {}, fake: FakeOptions = {}, settings: PluginSettings = SETTINGS) {
  const now = (): number => T0;
  const store = createStore(mkdtempSync(join(tmpdir(), "route-comfort-")));
  const source = createOpenMeteoSource({ fetch: fakeFetch({ now, ...fake }).fetch, now, cacheMinutes: 60 });
  const service = createService({
    freeboard: { write: () => Promise.resolve(), clear: () => Promise.resolve() },
    getRoute: (id) => Promise.resolve(ROUTES[id]),
    source,
    store,
    settings: () => settings,
    speedModel: () => readSpeedModel(fakePolarService(), 5),
    currents: () => undefined,
    boatSources: () => ({ signalK: {}, model: null, warnings: [] }),
    now,
    here: () => Promise.resolve(HERE),
    ...over,
  });
  return { service, store };
}

async function failure(p: Promise<unknown>): Promise<ServiceError> {
  try {
    await p;
  } catch (e) {
    if (isServiceError(e)) return e;
    throw e;
  }
  throw new Error("expected a ServiceError");
}

describe("createService.assess", () => {
  it("assesses a route at the default departures and stores the result", async () => {
    const { service, store } = setup();
    const a = await service.assess({ routeId: "puget" });
    expect(await store.get(a.id)).toEqual(a);
    expect(a.routeName).toBe("Shilshole to Neah Bay");
    expect(a.inputs.departures).toEqual([0, 6, 12, 24].map((h) => new Date(T0 + h * HOUR).toISOString()));
    expect(a.departures).toHaveLength(4);
    expect(a.schemaVersion).toBe(SCHEMA_VERSION);
    expect(a.boat.loaM).toEqual({ value: 11.25, provenance: { kind: "entered" } });
    expect(a.boat.draftM.provenance.kind).toBe("estimated");
    expect(a.departures).toHaveLength(4);
    for (const d of a.departures) {
      expect(["Safety warning", "Safety caution", "No hazards found", "No forecast to assess", "Nothing to assess"]).toContain(
        d.status.safetyLabel,
      );
    }
    expect(a).not.toHaveProperty("ranking");
    expect(a.forecast.provider).toBe("Open-Meteo");
    expect(a.forecast.models).toContain("meteofrance_wave");
    expect(a.createdAt).toBe(new Date(T0).toISOString());
    expect(a.warnings).toEqual([]);
  });

  it("stores a sail plan with every departure", async () => {
    const { service, store } = setup();
    const a = await service.assess({ routeId: "puget" });
    const stored = await store.get(a.id);
    expect(stored?.departures.length).toBeGreaterThan(0);
    for (const d of stored?.departures ?? []) expect(d.sailPlan).toBeDefined();
  });

  it("says it is advisory and names the forecast runs", async () => {
    const a = await setup().service.assess({ routeId: "puget" });
    expect(a.advisory).toMatch(/^Advisory only\. Based on the Open-Meteo forecast: meteofrance_wave run /);
    expect(a.advisory).toMatch(/gfs_seamless run about /);
    expect(a.advisory).toMatch(/Thresholds are provisional rules of thumb\.$/);
  });

  it("uses the departures asked for", async () => {
    const d = new Date(T0 + 3 * HOUR).toISOString();
    const a = await setup().service.assess({ routeId: "puget", departures: [d] });
    expect(a.inputs.departures).toEqual([d]);
    expect(a.departures).toHaveLength(1);
  });

  it("applies a requested tolerance in user units over the settings", async () => {
    const settings = withDefaults({ boat: { loaM: 11.25 }, tolerance: { preset: "moderate", overrides: { headWarningHsM: 2 } } });
    const a = await setup({}, {}, settings).service.assess({
      routeId: "puget",
      tolerance: { preset: "bold", overrides: { windWarningKn: 20 } },
    });
    expect(a.inputs.preset).toBe("bold");
    expect(a.inputs.overrides.windWarningMps).toBeCloseTo(knToMps(20), 9);
    expect(a.inputs.overrides.headWarningHsM).toBe(2);
  });

  it("warns about a retired override in the request instead of failing", async () => {
    const a = await setup().service.assess({ routeId: "puget", tolerance: { overrides: { windCautionKn: 20 } as never } });
    expect(a.warnings).toContain("Threshold override windCautionKn is no longer used and was ignored");
    expect(a.inputs.overrides).toEqual({});
  });

  it("does not warn twice about a retired key that is in both the settings and the request", async () => {
    const settings = withDefaults({ boat: { loaM: 11.25 }, tolerance: { overrides: { windCautionKn: 20, steepCaution: 1 } } });
    const a = await setup({}, {}, settings).service.assess({
      routeId: "puget",
      tolerance: { overrides: { windCautionKn: 25, steepWarning: 1 } as never },
    });
    expect(a.warnings.filter((w) => w.includes("windCautionKn"))).toHaveLength(1);
    expect(a.warnings.filter((w) => w.includes("steepWarning"))).toHaveLength(1);
    expect(a.warnings.filter((w) => w.includes("steepCaution"))).toHaveLength(1);
  });

  it("400s overrides that are not an object, before fetching a forecast", async () => {
    const prepared: number[] = [];
    const source: ServiceDeps["source"] = {
      prepare: () => {
        prepared.push(1);
        return Promise.reject(new Error("the forecast must not be asked for"));
      },
    };
    for (const overrides of [null, 5, "x", [1]]) {
      const e = await failure(setup({ source }).service.assess({ routeId: "puget", tolerance: { overrides } as never }));
      expect(e.status).toBe(400);
      expect(e.message).toMatch(/overrides must be an object/);
    }
    expect(prepared).toEqual([]);
  });

  describe("boat speed from Polar Management", () => {
    const stoppedResult = { value: null, state: { available: false, reason: "provider_stopped" } } as const;
    /** A service that answers `answered` speed lookups and then reports that the provider stopped. */
    const stoppingAfter = (answered: number): PolarService => {
      const service = fakePolarService();
      const handle = service.activePolar();
      let calls = 0;
      return { ...service, activePolar: () => ({ ...handle, speedAt: (q) => (calls++ < answered ? handle.speedAt(q) : stoppedResult) }) };
    };

    it("times the route from the active polar, says which, and has no polar warning", async () => {
      const a = await setup({ speedModel: () => readSpeedModel(fakePolarService(), 5) }).service.assess({ routeId: "puget" });
      expect(a.polar).toEqual({ name: "Fixture polar", provider: "Polar Management", performanceFactor: 1 });
      expect(a.warnings.filter((w) => /polar/i.test(w))).toEqual([]);
      const modes = new Set(a.departures.flatMap((d) => d.segments.map((s) => s.mode)));
      expect(modes).not.toEqual(new Set(["motoring"]));
    });

    it("assesses at the fixed speed with a warning, and no polar field, when Polar Management is not installed", async () => {
      const a = await setup({ speedModel: () => readSpeedModel(undefined, 5) }).service.assess({ routeId: "puget" });
      expect(a.warnings).toContain("Polar Management is not installed: the boat sails at the fixed 5.0 kn");
      expect("polar" in a).toBe(false);
      expect(a.departures).toHaveLength(4);
    });

    it("reads the speed model once for each assessment", async () => {
      let reads = 0;
      const speedModel = () => {
        reads += 1;
        return readSpeedModel(fakePolarService(), 5);
      };
      await setup({ speedModel }).service.assess({ routeId: "puget" });
      expect(reads).toBe(1);
    });

    it("completes when the provider stops partway, with one warning naming why and the affected segments' notes", async () => {
      const a = await setup({ speedModel: () => readSpeedModel(stoppingAfter(20), 5) }).service.assess({ routeId: "puget" });
      const stopped = a.warnings.filter((w) => w.includes("provider_stopped"));
      expect(stopped).toEqual([
        "Polar Management stopped answering during this assessment (provider_stopped): the affected segments motor at the fixed 5.0 kn.",
      ]);
      expect(a.warnings.filter((w) => w.includes("stopped answering"))).toHaveLength(1);
      const notes = a.departures.flatMap((d) => d.segments.flatMap((s) => s.notes));
      expect(notes.some((n) => n.includes("provider_stopped") && n.includes("motoring"))).toBe(true);
      expect(a.departures).toHaveLength(4);
    });

    it("treats the polar's no-data answers as the boat not sailing that angle, with the polar's numbers and no stopped warning", async () => {
      const service = fakePolarService();
      const handle = service.activePolar();
      const noDataAnswer = { value: null, state: { available: false, reason: "no_data" } } as const;
      const inIrons: PolarService = { ...service, activePolar: () => ({ ...handle, speedAt: () => noDataAnswer }) };
      const a = await setup({ speedModel: () => readSpeedModel(inIrons, 5) }).service.assess({ routeId: "puget" });
      const notes = a.departures.flatMap((d) => d.segments.flatMap((s) => s.notes));
      expect(notes.some((n) => /^Polar gives 0\.0 kn at \d+° TWA in [\d.]+ kn: motoring at 5\.0 kn assumed$/.test(n))).toBe(true);
      expect(notes.some((n) => n.includes("no_data"))).toBe(false);
      expect(a.warnings.some((w) => w.includes("stopped answering"))).toBe(false);
    });

    it("still assesses at the fixed speed when the provider throws while the polar is read", async () => {
      const throwing: PolarService = {
        apiVersion: 1,
        available: true,
        activePolar: () => {
          throw new Error("boom");
        },
      };
      const a = await setup({ speedModel: () => readSpeedModel(throwing, 5) }).service.assess({ routeId: "puget" });
      expect(a.warnings).toContain("Polar Management could not be read (boom): the boat sails at the fixed 5.0 kn");
      expect(a.departures).toHaveLength(4);
    });

    it("completes with one warning when the provider throws partway", async () => {
      const service = fakePolarService();
      const handle = service.activePolar();
      const throwing: PolarService = {
        ...service,
        activePolar: () => ({
          ...handle,
          speedAt: () => {
            throw new Error("boom");
          },
        }),
      };
      const a = await setup({ speedModel: () => readSpeedModel(throwing, 5) }).service.assess({ routeId: "puget" });
      expect(a.warnings.filter((w) => w.includes("stopped answering"))).toEqual([
        "Polar Management stopped answering during this assessment (error: boom): the affected segments motor at the fixed 5.0 kn.",
      ]);
      expect(a.departures).toHaveLength(4);
    });

    it("adds no stopped warning when every call is answered", async () => {
      const a = await setup().service.assess({ routeId: "puget" });
      expect(a.warnings.some((w) => w.includes("stopped answering"))).toBe(false);
    });

    it("carries the stopped warning on a survey too", async () => {
      const survey = await setup({ speedModel: () => readSpeedModel(stoppingAfter(20), 5) }).service.survey({
        routeIds: ["puget"],
        from: { departures: [new Date(T0).toISOString()] },
      });
      expect(survey.warnings.filter((w) => w.includes("provider_stopped"))).toHaveLength(1);
    });
  });

  it("404s an unknown route", async () => {
    const e = await failure(setup().service.assess({ routeId: "nowhere" }));
    expect(e.status).toBe(404);
    expect(e.message).toContain("nowhere");
  });

  it("400s a route with fewer than two distinct points, with the reason", async () => {
    const e = await failure(setup().service.assess({ routeId: "single" }));
    expect(e.status).toBe(400);
    expect(e.message).toBe("route needs at least two distinct points");
  });

  it.each<[string, unknown]>([
    ["a missing route id", {}],
    ["an empty route id", { routeId: "" }],
    ["a bad date", { routeId: "puget", departures: ["not-a-date"] }],
    ["no departures", { routeId: "puget", departures: [] }],
    ["too many departures", { routeId: "puget", departures: Array.from({ length: 13 }, () => new Date(T0).toISOString()) }],
    ["an unknown preset", { routeId: "puget", tolerance: { preset: "reckless" } }],
    ["an unknown threshold", { routeId: "puget", tolerance: { overrides: { bogusMps: 10 } } }],
    ["a negative threshold", { routeId: "puget", tolerance: { overrides: { windWarningKn: -1 } } }],
  ])("400s %s", async (_, req) => {
    const e = await failure(setup().service.assess(req as Parameters<ReturnType<typeof setup>["service"]["assess"]>[0]));
    expect(e.status).toBe(400);
  });

  it("502s when the forecast fails, with the source message", async () => {
    const e = await failure(setup({}, { status: 500 }).service.assess({ routeId: "puget" }));
    expect(e.status).toBe(502);
    expect(e.message).toMatch(/^Open-Meteo .* request failed: HTTP 500/);
  });

  it("500s bad plugin settings, naming the setting", async () => {
    const e = await failure(
      setup({}, {}, withDefaults({ boat: { loaM: 11.25, fallbackSpeedKn: 0 } })).service.assess({ routeId: "puget" }),
    );
    expect(e.status).toBe(500);
    expect(e.message).toMatch(/^Setting boat\.fallbackSpeedKn /);
  });

  it("409s a boat with no length, with the message that says how to give one", async () => {
    const e = await failure(setup({}, {}, withDefaults({})).service.assess({ routeId: "puget" }));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/Boat length overall \(LOA\) is not set/);
  });

  it("runs one assessment at a time and says so to a second caller", async () => {
    const { service } = setup();
    const first = service.assess({ routeId: "puget" });
    const e = await failure(service.assess({ routeId: "puget" }));
    expect(e.status).toBe(429);
    expect(e.message).toMatch(/already running/);
    await first;
    await expect(service.assess({ routeId: "puget" })).resolves.toBeDefined();
  });

  it("frees the slot after a failed assessment", async () => {
    const { service } = setup();
    expect((await failure(service.assess({ routeId: "nowhere" }))).status).toBe(404);
    await expect(service.assess({ routeId: "puget" })).resolves.toBeDefined();
  });

  it("400s a route that would need more segments than a Pi should handle, before splitting it", async () => {
    const around = {
      name: "Long way",
      points: [
        { lat: 0, lon: 0 },
        { lat: 0, lon: 90 },
        { lat: 0, lon: 179 },
      ],
    };
    const e = await failure(setup({ getRoute: () => Promise.resolve(around) }).service.assess({ routeId: "long" }));
    expect(e.status).toBe(400);
    expect(e.message).toMatch(/^Route needs \d+ segments at \d+(\.\d+)? nm; at most 1000/);
  });

  it("makes no Freeboard calls, whether drawing is allowed or not", async () => {
    const calls: string[] = [];
    const freeboard: FreeboardWriter = {
      write: () => Promise.resolve(void calls.push("write")),
      clear: () => Promise.resolve(void calls.push("clear")),
    };
    await setup({ freeboard }).service.assess({ routeId: "puget" });
    await setup({ freeboard }, {}, withDefaults({ boat: { loaM: 11.25 }, writeFreeboard: true })).service.assess({
      routeId: "puget",
    });
    expect(calls).toEqual([]);
  });

  it("leaves the default settings untouched", () => {
    expect(DEFAULT_SETTINGS.tolerance).toEqual({ preset: "moderate" });
  });
});

describe("chart drawing", () => {
  const D1 = new Date(NOON_MS).toISOString();
  const D2 = new Date(NOON_MS + 6 * HOUR_MS).toISOString();
  const warned = (index: number) => segment(index, { options: [rated({ hazards: [hazard("warning")] })] });
  const stored = assessment({
    routeId: "r1",
    departures: [departureOf(NOON_MS, [warned(0), segment(1)]), departureOf(NOON_MS + 6 * HOUR_MS, [segment(0), warned(1), warned(2)])],
  });

  /** A real writer over fake resources, so what lands on the chart can be read back. */
  function fakeChart() {
    const onChart = new Map<string, Record<string, unknown>>();
    let saved: Record<string, string[]> = {};
    const freeboard = createFreeboardWriter(
      {
        set: (type, id, value) => Promise.resolve(void onChart.set(`${type}/${id}`, value)),
        delete: (type, id) => Promise.resolve(void onChart.delete(`${type}/${id}`)),
      },
      { load: () => Promise.resolve(saved), save: (v) => Promise.resolve(void (saved = v)) },
    );
    const notes = (): string[] => [...onChart.entries()].filter(([k]) => k.startsWith("notes/")).map(([, v]) => String(v.description));
    return { freeboard, notes, onChart };
  }
  const chart = (settings: PluginSettings, freeboard = fakeChart().freeboard) => {
    const { service, store } = setup({ freeboard }, {}, settings);
    return { service, store };
  };

  const on = withDefaults({ boat: { loaM: 11.25 }, writeFreeboard: true });
  const off = withDefaults({ boat: { loaM: 11.25 } });

  it("400s with the reason when drawing is turned off, and writes nothing", async () => {
    const w = fakeChart();
    const c = chart(off, w.freeboard);
    await c.store.save(stored);
    const e = await failure(c.service.showOnChart(stored.id, D1));
    expect(e.status).toBe(400);
    expect(e.message).toBe("Drawing on the chart is turned off in the plugin settings");
    expect(w.onChart.size).toBe(0);
  });

  it("400s a departure that is not an ISO 8601 time", async () => {
    const c = chart(on);
    await c.store.save(stored);
    const e = await failure(c.service.showOnChart(stored.id, "tomorrow-ish"));
    expect(e.status).toBe(400);
    expect(e.message).toBe('departure "tomorrow-ish" is not an ISO 8601 time');
  });

  it("404s an unknown assessment and an unknown departure", async () => {
    const c = chart(on);
    await c.store.save(stored);
    expect((await failure(c.service.showOnChart("00000000-0000-4000-8000-000000000000", D1))).status).toBe(404);
    const e = await failure(c.service.showOnChart(stored.id, "2030-01-01T00:00:00.000Z"));
    expect(e.status).toBe(404);
    expect(e.message).toContain("2030-01-01T00:00:00.000Z");
  });

  it("draws the chosen departure only, and a second call replaces the first departure's notes", async () => {
    const w = fakeChart();
    const c = chart(on, w.freeboard);
    await c.store.save(stored);
    await c.service.showOnChart(stored.id, D2);
    expect(w.notes()).toHaveLength(2);
    expect(w.notes().every((n) => n.includes("departure 2026-06-02 01:00 UTC"))).toBe(true);
    await c.service.showOnChart(stored.id, D1);
    expect(w.notes()).toHaveLength(1);
    expect(w.notes()[0]).toContain("departure 2026-06-01 19:00 UTC");
  });

  it("clears a route's notes even with drawing turned off", async () => {
    const w = fakeChart();
    const drawing = chart(on, w.freeboard);
    await drawing.store.save(stored);
    await drawing.service.showOnChart(stored.id, D2);
    expect(w.notes()).toHaveLength(2);
    await chart(off, w.freeboard).service.clearChart("r1");
    expect(w.onChart.size).toBe(0);
  });
});

describe("createService.assess boat sources", () => {
  const MODELS: unknown = JSON.parse(readFileSync(createRequire(__filename).resolve("@route-comfort/boat/data/sailboats.json"), "utf8"));
  const crealock = loadBoatModels(MODELS).fields("Crealock 37");
  const withModel =
    (over: Partial<ReturnType<ServiceDeps["boatSources"]>> = {}): ServiceDeps["boatSources"] =>
    () => ({
      signalK: {},
      model: crealock === null ? null : { name: "Crealock 37", fields: crealock },
      warnings: [],
      ...over,
    });

  it("fills the boat from settings, then Signal K, then the model, and names the conflict", async () => {
    const { service, store } = setup({
      boatSources: withModel({ signalK: { draftM: { value: 1.42, path: "design.draft" } } }),
    });
    const a = await service.assess({ routeId: "puget" });
    expect(a.boat.loaM).toEqual({ value: 11.25, provenance: { kind: "entered" } });
    expect(a.boat.draftM).toEqual({ value: 1.42, provenance: { kind: "signalK", path: "design.draft" } });
    expect(a.boat.lwlM).toEqual({ value: 8.458, provenance: { kind: "model", model: "Crealock 37" } });
    expect(a.warnings).toContain("Boat draft: Signal K design.draft says 1.42, model Crealock 37 says 1.676");
    // LOA 11.25 against the model's 11.253 is inside the conflict tolerance.
    expect(a.warnings.filter((w) => w.startsWith("Boat "))).toHaveLength(1);
    expect(await store.get(a.id)).toEqual(a);
  });

  it("words a settings conflict with the units of the values", async () => {
    const { service } = setup(
      { boatSources: withModel({ signalK: { loaM: { value: 8.9, path: "design.length" } }, model: null }) },
      {},
      withDefaults({ boat: { loaM: 8.46 } }),
    );
    const a = await service.assess({ routeId: "puget" });
    expect(a.warnings).toContain("Boat length overall: settings say 8.46, Signal K design.length says 8.9");
  });

  it("adds the warnings the sources report", async () => {
    const { service } = setup({
      boatSources: () => ({ signalK: {}, model: null, warnings: ['Boat model "Zed" is not in the list; ignored'] }),
    });
    const a = await service.assess({ routeId: "puget" });
    expect(a.warnings).toContain('Boat model "Zed" is not in the list; ignored');
  });

  it("takes LOA from Signal K when settings have none", async () => {
    const { service } = setup(
      { boatSources: () => ({ signalK: { loaM: { value: 9.5, path: "design.length" } }, model: null, warnings: [] }) },
      {},
      withDefaults({}),
    );
    const a = await service.assess({ routeId: "puget" });
    expect(a.boat.loaM).toEqual({ value: 9.5, provenance: { kind: "signalK", path: "design.length" } });
  });

  it("reads the sources once per assessment", async () => {
    let calls = 0;
    const { service } = setup({
      boatSources: () => {
        calls += 1;
        return { signalK: {}, model: null, warnings: [] };
      },
    });
    await service.assess({ routeId: "puget" });
    expect(calls).toBe(1);
    await service.assess({ routeId: "puget" });
    expect(calls).toBe(2);
  });

  it("answers 409 with the LOA message when no source has a length", async () => {
    const { service } = setup({}, {}, withDefaults({}));
    const e = await failure(service.assess({ routeId: "puget" }));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/Boat length overall \(LOA\) is not set/);
  });
});

describe("serviceError", () => {
  it("is recognised by its guard, carries its status and is still an Error", () => {
    const e = serviceError(404, "x");
    expect(isServiceError(e)).toBe(true);
    expect(e).toBeInstanceOf(Error);
    expect(e.status).toBe(404);
    expect(e.message).toBe("x");
    expect(isServiceError(new Error("x"))).toBe(false);
    expect(isServiceError("x")).toBe(false);
  });
});

describe("createService.assess from here", () => {
  it("assesses the active route from the boat's position at the current time", async () => {
    const a = await setup().service.assess({ routeId: "puget", from: "here" });
    expect(a.inputs.departures).toEqual([new Date(T0).toISOString()]);
    expect(a.departures).toHaveLength(1);
    expect(a.departures[0]?.segments[0]?.start).toEqual(BOAT);
    expect(a.inputs.from).toEqual({ position: BOAT, routePointIndex: 2, reverse: false });
  });

  it("uses the active route when no route id is given", async () => {
    const a = await setup().service.assess({ from: "here" });
    expect(a.routeId).toBe("puget");
    expect(a.inputs.from?.routePointIndex).toBe(2);
  });

  it("a route that is not the active one joins at its nearest waypoint", async () => {
    const other = { ...HERE, activeRoute: { routeId: "elsewhere", name: null, reverse: true, nextPoint: PUGET[0] ?? null } };
    const a = await setup({ here: () => Promise.resolve(other) }).service.assess({ routeId: "puget", from: "here" });
    expect(a.inputs.from?.reverse).toBe(false);
    expect(a.inputs.from?.routePointIndex).toBeGreaterThanOrEqual(1);
    expect(a.inputs.from?.routePointIndex).toBeLessThanOrEqual(2);
  });

  it("falls back to the nearest waypoint when the server names no next point", async () => {
    const noNext = { ...HERE, activeRoute: { routeId: "puget", name: null, reverse: false, nextPoint: null } };
    const a = await setup({ here: () => Promise.resolve(noNext) }).service.assess({ from: "here" });
    expect(a.inputs.from?.reverse).toBe(false);
  });

  it("a fixed start replays the same points and time", async () => {
    const { service } = setup();
    const first = await service.assess({ routeId: "puget", from: "here" });
    const { position, routePointIndex, reverse } = first.inputs.from ?? { position: BOAT, routePointIndex: -1, reverse: false };
    const later = setup({ now: () => T0 + 5 * HOUR }).service;
    const again = await later.assess({
      routeId: "puget",
      from: { position, routePointIndex, reverse, departure: first.inputs.departures[0] ?? "" },
    });
    expect(again.inputs.from).toEqual(first.inputs.from);
    expect(again.inputs.departures).toEqual(first.inputs.departures);
    expect(again.departures[0]?.segments[0]).toEqual(first.departures[0]?.segments[0]);
  });

  it("no position is a 409", async () => {
    const e = await failure(setup({ here: () => Promise.resolve({ ...HERE, position: null }) }).service.assess({ from: "here" }));
    expect(e.status).toBe(409);
    expect(e.message).toBe("No position from the boat");
  });

  it("409s a boat too far from the route to join it, before fetching a forecast", async () => {
    const baltic: LatLon = { lat: 55, lon: 15 };
    const e = await failure(
      setup({ here: () => Promise.resolve({ ...HERE, position: baltic }) }, { status: 503 }).service.assess({ from: "here" }),
    );
    expect(e.status).toBe(409);
    expect(e.message).toMatch(
      /^The boat is \d+ nm from the point where it would join the route; the limit is 50 nm \(setting maxJoinNm\)$/,
    );
  });

  it("joins a boat just inside the limit and refuses one just outside, using the configured limit", async () => {
    const far: LatLon = { lat: (PUGET[2]?.lat ?? 0) + 0.5, lon: PUGET[2]?.lon ?? 0 };
    const at = (maxJoinNm: number) =>
      setup(
        { here: () => Promise.resolve({ ...HERE, position: far }) },
        {},
        withDefaults({ boat: { loaM: 11.25 }, maxJoinNm }),
      ).service.assess({
        from: "here",
      });
    expect((await at(40)).inputs.from?.position).toEqual(far);
    const e = await failure(at(20));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/the limit is 20 nm/);
  });

  it("no active route and no route id is a 409", async () => {
    const e = await failure(setup({ here: () => Promise.resolve({ ...HERE, activeRoute: null }) }).service.assess({ from: "here" }));
    expect(e.status).toBe(409);
    expect(e.message).toBe("No active route; pick a route");
  });

  it("an active route that has been deleted is a 404 naming it", async () => {
    const gone = { ...HERE, activeRoute: { routeId: "gone", name: "Old plan", reverse: false, nextPoint: null } };
    const e = await failure(setup({ here: () => Promise.resolve(gone) }).service.assess({ from: "here" }));
    expect(e.status).toBe(404);
    expect(e.message).toBe('The active route "Old plan" is not on the server');
    const unnamed = { ...HERE, activeRoute: { routeId: "gone", name: null, reverse: false, nextPoint: null } };
    const e2 = await failure(setup({ here: () => Promise.resolve(unnamed) }).service.assess({ from: "here" }));
    expect(e2.message).toBe('The active route "gone" is not on the server');
  });

  it("at the end of the route is a 400", async () => {
    const last = PUGET[PUGET.length - 1];
    const atEnd = { position: last ?? null, activeRoute: { ...HERE.activeRoute, nextPoint: last ?? null } as Here["activeRoute"] };
    const e = await failure(setup({ here: () => Promise.resolve(atEnd) }).service.assess({ from: "here" }));
    expect(e.status).toBe(400);
    expect(e.message).toBe("Already at the end of the route");
  });

  it("from and departures together are refused", async () => {
    const e = await failure(setup().service.assess({ routeId: "puget", from: "here", departures: [new Date(T0).toISOString()] }));
    expect(e.status).toBe(400);
  });

  it("an assessment without from still reads as before", async () => {
    const a = await setup().service.assess({ routeId: "puget" });
    expect(a.inputs.from).toBeUndefined();
    expect(a.departures[0]?.segments[0]?.start).toEqual(PUGET[0]);
  });
});

describe("createService.assess with tidal currents", () => {
  const flowingEast = (id: string, name: string, position: LatLon): FakeStation => ({
    id,
    name,
    position,
    vectorCapable: true,
    samples: steadyCurrent(T0, 120, Math.PI / 2, 1),
  });
  /** A station beside the route's second segment only. */
  const bySecondSegment = flowingEast("PCT1", "Possession Sound", { lat: 47.8, lon: -122.465 });
  const segmentCount = segmentRoute(PUGET, segmentMaxLengthM(5, 5, 60)).length;
  const currentLines = (warnings: readonly string[]): readonly string[] => warnings.filter((w) => /current/i.test(w));

  it("reports the current, with its numbers and station, on the segment beside the station only", async () => {
    const { api } = fakeCurrents([bySecondSegment]);
    const a = await setup({ currents: () => api }).service.assess({ routeId: "puget" });
    const segments = a.departures[0]?.segments ?? [];
    expect(segments.filter((s) => s.current !== undefined).map((s) => s.index)).toEqual([1]);
    expect(segments[1]?.current).toMatchObject({ source: { stationId: "PCT1", stationName: "Possession Sound", estimated: false } });
    const note = segments[1]?.notes.find((n) => n.startsWith("Current "));
    expect(note).toMatch(
      /^Current 1\.9 kn (with|against|across) the leg \(predicted, Possession Sound, 0\.\d nm away\): \d\.\d kn through the water, \d\.\d kn made good$/,
    );
    expect(currentLines(a.warnings)).toEqual([]);
  });

  it("assesses a route with no current, and no warning, when no service is running", async () => {
    const without = await setup().service.assess({ routeId: "puget" });
    expect(without.departures.flatMap((d) => d.segments).filter((s) => s.current !== undefined)).toEqual([]);
    expect(currentLines(without.warnings)).toEqual([]);
  });

  it("still succeeds when the service answers 503, with one warning and no current anywhere", async () => {
    const { api } = fakeCurrents([bySecondSegment], { rejectWith: 503 });
    const a = await setup({ currents: () => api }).service.assess({ routeId: "puget" });
    expect(currentLines(a.warnings)).toEqual(["Tidal currents could not list stations (status 503: tidal-currents has no currents)"]);
    expect(a.departures.flatMap((d) => d.segments).filter((s) => s.current !== undefined)).toEqual([]);
    expect(a.departures[0]?.segments.length).toBe(segmentCount);
  });

  it("reads each station once for a week of departures, over the window the forecast is read for", async () => {
    const { api, calls } = fakeCurrents([bySecondSegment]);
    const seen: { startMs: number; endMs: number }[] = [];
    const base = createOpenMeteoSource({ fetch: fakeFetch({ now: () => T0 }).fetch, now: () => T0, cacheMinutes: 60 });
    const source: SeaStateSource = {
      ...base,
      prepare: (mids, window) => {
        seen.push(window);
        return base.prepare(mids, window);
      },
    };
    const departures = Array.from({ length: 12 }, (_, i) => new Date(T0 + i * 12 * HOUR).toISOString());
    await setup({ currents: () => api, source }).service.assess({ routeId: "puget", departures });
    expect(calls().timelines).toHaveLength(1);
    expect(calls().find).toHaveLength(segmentCount);
    const [window] = seen;
    expect(seen).toHaveLength(1);
    expect(calls().timelines[0]).toEqual({
      id: "PCT1",
      startIso: new Date(window?.startMs ?? 0).toISOString(),
      endIso: new Date(window?.endMs ?? 0).toISOString(),
      stepMinutes: timelineStepMinutes((window?.endMs ?? 0) - (window?.startMs ?? 0)),
    });
  });

  /** Resolves once `count` callers have arrived, so a caller that waits before the next one starts can never get there. */
  const meeting = (count: number): { arrive: () => Promise<void>; arrived: () => number } => {
    let arrived = 0;
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return {
      arrive: async () => {
        arrived += 1;
        if (arrived >= count) open();
        await opened;
      },
      arrived: () => arrived,
    };
  };

  /** A service with a station at every query point; each answer waits until every midpoint has been asked about. */
  const everywhere = (): { api: CurrentsApi; asked: () => number; read: () => number } => {
    const searches = meeting(segmentCount);
    const reads = meeting(segmentCount);
    const api: CurrentsApi = {
      version: 1,
      findStations: async (lat, lon) => {
        await searches.arrive();
        return [{ id: `S${lat},${lon}`, name: "Here", type: "harmonic", distanceKm: 0.1, vectorCapable: true }];
      },
      getTimeline: async () => {
        await reads.arrive();
        return { estimated: false, timeline: steadyCurrent(T0, 120, Math.PI / 2, 1) };
      },
    };
    return { api, asked: searches.arrived, read: reads.arrived };
  };

  it("gives every segment of the route its current, with every midpoint and station asked about at once", async () => {
    const { api, asked, read } = everywhere();
    const a = await setup({ currents: () => api }).service.assess({ routeId: "puget" });
    expect(asked()).toBe(segmentCount);
    expect(read()).toBe(segmentCount);
    const segments = a.departures.flatMap((d) => d.segments);
    expect(segments).toHaveLength(segmentCount * a.departures.length);
    expect(segments.filter((s) => s.current === undefined)).toEqual([]);
  });
});

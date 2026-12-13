import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { PropertyValue, ResourceProvider, ServerAPI } from "@signalk/server-api";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import createPlugin, { type PluginDeps } from "../src/index";
import type { Assessment } from "../src/plugin/store";
import { fakeApp } from "./helpers/fakeApp";
import { fakeFetch, T0 } from "@route-comfort/open-meteo/test-support";
import { pluginRouter } from "./helpers/pluginRouter";
import { loadFixtureRoute } from "@route-comfort/route-timing/test-support";
import { fakeCurrents, currentsHistory, currentsRecord, steadyCurrent } from "./helpers/fakeCurrents";
import { fakePolarService, polarHistory, polarRecord } from "./helpers/polarManagement";

const ROUTE_ID = "a1b2c3d4-0000-4000-8000-000000000001";
const points = loadFixtureRoute("puget-sound");
/** The boat package's model list: the app's own data/ copy is a build product, and the packed bundle's path to it is checked by check-pack. */
const BOAT_MODELS_PATH = createRequire(__filename).resolve("@route-comfort/boat/data/sailboats.json");
/** The one thing a boat must give. */
const BOAT = { boat: { loaM: 11.25 } };

function setup(
  resources: Record<string, Record<string, unknown>> = {},
  appOver: Partial<ServerAPI> = {},
  depsOver: Partial<PluginDeps> = {},
) {
  const dataDir = mkdtempSync(join(tmpdir(), "route-comfort-"));
  const providers: ResourceProvider[] = [];
  const errors: string[] = [];
  const statuses: string[] = [];
  const written: { type: string; id: string }[] = [];
  const routes: Record<string, unknown> = {
    [ROUTE_ID]: {
      name: "Shilshole to Neah Bay",
      feature: { type: "Feature", geometry: { type: "LineString", coordinates: points.map((p) => [p.lon, p.lat]) } },
    },
    ...resources.routes,
  };
  const app = fakeApp({
    getDataDirPath: () => dataDir,
    registerResourceProvider: (p) => void providers.push(p),
    setPluginError: (m) => void errors.push(m),
    setPluginStatus: (m) => void statuses.push(m),
    resourcesApi: {
      getResource: (type: string, id: string) =>
        type === "routes" && routes[id] !== undefined
          ? Promise.resolve(routes[id] as object)
          : Promise.reject(Object.assign(new Error(`${type}/${id} not found`), { code: "ENOENT" })),
      setResource: (type: string, id: string) => Promise.resolve(void written.push({ type, id })),
      deleteResource: () => Promise.resolve(),
    } as never,
    ...appOver,
  });
  const plugin = createPlugin(app, {
    fetch: fakeFetch({ now: () => T0 }).fetch,
    now: () => T0,
    boatModelsPath: BOAT_MODELS_PATH,
    ...depsOver,
  });
  const router = pluginRouter();
  plugin.registerWithRouter?.(router);
  const http = express();
  http.use(express.json());
  http.use(router);
  return { plugin, http, providers, errors, statuses, written, dataDir };
}

afterEach(() => {
  vi.useRealTimers();
});

it("exposes a Signal K plugin with the settings schema", () => {
  const p = createPlugin(fakeApp());
  expect(p.id).toBe("signalk-route-comfort");
  expect(p.schema).toMatchObject({ properties: { boat: { type: "object" } } });
});

it("offers the 1,243 boat models in the settings schema", () => {
  const schema = createPlugin(fakeApp(), { boatModelsPath: BOAT_MODELS_PATH }).schema as {
    properties: { boat: { properties: { model: { enum: string[] } } } };
  };
  expect(schema.properties.boat.properties.model.enum).toHaveLength(1243);
});

describe("start", () => {
  it("registers the routeAssessments provider", () => {
    const { plugin, providers, errors, statuses } = setup();
    plugin.start(BOAT, () => undefined);
    expect(providers.map((p) => p.type)).toEqual(["routeAssessments"]);
    expect(errors).toEqual([]);
    expect(statuses.at(-1)).toMatch(/^Ready/);
  });

  it("serves POST /assess on a Signal K route, reading [lon, lat] coordinates", async () => {
    const { plugin, http, dataDir } = setup();
    plugin.start(BOAT, () => undefined);
    const res = await request(http).post("/assess").send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    const a = (res.body as { assessment: Assessment }).assessment;
    expect(a.routeName).toBe("Shilshole to Neah Bay");
    expect(a.departures[0]?.segments[0]?.start).toEqual(points[0]);
    // Stored under the plugin's data directory.
    expect(JSON.parse(gunzipSync(readFileSync(join(dataDir, "assessments", `${a.id}.json.gz`))).toString("utf8"))).toEqual(a);
  });

  it("404s a route the server does not have", async () => {
    const { plugin, http } = setup();
    plugin.start(BOAT, () => undefined);
    expect((await request(http).post("/assess").send({ routeId: "nope" })).status).toBe(404);
  });

  it("404s a route the server answers with nothing", async () => {
    const { plugin, http } = setup({}, { resourcesApi: { getResource: () => Promise.resolve(undefined) } as never });
    plugin.start(BOAT, () => undefined);
    const res = await request(http).post("/assess").send({ routeId: "gone" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'No route "gone"' });
  });

  it("400s a route resource without a usable line", async () => {
    const { plugin, http } = setup({ routes: { bad: { name: "bad", feature: { geometry: {} } } } });
    plugin.start(BOAT, () => undefined);
    const res = await request(http).post("/assess").send({ routeId: "bad" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "route needs at least two distinct points" });
  });

  it("reports a saved polarPath as no longer read, and keeps running", async () => {
    const { plugin, http, errors } = setup();
    plugin.start({ boat: { loaM: 11.25, polarPath: "/x.csv" } }, () => undefined);
    expect(errors).toEqual(["polarPath is no longer read: import the file into Polar Management and select it."]);
    expect((await request(http).post("/assess").send({ routeId: ROUTE_ID })).status).toBe(200);
  });

  it("reports bad settings by name", () => {
    const { plugin, errors } = setup();
    plugin.start({ boat: { loaM: 11.25, fallbackSpeedKn: 0 } }, () => undefined);
    expect(errors[0]).toMatch(/^Setting boat\.fallbackSpeedKn /);
  });

  it("does not call a missing length an error at start: Signal K may supply it at assessment", async () => {
    const { plugin, http, errors, statuses } = setup(
      {},
      {
        getSelfPath: (path: string) => (path === "design.length" ? { value: { overall: 9.5 } } : undefined),
      },
    );
    plugin.start({}, () => undefined);
    expect(errors).toEqual([]);
    expect(statuses.at(-1)).toMatch(/^Ready\./);
    expect(statuses.at(-1)).toContain("Boat length is not in the settings or the model; Signal K design.length is read when you assess.");
    expect((await request(http).post("/assess").send({ routeId: ROUTE_ID })).status).toBe(200);
  });

  it("still reports another bad setting when the length is missing, and keeps the length note", () => {
    const { plugin, errors } = setup();
    plugin.start({ boat: { draftM: -1 } }, () => undefined);
    expect(errors[0]).toMatch(/^Setting boat\.draftM /);
    expect(errors[0]).toContain("Boat length is not in the settings or the model; Signal K design.length is read when you assess.");
  });

  it("answers 409 to an assessment when no source has a length", async () => {
    const { plugin, http } = setup();
    plugin.start({}, () => undefined);
    const res = await request(http).post("/assess").send({ routeId: ROUTE_ID });
    expect(res.status).toBe(409);
    expect((res.body as { error: string }).error).toMatch(/Boat length overall \(LOA\) is not set/);
  });

  it("reads the boat from Signal K and the model once per assessment, never writing", async () => {
    const asked: string[] = [];
    const paths: Record<string, unknown> = {
      "design.draft": { value: { maximum: 1.42 } },
      "design.hullType": { value: "catamaran" },
    };
    const { plugin, http } = setup(
      {},
      {
        getSelfPath: (path: string) => {
          asked.push(path);
          return paths[path];
        },
      },
    );
    plugin.start({ boat: { model: "Crealock 37" } }, () => undefined);
    expect(asked).toEqual([]);
    const res = await request(http).post("/assess").send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    const a = (res.body as { assessment: Assessment }).assessment;
    expect(a.boat.loaM.provenance).toEqual({ kind: "model", model: "Crealock 37" });
    expect(a.boat.draftM.provenance).toEqual({ kind: "signalK", path: "design.draft" });
    expect(a.warnings).toContain("Signal K says this vessel is a catamaran; Route Comfort's assessments are for monohulls");
    expect(asked.filter((p) => p === "design.draft")).toHaveLength(1);
  });

  it("warns about an unknown boat model but keeps assessing", async () => {
    const { plugin, http } = setup();
    plugin.start({ boat: { loaM: 11.25, model: "Nope 99" } }, () => undefined);
    const res = await request(http).post("/assess").send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    expect((res.body as { assessment: Assessment }).assessment.warnings).toContain('Boat model "Nope 99" is not in the list; ignored');
  });

  it("reports an unreadable model file as a start error and runs with an empty list", async () => {
    const { plugin, http, errors } = setup({}, {}, { boatModelsPath: "/nonexistent/sailboats.json" });
    const model = (plugin.schema as { properties: { boat: { properties: { model: Record<string, unknown> } } } }).properties.boat.properties
      .model;
    expect(model).not.toHaveProperty("enum");
    expect(model.description).toMatch(/could not be read/);
    plugin.start(BOAT, () => undefined);
    expect(errors[0]).toMatch(/sailboats\.json/);
    expect((await request(http).post("/assess").send({ routeId: ROUTE_ID })).status).toBe(200);
  });

  it("reports a malformed model file as a start error", () => {
    const dir = mkdtempSync(join(tmpdir(), "route-comfort-"));
    const path = join(dir, "sailboats.json");
    writeFileSync(path, '{"boats": 5}');
    const { plugin, errors } = setup({}, {}, { boatModelsPath: path });
    plugin.start(BOAT, () => undefined);
    expect(errors[0]).toMatch(/sailboats\.json/);
  });

  it("warns about a retired threshold override but keeps running", () => {
    const { plugin, errors } = setup();
    plugin.start({ ...BOAT, tolerance: { overrides: { windCautionKn: 20 } } }, () => undefined);
    expect(errors).toEqual(["Threshold override windCautionKn is no longer used and was ignored"]);
  });

  it("draws on the chart only when asked, through notes and regions, and only if the setting allows it", async () => {
    const { plugin, http, written } = setup();
    plugin.start(
      { ...BOAT, writeFreeboard: true, tolerance: { preset: "conservative", overrides: { windWarningKn: 1 } } },
      () => undefined,
    );
    expect((await request(http).get("/capabilities")).body).toMatchObject({ chartDrawing: true });
    const res = await request(http).post("/assess").send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    expect(written).toEqual([]);
    const a = (res.body as { assessment: Assessment }).assessment;
    const departure = a.departures[0]?.summary.departure ?? "";
    expect((await request(http).post(`/assessments/${a.id}/chart`).send({ departure })).status).toBe(204);
    expect(written.length).toBeGreaterThan(0);
    expect(new Set(written.map((w) => w.type))).toEqual(new Set(["notes", "regions"]));
    expect((await request(http).delete(`/chart/${ROUTE_ID}`)).status).toBe(204);
  });

  it("refuses to draw when the setting is off, and says so", async () => {
    const { plugin, http, written } = setup();
    plugin.start(BOAT, () => undefined);
    expect((await request(http).get("/capabilities")).body).toMatchObject({ chartDrawing: false });
    const a = ((await request(http).post("/assess").send({ routeId: ROUTE_ID })).body as { assessment: Assessment }).assessment;
    const res = await request(http).post(`/assessments/${a.id}/chart`).send({ departure: a.departures[0]?.summary.departure });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Drawing on the chart is turned off in the plugin settings" });
    expect(written).toEqual([]);
  });
});

describe("stop", () => {
  it("leaves no timers behind", () => {
    vi.useFakeTimers();
    const { plugin } = setup();
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("answers 503 while stopped", async () => {
    const { plugin, http } = setup();
    expect((await request(http).post("/assess").send({ routeId: ROUTE_ID })).status).toBe(503);
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect((await request(http).get("/assessments")).status).toBe(503);
    expect((await request(http).get("/capabilities")).status).toBe(503);
  });
});

/** A server's property values: records every subscription, and for one name each listener, lets a test deliver a history, counts unsubscribes. */
function propertyFeed(name: string, historyOf: (...records: readonly PropertyValue[]) => readonly unknown[]) {
  const names: string[] = [];
  const listeners: ((history: (PropertyValue | undefined)[]) => void)[] = [];
  const counts = { unsubscribed: 0 };
  const onPropertyValues: ServerAPI["onPropertyValues"] = (subscribed, cb) => {
    names.push(subscribed);
    if (subscribed !== name) return () => undefined;
    listeners.push(cb);
    return () => {
      counts.unsubscribed += 1;
    };
  };
  const deliver = (...records: readonly PropertyValue[]): void => {
    listeners.forEach((cb) => {
      cb(historyOf(...records) as (PropertyValue | undefined)[]);
    });
  };
  return { names, listeners, counts, onPropertyValues, deliver };
}

const polarFeed = () => propertyFeed("polarManagement", polarHistory);
const currentsFeed = () => propertyFeed("currentsApi", currentsHistory);

describe("Polar Management", () => {
  const assess = async (http: ReturnType<typeof setup>["http"]): Promise<Assessment> =>
    ((await request(http).post("/assess").send({ routeId: ROUTE_ID })).body as { assessment: Assessment }).assessment;
  const NOT_INSTALLED = "Polar Management is not installed: the boat sails at the fixed 5.0 kn";

  it("subscribes to its property once when it starts, and unsubscribes when it stops", () => {
    const feed = polarFeed();
    const { plugin } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    expect(feed.names).toEqual(["polarManagement", "currentsApi"]);
    expect(feed.counts.unsubscribed).toBe(0);
    void plugin.stop();
    expect(feed.counts.unsubscribed).toBe(1);
  });

  it("assesses at the fixed speed with a warning until a record arrives", async () => {
    const feed = polarFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    const a = await assess(http);
    expect(a.warnings).toContain(NOT_INSTALLED);
    expect("polar" in a).toBe(false);
  });

  it("times the next assessment from a record delivered after start", async () => {
    const feed = polarFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(polarRecord(fakePolarService()));
    const a = await assess(http);
    expect(a.polar).toEqual({ name: "Fixture polar", provider: "Polar Management", performanceFactor: 1 });
    expect(a.warnings).not.toContain(NOT_INSTALLED);
  });

  it("uses a record that was already there when it started", async () => {
    const { plugin, http } = setup(
      {},
      {
        onPropertyValues: (_name, cb) => {
          cb(polarHistory(polarRecord(fakePolarService())) as (PropertyValue | undefined)[]);
          return () => undefined;
        },
      },
    );
    plugin.start(BOAT, () => undefined);
    expect((await assess(http)).polar?.name).toBe("Fixture polar");
  });

  it("ignores a delivery after it has stopped, without throwing", async () => {
    const feed = polarFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect(() => {
      feed.deliver(polarRecord(fakePolarService()));
    }).not.toThrow();
    plugin.start(BOAT, () => undefined);
    // The listener from the first run is gone: only the second run's listener may set the service.
    const [first] = feed.listeners;
    first?.(polarHistory(polarRecord(fakePolarService())) as (PropertyValue | undefined)[]);
    expect("polar" in (await assess(http))).toBe(false);
  });

  it("replaces the service when a newer record arrives after a restart", async () => {
    const feed = polarFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.listeners[0]?.(polarHistory(polarRecord(fakePolarService({ performanceFactor: 1 }))) as (PropertyValue | undefined)[]);
    void plugin.stop();
    plugin.start(BOAT, () => undefined);
    feed.listeners[1]?.(
      polarHistory(polarRecord(fakePolarService({ performanceFactor: 1 })), polarRecord(fakePolarService({ performanceFactor: 0.9 }))) as (
        PropertyValue | undefined
      )[],
    );
    expect((await assess(http)).polar?.performanceFactor).toBe(0.9);
  });

  it("goes back to the fixed speed when the newest record says it is unavailable", async () => {
    const feed = polarFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(polarRecord(fakePolarService()), polarRecord(fakePolarService({ available: false })));
    const a = await assess(http);
    expect(a.warnings).toContain(NOT_INSTALLED);
    expect("polar" in a).toBe(false);
  });

  it("subscribes only once when started twice without a stop, dropping the earlier subscription", () => {
    const feed = polarFeed();
    const { plugin } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    plugin.start(BOAT, () => undefined);
    expect(feed.counts.unsubscribed).toBe(1);
  });
});

describe("tidal-currents", () => {
  const assess = async (http: ReturnType<typeof setup>["http"]): Promise<Assessment> =>
    ((await request(http).post("/assess").send({ routeId: ROUTE_ID })).body as { assessment: Assessment }).assessment;
  /** Water flowing east at 1 m/s, from a station by the route's second segment. */
  const stationBySecondSegment = (name = "Possession Sound") => ({
    id: "PCT1",
    name,
    position: { lat: 47.8, lon: -122.465 },
    vectorCapable: true,
    samples: steadyCurrent(T0, 120, Math.PI / 2, 1),
  });
  const secondSegment = (a: Assessment) => a.departures[0]?.segments[1];

  it("subscribes to its property once when it starts, and unsubscribes when it stops", () => {
    const feed = currentsFeed();
    const { plugin } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    expect(feed.names.filter((n) => n === "currentsApi")).toHaveLength(1);
    expect(feed.counts.unsubscribed).toBe(0);
    void plugin.stop();
    expect(feed.counts.unsubscribed).toBe(1);
  });

  it("leaves the outputs as they were, with no warning, when no record has arrived", async () => {
    const feed = currentsFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    const a = await assess(http);
    expect(a.warnings.filter((w) => /current/i.test(w))).toEqual([]);
    expect(a.departures.flatMap((d) => d.segments).filter((s) => "current" in s)).toEqual([]);
  });

  it("times the next assessment with a record delivered after start", async () => {
    const feed = currentsFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(currentsRecord(fakeCurrents([stationBySecondSegment()]).api));
    const a = await assess(http);
    expect(secondSegment(a)?.current?.source.stationName).toBe("Possession Sound");
    expect(secondSegment(a)?.notes.some((n) => /^Current /.test(n))).toBe(true);
  });

  it("uses a record that was already there when it started", async () => {
    const api = fakeCurrents([stationBySecondSegment()]).api;
    const { plugin, http } = setup(
      {},
      {
        onPropertyValues: (name, cb) => {
          if (name === "currentsApi") cb(currentsHistory(currentsRecord(api)) as (PropertyValue | undefined)[]);
          return () => undefined;
        },
      },
    );
    plugin.start(BOAT, () => undefined);
    expect(secondSegment(await assess(http))?.current).toBeDefined();
  });

  it("ignores a delivery after it has stopped, without throwing", async () => {
    const feed = currentsFeed();
    const api = fakeCurrents([stationBySecondSegment()]).api;
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect(() => {
      feed.deliver(currentsRecord(api));
    }).not.toThrow();
    plugin.start(BOAT, () => undefined);
    // The listener from the first run is gone: only the second run's listener may set the service.
    feed.listeners[0]?.(currentsHistory(currentsRecord(api)) as (PropertyValue | undefined)[]);
    expect(secondSegment(await assess(http))?.current).toBeUndefined();
  });

  it("replaces the service when a newer record arrives", async () => {
    const feed = currentsFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(
      currentsRecord(fakeCurrents([stationBySecondSegment("Old Station")]).api),
      currentsRecord(fakeCurrents([stationBySecondSegment("New Station")]).api),
    );
    expect(secondSegment(await assess(http))?.current?.source.stationName).toBe("New Station");
  });

  it("goes back to no currents, with no warning, when the newest record is empty", async () => {
    const feed = currentsFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(currentsRecord(fakeCurrents([stationBySecondSegment()]).api), currentsRecord(undefined));
    const a = await assess(http);
    expect(secondSegment(a)?.current).toBeUndefined();
    expect(a.warnings.filter((w) => /current/i.test(w))).toEqual([]);
  });

  it("treats a newest record that is not version 1 as no service", async () => {
    const feed = currentsFeed();
    const { plugin, http } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    feed.deliver(currentsRecord(fakeCurrents([stationBySecondSegment()]).api), currentsRecord({ version: 2 } as never));
    expect(secondSegment(await assess(http))?.current).toBeUndefined();
  });

  it("subscribes only once when started twice without a stop, dropping the earlier subscription", () => {
    const feed = currentsFeed();
    const { plugin } = setup({}, { onPropertyValues: feed.onPropertyValues });
    plugin.start(BOAT, () => undefined);
    plugin.start(BOAT, () => undefined);
    expect(feed.counts.unsubscribed).toBe(1);
  });
});

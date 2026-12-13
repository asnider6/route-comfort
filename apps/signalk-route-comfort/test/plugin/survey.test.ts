import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LatLon } from "@route-comfort/kernel";
import type { Here } from "../../src/plugin/here";
import { createService, isServiceError, type ServiceDeps, type ServiceError } from "../../src/plugin/service";
import { withDefaults, type PluginSettings } from "../../src/plugin/settings";
import { createStore } from "../../src/plugin/store";
import { MAX_SURVEY_SEGMENT_DEPARTURES, type SurveyCell } from "../../src/plugin/survey";
import { segmentMaxLengthM } from "@route-comfort/route-timing";
import { createOpenMeteoSource, type SeaStateSource } from "@route-comfort/open-meteo";
import { fakeFetch, HOUR, T0 } from "@route-comfort/open-meteo/test-support";
import { loadFixtureRoute } from "@route-comfort/route-timing/test-support";
import { readSpeedModel } from "../../src/plugin/polarManagement";
import { fakePolarService } from "../helpers/polarManagement";
import { fakeCurrents, steadyCurrent } from "../helpers/fakeCurrents";

const PUGET = loadFixtureRoute("puget-sound");
const ROUTES: Record<string, { name: string | null; points: LatLon[] }> = {
  puget: { name: "Shilshole to Neah Bay", points: PUGET },
  strait: { name: "The strait", points: PUGET.slice(-3) },
  sound: { name: "The sound", points: PUGET.slice(0, 3) },
  baltic: {
    name: "Across the world",
    points: [
      { lat: 55, lon: 15 },
      { lat: 55.2, lon: 15.2 },
    ],
  },
};
const SETTINGS = withDefaults({ boat: { loaM: 11.25 } });
const T0_ISO = new Date(T0).toISOString();

/** A little off the track between the second and third waypoints. */
const BOAT: LatLon = {
  lat: ((PUGET[1]?.lat ?? 0) + (PUGET[2]?.lat ?? 0)) / 2 + 0.001,
  lon: ((PUGET[1]?.lon ?? 0) + (PUGET[2]?.lon ?? 0)) / 2,
};
const HERE: Here = {
  position: BOAT,
  activeRoute: { routeId: "puget", name: "Shilshole to Neah Bay", reverse: false, nextPoint: PUGET[2] ?? null },
};

function setup(over: Partial<ServiceDeps> = {}) {
  const now = (): number => T0;
  const fake = fakeFetch({ now });
  const store = createStore(mkdtempSync(join(tmpdir(), "route-comfort-")));
  const service = createService({
    freeboard: { write: () => Promise.resolve(), clear: () => Promise.resolve() },
    getRoute: (id) => Promise.resolve(ROUTES[id]),
    source: createOpenMeteoSource({ fetch: fake.fetch, now, cacheMinutes: 60 }),
    store,
    settings: () => SETTINGS,
    speedModel: () => readSpeedModel(fakePolarService(), 5),
    currents: () => undefined,
    boatSources: () => ({ signalK: {}, model: null, warnings: [] }),
    now,
    here: () => Promise.resolve(HERE),
    ...over,
  });
  return { service, store, urls: fake.urls };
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

const summaryOf = (c: SurveyCell | undefined) => (c !== undefined && "summary" in c ? c.summary : undefined);
const totalHours = (c: SurveyCell | undefined): number => summaryOf(c)?.totalHours ?? Number.NaN;
/** The latitude,longitude pairs each request on this path asked for. */
const coordsRequested = (urls: readonly string[], path: string): string[] =>
  urls
    .map((u) => new URL(u))
    .filter((u) => u.pathname === path)
    .flatMap((u) => {
      const lats = (u.searchParams.get("latitude") ?? "").split(",");
      const lons = (u.searchParams.get("longitude") ?? "").split(",");
      return lats.map((lat, i) => `${lat},${lons[i] ?? ""}`);
    });

describe("createService.survey", () => {
  it("one column per route, in the order asked, from here", async () => {
    const survey = await setup().service.survey({ routeIds: ["strait", "puget"], from: "here" });
    expect(survey.cells.map((c) => c.routeId)).toEqual(["strait", "puget"]);
    expect(survey.cells.map((c) => c.departure)).toEqual([T0_ISO, T0_ISO]);
    const [strait, puget] = survey.cells;
    expect(puget).toMatchObject({
      routeName: "Shilshole to Neah Bay",
      start: { position: BOAT, departure: T0_ISO, routePointIndex: 2, reverse: false },
    });
    expect(strait).toMatchObject({ routeName: "The strait", start: { position: BOAT, departure: T0_ISO, reverse: false } });
    expect(strait && "start" in strait ? strait.start?.routePointIndex : undefined).toBeGreaterThanOrEqual(0);
    expect(survey.advisory).toMatch(/^Advisory only\. Based on the Open-Meteo forecast/);
    expect(survey.forecast.provider).toBe("Open-Meteo");
    expect(survey.warnings).toEqual([]);
  });

  it("in port, from each route's first point, with no start", async () => {
    const departure = new Date(T0 + 6 * HOUR).toISOString();
    const survey = await setup().service.survey({ routeIds: ["puget"], from: { departures: [departure, T0_ISO] } });
    expect(survey.cells.map((c) => c.departure)).toEqual([departure, T0_ISO]);
    for (const c of survey.cells) expect(c).toMatchObject({ start: null, summary: { departure: c.departure } });
  });

  it("passage differences are across the routes", async () => {
    const survey = await setup().service.survey({ routeIds: ["puget", "strait"], from: "here" });
    const [a, b] = survey.cells;
    const fastest = Math.min(totalHours(a), totalHours(b));
    expect(summaryOf(a)?.slowerThanFastestHours).toBeCloseTo(totalHours(a) - fastest, 9);
    expect(summaryOf(b)?.slowerThanFastestHours).toBeCloseTo(totalHours(b) - fastest, 9);
    expect([summaryOf(a)?.slowerThanFastestHours, summaryOf(b)?.slowerThanFastestHours]).toContain(0);
  });

  it("a route that can't be read is an error cell in its place", async () => {
    const survey = await setup().service.survey({ routeIds: ["puget", "deleted", "strait"], from: "here" });
    expect(survey.cells.map((c) => c.routeId)).toEqual(["puget", "deleted", "strait"]);
    expect(survey.cells[1]).toEqual({ routeId: "deleted", routeName: null, departure: T0_ISO, error: 'No route "deleted"' });
    expect(summaryOf(survey.cells[0])).toBeDefined();
    expect(summaryOf(survey.cells[2])).toBeDefined();
  });

  it("a route the boat is past the end of is an error cell", async () => {
    const last = PUGET[PUGET.length - 1] as LatLon;
    const here = (): Promise<Here> => Promise.resolve({ ...HERE, position: last });
    // The active route's next point is mid-route, so the join is well over the default limit from the boat.
    const settings = (): PluginSettings => withDefaults({ boat: { loaM: 11.25 }, maxJoinNm: 500 });
    const survey = await setup({ here, settings }).service.survey({ routeIds: ["strait", "puget"], from: "here" });
    expect(survey.cells[0]).toMatchObject({ routeId: "strait", error: "Already at the end of the route" });
    expect(summaryOf(survey.cells[1])).toBeDefined();
  });

  it("no route can be read is a 400, before any forecast is fetched", async () => {
    const { service, urls } = setup();
    const e = await failure(service.survey({ routeIds: ["deleted"], from: "here" }));
    expect(e.status).toBe(400);
    expect(e.message).toBe('No route could be assessed: No route "deleted"');
    expect(urls).toEqual([]);
  });

  it("fetches the forecast once for all routes", async () => {
    const ids = ["puget", "strait", "sound"];
    const together = setup();
    await together.service.survey({ routeIds: ids, from: { departures: [T0_ISO] } });
    const pathsOf = (urls: readonly string[]): string[] => urls.map((u) => new URL(u).pathname);
    expect(pathsOf(together.urls).filter((p) => p === "/v1/marine")).toHaveLength(1);
    expect(pathsOf(together.urls).filter((p) => p === "/v1/forecast")).toHaveLength(1);
    const asked = coordsRequested(together.urls, "/v1/marine");
    expect(new Set(asked).size).toBe(asked.length);

    // The same points as the routes asked for one at a time.
    const apart = await ids.reduce(async (acc, routeId) => {
      const one = setup();
      await one.service.assess({ routeId, departures: [T0_ISO] });
      return [...(await acc), ...coordsRequested(one.urls, "/v1/marine")];
    }, Promise.resolve<string[]>([]));
    expect(new Set(asked)).toEqual(new Set(apart));
  });

  it("stores nothing", async () => {
    const { service, store } = setup();
    await service.survey({ routeIds: ["puget", "strait"], from: "here" });
    expect(await store.list({})).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ["more than 8 routes", { routeIds: Array.from({ length: 9 }, (_, i) => `r${i}`), from: "here" }, "at most 8 routes at a time, got 9"],
    [
      "more than 64 departures",
      { routeIds: ["puget"], from: { departures: Array.from({ length: 65 }, () => T0_ISO) } },
      "at most 64 departures at a time, got 65",
    ],
    [
      "routes and departures both many",
      { routeIds: ["puget", "strait"], from: { departures: [T0_ISO, T0_ISO] } },
      "Compare several routes from one start, or one route at several departures, not both",
    ],
    ["no routes", { routeIds: [], from: "here" }, "routeIds must list at least one route id"],
    ["a route listed twice", { routeIds: ["puget", "puget"], from: "here" }, 'routeIds lists "puget" twice'],
  ])("400s %s", async (_, req, expected) => {
    const e = await failure(setup().service.survey(req as Parameters<ReturnType<typeof setup>["service"]["survey"]>[0]));
    expect(e.status).toBe(400);
    expect(e.message).toBe(expected);
  });

  it("409s from here with no position from the boat", async () => {
    const here = (): Promise<Here> => Promise.resolve({ position: null, activeRoute: null });
    const e = await failure(setup({ here }).service.survey({ routeIds: ["puget"], from: "here" }));
    expect(e.status).toBe(409);
    expect(e.message).toBe("No position from the boat");
  });

  it("a route the boat is too far from is an error cell, not a failed survey", async () => {
    const survey = await setup().service.survey({ routeIds: ["baltic", "puget"], from: "here" });
    const [far] = survey.cells;
    expect(far).toMatchObject({ routeId: "baltic" });
    expect(far !== undefined && "error" in far ? far.error : "").toMatch(
      /^The boat is \d+ nm from the point where it would join the route/,
    );
    expect(summaryOf(survey.cells[1])).toBeDefined();
  });

  it("runs one at a time with assessments", async () => {
    const { service } = setup();
    const running = service.assess({ routeId: "puget" });
    const e = await failure(service.survey({ routeIds: ["puget"], from: "here" }));
    expect(e.status).toBe(429);
    expect(e.message).toBe("An assessment is already running; try again when it finishes");
    await running;
    expect(summaryOf((await service.survey({ routeIds: ["puget"], from: "here" })).cells[0])).toBeDefined();
  });

  it("applies the tolerance, and a bad preset is the same 400 as an assessment", async () => {
    const { service } = setup();
    const surveyed = await service.survey({ routeIds: ["puget"], from: { departures: [T0_ISO] }, tolerance: { preset: "conservative" } });
    const assessed = await service.assess({ routeId: "puget", departures: [T0_ISO], tolerance: { preset: "conservative" } });
    expect(summaryOf(surveyed.cells[0])).toEqual(assessed.departures[0]?.summary);
    const byDefault = await service.survey({ routeIds: ["puget"], from: { departures: [T0_ISO] } });
    expect(summaryOf(byDefault.cells[0])).not.toEqual(summaryOf(surveyed.cells[0]));

    const bad = { preset: "reckless" } as never;
    const fromAssess = await failure(service.assess({ routeId: "puget", tolerance: bad }));
    const fromSurvey = await failure(service.survey({ routeIds: ["puget"], from: "here", tolerance: bad }));
    expect(fromSurvey.status).toBe(400);
    expect(fromSurvey.message).toBe(fromAssess.message);
  });
});

const SEGMENT_M = segmentMaxLengthM(SETTINGS.segmentMaxNm, SETTINGS.boat.fallbackSpeedKn, SETTINGS.segmentMaxMinutes);
const M_PER_DEG_LAT = 111_195;

/** A straight north-south route that the default segment length cuts into exactly `segments` segments. */
const routeOfSegments = (segments: number): { name: string | null; points: LatLon[] } => ({
  name: null,
  points: [
    { lat: 40, lon: -125 },
    { lat: 40 + ((segments - 0.5) * SEGMENT_M) / M_PER_DEG_LAT, lon: -125 },
  ],
});

/** A source that counts its prepare calls and knows no conditions. */
const countingSource = () => {
  const calls: number[] = [];
  const source: SeaStateSource = {
    prepare: (points) => {
      calls.push(points.length);
      return Promise.resolve({
        lookup: () => undefined,
        meta: { provider: "test", models: [], runs: [], runTime: null, fetchedAt: T0_ISO },
      });
    },
  };
  return { source, calls };
};

describe("survey compute budget", () => {
  it("refuses a survey over the compute budget before fetching any forecast", async () => {
    const { source, calls } = countingSource();
    const departures = Array.from({ length: 64 }, (_, i) => new Date(T0 + i * HOUR).toISOString());
    const { service } = setup({ source, getRoute: () => Promise.resolve(routeOfSegments(300)) });
    const e = await failure(service.survey({ routeIds: ["long"], from: { departures } }));
    expect(e.status).toBe(400);
    expect(e.message).toBe(
      `Too much to compute at once: 300 segments × 64 departures; at most ${MAX_SURVEY_SEGMENT_DEPARTURES}. ` +
        "Ask for fewer departures, or use longer segments (segmentMaxNm).",
    );
    expect(e.message).toContain("at most 16000.");
    expect(calls).toEqual([]);
  });

  it("counts the budget across routes", async () => {
    const { source, calls } = countingSource();
    const ids = Array.from({ length: 8 }, (_, i) => `r${i}`);
    const { service } = setup({ source, getRoute: () => Promise.resolve(routeOfSegments(100)) });
    const survey = await service.survey({ routeIds: ids, from: { departures: [T0_ISO] } });
    expect(survey.cells).toHaveLength(8);
    expect(calls).toEqual([800]);
  });
});

describe("createService.survey with tidal currents", () => {
  const from = { departures: [T0_ISO] };
  /** At the waypoint the sound and the strait share, flowing west hard enough to change both passages. */
  const atSharedWaypoint = {
    id: "PCT2",
    name: "Point Wilson",
    position: PUGET[2] ?? { lat: 0, lon: 0 },
    vectorCapable: true,
    samples: steadyCurrent(T0, 120, (3 * Math.PI) / 2, 1.5),
  };
  const settings = withDefaults({ boat: { loaM: 11.25 }, currents: { maxStationDistanceNm: 3 } });

  it("reads a station shared by two routes once, and times both with it", async () => {
    const { api, calls } = fakeCurrents([atSharedWaypoint]);
    const without = await setup({ settings: () => settings }).service.survey({ routeIds: ["sound", "strait"], from });
    const survey = await setup({ settings: () => settings, currents: () => api }).service.survey({ routeIds: ["sound", "strait"], from });
    expect(calls().timelines.map((t) => t.id)).toEqual(["PCT2"]);
    expect(survey.warnings).toEqual([]);
    expect(totalHours(survey.cells[0])).not.toBe(totalHours(without.cells[0]));
    expect(totalHours(survey.cells[1])).not.toBe(totalHours(without.cells[1]));
  });

  it("still answers when the service is unavailable, with one warning", async () => {
    const { api } = fakeCurrents([atSharedWaypoint], { rejectWith: 503 });
    const survey = await setup({ currents: () => api }).service.survey({ routeIds: ["sound", "strait"], from });
    expect(survey.warnings.filter((w) => /current/i.test(w))).toHaveLength(1);
    expect(survey.cells.map((c) => totalHours(c)).every(Number.isFinite)).toBe(true);
  });
});

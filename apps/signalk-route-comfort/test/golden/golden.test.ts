/**
 * The plugin's outputs for both fixture routes, recorded as golden files in test/golden/baseline.
 * `UPDATE_GOLDEN=1 pnpm test test/golden` (from the repository root) records them; without it the outputs are compared to the recording.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { CourseInfo, ResourceProvider, ServerAPI } from "@signalk/server-api";
import express from "express";
import { fixtureRouteResource } from "@route-comfort/route-timing/test-support";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/core/limits";
import createPlugin from "../../src/index";
import type { Assessment } from "../../src/plugin/store";
import type { Survey } from "../../src/plugin/survey";
import { marineForecastEndMs } from "@route-comfort/open-meteo";
import { weekGrid } from "../../web/week";
import { fakeApp } from "../helpers/fakeApp";
import { fakeFetch, HOUR, T0 } from "@route-comfort/open-meteo/test-support";
import { pluginRouter } from "../helpers/pluginRouter";
import { BASELINE_DIR, matchBaseline, UPDATE_GOLDEN, useFakeWallClock } from "./support";

const PUGET = "a1b2c3d4-0000-4000-8000-000000000001";
const NEWPORT = "a1b2c3d4-0000-4000-8000-000000000002";
const fixtureJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(__dirname, "../fixtures", path), "utf8")) as Record<string, unknown>;
const ROUTES: Record<string, Record<string, unknown>> = {
  [PUGET]: fixtureRouteResource("puget-sound"),
  [NEWPORT]: fixtureRouteResource("offshore-newport"),
};

/** The PS37 the end-to-end tests assess. */
const SETTINGS = {
  boat: {
    loaM: 11.25,
    lwlM: 8.46,
    beamM: 3.3,
    draftM: 1.68,
    displacementKg: 7257,
    ballastKg: 2812,
    designYear: 1978,
    keelType: "fin",
    designCategory: "A",
  },
};

/** The same boat, timed with the fixture polar. */
const POLAR_SETTINGS = {
  boat: { ...SETTINGS.boat, polarPath: join(__dirname, "../../../../packages/route-timing/test/fixtures/polars/test.csv") },
};

/** The polar's path is a machine path: it stays out of the recording. */
const withoutPolarPath = (body: unknown): unknown => {
  const b = body as { assessment: { inputs: { boat: Record<string, unknown> } } };
  const { polarPath: _polarPath, ...boat } = b.assessment.inputs.boat;
  return { ...b, assessment: { ...b.assessment, inputs: { ...b.assessment.inputs, boat } } };
};

interface Written {
  readonly type: string;
  readonly id: string;
  readonly value: unknown;
}

/** Midway between Point Wilson and Port Angeles on the Puget Sound route, steering for Port Angeles. */
const POSITION = { latitude: 48.1425, longitude: -123.08 };
const activeCourse = (): CourseInfo => {
  const course = fixtureJson("course/active-route.json") as unknown as CourseInfo;
  return {
    ...course,
    activeRoute: { ...course.activeRoute, href: `/resources/routes/${PUGET}`, name: "Shilshole to Neah Bay (fixture)", pointIndex: 3 },
    nextPoint: { ...course.nextPoint, position: { latitude: 48.135, longitude: -123.41 } },
  } as unknown as CourseInfo;
};

function setup(settings: Record<string, unknown> = SETTINGS, dataDir: string = mkdtempSync(join(tmpdir(), "route-comfort-golden-"))) {
  const written: Written[] = [];
  const app = fakeApp({
    getDataDirPath: () => dataDir,
    registerResourceProvider: (_p: ResourceProvider) => undefined,
    getSelfPath: (path: string) => (path === "navigation.position" ? { value: POSITION } : undefined),
    getCourse: () => Promise.resolve(activeCourse()),
    resourcesApi: {
      getResource: (type: string, id: string) =>
        type === "routes" && ROUTES[id] !== undefined
          ? Promise.resolve(ROUTES[id] as object)
          : Promise.reject(Object.assign(new Error(`${type}/${id} not found`), { code: "ENOENT" })),
      setResource: (type: string, id: string, value: unknown) => Promise.resolve(void written.push({ type, id, value })),
      deleteResource: () => Promise.resolve(),
    } as never,
  } satisfies Partial<ServerAPI>);
  const plugin = createPlugin(app, { fetch: fakeFetch({ now: () => T0 }).fetch, now: () => T0 });
  const router = pluginRouter();
  plugin.registerWithRouter?.(router);
  plugin.start(settings, () => undefined);
  const http = express();
  http.use(express.json());
  http.use(router);
  return { http, dataDir, written };
}

type Http = ReturnType<typeof setup>["http"];

const post = async (http: Http, path: string, body: object): Promise<unknown> => {
  const res = await request(http).post(path).send(body);
  expect(res.status).toBe(200);
  return res.body;
};
const get = async (http: Http, path: string): Promise<unknown> => {
  const res = await request(http).get(path);
  expect(res.status).toBe(200);
  return res.body;
};

/** The id the stored baseline is recorded under, so a re-record writes the same file. */
const STORED_ID = "a1b2c3d4-0000-4000-8000-0000000000aa";

/** Copies the assessment a run stored into the baseline, under STORED_ID instead of the id that run generated. */
const recordStore = (from: string, to: string): void => {
  const [file, ...others] = readdirSync(from).filter((f) => f.endsWith(".json.gz"));
  expect(file).toBeDefined();
  expect(others).toEqual([]);
  const id = (file ?? "").replace(/\.json\.gz$/, "");
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  writeFileSync(
    join(to, `${STORED_ID}.json.gz`),
    gzipSync(
      gunzipSync(readFileSync(join(from, file ?? "")))
        .toString("utf8")
        .replaceAll(id, STORED_ID),
    ),
  );
};

const isoAt = (ms: number): string => new Date(ms).toISOString();

describe("golden outputs", () => {
  useFakeWallClock();

  it("assess-puget", async () => {
    matchBaseline("assess-puget", await post(setup().http, "/assess", { routeId: PUGET }));
  });

  it("assess-newport", async () => {
    matchBaseline("assess-newport", await post(setup().http, "/assess", { routeId: NEWPORT }));
  });

  it("assess-puget-polar", async () => {
    matchBaseline("assess-puget-polar", withoutPolarPath(await post(setup(POLAR_SETTINGS).http, "/assess", { routeId: PUGET })));
  });

  it("assess-newport-polar", async () => {
    matchBaseline("assess-newport-polar", withoutPolarPath(await post(setup(POLAR_SETTINGS).http, "/assess", { routeId: NEWPORT })));
  });

  it("assess-puget-conservative", async () => {
    const tolerance = { preset: "conservative", overrides: { windWarningKn: 20 } };
    matchBaseline("assess-puget-conservative", await post(setup().http, "/assess", { routeId: PUGET, tolerance }));
  });

  it("here-puget", async () => {
    matchBaseline("here-puget", await post(setup().http, "/assess", { from: "here" }));
  });

  it("survey-departures", async () => {
    const { http } = setup();
    const departures = [0, 6, 12, 24].map((h) => isoAt(T0 + h * HOUR));
    matchBaseline("survey-departures", {
      puget: await post(http, "/survey", { routeIds: [PUGET], from: { departures } }),
      newport: await post(http, "/survey", { routeIds: [NEWPORT], from: { departures } }),
    });
  });

  it("survey-routes", async () => {
    const from = { departures: [isoAt(T0)] };
    matchBaseline("survey-routes", await post(setup().http, "/survey", { routeIds: [PUGET, NEWPORT], from }));
  });

  it("survey-week", async () => {
    const count = Math.min(64, Math.floor((marineForecastEndMs(T0) - T0) / (3 * HOUR)) + 1);
    const departures = Array.from({ length: count }, (_, i) => isoAt(T0 + i * 3 * HOUR));
    const survey = (await post(setup().http, "/survey", { routeIds: [PUGET], from: { departures } })) as Survey;
    matchBaseline("survey-week", survey);
    matchBaseline("survey-week-grid", weekGrid(survey, DEFAULT_LIMITS, "UTC"));
  });

  it("chart-puget", async () => {
    const { http, written } = setup({ ...SETTINGS, writeFreeboard: true });
    // A tolerance this tight flags the whole route, so there is something to draw.
    const tolerance = { preset: "conservative", overrides: { windWarningKn: 1 } };
    const { assessment } = (await post(http, "/assess", { routeId: PUGET, tolerance })) as { assessment: Assessment };
    const departure = assessment.departures[0]?.summary.departure ?? "";
    expect((await request(http).post(`/assessments/${assessment.id}/chart`).send({ departure })).status).toBe(204);
    expect(written.length).toBeGreaterThan(0);
    matchBaseline("chart-puget", { departure, written });
  });

  it("capabilities", async () => {
    matchBaseline("capabilities", await get(setup().http, "/capabilities"));
  });

  it("stored-assessment", async () => {
    const storeDir = join(BASELINE_DIR, "store");
    if (UPDATE_GOLDEN) {
      const recorded = setup();
      await post(recorded.http, "/assess", { routeId: PUGET });
      recordStore(join(recorded.dataDir, "assessments"), storeDir);
    }
    const dataDir = mkdtempSync(join(tmpdir(), "route-comfort-golden-"));
    cpSync(storeDir, join(dataDir, "assessments"), { recursive: true });
    const { http } = setup(SETTINGS, dataDir);
    const id = readdirSync(storeDir)
      .find((f) => f.endsWith(".json.gz"))
      ?.replace(/\.json\.gz$/, "");
    expect(id).toBeDefined();
    matchBaseline("stored-assessment", { list: await get(http, "/assessments"), one: await get(http, `/assessments/${id}`) });
  });
});

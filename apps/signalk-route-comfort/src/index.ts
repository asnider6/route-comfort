/**
 * The Signal K plugin: settings → Open-Meteo source, assessment store, routeAssessments provider, REST routes
 * and optional Freeboard notes. Nothing runs in the background: work happens only when an assessment is asked for.
 */
import { readFileSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin, PluginRouter, ServerAPI } from "@signalk/server-api";
import type { LatLon } from "@route-comfort/kernel";
import { loadBoatModels, modelSource, type BoatModels } from "@route-comfort/boat";
import { createFreeboardWriter, type FreeboardState } from "./plugin/freeboard";
import { readHere, type Here } from "./plugin/here";
import { createAssessmentProvider } from "./plugin/resourceProvider";
import { registerRoutes } from "./plugin/router";
import { readSignalKBoat } from "@route-comfort/boat/signalk";
import { createService, serviceError, type AssessmentService } from "./plugin/service";
import { latestCurrentsApi, type CurrentsApi } from "./plugin/currents";
import { latestPolarService, readSpeedModel, type PolarService } from "./plugin/polarManagement";
import { retiredSettingWarnings, settingsSchema, toAssessConfig, withDefaults, type PluginSettings } from "./plugin/settings";
import { createStore, type AssessmentStore } from "./plugin/store";
import { createOpenMeteoSource } from "@route-comfort/open-meteo";

const LENGTH_NOTE = "Boat length is not in the settings or the model; Signal K design.length is read when you assess.";

export const PLUGIN_ID = "signalk-route-comfort";

/** Seams for tests; the server only ever passes app. */
export interface PluginDeps {
  fetch: typeof fetch;
  now: () => number;
  /** Where the boat-model list is; tests point it elsewhere. */
  boatModelsPath: string;
}

interface Running {
  service: AssessmentService;
  store: AssessmentStore;
  settings: PluginSettings;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const isNotFound = (e: unknown): boolean =>
  (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT") || /not found/i.test(message(e));

/** A Signal K route's line as LatLon[]: GeoJSON is [lon, lat]. Anything unusable is dropped; the core rejects a short route. */
export function routePoints(route: unknown): LatLon[] {
  const coords: unknown = (route as { feature?: { geometry?: { coordinates?: unknown } } } | null)?.feature?.geometry?.coordinates;
  if (!Array.isArray(coords)) return [];
  return coords.flatMap((c: unknown) =>
    Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number" ? [{ lat: c[1], lon: c[0] }] : [],
  );
}

/** Freeboard bookkeeping lives in one small JSON file next to the assessments. */
function fileState(path: string): FreeboardState {
  return {
    async load() {
      try {
        return JSON.parse(await readFile(path, "utf8")) as Record<string, string[]>;
      } catch {
        return {};
      }
    },
    // Write then rename, so a power cut can't leave a half-written file and orphan every tracked flag.
    async save(v) {
      await writeFile(`${path}.tmp`, JSON.stringify(v));
      await rename(`${path}.tmp`, path);
    },
  };
}

/** Polar Management's property: its record carries the in-process service while it runs. */
const POLAR_PROPERTY = "polarManagement";
/** tidal-currents' property: its record carries the in-process service while it runs. */
const CURRENTS_PROPERTY = "currentsApi";

/** What the plugin knows of another plugin's service between start and stop; a new run starts a new generation. */
interface Feed<S> {
  readonly generation: number;
  readonly service: S | undefined;
  readonly unsubscribe: () => void;
}

const idleFeed = <S>(generation: number): Feed<S> => ({ generation, service: undefined, unsubscribe: () => undefined });

export default function createPlugin(app: ServerAPI, deps?: Partial<PluginDeps>): Plugin {
  const here = (): Promise<Here> =>
    readHere(
      (path) => app.getSelfPath(path),
      () => app.getCourse(),
    );
  const now = deps?.now ?? Date.now;
  // eslint-disable-next-line functional/no-let -- plugin lifetime state
  let running: Running | undefined;
  // eslint-disable-next-line functional/no-let -- plugin lifetime state: the latest Polar Management service, replaced as records arrive
  let polarFeed: Feed<PolarService> = idleFeed(0);
  // eslint-disable-next-line functional/no-let -- plugin lifetime state: the latest tidal-currents service, replaced as records arrive
  let currentsFeed: Feed<CurrentsApi> = idleFeed(0);

  // The model list is read once, at construction. If it can't be, the plugin runs with an empty list and says so at start.
  const noModels: BoatModels = loadBoatModels({ boats: [] });
  const modelsPath = deps?.boatModelsPath ?? join(__dirname, "..", "data", "sailboats.json");
  const loaded = ((): { models: BoatModels; problem: string | null } => {
    try {
      return { models: loadBoatModels(JSON.parse(readFileSync(modelsPath, "utf8"))), problem: null };
    } catch (e) {
      return {
        models: noModels,
        problem: `Boat model list ${modelsPath} could not be used (${message(e)}). Boat models are unavailable.`,
      };
    }
  })();
  const boatModels = loaded.models;

  const current = (): Running => {
    if (running === undefined) throw serviceError(503, "Route Comfort is not running");
    return running;
  };
  /** The saved route, or undefined when the server has none by that id. */
  const fetchRoute = async (id: string): Promise<unknown> => {
    try {
      return await app.resourcesApi.getResource("routes", id);
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  };
  // registerWithRouter is called once, whether or not the plugin is started, so routes go through these.
  const service: AssessmentService = {
    assess: (req) => Promise.resolve().then(() => current().service.assess(req)),
    survey: (req) => Promise.resolve().then(() => current().service.survey(req)),
    showOnChart: (id, departure) => Promise.resolve().then(() => current().service.showOnChart(id, departure)),
    clearChart: (routeId) => Promise.resolve().then(() => current().service.clearChart(routeId)),
  };
  const store: AssessmentStore = {
    save: (a) => Promise.resolve().then(() => current().store.save(a)),
    get: (id) => Promise.resolve().then(() => current().store.get(id)),
    list: (f) => Promise.resolve().then(() => current().store.list(f)),
    delete: (id) => Promise.resolve().then(() => current().store.delete(id)),
  };

  return {
    id: PLUGIN_ID,
    name: "Route Comfort",
    description:
      "Says what conditions on board will be like on each segment of a route, from wind and wave forecasts, with safety hazards kept apart from discomfort, each by kind, and the reasons. Advisory only.",
    schema: settingsSchema(boatModels.names),

    start(options: unknown) {
      const settings: PluginSettings = withDefaults(options);
      polarFeed.unsubscribe();
      const generation = polarFeed.generation + 1;
      polarFeed = idleFeed(generation);
      // The server may call back at once with what was published before we started. A callback from an earlier run is ignored.
      const unsubscribe = app.onPropertyValues(POLAR_PROPERTY, (history) => {
        if (polarFeed.generation === generation) polarFeed = { ...polarFeed, service: latestPolarService(history) };
      });
      polarFeed = { ...polarFeed, unsubscribe };
      currentsFeed.unsubscribe();
      const currentsGeneration = currentsFeed.generation + 1;
      currentsFeed = idleFeed(currentsGeneration);
      const unsubscribeCurrents = app.onPropertyValues(CURRENTS_PROPERTY, (history) => {
        if (currentsFeed.generation === currentsGeneration) currentsFeed = { ...currentsFeed, service: latestCurrentsApi(history) };
      });
      currentsFeed = { ...currentsFeed, unsubscribe: unsubscribeCurrents };
      // Signal K is read at assessment time only, so this check sees settings and the model alone. When neither
      // has a length, a stand-in Signal K length lets every other problem still surface; the gap is a note.
      const chosen = modelSource(boatModels, settings.boat.model);
      const lengthFromSettingsOrModel = settings.boat.loaM !== undefined || chosen.model?.fields.loaM !== undefined;
      const startSources = {
        ...chosen,
        signalK: lengthFromSettingsOrModel ? {} : { loaM: { value: 1, path: "design.length" } },
      };
      const configProblems = ((): readonly string[] => {
        try {
          return toAssessConfig(settings, null, startSources).warnings;
        } catch (e) {
          return [message(e)];
        }
      })();
      const problems = [...retiredSettingWarnings(options), ...(loaded.problem === null ? [] : [loaded.problem]), ...configProblems];
      const notes = lengthFromSettingsOrModel ? [] : [LENGTH_NOTE];

      const dataDir = app.getDataDirPath();
      const assessments = createStore(join(dataDir, "assessments"), undefined, (m) => {
        app.debug(m);
      });
      const source = createOpenMeteoSource({
        fetch: deps?.fetch ?? globalThis.fetch,
        now,
        cacheMinutes: settings.cacheMinutes,
        windModel: settings.windModel,
      });
      const freeboard = createFreeboardWriter(
        {
          set: (type, id, value) => app.resourcesApi.setResource(type, id, value),
          delete: (type, id) => app.resourcesApi.deleteResource(type, id),
        },
        fileState(join(dataDir, "freeboard.json")),
      );

      running = {
        store: assessments,
        settings,
        service: createService({
          async getRoute(id) {
            const route = await fetchRoute(id);
            if (route === undefined) return undefined;
            const name = (route as { name?: unknown }).name;
            return { name: typeof name === "string" ? name : null, points: routePoints(route) };
          },
          source,
          store: assessments,
          settings: () => settings,
          speedModel: () => readSpeedModel(polarFeed.service, settings.boat.fallbackSpeedKn),
          currents: () => currentsFeed.service,
          boatSources() {
            const sk = readSignalKBoat((path) => app.getSelfPath(path));
            const m = modelSource(boatModels, settings.boat.model);
            return { signalK: sk.fields, model: m.model, warnings: [...sk.warnings, ...m.warnings] };
          },
          now,
          here,
          freeboard,
        }),
      };
      app.registerResourceProvider(createAssessmentProvider(store));

      if (problems.length > 0) {
        // The notes go with the problems: a missing length is still worth saying while something else is wrong.
        app.setPluginError([...problems, ...notes].join(" "));
      } else {
        app.setPluginStatus(
          `Ready. Forecasts from Open-Meteo (${settings.windModel} wind, MeteoFrance waves).${notes.map((n) => ` ${n}`).join("")}`,
        );
      }
    },

    stop() {
      polarFeed.unsubscribe();
      polarFeed = idleFeed(polarFeed.generation + 1);
      currentsFeed.unsubscribe();
      currentsFeed = idleFeed(currentsFeed.generation + 1);
      running = undefined;
    },

    registerWithRouter(router: PluginRouter) {
      registerRoutes(router, service, store, {
        settings: () => current().settings,
        here,
      });
    },
  };
}

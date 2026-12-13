import { M_PER_NM, knToMps, type LatLon } from "@route-comfort/kernel";
import {
  currentLookupFrom,
  type CurrentInput,
  type CurrentSample,
  type CurrentSeries,
  type CurrentSource,
} from "@route-comfort/route-timing";
import type { PluginSettings } from "./settings";

/*
 * The tidal-currents plugin's in-process service, as the server hands it to us through property values.
 * The types are structural (method shapes), so the service is recognised by what it can do, not by where it came from.
 * Calls return promises; a rejection carries an HTTP-style `status`, and 503 means the plugin has no currents to give.
 */

export interface CurrentsStation {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly distanceKm: number;
  /** Only these stations have a direction; the others are stations without known flood and ebb directions. */
  readonly vectorCapable: boolean;
}

export interface CurrentsTimeline {
  readonly estimated: boolean;
  /** `u` is east and `v` north, in m/s; null where the prediction has no value. */
  readonly timeline: readonly { readonly time: string; readonly u: number | null; readonly v: number | null }[];
}

export interface CurrentsApi {
  readonly version: 1;
  findStations(lat: number, lon: number, limit?: number): Promise<readonly CurrentsStation[]>;
  getTimeline(stationId: string, startIso: string, endIso: string, stepMinutes?: number): Promise<CurrentsTimeline>;
}

export interface CurrentsFetch {
  readonly input: CurrentInput | undefined;
  readonly warnings: readonly string[];
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

const isCurrentsApi = (value: unknown): value is CurrentsApi =>
  isRecord(value) && value.version === 1 && typeof value.findStations === "function" && typeof value.getTimeline === "function";

/**
 * The service from the latest record tidal-currents published, if it is running.
 * The latest record wins even when its value is empty (if a provider publishes an empty record), so a stopped provider never leaves an older
 * service behind. The history starts with `undefined`, then holds each record in order.
 */
export function latestCurrentsApi(history: readonly unknown[]): CurrentsApi | undefined {
  const latest = history.filter(isRecord).at(-1);
  return latest !== undefined && isCurrentsApi(latest.value) ? latest.value : undefined;
}

const MIN_STEP_MINUTES = 10;
const MAX_STEP_MINUTES = 120;
/** A timeline holds at most 2000 samples, both ends included. */
const MAX_INTERVALS = 1999;
const MS_PER_MINUTE = 60_000;

/** The finest step, within 10 to 120 minutes, that keeps a window at or under 2000 samples. */
export const timelineStepMinutes = (windowMs: number): number =>
  Math.min(MAX_STEP_MINUTES, Math.max(MIN_STEP_MINUTES, Math.ceil(windowMs / MS_PER_MINUTE / MAX_INTERVALS)));

type Attempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

/** What a rejection says, with its status when it has one. The provider is another plugin's code, so a rejection can be anything. */
const reasonOf = (error: unknown): string => {
  const status = isRecord(error) && typeof error.status === "number" ? `status ${error.status}` : "";
  const message = [error, isRecord(error) ? error.message : undefined].find((v): v is string => typeof v === "string") ?? "";
  return [status, message].filter((part) => part !== "").join(": ") || "unknown error";
};

/** The call's answer, or the reason it was rejected or threw. Never rejects. */
const attempt = async <T>(call: () => Promise<T>): Promise<Attempt<T>> => {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, reason: reasonOf(error) };
  }
};

const distinct = <T>(items: readonly T[]): readonly T[] => items.filter((item, index) => items.indexOf(item) === index);

const sameSpot = (a: LatLon, b: LatLon): boolean => a.lat === b.lat && a.lon === b.lon;

const distinctSpots = (spots: readonly LatLon[]): readonly LatLon[] =>
  spots.filter((spot, index) => spots.findIndex((other) => sameSpot(other, spot)) === index);

/** The nearest vector-capable station within range; stations without known flood and ebb directions are skipped. */
const nearestUsable = (stations: readonly CurrentsStation[], maxDistanceM: number): CurrentsStation | undefined =>
  stations
    .filter((s) => s.vectorCapable && s.distanceKm * 1000 <= maxDistanceM)
    .reduce<CurrentsStation | undefined>((best, s) => (best === undefined || s.distanceKm < best.distanceKm ? s : best), undefined);

const component = (value: number | null): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Samples in time order, as the lookup needs them; samples whose time does not parse are dropped, null components are kept. */
const samplesOf = (timeline: CurrentsTimeline["timeline"]): readonly CurrentSample[] =>
  [
    ...timeline
      .map((s) => ({ timeMs: Date.parse(s.time), uMps: component(s.u), vMps: component(s.v) }))
      .filter((s) => Number.isFinite(s.timeMs)),
  ].sort((a, b) => a.timeMs - b.timeMs);

interface Pick {
  readonly mid: LatLon;
  readonly station: CurrentsStation;
}

/**
 * The current predictions along a request: for each segment midpoint, the nearest vector-capable station within range,
 * and that station's timeline over the window (fetched once however many midpoints use it).
 * Never throws and never needs the service: a failure leaves that midpoint (or station) without a current and adds one
 * warning per distinct reason. A midpoint with no station in range has no current and no warning.
 */
export async function fetchCurrents(
  api: CurrentsApi | undefined,
  mids: readonly LatLon[],
  window: { readonly startMs: number; readonly endMs: number },
  settings: PluginSettings["currents"],
): Promise<CurrentsFetch> {
  if (api === undefined) return { input: undefined, warnings: [] };
  const maxDistanceM = settings.maxStationDistanceNm * M_PER_NM;

  const searches = await Promise.all(
    distinctSpots(mids).map(async (mid) => ({ mid, found: await attempt(() => api.findStations(mid.lat, mid.lon, 10)) })),
  );
  const searchWarnings = searches.flatMap(({ found }) => (found.ok ? [] : [`Tidal currents could not list stations (${found.reason})`]));
  const picks: readonly Pick[] = searches.flatMap(({ mid, found }) => {
    const station = found.ok && Array.isArray(found.value) ? nearestUsable(found.value, maxDistanceM) : undefined;
    return station === undefined ? [] : [{ mid, station }];
  });

  const stepMinutes = timelineStepMinutes(window.endMs - window.startMs);
  const startIso = new Date(window.startMs).toISOString();
  const endIso = new Date(window.endMs).toISOString();
  const timelines = await Promise.all(
    distinct(picks.map((p) => p.station.id)).map(async (id) => ({
      station: picks.find((p) => p.station.id === id)?.station,
      got: await attempt(() => api.getTimeline(id, startIso, endIso, stepMinutes)),
    })),
  );
  const timelineWarnings = timelines.flatMap(({ station, got }) =>
    got.ok ? [] : [`Tidal currents could not be read for station ${station?.name ?? "unknown"} (${got.reason})`],
  );

  const readable = timelines.flatMap(({ station, got }) =>
    station !== undefined && got.ok && isRecord(got.value) && Array.isArray(got.value.timeline)
      ? [{ id: station.id, estimated: got.value.estimated, samples: samplesOf(got.value.timeline) }]
      : [],
  );
  const series: readonly CurrentSeries[] = picks.flatMap(({ mid, station }) => {
    const entry = readable.find((r) => r.id === station.id);
    const source: CurrentSource = {
      stationId: station.id,
      stationName: station.name,
      distanceM: station.distanceKm * 1000,
      estimated: entry?.estimated ?? false,
    };
    return entry === undefined || entry.samples.length === 0 ? [] : [{ mid, source, samples: entry.samples }];
  });

  return {
    input: series.length === 0 ? undefined : { lookup: currentLookupFrom(series), minHeadwayMps: knToMps(settings.minHeadwayKn) },
    warnings: distinct([...searchWarnings, ...timelineWarnings]),
  };
}

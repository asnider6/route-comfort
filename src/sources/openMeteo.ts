/**
 * Open-Meteo sea-state source.
 * Fetches per 0.25° cell, converts to SI and radians, and answers lookups by linear interpolation in time.
 */
import { interpolateAngleRad, wrap2Pi } from "../core/angles";
import type { ConditionsLookup, LatLon, PointConditions, WaveKind, WaveSystem } from "../core/types";
import { degToRad } from "../core/units";
import { isValidWaveSystem } from "../core/types";
import { inSequence } from "../sequence";
import { createTtlCache } from "./cache";
import type { ForecastGrid, ModelRun, SeaStateSource } from "./SeaStateSource";

const MARINE_URL = "https://marine-api.open-meteo.com/v1/marine";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const metaUrl = (model: string): string => `https://api.open-meteo.com/data/${model}/static/meta.json`;

export const WAVE_MODEL = "meteofrance_wave";
export const DEFAULT_WIND_MODEL = "gfs_seamless";
/** Blends have no meta.json of their own; report their main component's run, marked approximate. */
const WIND_META: Record<string, string> = { gfs_seamless: "ncep_gfs013" };

const CELL_DEG = 0.25;
const DAY_MS = 86_400_000;
const MARINE_MAX_DAYS = 8;
const startOfDayMs = (nowMs: number): number => Math.floor(nowMs / DAY_MS) * DAY_MS;

/** The last forecast hour the marine API can return when asked at nowMs: 23:00 UTC on the 8th day, counting today. */
export const marineForecastEndMs = (nowMs: number): number => startOfDayMs(nowMs) + MARINE_MAX_DAYS * DAY_MS - HOUR_MS;
/** Coordinates per request; keeps URLs short. */
const BATCH = 50;

const PARTITIONS: readonly [WaveKind, string][] = [
  ["windSea", "wind_wave"],
  ["primarySwell", "swell_wave"],
  ["secondarySwell", "secondary_swell_wave"],
  ["tertiarySwell", "tertiary_swell_wave"],
];
const MARINE_VARS = ["wave_height", ...PARTITIONS.flatMap(([, p]) => [`${p}_height`, `${p}_period`, `${p}_direction`])];
const WIND_VARS = ["wind_speed_10m", "wind_direction_10m", "wind_gusts_10m"];

interface Hour {
  twsMps: number | null;
  twdRad: number | null;
  gustMps: number | null;
  combinedHsM: number | null;
  /** Set when combinedHsM came from the ECMWF fallback. */
  combinedHsSource?: string;
  /** null when every per-system variable is null at this hour. */
  waves: WaveSystem[] | null;
}

interface Series {
  timesMs: number[];
  hours: Hour[];
  fetchedAtMs: number;
}

const snap = (x: number): number => Math.round(x / CELL_DEG) * CELL_DEG;

function cellOf(pos: LatLon): LatLon {
  const lon = snap(pos.lon);
  return { lat: snap(pos.lat), lon: lon >= 180 ? lon - 360 : lon };
}

/** The 0.25° cell containing pos. */
export function cellKey(pos: LatLon): string {
  const c = cellOf(pos);
  return `${c.lat.toFixed(2)},${c.lon.toFixed(2)}`;
}

// ---- Parsing ---------------------------------------------------------------------------------------------

type Hourly = Record<string, unknown>;

function hourlyOf(loc: unknown, label: string): Hourly {
  const hourly = typeof loc === "object" && loc !== null ? (loc as { hourly?: unknown }).hourly : undefined;
  if (typeof hourly !== "object" || hourly === null) throw new Error(`Open-Meteo ${label}: response has no hourly data`);
  return hourly as Hourly;
}

/** Neither null nor undefined. */
const present = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined;

/** A column as numbers or nulls, the same length as time. Missing columns are all null. */
function column(h: Hourly, name: string, n: number): (number | null)[] {
  const raw = h[name];
  const values: unknown[] = Array.isArray(raw) ? raw : [];
  return Array.from({ length: n }, (_, i) => {
    const v = values[i];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  });
}

function times(h: Hourly, label: string): number[] {
  const t = column(h, "time", Array.isArray(h.time) ? h.time.length : 0);
  if (t.length === 0 || t.some((x) => x === null)) throw new Error(`Open-Meteo ${label}: missing or bad time column`);
  return t.map((x) => (x ?? 0) * 1000);
}

function parseMarine(h: Hourly): Map<number, Pick<Hour, "combinedHsM" | "waves">> {
  const t = times(h, "marine");
  const n = t.length;
  const combined = column(h, "wave_height", n);
  const cols = PARTITIONS.map(([kind, p]) => ({
    kind,
    height: column(h, `${p}_height`, n),
    period: column(h, `${p}_period`, n),
    dir: column(h, `${p}_direction`, n),
  }));
  const waveSystemsAt = (i: number): WaveSystem[] =>
    cols.flatMap((c) => {
      const [heightM, periodS, dir] = [c.height[i], c.period[i], c.dir[i]];
      if (!present(heightM) || !present(periodS) || !present(dir)) return [];
      const s: WaveSystem = { kind: c.kind, heightM, periodS, fromRad: wrap2Pi(degToRad(dir)) };
      // Open-Meteo reports calm partitions as height 0 / period 0: drop anything invalid.
      return isValidWaveSystem(s) ? [s] : [];
    });
  return new Map(
    t.map((ms, i): [number, Pick<Hour, "combinedHsM" | "waves">] => {
      const any = cols.some((c) => c.height[i] !== null || c.period[i] !== null || c.dir[i] !== null);
      return [ms, { combinedHsM: combined[i] ?? null, waves: any ? waveSystemsAt(i) : null }];
    }),
  );
}

function parseWind(h: Hourly): Map<number, Pick<Hour, "twsMps" | "twdRad" | "gustMps">> {
  const t = times(h, "forecast");
  const n = t.length;
  const [speed, dir, gust] = WIND_VARS.map((v) => column(h, v, n));
  return new Map(
    t.map((ms, i): [number, Pick<Hour, "twsMps" | "twdRad" | "gustMps">] => {
      const d = dir?.[i] ?? null;
      return [ms, { twsMps: speed?.[i] ?? null, twdRad: d === null ? null : wrap2Pi(degToRad(d)), gustMps: gust?.[i] ?? null }];
    }),
  );
}

/** Hours present in both APIs only: past the marine horizon there is no forecast, not "no waves". */
function merge(marine: ReturnType<typeof parseMarine>, wind: ReturnType<typeof parseWind>, fetchedAtMs: number): Series {
  const timesMs = [...marine.keys()].filter((t) => wind.has(t)).sort((a, b) => a - b);
  const hours = timesMs.map((t) => ({ ...(wind.get(t) as Hour), ...(marine.get(t) as Hour) }));
  return { timesMs, hours, fetchedAtMs };
}

// ---- Interpolation ---------------------------------------------------------------------------------------

const nearer = <T>(a: T, b: T, f: number): T => (f < 0.5 ? a : b);

function lerp(a: number | null, b: number | null, f: number): number | null {
  if (a === null || b === null) return nearer(a, b, f);
  return a + (b - a) * f;
}

function lerpAngle(a: number | null, b: number | null, f: number): number | null {
  if (a === null || b === null) return nearer(a, b, f);
  return interpolateAngleRad(a, b, f);
}

function lerpWaves(a: WaveSystem[] | null, b: WaveSystem[] | null, f: number): WaveSystem[] | null {
  if (a === null || b === null) return nearer(a, b, f);
  return PARTITIONS.flatMap(([kind]): WaveSystem[] => {
    const sa = a.find((s) => s.kind === kind);
    const sb = b.find((s) => s.kind === kind);
    if (sa !== undefined && sb !== undefined) {
      return [
        {
          kind,
          heightM: sa.heightM + (sb.heightM - sa.heightM) * f,
          periodS: sa.periodS + (sb.periodS - sa.periodS) * f,
          fromRad: interpolateAngleRad(sa.fromRad, sb.fromRad, f),
        },
      ];
    }
    const s = nearer(sa, sb, f);
    return s === undefined ? [] : [s];
  });
}

/** The index of the last time at or before t in an ascending list, or -1 when every time is later. */
export const lastIndexAtOrBefore = (times: readonly number[], t: number, lo = 0, hi = times.length - 1): number => {
  if (lo > hi) return hi;
  const mid = Math.floor((lo + hi) / 2);
  return (times[mid] ?? Infinity) <= t ? lastIndexAtOrBefore(times, t, mid + 1, hi) : lastIndexAtOrBefore(times, t, lo, mid - 1);
};

function at(series: Series, timeMs: number): PointConditions | undefined {
  const { timesMs, hours } = series;
  const first = timesMs[0];
  const last = timesMs[timesMs.length - 1];
  if (first === undefined || last === undefined || timeMs < first || timeMs > last) return undefined;
  // The last hour at or before timeMs.
  const lo = lastIndexAtOrBefore(timesMs, timeMs);
  const a = hours[lo];
  const b = hours[Math.min(lo + 1, hours.length - 1)];
  const ta = timesMs[lo] ?? timeMs;
  const tb = timesMs[Math.min(lo + 1, timesMs.length - 1)] ?? timeMs;
  if (a === undefined || b === undefined) return undefined;
  const f = tb > ta ? (timeMs - ta) / (tb - ta) : 0;
  const base: PointConditions = {
    twsMps: lerp(a.twsMps, b.twsMps, f),
    twdRad: lerpAngle(a.twdRad, b.twdRad, f),
    gustMps: lerp(a.gustMps, b.gustMps, f),
    combinedHsM: lerp(a.combinedHsM, b.combinedHsM, f),
    waves: lerpWaves(a.waves, b.waves, f),
  };
  const source = nearer(a, b, f).combinedHsSource ?? nearer(b, a, f).combinedHsSource;
  const c: PointConditions = source !== undefined && base.combinedHsM !== null ? { ...base, combinedHsSource: source } : base;
  // Nothing usable at all is the end of the forecast, not a calm.
  const noWind = c.twsMps === null || c.twdRad === null;
  return noWind && c.waves === null && c.combinedHsM === null ? undefined : c;
}

// ---- Fetching --------------------------------------------------------------------------------------------

export interface OpenMeteoDeps {
  fetch: typeof fetch;
  now: () => number;
  cacheMinutes: number;
  /** Open-Meteo forecast model for wind. */
  windModel?: string;
  /** Give up on a request after this long, body included. A stalled boat link must not hold the assessment lock. */
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 20_000;

/** Fallback for the combined height only, where MeteoFrance has no wave data. */
const FALLBACK_MODEL = "ecmwf_wam025";
const FALLBACK_LABEL = "ECMWF WAM";
const HOUR_MS = 3_600_000;

/** The reason Open-Meteo gave for an error status, as ": reason", or nothing when the body has none. */
async function errorReason(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { reason?: unknown };
    return typeof body.reason === "string" ? `: ${body.reason}` : "";
  } catch {
    return ""; // The status alone is enough.
  }
}

const failureText = (e: unknown, signal: AbortSignal, timeoutMs: number): string => {
  if (signal.aborted) return `no answer within ${timeoutMs / 1000} s`;
  return e instanceof Error ? e.message : String(e);
};

async function getJson(f: typeof fetch, url: string, label: string, timeoutMs: number): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  const attempt = async <T>(step: () => Promise<T>): Promise<T> => {
    try {
      return await step();
    } catch (e) {
      throw new Error(`Open-Meteo ${label} request failed: ${failureText(e, signal, timeoutMs)}`);
    }
  };
  const res = await attempt(() => f(url, { signal }));
  if (!res.ok) throw new Error(`Open-Meteo ${label} request failed: HTTP ${res.status}${await errorReason(res)}`);
  const text = await attempt(() => res.text());
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Open-Meteo ${label}: invalid JSON in the response`);
  }
}

const asList = (body: unknown): unknown[] => (Array.isArray(body) ? body : [body]);

interface Cell extends Series {
  /** The last hour this fetch asked for: 23:00 UTC of its last forecast day. */
  coverEndMs: number;
  /** Run time per model of the data in this cell, captured when it was fetched. */
  runs: Record<string, string | null>;
}

/**
 * The point requested for a cell: the first route point seen in it, to 0.01°. Cell centres can fall on land,
 * even on a mountain (Port Angeles's is 1239 m up in the Olympics); a route point is at sea.
 */
const requestPoint = (p: LatLon): LatLon => ({ lat: Number(p.lat.toFixed(2)), lon: Number(p.lon.toFixed(2)) });

export function createOpenMeteoSource(deps: OpenMeteoDeps): SeaStateSource {
  const windModel = deps.windModel ?? DEFAULT_WIND_MODEL;
  const windMeta = WIND_META[windModel];
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cells = createTtlCache<Cell>(deps.now, Math.max(0, deps.cacheMinutes) * 60_000);

  async function runTime(model: string): Promise<string | null> {
    try {
      const meta = (await getJson(deps.fetch, metaUrl(model), `${model} metadata`, timeoutMs)) as {
        last_run_initialisation_time?: unknown;
      };
      const t = meta.last_run_initialisation_time;
      return typeof t === "number" && Number.isFinite(t) ? new Date(t * 1000).toISOString() : null;
    } catch {
      return null; // Unknown, never guessed.
    }
  }

  const query = (pts: LatLon[], days: number): string =>
    `latitude=${pts.map((p) => p.lat.toFixed(2)).join(",")}&longitude=${pts.map((p) => p.lon.toFixed(2)).join(",")}` +
    `&timezone=GMT&timeformat=unixtime&cell_selection=sea&forecast_days=${days}`;

  async function fetchBatch(pts: LatLon[], days: number): Promise<Series[]> {
    const marineUrl = `${MARINE_URL}?${query(pts, days)}&hourly=${MARINE_VARS.join(",")}&models=${WAVE_MODEL}`;
    const windUrl =
      `${FORECAST_URL}?${query(pts, days)}&hourly=${WIND_VARS.join(",")}` + `&models=${encodeURIComponent(windModel)}&wind_speed_unit=ms`;
    const [marine, wind] = await Promise.all([
      getJson(deps.fetch, marineUrl, "marine", timeoutMs),
      getJson(deps.fetch, windUrl, "forecast", timeoutMs),
    ]);
    const m = asList(marine);
    const w = asList(wind);
    if (m.length !== pts.length || w.length !== pts.length) {
      throw new Error(`Open-Meteo returned ${m.length}/${w.length} locations for ${pts.length} requested`);
    }
    const fetchedAtMs = deps.now();
    return pts.map((_, i) => merge(parseMarine(hourlyOf(m[i], "marine")), parseWind(hourlyOf(w[i], "forecast")), fetchedAtMs));
  }

  /**
   * For hours where MeteoFrance has no wave data at all, fill only the combined height from ECMWF WAM.
   * Best effort: if the fallback fails, those hours keep the plain no-wave-data result.
   */
  async function fillFromFallback(pts: readonly LatLon[], series: readonly Series[], days: number): Promise<readonly Series[]> {
    const gap = (h: Hour): boolean => h.waves === null && h.combinedHsM === null;
    const needs = series.flatMap((s, i) => (s.hours.some(gap) ? [i] : []));
    if (needs.length === 0) return series;
    try {
      const where = needs.map((i) => pts[i] ?? { lat: NaN, lon: NaN });
      const url = `${MARINE_URL}?${query(where, days)}&hourly=wave_height&models=${FALLBACK_MODEL}`;
      const list = asList(await getJson(deps.fetch, url, FALLBACK_LABEL, timeoutMs));
      if (list.length !== needs.length) return series;
      const fillEntry = (i: number, j: number): Series => {
        const h = hourlyOf(list[j], FALLBACK_LABEL);
        const t = times(h, FALLBACK_LABEL);
        const hs = column(h, "wave_height", t.length);
        const byTime = new Map(t.map((ms, k) => [ms, hs[k] ?? null]));
        const s = series[i] as Series;
        const hours = s.hours.map((hour, k): Hour => {
          const v = byTime.get(s.timesMs[k] ?? NaN) ?? null;
          return gap(hour) && v !== null ? { ...hour, combinedHsM: v, combinedHsSource: FALLBACK_LABEL } : hour;
        });
        return { ...s, hours };
      };
      // An entry that cannot be read ends the filling; those before it stay filled.
      const { done } = needs.reduce<{ readonly done: readonly [number, Series][]; readonly stopped: boolean }>(
        (acc, i, j) => {
          if (acc.stopped) return acc;
          try {
            return { ...acc, done: [...acc.done, [i, fillEntry(i, j)]] };
          } catch {
            return { ...acc, stopped: true };
          }
        },
        { done: [], stopped: false },
      );
      const filled = new Map(done);
      return series.map((s, i) => filled.get(i) ?? s);
    } catch {
      return series; // Best effort only.
    }
  }

  return {
    async prepare(points, window): Promise<ForecastGrid> {
      const nowMs = deps.now();
      const startOfDay = startOfDayMs(nowMs);
      // Hourly data ends at 23:00 UTC of the last day: add an hour so a window ending after 23:00 is covered.
      // Wind past the marine horizon can't be used, so both APIs ask for the same days.
      const days = Math.min(MARINE_MAX_DAYS, Math.max(1, Math.ceil((window.endMs + HOUR_MS - startOfDay) / DAY_MS)));
      const coverEndMs = startOfDay + days * DAY_MS - HOUR_MS;

      // The first point in each cell stands for the cell; later ones in it are dropped, keeping the order.
      const keyed = points.map((p) => [cellKey(p), p] as const);
      const firstIndex = new Map(keyed.map(([key], i) => [key, i] as const).reverse());
      const wanted = keyed.filter(([key], i) => firstIndex.get(key) === i).map(([key, p]) => [key, requestPoint(p)] as const);
      const looked = wanted.map(([key, p]) => ({ key, p, cached: cells.get(key) }));
      // Coverage is absolute, so a cell fetched before midnight UTC is refetched once it no longer reaches.
      const covers = (cached: Cell | undefined): cached is Cell => cached !== undefined && cached.coverEndMs >= coverEndMs;
      const hits = looked.flatMap(({ key, cached }): [string, Cell][] => (covers(cached) ? [[key, cached]] : []));
      const missing = looked.filter(({ cached }) => !covers(cached)).map(({ key, p }) => [key, p] as const);

      const batches = Array.from({ length: Math.ceil(missing.length / BATCH) }, (_, k) => missing.slice(k * BATCH, (k + 1) * BATCH));
      const fetched = (
        await inSequence(batches, async (batch) => {
          const pts = batch.map(([, p]) => p);
          const series = await fillFromFallback(pts, await fetchBatch(pts, days), days);
          return batch.flatMap(([key], j): [string, Series][] => (series[j] === undefined ? [] : [[key, series[j]]]));
        })
      ).flat();

      const usesFallback = (s: Series): boolean => s.hours.some((h) => h.combinedHsSource !== undefined);
      const [waveRun, windRun, fallbackRun] =
        fetched.length === 0
          ? [null, null, null]
          : await Promise.all([
              runTime(WAVE_MODEL),
              runTime(windMeta ?? windModel),
              fetched.some(([, s]) => usesFallback(s)) ? runTime(FALLBACK_MODEL) : Promise.resolve(null),
            ]);
      const fresh = fetched.map(([key, s]): [string, Cell] => {
        const runs: Record<string, string | null> = {
          [WAVE_MODEL]: waveRun,
          [windModel]: windRun,
          ...(usesFallback(s) ? { [FALLBACK_MODEL]: fallbackRun } : {}),
        };
        return [key, { ...s, coverEndMs, runs }];
      });
      fresh.forEach(([key, cell]) => {
        cells.set(key, cell);
      });
      // Answers come from this snapshot, never a second cache read: a short TTL (even 0) or an expiry
      // mid-assessment can't drop data we just fetched.
      const snapshot = new Map<string, Cell>([...hits, ...fresh]);

      const used = [...snapshot.values()];
      const models = [WAVE_MODEL, windModel, ...(used.some((c) => FALLBACK_MODEL in c.runs) ? [FALLBACK_MODEL] : [])];
      /** The oldest run of a model across the cells used; null if any is unknown. */
      const oldestRun = (model: string): string | null => {
        const rs = used.flatMap((c) => (model in c.runs ? [c.runs[model] ?? null] : []));
        if (rs.length === 0 || rs.some((r) => r === null)) return null;
        return [...(rs as string[])].sort()[0] ?? null;
      };
      const runs: ModelRun[] = models.map((model) => ({
        model,
        runTime: oldestRun(model),
        approximate: model === windModel && windMeta !== undefined,
      }));
      const lookup: ConditionsLookup = (pos, timeMs) => {
        const s = snapshot.get(cellKey(pos));
        return s === undefined ? undefined : at(s, timeMs);
      };
      const known = runs.map((r) => r.runTime);
      return {
        lookup,
        meta: {
          provider: "Open-Meteo",
          models,
          runs,
          runTime: known.some((r) => r === null) ? null : ([...(known as string[])].sort()[0] ?? null),
          fetchedAt: new Date(Math.min(nowMs, ...used.map((c) => c.fetchedAtMs))).toISOString(),
        },
      };
    },
  };
}

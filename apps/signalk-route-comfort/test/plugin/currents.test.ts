import { describe, expect, it } from "vitest";
import { M_PER_NM, knToMps } from "@route-comfort/kernel";
import { DEFAULT_SETTINGS } from "../../src/plugin/settings";
import { fetchCurrents, latestCurrentsApi, timelineStepMinutes, type CurrentsApi } from "../../src/plugin/currents";

type Station = Awaited<ReturnType<CurrentsApi["findStations"]>>[number];
type Timeline = Awaited<ReturnType<CurrentsApi["getTimeline"]>>;

const HOUR_MS = 3_600_000;
const START_MS = Date.parse("2026-12-10T12:00:00Z");
const WINDOW = { startMs: START_MS, endMs: START_MS + 6 * HOUR_MS };
const SETTINGS = DEFAULT_SETTINGS.currents;

const station = (over: Partial<Station> = {}): Station => ({
  id: "PCT1",
  name: "Admiralty Inlet",
  type: "harmonic",
  distanceKm: 1.852,
  vectorCapable: true,
  ...over,
});

/** East 1 m/s at 12:00, north 1 m/s at 13:00. */
const timeline = (over: Partial<Timeline> = {}): Timeline => ({
  estimated: false,
  timeline: [
    { time: "2026-12-10T12:00:00Z", u: 1, v: 0 },
    { time: "2026-12-10T13:00:00Z", u: 0, v: 1 },
  ],
  ...over,
});

interface Calls {
  readonly find: readonly { lat: number; lon: number; limit: number | undefined }[];
  readonly timelines: readonly { id: string; startIso: string; endIso: string; stepMinutes: number | undefined }[];
}

interface FakeOptions {
  readonly stations?: (lat: number, lon: number) => readonly Station[] | Promise<readonly Station[]>;
  readonly timelines?: Readonly<Record<string, Timeline | Error>>;
}

/** A recording stand-in for the tidal-currents service. */
const fakeApi = (options: FakeOptions = {}): { api: CurrentsApi; calls: () => Calls } => {
  let calls: Calls = { find: [], timelines: [] };
  const api: CurrentsApi = {
    version: 1,
    findStations: async (lat, lon, limit) => {
      calls = { ...calls, find: [...calls.find, { lat, lon, limit }] };
      return (options.stations ?? (() => [station()]))(lat, lon);
    },
    getTimeline: (id, startIso, endIso, stepMinutes) => {
      calls = { ...calls, timelines: [...calls.timelines, { id, startIso, endIso, stepMinutes }] };
      const answer = options.timelines?.[id] ?? timeline();
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return { api, calls: () => calls };
};

const failure = (message: string, status?: number): Error => Object.assign(new Error(message), status === undefined ? {} : { status });

const record = (value: unknown) => ({ timestamp: 1, setter: "signalk-tidal-currents", name: "currentsApi", value });

describe("latestCurrentsApi", () => {
  const { api } = fakeApi();

  it("returns the service from the latest record", () => {
    const older = fakeApi().api;
    expect(latestCurrentsApi([undefined, record(older), record(api)])).toBe(api);
  });

  it("finds nothing in an empty history or one with only the initial undefined", () => {
    expect(latestCurrentsApi([])).toBeUndefined();
    expect(latestCurrentsApi([undefined])).toBeUndefined();
  });

  it("ignores a service of another version", () => {
    expect(latestCurrentsApi([undefined, record({ ...api, version: 2 })])).toBeUndefined();
  });

  it("ignores a service missing a method", () => {
    expect(latestCurrentsApi([undefined, record({ version: 1, findStations: () => Promise.resolve([]) })])).toBeUndefined();
  });

  it("finds nothing when the latest record is empty, even if an older one was valid", () => {
    expect(latestCurrentsApi([undefined, record(api), record(undefined)])).toBeUndefined();
    expect(latestCurrentsApi([undefined, record(api), record(null)])).toBeUndefined();
  });
});

describe("timelineStepMinutes", () => {
  it("is 10 minutes for a week", () => {
    expect(timelineStepMinutes(7 * 24 * HOUR_MS)).toBe(10);
  });

  it("is the finest step that keeps the window within 2000 samples", () => {
    expect(timelineStepMinutes(20_000 * 60_000)).toBe(11);
  });

  it("is capped at 120 minutes", () => {
    expect(timelineStepMinutes(120 * 1999 * 60_000 * 3)).toBe(120);
  });

  it("is 10 minutes for a short window", () => {
    expect(timelineStepMinutes(HOUR_MS)).toBe(10);
  });
});

describe("fetchCurrents", () => {
  const mid = { lat: 48.1, lon: -122.7 };

  it("gives no input and no warning when the service is missing", async () => {
    expect(await fetchCurrents(undefined, [mid], WINDOW, SETTINGS)).toEqual({ input: undefined, warnings: [] });
  });

  it("picks the nearest vector-capable station and skips a nearer station without flood and ebb directions", async () => {
    const { api } = fakeApi({
      stations: () => [
        station({ id: "REF", name: "Reference", distanceKm: 0.926, vectorCapable: false }),
        station({ id: "VEC", name: "Vector", distanceKm: 2.778 }),
      ],
    });
    const { input, warnings } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
    expect(warnings).toEqual([]);
    const reading = input?.lookup(mid, START_MS);
    expect(reading?.source).toEqual({ stationId: "VEC", stationName: "Vector", distanceM: 2778, estimated: false });
  });

  it("carries estimated from the timeline", async () => {
    const { api } = fakeApi({ timelines: { PCT1: timeline({ estimated: true }) } });
    const { input } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
    expect(input?.lookup(mid, START_MS)?.source.estimated).toBe(true);
  });

  it("uses no station beyond the distance setting, without a warning", async () => {
    const { api, calls } = fakeApi({ stations: () => [station({ distanceKm: 4.63 })] });
    const result = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
    expect(result).toEqual({ input: undefined, warnings: [] });
    expect(calls().timelines).toEqual([]);
  });

  it("keeps a station exactly at the distance setting and honours a wider one", async () => {
    const far = fakeApi({ stations: () => [station({ distanceKm: (3 * M_PER_NM) / 1000 })] });
    expect((await fetchCurrents(far.api, [mid], WINDOW, SETTINGS)).input).toBeUndefined();
    expect((await fetchCurrents(far.api, [mid], WINDOW, { ...SETTINGS, maxStationDistanceNm: 3 })).input).toBeDefined();
  });

  it("sets the minimum headway from the setting", async () => {
    const { api } = fakeApi();
    const { input } = await fetchCurrents(api, [mid], WINDOW, { ...SETTINGS, minHeadwayKn: 1.5 });
    expect(input?.minHeadwayMps).toBeCloseTo(knToMps(1.5), 12);
  });

  it("asks for ten stations per distinct midpoint and fetches each station's timeline once", async () => {
    const other = { lat: 48.2, lon: -122.8 };
    const { api, calls } = fakeApi();
    await fetchCurrents(api, [mid, other, mid, other, { ...mid }], WINDOW, SETTINGS);
    expect(calls().find).toEqual([
      { lat: mid.lat, lon: mid.lon, limit: 10 },
      { lat: other.lat, lon: other.lon, limit: 10 },
    ]);
    expect(calls().timelines).toEqual([
      {
        id: "PCT1",
        startIso: new Date(WINDOW.startMs).toISOString(),
        endIso: new Date(WINDOW.endMs).toISOString(),
        stepMinutes: timelineStepMinutes(WINDOW.endMs - WINDOW.startMs),
      },
    ]);
  });

  it("fetches one timeline per distinct station when midpoints pick different ones", async () => {
    const other = { lat: 48.2, lon: -122.8 };
    const { api, calls } = fakeApi({
      stations: (lat) => [station(lat === mid.lat ? { id: "A", name: "A" } : { id: "B", name: "B" })],
    });
    const { input } = await fetchCurrents(api, [mid, other], WINDOW, SETTINGS);
    expect(calls().timelines.map((t) => t.id)).toEqual(["A", "B"]);
    expect(input?.lookup(mid, START_MS)?.source.stationId).toBe("A");
    expect(input?.lookup(other, START_MS)?.source.stationId).toBe("B");
  });

  it("answers every midpoint that shares a station, each at its own distance", async () => {
    const other = { lat: 48.2, lon: -122.8 };
    const { api, calls } = fakeApi({ stations: (lat) => [station({ distanceKm: lat === mid.lat ? 1 : 2 })] });
    const { input } = await fetchCurrents(api, [mid, other], WINDOW, SETTINGS);
    expect(calls().timelines).toHaveLength(1);
    expect(input?.lookup(mid, START_MS)?.source.distanceM).toBe(1000);
    expect(input?.lookup(other, START_MS)?.source.distanceM).toBe(2000);
  });

  it("answers an interpolated reading inside the window and nothing outside it", async () => {
    const { api } = fakeApi();
    const { input } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
    const halfway = input?.lookup(mid, START_MS + HOUR_MS / 2);
    expect(halfway?.driftMps).toBeCloseTo(Math.hypot(0.5, 0.5), 12);
    expect(halfway?.setRad).toBeCloseTo(Math.PI / 4, 12);
    expect(input?.lookup(mid, START_MS - HOUR_MS)).toBeUndefined();
    expect(input?.lookup(mid, START_MS + 2 * HOUR_MS)).toBeUndefined();
  });

  it("sorts samples the service returned out of order and drops unparseable times", async () => {
    const { api } = fakeApi({
      timelines: {
        PCT1: timeline({
          timeline: [
            { time: "2026-12-10T13:00:00Z", u: 0, v: 1 },
            { time: "not a time", u: 5, v: 5 },
            { time: "2026-12-10T12:00:00Z", u: 1, v: 0 },
          ],
        }),
      },
    });
    const { input, warnings } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
    expect(warnings).toEqual([]);
    expect(input?.lookup(mid, START_MS + HOUR_MS / 2)?.setRad).toBeCloseTo(Math.PI / 4, 12);
  });

  describe("when the service fails", () => {
    it("warns once with the reason on a 503 and gives no input", async () => {
      const { api } = fakeApi({
        stations: () => Promise.reject(failure("no currents", 503)),
      });
      const { input, warnings } = await fetchCurrents(api, [mid, { lat: 48.2, lon: -122.8 }, { lat: 48.3, lon: -122.9 }], WINDOW, SETTINGS);
      expect(input).toBeUndefined();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("503");
      expect(warnings[0]).toContain("no currents");
    });

    it("never throws on another rejection, and says why", async () => {
      const { api } = fakeApi({ stations: () => Promise.reject(failure("socket hang up")) });
      const result = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
      expect(result.input).toBeUndefined();
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("socket hang up");
    });

    it("never throws on a rejection that is not an Error", async () => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a provider can reject with anything
      const { api } = fakeApi({ stations: () => Promise.reject("boom") });
      const result = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
      expect(result.input).toBeUndefined();
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("boom");
    });

    it("keeps the other midpoints when the station search fails for one", async () => {
      const other = { lat: 48.2, lon: -122.8 };
      const { api } = fakeApi({ stations: (lat) => (lat === mid.lat ? Promise.reject(failure("bad")) : [station()]) });
      const { input, warnings } = await fetchCurrents(api, [mid, other], WINDOW, SETTINGS);
      expect(warnings).toHaveLength(1);
      expect(input?.lookup(mid, START_MS)).toBeUndefined();
      expect(input?.lookup(other, START_MS)).toBeDefined();
    });

    it("drops only the station whose timeline was rejected, with one warning", async () => {
      const other = { lat: 48.2, lon: -122.8 };
      const { api } = fakeApi({
        stations: (lat) => [station(lat === mid.lat ? { id: "BAD", name: "Bad" } : { id: "GOOD", name: "Good" })],
        timelines: { BAD: failure("upstream down") },
      });
      const { input, warnings } = await fetchCurrents(api, [mid, other], WINDOW, SETTINGS);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("Bad");
      expect(warnings[0]).toContain("upstream down");
      expect(input?.lookup(mid, START_MS)).toBeUndefined();
      expect(input?.lookup(other, START_MS)?.source.stationId).toBe("GOOD");
    });

    it("warns once per distinct message across many midpoints", async () => {
      const mids = Array.from({ length: 50 }, (_, i) => ({ lat: 48 + i / 100, lon: -122.7 }));
      const { api } = fakeApi({ stations: () => Promise.reject(failure("", 503)) });
      const { warnings } = await fetchCurrents(api, mids, WINDOW, SETTINGS);
      expect(warnings).toHaveLength(1);
    });
  });

  describe("when a timeline has no usable samples", () => {
    it("contributes no current for an empty timeline, with no warning", async () => {
      const { api } = fakeApi({ timelines: { PCT1: timeline({ timeline: [] }) } });
      const { input, warnings } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
      expect(warnings).toEqual([]);
      expect(input?.lookup(mid, START_MS)).toBeUndefined();
    });

    it("answers nothing across null u or v samples, with no warning and no NaN", async () => {
      const { api } = fakeApi({
        timelines: {
          PCT1: timeline({
            timeline: [
              { time: "2026-12-10T12:00:00Z", u: 1, v: 0 },
              { time: "2026-12-10T13:00:00Z", u: null, v: 1 },
              { time: "2026-12-10T14:00:00Z", u: 0, v: null },
              { time: "2026-12-10T15:00:00Z", u: 0, v: 1 },
            ],
          }),
        },
      });
      const { input, warnings } = await fetchCurrents(api, [mid], WINDOW, SETTINGS);
      expect(warnings).toEqual([]);
      const readings = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((h) => input?.lookup(mid, START_MS + h * HOUR_MS));
      expect(readings.map((r) => r !== undefined)).toEqual([true, false, false, false, false, false, true]);
      readings.forEach((r) => {
        if (r !== undefined) {
          expect(Number.isNaN(r.setRad)).toBe(false);
          expect(Number.isNaN(r.driftMps)).toBe(false);
        }
      });
    });
  });
});

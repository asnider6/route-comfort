import type { PropertyValue } from "@signalk/server-api";
import type { LatLon } from "@route-comfort/kernel";
import { distanceM } from "@route-comfort/route-timing";
import type { CurrentsApi, CurrentsTimeline } from "../../src/plugin/currents";

const SETTER = "tidal-currents";
/** 2026-12-10T12:00:00Z, in milliseconds as the server records it. */
const RECORDED_AT_MS = 1_796_904_000_000;
const HOUR_MS = 3_600_000;

type Sample = CurrentsTimeline["timeline"][number];

export interface FakeStation {
  readonly id: string;
  readonly name: string;
  readonly position: LatLon;
  readonly vectorCapable: boolean;
  readonly samples: readonly Sample[];
}

export interface FakeCurrentsCalls {
  readonly find: readonly { readonly lat: number; readonly lon: number; readonly limit: number | undefined }[];
  readonly timelines: readonly {
    readonly id: string;
    readonly startIso: string;
    readonly endIso: string;
    readonly stepMinutes: number | undefined;
  }[];
}

export interface FakeCurrentsOptions {
  /** Every call rejects with this status, as the service does when it has no currents. */
  readonly rejectWith?: number;
  /** Marks every timeline as an estimate. */
  readonly estimated?: boolean;
}

/**
 * The same current at every hour from an hour before `fromMs` to `hours` after it: water flowing towards `setRad`
 * at `driftMps`, as the east (u) and north (v) components the service answers with.
 */
export const steadyCurrent = (fromMs: number, hours: number, setRad: number, driftMps: number): readonly Sample[] =>
  Array.from({ length: hours + 2 }, (_, i) => ({
    time: new Date(fromMs + (i - 1) * HOUR_MS).toISOString(),
    u: driftMps * Math.sin(setRad),
    v: driftMps * Math.cos(setRad),
  }));

/** A recording stand-in for the tidal-currents service, listing stations by their distance from the query point. */
export function fakeCurrents(
  stations: readonly FakeStation[],
  options: FakeCurrentsOptions = {},
): { readonly api: CurrentsApi; readonly calls: () => FakeCurrentsCalls } {
  let calls: FakeCurrentsCalls = { find: [], timelines: [] };
  const rejection = (): Promise<never> =>
    Promise.reject(Object.assign(new Error("tidal-currents has no currents"), { status: options.rejectWith }));
  const api: CurrentsApi = {
    version: 1,
    findStations: (lat, lon, limit) => {
      calls = { ...calls, find: [...calls.find, { lat, lon, limit }] };
      return options.rejectWith !== undefined
        ? rejection()
        : Promise.resolve(
            stations
              .map((s) => ({
                id: s.id,
                name: s.name,
                type: "harmonic",
                distanceKm: distanceM({ lat, lon }, s.position) / 1000,
                vectorCapable: s.vectorCapable,
              }))
              .sort((a, b) => a.distanceKm - b.distanceKm)
              .slice(0, limit),
          );
    },
    getTimeline: (id, startIso, endIso, stepMinutes) => {
      calls = { ...calls, timelines: [...calls.timelines, { id, startIso, endIso, stepMinutes }] };
      const station = stations.find((s) => s.id === id);
      return options.rejectWith !== undefined || station === undefined
        ? rejection()
        : Promise.resolve({ estimated: options.estimated ?? false, timeline: station.samples });
    },
  };
  return { api, calls: () => calls };
}

/** One property-values entry, as the server records a value that a plugin published; an undefined value is an empty record a provider might publish. */
export function currentsRecord(api: CurrentsApi | undefined, setter: string = SETTER): PropertyValue {
  return { timestamp: RECORDED_AT_MS, setter, name: "currentsApi", value: api };
}

/** The history the server passes to a listener: an undefined default, then each record. */
export function currentsHistory(...records: readonly unknown[]): readonly unknown[] {
  return [undefined, ...records];
}

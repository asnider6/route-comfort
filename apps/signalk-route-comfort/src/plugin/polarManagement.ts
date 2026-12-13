import type { BoatSpeedModel } from "@route-comfort/route-timing";

/*
 * Polar Management's in-process service, as the server hands it to us through property values.
 * The types are structural (method shapes), so the service is recognised by what it can do, not by where it came from.
 * Every call is synchronous and answers in SI units (m/s, radians), with the owner's performance factor already applied.
 */

export interface PolarResult<T> {
  readonly value: T | null;
  readonly state: { readonly available: boolean; readonly reason?: string };
}

export interface PolarTarget {
  readonly twa: number;
  readonly speed: number;
}

export interface PolarHandle {
  speedAt(query: { tws: number; twa: number }): PolarResult<number>;
  targetsAt(query: { tws: number }): PolarResult<{ readonly beat: PolarTarget | null; readonly run: PolarTarget | null }>;
  describe():
    | { readonly available: true; readonly name: string | null; readonly performanceFactor: number; readonly twsAxis: readonly number[] }
    | { readonly available: false; readonly reason: string };
}

export interface PolarService {
  readonly apiVersion: 1;
  readonly available: boolean;
  activePolar(): PolarHandle;
}

export interface PolarInfo {
  readonly name: string | null;
  readonly provider: "Polar Management";
  readonly performanceFactor: number;
}

export interface SpeedModelRead {
  readonly model: BoatSpeedModel | null;
  readonly polar: PolarInfo | null;
  /** Why there is no model; empty when there is one. */
  readonly warnings: readonly string[];
  /** Reasons of the calls that failed since the read, distinct, in the order they first happened. */
  failures(): readonly string[];
}

const SETTER = "signalk-polar-management";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

const isPolarService = (value: unknown): value is PolarService =>
  isRecord(value) && value.apiVersion === 1 && value.available === true && typeof value.activePolar === "function";

/**
 * The service from the latest record Polar Management published, if it is running.
 * The latest record wins even when it is a stop announcement, so a stopped provider never leaves an older service behind.
 * The history starts with `undefined`, then holds each record in order.
 */
export function latestPolarService(history: readonly unknown[]): PolarService | undefined {
  const latest = history.filter((entry) => isRecord(entry) && entry.setter === SETTER).at(-1);
  const value = isRecord(latest) ? latest.value : undefined;
  return isPolarService(value) ? value : undefined;
}

const fixedSpeed = (fallbackSpeedKn: number): string => `the boat sails at the fixed ${fallbackSpeedKn.toFixed(1)} kn`;

type Attempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/** The call's answer, or the message of whatever it threw: the provider is another plugin's code and can fail in ways its types do not say. */
const attempt = <T>(call: () => T): Attempt<T> => {
  try {
    return { ok: true, value: call() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
};

/** A call's result; a throw becomes an unavailable result with the error as its reason, so it is logged like any failed call. */
const guarded = <T>(call: () => PolarResult<T>): PolarResult<T> => {
  const result = attempt(call);
  return result.ok ? result.value : { value: null, state: { available: false, reason: `error: ${result.message}` } };
};

const withoutPolar = (warning: string): SpeedModelRead => ({ model: null, polar: null, warnings: [warning], failures: () => [] });

const noPolarWarning = (reason: string, fallbackSpeedKn: number): string =>
  reason === "no_active_polar"
    ? `No active polar in Polar Management: ${fixedSpeed(fallbackSpeedKn)}`
    : `Polar Management cannot use its active polar (${reason}): ${fixedSpeed(fallbackSpeedKn)}`;

/**
 * What polar-math says about a single query it cannot answer (no value at that angle, or a malformed query). That is the
 * polar's answer, not the provider failing; every other reason, including one we do not know yet, is a failure to surface.
 */
const QUERY_LEVEL_REASONS: readonly string[] = ["no_data", "invalid_input"];

/** What the timeline does when the polar gives no best-VMG point: no progress either way, so it motors rather than tacks. */
const NO_TARGET = {
  up: { angleRad: 0, boatSpeedMps: 0 },
  down: { angleRad: Math.PI, boatSpeedMps: 0 },
} as const;

interface CallLog {
  /** Distinct reasons of failed calls, in order. */
  readonly failures: readonly string[];
  /** The reason the most recent call failed with; undefined when it was answered. */
  readonly last: string | undefined;
}

/**
 * The boat speed model backed by Polar Management's active polar, and the provenance to show for it.
 * Whether there is a polar at all is decided here, once. A call that fails later (the provider stopped, say) gives
 * a speed of 0, so that segment motors with the reason in its note, and is collected in `failures()`.
 * A call that throws counts as a failed call (reason `error: <message>`); one that throws while the polar is read leaves no model.
 * A polar with no value for one angle is not a failure: that is a speed of 0 there, like any angle the boat cannot sail.
 *
 * The service has no snapshots: a polar edited during an assessment can show in part of it.
 */
export function readSpeedModel(service: PolarService | undefined, fallbackSpeedKn: number): SpeedModelRead {
  if (service === undefined) return withoutPolar(`Polar Management is not installed: ${fixedSpeed(fallbackSpeedKn)}`);
  const opened = attempt(() => {
    const handle = service.activePolar();
    return { handle, described: handle.describe() };
  });
  if (!opened.ok) return withoutPolar(`Polar Management could not be read (${opened.message}): ${fixedSpeed(fallbackSpeedKn)}`);
  const { handle, described } = opened.value;
  if (!described.available) return withoutPolar(noPolarWarning(described.reason, fallbackSpeedKn));

  // The failure log is state with the lifetime of one assessment, filled in by calls the timeline makes while it runs.
  // eslint-disable-next-line functional/no-let -- per-assessment lifetime state: the calls that failed since this read
  let log: CallLog = { failures: [], last: undefined };

  /** The value of an answered call; null when there is none, and a log entry when the service could not answer at all. */
  const answered = <T>(result: PolarResult<T>): T | null => {
    const reason = result.state.available ? undefined : (result.state.reason ?? "unavailable");
    const failure = reason !== undefined && !QUERY_LEVEL_REASONS.includes(reason) ? reason : undefined;
    log = {
      failures: failure === undefined || log.failures.includes(failure) ? log.failures : [...log.failures, failure],
      last: failure,
    };
    return reason === undefined ? result.value : null;
  };

  const model: BoatSpeedModel = {
    speedAt: (twsMps, twaRad) => answered(guarded(() => handle.speedAt({ tws: twsMps, twa: twaRad }))) ?? 0,
    bestVmg: (twsMps, dir) => {
      const targets = answered(guarded(() => handle.targetsAt({ tws: twsMps })));
      const target = dir === "up" ? targets?.beat : targets?.run;
      return target ? { angleRad: target.twa, boatSpeedMps: target.speed } : NO_TARGET[dir];
    },
    lightestTwsMps: described.twsAxis[0] ?? 0,
    unavailableReason: () => log.last,
  };

  return {
    model,
    polar: { name: described.name, provider: "Polar Management", performanceFactor: described.performanceFactor },
    warnings: [],
    failures: () => log.failures,
  };
}

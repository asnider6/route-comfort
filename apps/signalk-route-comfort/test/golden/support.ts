/** Golden files: recorded plugin outputs, normalised so that only real changes show up when they are compared. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, vi } from "vitest";

export const UPDATE_GOLDEN = process.env.UPDATE_GOLDEN === "1";
export const BASELINE_DIR = join(__dirname, "baseline");

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO_TIME = /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"/g;
/**
 * The wall clock while a golden test runs, far from the tests' fixed clock, so a time that comes from the wall clock
 * (rather than from the fixed clock) is recognisable whenever the tests are run.
 */
export const WALL_CLOCK_MS = Date.UTC(2031, 5, 15, 12, 0, 0);
const WALL_CLOCK_WINDOW_MS = 24 * 3600_000;

/** Registers hooks that put the wall clock at WALL_CLOCK_MS for each test in the file. */
export function useFakeWallClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: WALL_CLOCK_MS });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/**
 * The value as plain JSON, with every UUID replaced by `<uuid-N>` (numbered by first appearance) and every
 * timestamp near the wall clock replaced by `<time>`. Times derived from the fixed test clock stay as they are.
 */
export function normalise(value: unknown, nowMs: number = WALL_CLOCK_MS): unknown {
  const text = JSON.stringify(value);
  const uuids = [...new Set(text.match(UUID) ?? [])];
  const numbered = uuids.reduce((t, uuid, i) => t.replaceAll(uuid, `<uuid-${i + 1}>`), text);
  const timed = numbered.replace(ISO_TIME, (quoted) =>
    Math.abs(Date.parse(quoted.slice(1, -1)) - nowMs) < WALL_CLOCK_WINDOW_MS ? '"<time>"' : quoted,
  );
  return JSON.parse(timed) as unknown;
}

/** The value with every object's keys in alphabetical order, for a baseline whose key order would otherwise follow how it was built. */
export const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, inner]) => [key, sortKeys(inner)]),
        )
      : value;

/**
 * How far apart two recorded numbers may be and still count as the same: relative to their size (absolute below 1). The
 * maths library differs between operating systems and processors in the last digits of sin, cos, pow and the like, so
 * the same code gives 0.26198029479001533 on one machine and 0.2619802947900153 on another. A real change in a rule or
 * a threshold moves a number by far more than this.
 */
export const NUMBER_TOLERANCE = 1e-9;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const closeEnough = (a: number, b: number): boolean => Math.abs(a - b) <= NUMBER_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * The actual value with each number that is within NUMBER_TOLERANCE of the number at the same place in the expected
 * value replaced by that expected number, so an exact comparison afterwards ignores floating-point noise and nothing else.
 */
export const snapToBaseline = (actual: unknown, expected: unknown): unknown =>
  typeof actual === "number" && typeof expected === "number"
    ? closeEnough(actual, expected)
      ? expected
      : actual
    : Array.isArray(actual) && Array.isArray(expected)
      ? actual.map((item: unknown, i) => snapToBaseline(item, expected[i]))
      : isRecord(actual) && isRecord(expected)
        ? Object.fromEntries(
            Object.entries(actual).map(([key, item]) => [key, Object.hasOwn(expected, key) ? snapToBaseline(item, expected[key]) : item]),
          )
        : actual;

/** With UPDATE_GOLDEN=1, record the normalised value as baseline/<name>.json; otherwise compare it to the recorded file. */
export function matchBaseline(name: string, actual: unknown): void {
  const normalised = normalise(actual);
  const file = join(BASELINE_DIR, `${name}.json`);
  if (UPDATE_GOLDEN) {
    mkdirSync(BASELINE_DIR, { recursive: true });
    writeFileSync(file, `${JSON.stringify(normalised, null, 2)}\n`);
    return;
  }
  const recorded = JSON.parse(readFileSync(file, "utf8")) as unknown;
  expect(snapToBaseline(normalised, recorded)).toStrictEqual(recorded);
}

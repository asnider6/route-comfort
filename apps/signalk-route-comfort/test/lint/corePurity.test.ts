import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/**
 * The purity rule is the only automatic guard on "pure source never touches Signal K,
 * the network, the filesystem or the clock". These tests lint snippets as if they were a
 * file in each pure location, so a gap in the rule shows up as a failing test.
 */
const eslint = new ESLint();
// An existing file in each pure location, so the type-aware parser accepts the path; its text is replaced.
const PURE_FILES = [
  ["the app core", "apps/signalk-route-comfort/src/core/assess.ts"],
  ["the kernel package", "packages/kernel/src/units.ts"],
  ["the route-timing package", "packages/route-timing/src/geo.ts"],
  ["the boat package main entry", "packages/boat/src/boat.ts"],
  ["the sea-state package", "packages/sea-state/src/waves.ts"],
  ["the sail-plan package", "packages/sail-plan/src/heel.ts"],
] as const;

async function errorsFor(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.severity === 2)
    .filter((m) => m.ruleId?.startsWith("no-restricted") || m.ruleId === "@typescript-eslint/no-require-imports")
    .map((m) => `${m.ruleId ?? "parse"}: ${m.message}`);
}

describe.each(PURE_FILES)("purity lint rule in %s", (_name, filePath) => {
  it.each([
    ["import fs from 'fs';\nexport const x = fs;", "fs"],
    ["import os from 'os';\nexport const x = os;", "os"],
    ["import cp from 'child_process';\nexport const x = cp;", "child_process"],
    ["import { x } from 'node:path';\nexport const y = x;", "node: prefix"],
    ["import type { ServerAPI } from '@signalk/server-api';\nexport type X = ServerAPI;", "@signalk"],
    ["export * from '../plugin';", "bare ../plugin"],
    [
      "import { createOpenMeteoSource } from '@route-comfort/open-meteo';\nexport const x = createOpenMeteoSource;",
      "the open-meteo edge package",
    ],
    [
      "import { readSignalKBoat } from '@route-comfort/boat/signalk';\nexport const x = readSignalKBoat;",
      "the boat package's Signal K entry",
    ],
    ["export * from '../../src/plugin/x';", "src/plugin via a longer path"],
    ["export * from '../index';", "the plugin entry point"],
    ["export const t = Date.now();", "Date.now()"],
    ["export const t = Date['now']();", "Date['now']()"],
    ["export const t = new Date();", "new Date()"],
    ["export const t = Date();", "Date() without new"],
    ["export const t = performance.now();", "performance.now()"],
    ["export const t = process.hrtime();", "process"],
    ["export const f = fetch('x');", "fetch"],
    ["export const f = globalThis.fetch('x');", "globalThis.fetch"],
    ["export const m = import('fs');", "dynamic import"],
    ["export const h = setTimeout(() => 0, 1);", "timers"],
  ])("rejects %j (%s)", async (code) => {
    expect(await errorsFor(code, filePath)).not.toEqual([]);
  });

  it.each([
    ["import { wrapPi } from './angles';\nexport const x = wrapPi;", "sibling core import"],
    ["import type { LatLon } from './types';\nexport type X = LatLon;", "sibling type import"],
    ["export const t = new Date(0).toISOString();", "new Date(ms) formatting a passed-in time"],
    ["import SunCalc from 'suncalc';\nexport const s = SunCalc;", "suncalc (pure)"],
  ])("allows %j (%s)", async (code) => {
    expect(await errorsFor(code, filePath)).toEqual([]);
  });
});

describe("purity lint rule at an edge", () => {
  it("does not restrict the open-meteo package, which does network and filesystem I/O", async () => {
    expect(await errorsFor("import fs from 'fs';\nexport const x = [fs, fetch('x')];", "packages/open-meteo/src/openMeteo.ts")).toEqual([]);
  });

  it("does not restrict the boat package's Signal K entry", async () => {
    expect(
      await errorsFor(
        "import type { ServerAPI } from '@signalk/server-api';\nexport type X = ServerAPI;",
        "packages/boat/src/signalk/index.ts",
      ),
    ).toEqual([]);
  });
});

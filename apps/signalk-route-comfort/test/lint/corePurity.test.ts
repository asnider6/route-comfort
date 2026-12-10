import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/**
 * The core-purity rule is the only automatic guard on "src/core never touches Signal K,
 * the network, the filesystem or the clock". These tests lint snippets as if they were a
 * core file, so a gap in the rule shows up as a failing test.
 */
const eslint = new ESLint();
// An existing core file, so the type-aware parser accepts the path; its text is replaced.
const CORE_FILE = "apps/signalk-route-comfort/src/core/units.ts";

async function errorsFor(code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: CORE_FILE });
  return (result?.messages ?? [])
    .filter((m) => m.severity === 2)
    .filter((m) => m.ruleId?.startsWith("no-restricted") || m.ruleId === "@typescript-eslint/no-require-imports")
    .map((m) => `${m.ruleId ?? "parse"}: ${m.message}`);
}

describe("core purity lint rule", () => {
  it.each([
    ["import fs from 'fs';\nexport const x = fs;", "fs"],
    ["import os from 'os';\nexport const x = os;", "os"],
    ["import cp from 'child_process';\nexport const x = cp;", "child_process"],
    ["import { x } from 'node:path';\nexport const y = x;", "node: prefix"],
    ["import type { ServerAPI } from '@signalk/server-api';\nexport type X = ServerAPI;", "@signalk"],
    ["export * from '../plugin';", "bare ../plugin"],
    ["export * from '../sources/openMeteo';", "../sources/…"],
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
    expect(await errorsFor(code)).not.toEqual([]);
  });

  it.each([
    ["import { wrapPi } from './angles';\nexport const x = wrapPi;", "sibling core import"],
    ["import type { LatLon } from './types';\nexport type X = LatLon;", "sibling type import"],
    ["export const t = new Date(0).toISOString();", "new Date(ms) formatting a passed-in time"],
    ["import SunCalc from 'suncalc';\nexport const s = SunCalc;", "suncalc (pure)"],
  ])("allows %j (%s)", async (code) => {
    expect(await errorsFor(code)).toEqual([]);
  });
});

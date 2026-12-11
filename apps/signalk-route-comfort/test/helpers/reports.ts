import type { RecordInput } from "../../src/core/conditions";
import { assessOption, type AssessedOption, type SegmentReport } from "../../src/core/report";
import type { Level } from "../../src/core/discomfort";
import type { DiscomfortKind } from "../../src/core/discomfortSet";
import type { Hazard } from "../../src/core/hazards";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { MODERATE } from "../../src/core/thresholds";
import type { SailedOption } from "@route-comfort/route-timing";
import { PS37_PROFILE } from "./boatProfiles";

export const quietInput = (option: Partial<SailedOption> = {}): RecordInput => ({
  conditions: {
    twsMps: 5,
    twdRad: 0,
    gustMps: null,
    combinedHsM: null,
    waves: [{ kind: "primarySwell" as const, heightM: 0.2, periodS: 10, fromRad: 0 }],
  },
  option: { tack: "direct" as const, headingRad: 0, twaRad: 0, boatSpeedMps: 2.5, longerTack: true, ...option },
  mode: "direct" as const,
  boat: PS37_PROFILE,
  night: false,
});

export const quiet = (option: Partial<SailedOption> = {}): AssessedOption =>
  assessOption(quietInput(option), MODERATE, defaultSailPlanConfig());

/** Wind but no wave data at all (no marine cell near the coast): only the wind checks can run. */
export const windOnly = (option: Partial<SailedOption> = {}): AssessedOption => {
  const input = quietInput(option);
  return assessOption({ ...input, conditions: { ...input.conditions, waves: null, combinedHsM: null } }, MODERATE, defaultSailPlanConfig());
};

/** Wind and a combined sea height with no direction or period. */
export const combinedOnly = (hsM: number, option: Partial<SailedOption> = {}): AssessedOption => {
  const input = quietInput(option);
  return assessOption({ ...input, conditions: { ...input.conditions, waves: null, combinedHsM: hsM } }, MODERATE, defaultSailPlanConfig());
};

export const hazard = (severity: Hazard["severity"], kind: Hazard["kind"] = "strongWind", magnitude = 1, reason = "r"): Hazard => ({
  kind,
  severity,
  reason,
  magnitude,
});

/** An option with hand-set hazards and heel level, so the test does not depend on thresholds. */
export const rated = (over: {
  hazards?: readonly Hazard[];
  heel?: Level;
  levels?: Partial<Record<DiscomfortKind, Level>>;
  night?: boolean;
  tack?: SailedOption["tack"];
  longerTack?: boolean;
}): AssessedOption => {
  const base = quiet({ tack: over.tack ?? "starboard", longerTack: over.longerTack ?? true });
  const levels: Partial<Record<DiscomfortKind, Level>> = { heel: over.heel ?? "none", ...over.levels };
  return {
    ...base,
    conditions: { ...base.conditions, night: over.night ?? false },
    hazards: over.hazards ?? [],
    discomfort: Object.fromEntries(
      Object.entries(base.discomfort).map(([k, d]) => [k, { ...d, level: levels[k as DiscomfortKind] ?? d.level }]),
    ) as AssessedOption["discomfort"],
  };
};

export const HOUR_MS = 3600_000;
export const NOON = Date.UTC(2026, 5, 1, 19, 0, 0);

const POS = { lat: 47.6, lon: -122.4 };

/** A segment of `hours` hours starting at `index` hours after NOON, recommending its first option. */
export const segment = (index: number, over: Partial<SegmentReport> & { readonly hours?: number } = {}): SegmentReport => {
  const { hours = 1, ...rest } = over;
  return {
    index,
    legIndex: 0,
    start: POS,
    end: POS,
    mid: POS,
    distanceM: 1000,
    startTime: new Date(NOON + index * HOUR_MS).toISOString(),
    endTime: new Date(NOON + (index + hours) * HOUR_MS).toISOString(),
    mode: "direct",
    twsMps: 5,
    twdRad: 0,
    gustMps: null,
    notes: [],
    options: [quiet()],
    recommended: 0,
    ...rest,
  };
};

export const noForecast = (index: number, hours = 1): SegmentReport =>
  segment(index, { hours, mode: "noForecast", options: [], recommended: -1, twsMps: null, twdRad: null });

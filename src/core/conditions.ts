/**
 * The conditions on board for one sailed option on one segment: what the boat meets,
 * with the boat's own figures alongside. Hazards, discomfort and the description all read this record.
 */
import { wrapPi } from "./angles";
import { beaufortForce } from "./beaufort";
import { CATEGORY_LIMITS, surfRidingSpeedMps, type DesignCategory, type SeakeepingBoat } from "./seakeepingBoat";
import type { SeaStateThresholds } from "./seaStateThresholds";
import type { SailedOption, SegmentMode } from "./types";
import type { PointConditions } from "./types";
import { analyzeWave, isValidWaveSystem, type WaveAnalysis } from "./waves";
import { apparentWind, pointOfSail, type PointOfSail } from "./wind";

/** Rayleigh: the expected largest of about 1000 waves is 1.86 × Hs (Longuet-Higgins 1952). */
export const LARGEST_WAVE_FACTOR = 1.86;

export interface WindConditions {
  readonly twsMps: number;
  readonly gustMps: number | null;
  readonly twdRad: number;
  readonly twaRad: number;
  readonly beaufort: number;
  readonly awsMps: number;
  readonly awaRad: number;
  readonly pointOfSail: PointOfSail;
}

export interface WaveConditions extends WaveAnalysis {
  readonly lambdaOverLwl: number;
  readonly largestWaveM: number;
  readonly largestOverLoa: number;
  /** IMO surf-riding speed; null unless the wave is within 45° of dead astern. */
  readonly surfRidingSpeedMps: number | null;
  /** Boat speed along the wave's travel, V·cos(π − μ). */
  readonly downWaveSpeedMps: number;
  readonly teOverRoll: number | null;
}

export interface ConditionsRecord {
  readonly mode: SegmentMode;
  readonly tack: SailedOption["tack"];
  readonly headingRad: number;
  readonly boatSpeedMps: number;
  /** null when the forecast has no wind here. Forecast values; the rest computed. */
  readonly wind: WindConditions | null;
  /** Valid systems at or above minSystemHsM. null when there is no breakdown by system. */
  readonly waves: readonly WaveConditions[] | null;
  /** Set only when a combined height is known without a usable breakdown. */
  readonly combinedOnly: {
    readonly hsM: number;
    readonly source: string | null;
  } | null;
  /** √ΣHs² over every valid system, or the combined Hs; null with no wave data at all. */
  readonly totalHsM: number | null;
  readonly envelope: {
    readonly category: DesignCategory;
    /** totalHsM ÷ the category's Hs limit; null for category A or no wave data. */
    readonly hsRatio: number | null;
    /** The category's Beaufort limit minus the force here; null for category A or no wind. */
    readonly beaufortMargin: number | null;
  };
  readonly night: boolean;
  readonly boat: SeakeepingBoat;
}

export interface RecordInput {
  readonly conditions: PointConditions;
  readonly option: SailedOption;
  readonly mode: SegmentMode;
  readonly boat: SeakeepingBoat;
  readonly night: boolean;
}

/** Null unless both the speed and the direction are known: a gust alone says nothing about the wind. */
const windConditions = (c: PointConditions, option: SailedOption): WindConditions | null => {
  const { twsMps, twdRad } = c;
  if (twsMps === null || twdRad === null) return null;
  const twaRad = wrapPi(twdRad - option.headingRad);
  const apparent = apparentWind(twsMps, twaRad, option.boatSpeedMps);
  return {
    twsMps,
    gustMps: c.gustMps,
    twdRad,
    twaRad,
    beaufort: beaufortForce(twsMps),
    awsMps: apparent.awsMps,
    awaRad: apparent.awaRad,
    pointOfSail: pointOfSail(twaRad),
  };
};

const waveConditions = (analysis: WaveAnalysis, option: SailedOption, boat: SeakeepingBoat): WaveConditions => {
  const largestWaveM = LARGEST_WAVE_FACTOR * analysis.heightM;
  return {
    ...analysis,
    lambdaOverLwl: analysis.wavelengthM / boat.lwlM.value,
    largestWaveM,
    largestOverLoa: largestWaveM / boat.loaM.value,
    surfRidingSpeedMps: surfRidingSpeedMps(boat.lwlM.value, analysis.muRad),
    downWaveSpeedMps: option.boatSpeedMps * Math.cos(Math.PI - analysis.muRad),
    teOverRoll: analysis.encounterPeriodS === null ? null : analysis.encounterPeriodS / boat.rollPeriodS.value,
  };
};

export function buildConditions(input: RecordInput, t: SeaStateThresholds): ConditionsRecord {
  const { conditions, option, boat } = input;
  const valid = (conditions.waves ?? []).filter(isValidWaveSystem);
  const hasBreakdown = valid.length > 0;
  const combinedHsM = conditions.combinedHsM;
  const totalHsM = hasBreakdown ? Math.sqrt(valid.reduce((sum, s) => sum + s.heightM * s.heightM, 0)) : combinedHsM;
  const waves = hasBreakdown
    ? valid
        .filter((s) => s.heightM >= t.minSystemHsM)
        .map((s) => waveConditions(analyzeWave(s, option.headingRad, option.boatSpeedMps, t.ridingWithWavesEpsilon), option, boat))
    : null;
  const wind = windConditions(conditions, option);
  const category = boat.designCategory.value;
  const limits = CATEGORY_LIMITS[category];
  return {
    mode: input.mode,
    tack: option.tack,
    headingRad: option.headingRad,
    boatSpeedMps: option.boatSpeedMps,
    wind,
    waves,
    combinedOnly: !hasBreakdown && combinedHsM !== null ? { hsM: combinedHsM, source: conditions.combinedHsSource ?? null } : null,
    totalHsM,
    envelope: {
      category,
      hsRatio: limits.hsM === null || totalHsM === null ? null : totalHsM / limits.hsM,
      beaufortMargin: limits.beaufort === null || wind === null ? null : limits.beaufort - wind.beaufort,
    },
    night: input.night,
    boat,
  };
}

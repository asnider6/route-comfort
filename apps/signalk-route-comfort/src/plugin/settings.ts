/**
 * Plugin settings: what the user sets in the Admin UI, in knots, degrees and nautical miles,
 * and their conversion to the core's SI config. Units are converted here and nowhere else.
 */
import type { AssessConfig } from "../core/assess";
import {
  resolveBoat,
  type BoatProfile,
  type BoatSources,
  type DesignCategory,
  type KeelType,
  type SourceConflict,
} from "@route-comfort/boat";
import { type BoatSpeedModel, segmentMaxLengthM } from "@route-comfort/route-timing";
import {
  calibrate,
  DEFAULT_DOWNWIND_REEF_TWS_KN,
  DEFAULT_SAIL_STEPS,
  defaultSailPlanConfig,
  type SailPlanConfig,
} from "@route-comfort/sail-plan";
import { resolveThresholds, RETIRED_THRESHOLDS, type Preset, type Thresholds } from "../core/thresholds";
import { degToRad, knToMps } from "@route-comfort/kernel";
import { DEFAULT_WIND_MODEL } from "@route-comfort/open-meteo";
import { thresholdDescription } from "./thresholdNotes";

const PRESETS: readonly Preset[] = ["conservative", "moderate", "bold"];
const KEEL_TYPES: readonly KeelType[] = ["fin", "bulb", "wing", "long", "lifting"];
const DESIGN_CATEGORIES: readonly DesignCategory[] = ["A", "B", "C", "D"];
/** Each departure is a full timeline; a dozen is plenty to compare and keeps a Pi responsive. */
export const MAX_DEPARTURES = 12;
/** Shorter segments than this add work without adding detail: the forecast grid is about 15 nm. */
export const MIN_SEGMENT_NM = 0.1;

/** A threshold key in user units: speeds in knots, angles in degrees; heights, steepness and Hz unchanged. */
type UserKey<K extends string> = K extends `${infer B}Mps` ? `${B}Kn` : K extends `${infer B}Rad` ? `${B}Deg` : K;
export type UserThresholds = { [K in keyof Thresholds as UserKey<K>]: number };

interface ThresholdField {
  key: keyof Thresholds;
  toSi: (v: number) => number;
  fromSi: (v: number) => number;
  title: string;
}

interface Conversion {
  toSi: (v: number) => number;
  fromSi: (v: number) => number;
  unit: string | null;
}
const kn: Conversion = { toSi: knToMps, fromSi: (v) => v / knToMps(1), unit: "kn" };
const deg: Conversion = { toSi: degToRad, fromSi: (v) => v / degToRad(1), unit: "°" };
const same: Conversion = { toSi: (v) => v, fromSi: (v) => v, unit: null };

/** Titles for the Admin UI; the unit, if any, goes in the title. */
const TITLES: Record<keyof Thresholds, string> = {
  windWarningMps: "Strong wind caution, sustained",
  gustWarningMps: "Strong wind warning, gusts",
  headCautionHsM: "Head/bow seas caution height (m)",
  headWarningHsM: "Head/bow seas warning height (m)",
  beamCautionHsM: "Beam seas caution height (m)",
  beamWarningHsM: "Beam seas warning height (m)",
  surfSpeedRatio: "Surfing when boat speed down-wave reaches this fraction of wave speed",
  surfCautionSteepness: "Surfing caution steepness",
  followingWarningHsM: "Following seas warning height (m)",
  crossSeaMinHsM: "Cross sea: smallest system that counts (m)",
  crossSeaMinAngleRad: "Cross sea: smallest angle between systems",
  rollWindow: "Roll resonance window (fraction of the roll period)",
  rollModerateWindowFactor: "Roll resonance moderate: window as a multiple of the high window",
  rollEstimateUncertainty: "Roll resonance: uncertainty of an estimated roll period (fraction)",
  minSystemHsM: "Ignore wave systems smaller than (m)",
  motionMinHsM: "Motion words: smallest wave system that counts (m)",
  ridingWithWavesEpsilon: "Riding with the waves: speed match tolerance (fraction)",
  knockdownLoaRatio: "Knockdown risk: wave height as a fraction of boat length",
  breakingSteepness: "Breaking waves: steepness limit",
  envelopeCautionHsFraction: "Design envelope caution: fraction of the limit wave height",
  envelopeCautionBeaufortMargin: "Design envelope caution: Beaufort force steps below the limit",
  seasickMinWavelengthLwlRatio: "Seasickness: shortest wavelength that counts (boat lengths)",
  seasickLowPct: "Seasickness low: incidence (%)",
  seasickModeratePct: "Seasickness moderate: incidence (%)",
  seasickHighPct: "Seasickness high: incidence (%)",
  slamMinWavelengthLwlRatio: "Slamming: shortest wavelength (boat lengths)",
  slamMaxWavelengthLwlRatio: "Slamming: longest wavelength (boat lengths)",
  slamLowRatio: "Slamming low: wave height as a fraction of the draft",
  slamModerateRatio: "Slamming moderate: wave height as a fraction of the draft",
  slamHighRatio: "Slamming high: wave height as a fraction of the draft",
  rollyDownwindHsM: "Rolly downwind: smallest wave height (m)",
  beamSwellRollHsM: "Rolling in a beam sea: smallest wave height (m)",
  heelToleranceRad: "Heel tolerance: the angle you will carry before reefing",
  heelModerateRad: "Heel moderate: angle",
  gustMarginRad: "Heel in gusts: margin over the tolerance",
  wetAwsMps: "Wet deck: apparent wind",
  wetMinHsM: "Wet deck: smallest wave height (m)",
  confusedHighFactor: "Confused sea high: factor over the limit",
  discomfortBrieflyShare: 'Discomfort "briefly": below this share of the passage',
  discomfortMostShare: 'Discomfort "most of the trip": at least this share of the passage',
};

/** The unit a threshold is shown in, from the unit its name ends with. */
const converterFor = (key: string): typeof kn => {
  if (key.endsWith("Mps")) return kn;
  return key.endsWith("Rad") ? deg : same;
};

/** Every threshold, by its user-unit key. */
const THRESHOLD_FIELDS: Record<string, ThresholdField> = Object.fromEntries(
  (Object.keys(TITLES) as (keyof Thresholds)[]).map((key) => {
    const conv = converterFor(key);
    const unit = conv.unit === null ? "" : ` (${conv.unit})`;
    const userKey = key.replace(/Mps$/, "Kn").replace(/Rad$/, "Deg");
    return [userKey, { key, toSi: conv.toSi, fromSi: conv.fromSi, title: `${TITLES[key]}${unit}` }];
  }),
);

export interface PluginSettings {
  boat: {
    /** Optional here: LOA can also come from Signal K or the boat model. Without any, the assessment says so. */
    loaM?: number;
    lwlM?: number;
    beamM?: number;
    draftM?: number;
    displacementKg?: number;
    ballastKg?: number;
    designYear?: number;
    keelType?: KeelType;
    designCategory?: DesignCategory;
    /** A model from data/sailboats.json that fills any figure not entered here or in Signal K. */
    model?: string;
    /**
     * Metacentric height used to estimate a roll period nobody entered. The default 0.5 m is an effective value: it
     * makes the ship formula match a yacht measured with its rig up, so it also stands in for the mast's roll inertia.
     */
    assumedGmM: number;
    fallbackSpeedKn: number;
    minSailSpeedKn: number;
    rollPeriodS?: number;
    sailPlan: {
      /** Apparent wind at which you put in the first reef, sustained: the most reliable input. */
      reefPointAwsKn?: number;
      /** Heel you carry at that reef point; 20° if left out. */
      reefPointHeelDeg?: number;
      /** Your sail inventory, full sail first; the default has five steps: full sail, first reef, second reef, second reef with the headsail reduced, third reef or storm jib. */
      steps?: { name: string; areaFraction: number }[];
      /** True wind at which each step after full sail is needed downwind. */
      downwindReefTwsKn?: number[];
      minHoldHours: number;
      duskLeadHours: number;
      holdReefsUntilDaylight: boolean;
    };
  };
  /** How tidal-current predictions are used when the tidal-currents plugin is running. */
  currents: {
    /** A current station farther than this from a leg's midpoint is not used for that leg. */
    maxStationDistanceNm: number;
    /** The lowest speed made good along a leg once a foul current is applied. */
    minHeadwayKn: number;
  };
  tolerance: { preset: Preset; overrides?: Partial<UserThresholds> };
  segmentMaxNm: number;
  segmentMaxMinutes: number;
  departureOffsetsHours: number[];
  maxPassageHours: number;
  /** From here refuses a boat farther than this from the point where it would join the route. */
  maxJoinNm: number;
  cacheMinutes: number;
  /** Open-Meteo forecast model for wind. */
  windModel: string;
  writeFreeboard: boolean;
}

export const DEFAULT_SETTINGS: Readonly<PluginSettings> = Object.freeze({
  boat: Object.freeze({
    fallbackSpeedKn: 5,
    minSailSpeedKn: 3,
    assumedGmM: 0.5,
    sailPlan: Object.freeze({ minHoldHours: 2, duskLeadHours: 4, holdReefsUntilDaylight: true }),
  }),
  currents: Object.freeze({ maxStationDistanceNm: 2, minHeadwayKn: 1 }),
  tolerance: Object.freeze({ preset: "moderate" }),
  segmentMaxNm: 5,
  segmentMaxMinutes: 60,
  departureOffsetsHours: [0, 6, 12, 24],
  maxPassageHours: 72,
  maxJoinNm: 50,
  cacheMinutes: 60,
  windModel: DEFAULT_WIND_MODEL,
  writeFreeboard: false,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The boat settings that may be left out; the rest have defaults. */
const OPTIONAL_BOAT_KEYS: ReadonlySet<string> = new Set([
  "loaM",
  "lwlM",
  "beamM",
  "draftM",
  "displacementKg",
  "ballastKg",
  "designYear",
  "keelType",
  "designCategory",
  "model",
  "rollPeriodS",
] satisfies readonly (keyof PluginSettings["boat"])[]);

/** Boat settings that were once offered and are no longer read. */
const RETIRED_BOAT_KEYS: ReadonlySet<string> = new Set(["polarPath"]);

/** An optional boat setting saved as null (a cleared field in the Admin UI) is one that was not entered. */
const withoutNullOptionals = (boat: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(boat).filter(([k, v]) => !RETIRED_BOAT_KEYS.has(k) && !(v === null && OPTIONAL_BOAT_KEYS.has(k))));

/** One warning for each saved setting that is no longer read, so it doesn't go unnoticed. */
export const retiredSettingWarnings = (raw: unknown): readonly string[] => {
  const boat = isRecord(raw) && isRecord(raw.boat) ? raw.boat : {};
  const polarPath = boat.polarPath;
  return polarPath === undefined || polarPath === null || polarPath === ""
    ? []
    : ["polarPath is no longer read: import the file into Polar Management and select it."];
};

const OPTIONAL_SAIL_PLAN_KEYS: ReadonlySet<string> = new Set([
  "reefPointAwsKn",
  "reefPointHeelDeg",
  "steps",
  "downwindReefTwsKn",
] satisfies readonly (keyof PluginSettings["boat"]["sailPlan"])[]);

/** The same for the sail plan's optional settings. */
const withoutNullSailPlanOptionals = (plan: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(plan).filter(([k, v]) => !(v === null && OPTIONAL_SAIL_PLAN_KEYS.has(k))));

/**
 * Fill in defaults for whatever the Admin UI didn't save, and drop optional boat settings saved as null. Values are
 * not checked here: toAssessConfig rejects bad ones by name.
 */
export function withDefaults(raw: unknown): PluginSettings {
  const r = isRecord(raw) ? raw : {};
  const boat = isRecord(r.boat) ? r.boat : {};
  const tolerance = isRecord(r.tolerance) ? r.tolerance : {};
  const currents = isRecord(r.currents) ? r.currents : {};
  return {
    ...DEFAULT_SETTINGS,
    ...r,
    boat: {
      ...DEFAULT_SETTINGS.boat,
      ...withoutNullOptionals(boat),
      sailPlan: {
        ...DEFAULT_SETTINGS.boat.sailPlan,
        ...(isRecord(boat.sailPlan) ? withoutNullSailPlanOptionals(boat.sailPlan) : {}),
      },
    },
    currents: { ...DEFAULT_SETTINGS.currents, ...currents },
    tolerance: { ...DEFAULT_SETTINGS.tolerance, ...tolerance },
    departureOffsetsHours: Array.isArray(r.departureOffsetsHours)
      ? [...(r.departureOffsetsHours as number[])]
      : [...DEFAULT_SETTINGS.departureOffsetsHours],
  };
}

function check(name: string, value: unknown, ok: (v: number) => boolean, rule: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || !ok(value)) {
    throw new RangeError(`Setting ${name} must be ${rule}, got ${String(value)}`);
  }
}

function checkOneOf(name: string, value: unknown, allowed: readonly string[]): void {
  if (value !== undefined && !allowed.some((a) => a === value)) {
    throw new RangeError(`Setting ${name} must be one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`);
  }
}

/** Reject settings the core can't run with, naming the setting. The schema says the same to the Admin UI. */
export function validateSettings(s: PluginSettings): void {
  const positive = (v: number): boolean => v > 0;
  const nonNegative = (v: number): boolean => v >= 0;
  check("boat.fallbackSpeedKn", s.boat.fallbackSpeedKn, positive, "greater than 0");
  check("boat.minSailSpeedKn", s.boat.minSailSpeedKn, nonNegative, "0 or more");
  // Every length, mass and period the owner entered must be a real, positive figure.
  const positives = {
    "boat.loaM": s.boat.loaM,
    "boat.lwlM": s.boat.lwlM,
    "boat.beamM": s.boat.beamM,
    "boat.draftM": s.boat.draftM,
    "boat.displacementKg": s.boat.displacementKg,
    "boat.ballastKg": s.boat.ballastKg,
    "boat.rollPeriodS": s.boat.rollPeriodS,
  };
  Object.entries(positives)
    .filter(([, value]) => value !== undefined)
    .forEach(([name, value]) => {
      check(name, value, positive, "greater than 0");
    });
  check("boat.assumedGmM", s.boat.assumedGmM, positive, "greater than 0");
  if (s.boat.designYear !== undefined) {
    check("boat.designYear", s.boat.designYear, (v) => Number.isInteger(v) && v >= 1850 && v <= 2100, "a whole year from 1850 to 2100");
  }
  if (s.boat.model !== undefined && typeof s.boat.model !== "string") {
    throw new RangeError(`Setting boat.model must be a model name, got ${JSON.stringify(s.boat.model)}`);
  }
  checkOneOf("boat.keelType", s.boat.keelType, KEEL_TYPES);
  checkOneOf("boat.designCategory", s.boat.designCategory, DESIGN_CATEGORIES);
  validateSailPlan(s.boat.sailPlan);
  check("segmentMaxNm", s.segmentMaxNm, (v) => v >= MIN_SEGMENT_NM, `at least ${MIN_SEGMENT_NM}`);
  check("segmentMaxMinutes", s.segmentMaxMinutes, positive, "greater than 0");
  check("maxPassageHours", s.maxPassageHours, positive, "greater than 0");
  check("maxJoinNm", s.maxJoinNm, positive, "greater than 0");
  check("cacheMinutes", s.cacheMinutes, nonNegative, "0 or more");
  check("currents.maxStationDistanceNm", s.currents.maxStationDistanceNm, positive, "greater than 0");
  check("currents.minHeadwayKn", s.currents.minHeadwayKn, positive, "greater than 0");
  const offsets: unknown = s.departureOffsetsHours;
  if (!Array.isArray(offsets) || offsets.length === 0 || offsets.length > MAX_DEPARTURES) {
    throw new RangeError(`Setting departureOffsetsHours must list 1 to ${MAX_DEPARTURES} offsets, got ${JSON.stringify(offsets)}`);
  }
  offsets.forEach((o: unknown) => {
    check("departureOffsetsHours", o, nonNegative, "a list of hours, each 0 or more");
  });
  if (!PRESETS.includes(s.tolerance.preset)) {
    throw new RangeError(`Setting tolerance.preset must be one of ${PRESETS.join(", ")}, got ${s.tolerance.preset}`);
  }
}

const validateSailPlan = (p: PluginSettings["boat"]["sailPlan"]): void => {
  const positive = (v: number): boolean => v > 0;
  const nonNegative = (v: number): boolean => v >= 0;
  if (p.reefPointAwsKn !== undefined) check("boat.sailPlan.reefPointAwsKn", p.reefPointAwsKn, positive, "greater than 0");
  if (p.reefPointHeelDeg !== undefined) {
    check("boat.sailPlan.reefPointHeelDeg", p.reefPointHeelDeg, (v) => v > 0 && v < 45, "between 0 and 45");
  }
  check("boat.sailPlan.minHoldHours", p.minHoldHours, nonNegative, "0 or more");
  check("boat.sailPlan.duskLeadHours", p.duskLeadHours, nonNegative, "0 or more");
  const fail = (name: string, rule: string, got: unknown): never => {
    throw new RangeError(`Setting boat.sailPlan.${name} must be ${rule}, got ${JSON.stringify(got)}`);
  };
  const steps: unknown = p.steps;
  if (steps !== undefined) {
    if (!Array.isArray(steps) || steps.length === 0) fail("steps", "a non-empty list of sail steps", steps);
    (steps as readonly unknown[]).forEach((st, i, all) => {
      const step = isRecord(st) ? st : {};
      const fraction = step.areaFraction;
      if (typeof step.name !== "string" || step.name.trim() === "") fail("steps", "steps that each have a name", st);
      if (typeof fraction !== "number" || !(fraction > 0 && fraction <= 1)) {
        fail("steps", "steps whose area fraction is above 0 and at most 1", st);
      }
      const prev = i === 0 ? undefined : all[i - 1];
      const prevFraction = isRecord(prev) ? prev.areaFraction : undefined;
      if (typeof fraction === "number" && typeof prevFraction === "number" && !(fraction < prevFraction)) {
        fail("steps", "steps listed from full sail down, each with a smaller area fraction than the one before", steps);
      }
    });
  }
  const downwind: unknown = p.downwindReefTwsKn;
  if (downwind !== undefined) {
    const expected = (p.steps?.length ?? DEFAULT_SAIL_STEPS.length) - 1;
    if (!Array.isArray(downwind) || downwind.length !== expected) {
      fail("downwindReefTwsKn", `${expected} wind speeds, one for each step after full sail`, downwind);
    }
    (downwind as readonly unknown[]).forEach((v, i, all) => {
      const prev = i === 0 ? 0 : all[i - 1];
      if (typeof v !== "number" || !(v > 0) || typeof prev !== "number" || v < prev) {
        fail("downwindReefTwsKn", "positive wind speeds, each at least the one before", downwind);
      }
    });
  }
};

/** The true wind for each step after full sail: the defaults, extended by 6 kn a step past them (judgement). */
const defaultDownwindKn = (stepCount: number): readonly number[] =>
  Array.from({ length: Math.max(stepCount - 1, 0) }, (_, i) => {
    const last = DEFAULT_DOWNWIND_REEF_TWS_KN.length - 1;
    return DEFAULT_DOWNWIND_REEF_TWS_KN[i] ?? (DEFAULT_DOWNWIND_REEF_TWS_KN[last] ?? 0) + 6 * (i - last);
  });

/** Settings (already validated) to the core's sail plan: the owner's reef point when set, else the default one. */
export const toSailPlanConfig = (s: PluginSettings["boat"]["sailPlan"]): SailPlanConfig => {
  const base = defaultSailPlanConfig();
  const steps = s.steps ?? base.steps;
  return {
    calibration:
      s.reefPointAwsKn === undefined ? base.calibration : calibrate(knToMps(s.reefPointAwsKn), degToRad(s.reefPointHeelDeg ?? 20), "owner"),
    steps,
    downwindReefTwsMps: (s.downwindReefTwsKn ?? defaultDownwindKn(steps.length)).map(knToMps),
    minHoldHours: s.minHoldHours,
    duskLeadHours: s.duskLeadHours,
    holdReefsUntilDaylight: s.holdReefsUntilDaylight,
  };
};

const toUserKey = (key: string): string => key.replace(/Mps$/, "Kn").replace(/Rad$/, "Deg");

/** The names of limits the v1 rules had, as the settings form (user units) and the threshold names spell them. */
const RETIRED_KEYS: ReadonlySet<string> = new Set([...RETIRED_THRESHOLDS, ...RETIRED_THRESHOLDS.map(toUserKey)]);

/** One warning for each retired override, so a saved setting that no longer does anything doesn't go unnoticed. */
export const retiredOverrideWarnings = (overrides: Readonly<Record<string, unknown>> = {}): readonly string[] =>
  Object.keys(overrides)
    .filter((key) => RETIRED_KEYS.has(key))
    .map((key) => `Threshold override ${key} is no longer used and was ignored`);

/** Convert user-unit overrides to SI threshold overrides. They come from saved JSON, so anything may be there. */
export function overridesToSi(overrides: Partial<UserThresholds> = {}): Partial<Thresholds> {
  const raw: Record<string, unknown> = overrides;
  return Object.fromEntries(
    Object.entries(raw)
      .filter(([userKey]) => !RETIRED_KEYS.has(userKey))
      .flatMap(([userKey, value]) => {
        const field = THRESHOLD_FIELDS[userKey];
        if (field === undefined) throw new RangeError(`unknown threshold "${userKey}"`);
        if (value === undefined || value === null) return [];
        // Non-numbers become NaN and are rejected by resolveThresholds, by name.
        return [[field.key, typeof value === "number" ? field.toSi(value) : Number.NaN]];
      }),
  );
}

/** What the boat's other sources gave for one assessment: Signal K, the chosen model, and their own warnings. */
export interface BoatSourcesRead {
  readonly signalK: BoatSources["signalK"];
  readonly model: BoatSources["model"];
  readonly warnings: readonly string[];
}

const FIELD_LABELS: Readonly<Record<SourceConflict["field"], string>> = {
  loaM: "length overall",
  lwlM: "waterline length",
  beamM: "beam",
  draftM: "draft",
  displacementKg: "displacement",
  ballastKg: "ballast",
  designYear: "design year",
  keelType: "keel type",
  designCategory: "design category",
  rollPeriodS: "roll period",
};

/** SI values with up to three decimals, no trailing zeros: 8.46, 1.676, 7348. */
const shown = (v: number): string => String(Number(v.toFixed(3)));

/** "Boat draft: settings say 8.46, Signal K design.length says 8.9". */
export const conflictWarning = (c: SourceConflict): string =>
  `Boat ${FIELD_LABELS[c.field]}: ${c.values
    .map((v) => `${v.source} ${v.source === "settings" ? "say" : "says"} ${shown(v.value)}`)
    .join(", ")}`;

export const conflictWarnings = (boat: BoatProfile): readonly string[] => boat.conflicts.map(conflictWarning);

/** The assessment config; `speedModel` is the boat's speed from its polar, or null to sail at the fixed fallback speed. */
export function toAssessConfig(
  s: PluginSettings,
  speedModel: BoatSpeedModel | null,
  sources: BoatSourcesRead,
): { config: AssessConfig; warnings: string[] } {
  validateSettings(s);
  const config: AssessConfig = {
    segmentMaxLengthM: segmentMaxLengthM(s.segmentMaxNm, s.boat.fallbackSpeedKn, s.segmentMaxMinutes),
    sailing: {
      speedModel,
      fallbackSpeedMps: knToMps(s.boat.fallbackSpeedKn),
      minSailSpeedMps: knToMps(s.boat.minSailSpeedKn),
    },
    thresholds: resolveThresholds(s.tolerance.preset, overridesToSi(s.tolerance.overrides)),
    // Settings win over Signal K, which wins over the model; the rest is estimated.
    boat: resolveBoat({
      settings: s.boat,
      signalK: sources.signalK,
      model: sources.model,
      assumedGmM: s.boat.assumedGmM,
    }),
    sailPlan: toSailPlanConfig(s.boat.sailPlan),
  };
  return {
    config,
    warnings: [...retiredOverrideWarnings(s.tolerance.overrides), ...sources.warnings, ...conflictWarnings(config.boat)],
  };
}

// ---- JSON Schema for the Admin UI ------------------------------------------------------------------------

const num = (title: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "number",
  title,
  ...extra,
});

const overrideProperties = Object.fromEntries(
  Object.entries(THRESHOLD_FIELDS).map(([userKey, f]) => {
    return [userKey, num(f.title, { minimum: 0, description: thresholdDescription(f.key) })];
  }),
);

export const settingsSchema = (modelNames: readonly string[]) => ({
  type: "object",
  title: "Route Comfort",
  description: "Advisory only. Thresholds are provisional rules of thumb, not tested limits: tune them against your own passages.",
  properties: {
    boat: {
      type: "object",
      title: "Monohull",
      description:
        "Each figure comes from the first source that has it: these settings, then Signal K, then the boat model, then an estimate (labelled as one).",
      properties: {
        loaM: num("Length overall (m)", {
          exclusiveMinimum: 0,
          description: "Needed for any assessment. Leave blank if Signal K or your boat model gives it.",
        }),
        lwlM: num("Waterline length (m)", { exclusiveMinimum: 0 }),
        beamM: num("Beam (m)", { exclusiveMinimum: 0 }),
        draftM: num("Draft (m)", { exclusiveMinimum: 0 }),
        displacementKg: num("Displacement (kg)", { exclusiveMinimum: 0 }),
        ballastKg: num("Ballast (kg)", { exclusiveMinimum: 0 }),
        designYear: { type: "integer", title: "Design year", minimum: 1850, maximum: 2100 },
        keelType: { type: "string", title: "Keel type", enum: [...KEEL_TYPES] },
        designCategory: {
          type: "string",
          title: "CE design category",
          enum: [...DESIGN_CATEGORIES],
          description: "ISO 12217-2. Leave blank and it is assumed from the boat, which is coarse.",
        },
        model: {
          type: "string",
          title: "Boat model",
          // An empty enum is not a valid choice list: with no list there is nothing to choose from, and the form says so.
          ...(modelNames.length === 0 ? {} : { enum: [...modelNames] }),
          description:
            modelNames.length === 0
              ? "The boat model list could not be read, so no model can be chosen. Enter the figures here or set them in Signal K."
              : `Fills any figure not entered here or in Signal K with the model's brochure figure, from a list of ${modelNames.length.toLocaleString("en-US")} boats (Wikipedia; most cite SailboatData.com)`,
        },
        assumedGmM: num("Assumed metacentric height GM (m)", {
          default: DEFAULT_SETTINGS.boat.assumedGmM,
          exclusiveMinimum: 0,
          description:
            "Used to estimate the roll period when you have not entered one. The default 0.5 m matches a measured 34 ft yacht with its rig up; timing the roll at the dock is better.",
        }),
        fallbackSpeedKn: num("Fallback speed (kn)", {
          default: DEFAULT_SETTINGS.boat.fallbackSpeedKn,
          exclusiveMinimum: 0,
          description: "Used without an active polar in Polar Management, and when motoring.",
        }),
        minSailSpeedKn: num("Minimum sailing speed (kn)", {
          default: DEFAULT_SETTINGS.boat.minSailSpeedKn,
          minimum: 0,
          description: "Below this speed made good, motoring at the fallback speed is assumed.",
        }),
        rollPeriodS: num("Natural roll period (s)", {
          exclusiveMinimum: 0,
          description:
            "Optional. At the dock in calm water, rock the boat from side to side, let go, time 10 full rolls and divide by 10. The roll checks run without it on a period estimated from the boat; an entered period replaces the estimate, and lets heavy rolling reach warning instead of stopping at caution.",
        }),
        sailPlan: {
          type: "object",
          title: "Sail plan (reefing)",
          description:
            "Advice on when to reef. Your own reef point is the most reliable input: without it a default for a typical cruising monohull is used and the advice says so. The reef point only calibrates the heel model: a bolder heel tolerance (under Tolerance) reefs later.",
          properties: {
            reefPointAwsKn: num("Reef point: apparent wind (kn)", {
              exclusiveMinimum: 0,
              description:
                "The apparent wind speed at which you put in the first reef, in sustained wind, not gusts. Leave blank to use the default (18 kn).",
            }),
            reefPointHeelDeg: num("Reef point: heel you carry there (°)", {
              exclusiveMinimum: 0,
              exclusiveMaximum: 45,
              description:
                "The heel angle at that reef point when sailing to windward. Used only with the reef point above; 20° if left blank.",
            }),
            steps: {
              type: "array",
              title: "Sail steps, full sail first",
              description:
                "Your sail inventory as steps from full sail down, each with its sail area as a fraction of full sail (1 is full sail), strictly decreasing. Leave blank for the default: full sail, first reef, second reef, second reef with a reduced headsail, third reef or storm jib.",
              minItems: 1,
              items: {
                type: "object",
                required: ["name", "areaFraction"],
                properties: {
                  name: { type: "string", title: "Step name", minLength: 1 },
                  areaFraction: num("Sail area (fraction of full sail)", { exclusiveMinimum: 0, maximum: 1 }),
                },
              },
            },
            downwindReefTwsKn: {
              type: "array",
              title: "Downwind reef points: true wind (kn), one per step after full sail",
              description:
                "Sustained true wind at which each step after full sail is needed on a run or broad reach. Must have one fewer value than the steps, rising. Leave blank for the defaults (25, 32, 38, 44 kn); with your own steps, the defaults are used for as many steps as they cover, then 6 kn more for each extra step.",
              items: { type: "number", exclusiveMinimum: 0 },
            },
            minHoldHours: num("Keep a reef in for at least (h)", {
              default: DEFAULT_SETTINGS.boat.sailPlan.minHoldHours,
              minimum: 0,
              description: "Short lulls do not shake a reef out; going up a step is never delayed.",
            }),
            duskLeadHours: num("Reef before dusk: look ahead (h)", {
              default: DEFAULT_SETTINGS.boat.sailPlan.duskLeadHours,
              minimum: 0,
              description: "Hours before dark within which the plan keeps a reef if the wind will need it by night.",
            }),
            holdReefsUntilDaylight: {
              type: "boolean",
              title: "Hold reefs until daylight",
              default: DEFAULT_SETTINGS.boat.sailPlan.holdReefsUntilDaylight,
              description: "Do not shake a reef out at night.",
            },
          },
        },
      },
    },
    tolerance: {
      type: "object",
      title: "Tolerance",
      properties: {
        preset: {
          type: "string",
          title: "Preset",
          enum: [...PRESETS],
          default: DEFAULT_SETTINGS.tolerance.preset,
          description:
            "Conservative flags earlier (×0.75), bold later (×1.25). Published safety limits and modelling constants stay the same in every preset; each limit below says which it is.",
        },
        overrides: {
          type: "object",
          title: "Threshold overrides",
          properties: overrideProperties,
        },
      },
    },
    segmentMaxNm: num("Longest segment (nm)", { default: DEFAULT_SETTINGS.segmentMaxNm, minimum: MIN_SEGMENT_NM }),
    segmentMaxMinutes: num("Longest segment at the fallback speed (minutes)", {
      default: DEFAULT_SETTINGS.segmentMaxMinutes,
      exclusiveMinimum: 0,
    }),
    departureOffsetsHours: {
      type: "array",
      title: "Departures to compare (hours from now)",
      items: { type: "number", minimum: 0 },
      minItems: 1,
      maxItems: MAX_DEPARTURES,
      default: [...DEFAULT_SETTINGS.departureOffsetsHours],
    },
    maxPassageHours: num("Longest passage (hours)", { default: DEFAULT_SETTINGS.maxPassageHours, exclusiveMinimum: 0 }),
    maxJoinNm: num("Furthest the boat may be from the route for From here (nm)", {
      default: DEFAULT_SETTINGS.maxJoinNm,
      exclusiveMinimum: 0,
    }),
    currents: {
      type: "object",
      title: "Tidal currents",
      description: "Used only when the tidal-currents plugin is running. Without it, speed made good ignores the tide.",
      properties: {
        maxStationDistanceNm: num("Furthest a current station may be from a leg (nm)", {
          default: DEFAULT_SETTINGS.currents.maxStationDistanceNm,
          exclusiveMinimum: 0,
          description:
            "A leg uses the nearest current station only if the station is within this distance of the leg's midpoint. Farther away, the leg is sailed as if there were no current.",
        }),
        minHeadwayKn: num("Lowest speed made good against a foul current (kn)", {
          default: DEFAULT_SETTINGS.currents.minHeadwayKn,
          exclusiveMinimum: 0,
          description:
            "When a foul current is applied to a leg, the speed made good along it is never taken below this, so a strong tide cannot stop or reverse the boat in the timing.",
        }),
      },
    },
    cacheMinutes: num("Keep forecasts for (minutes)", { default: DEFAULT_SETTINGS.cacheMinutes, minimum: 0 }),
    windModel: {
      type: "string",
      title: "Wind forecast model (Open-Meteo)",
      default: DEFAULT_SETTINGS.windModel,
      description: "An Open-Meteo forecast model name. The default blends HRRR and GFS.",
    },
    writeFreeboard: {
      type: "boolean",
      title: "Allow drawing an assessed departure on the chart (Freeboard notes and regions)",
      default: DEFAULT_SETTINGS.writeFreeboard,
    },
  },
});

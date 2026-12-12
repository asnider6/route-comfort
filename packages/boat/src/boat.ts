import { DIMENSION_FITS, KEEL_DUMMIES, type DimensionFit, type Predictor } from "./boatFits";
import { entered, estimated, fromModel, fromSignalK, type Valued } from "@route-comfort/kernel";

export type DesignCategory = "A" | "B" | "C" | "D";

export type KeelType = "fin" | "bulb" | "wing" | "long" | "lifting";

/** Any subset of a boat's figures, from one source. */
export interface BoatFields {
  readonly loaM?: number;
  readonly lwlM?: number;
  readonly beamM?: number;
  readonly draftM?: number;
  readonly displacementKg?: number;
  readonly ballastKg?: number;
  readonly designYear?: number;
  readonly keelType?: KeelType;
  readonly designCategory?: DesignCategory;
  readonly rollPeriodS?: number;
}

export interface BoatSources {
  readonly settings: BoatFields;
  /** Values read from Signal K, each with the path it came from. */
  readonly signalK: {
    readonly [K in keyof BoatFields]?: { readonly value: NonNullable<BoatFields[K]>; readonly path: string };
  };
  /** The chosen model's figures, or null. */
  readonly model: { readonly name: string; readonly fields: BoatFields } | null;
  readonly assumedGmM: number;
}

export interface SourceConflict {
  readonly field: keyof BoatFields;
  readonly values: readonly { readonly source: string; readonly value: number }[];
}

export interface BoatProfile {
  readonly loaM: Valued<number>;
  readonly lwlM: Valued<number>;
  readonly beamM: Valued<number>;
  readonly draftM: Valued<number>;
  readonly displacementKg: Valued<number>;
  readonly ballastKg: Valued<number> | null;
  readonly designYear: Valued<number> | null;
  readonly keelType: Valued<KeelType> | null;
  readonly designCategory: Valued<DesignCategory>;
  readonly rollPeriodS: Valued<number>;
  /** Capsize screening formula value for the resolved beam and displacement. */
  readonly csf: number;
  /** Numeric fields that two or more sources give differently. */
  readonly conflicts: readonly SourceConflict[];
}

const M_PER_FT = 0.3048;
const LB_PER_KG = 2.20462262;

const requirePositive = (name: string, value: number): number => {
  if (!(Number.isFinite(value) && value > 0)) throw new RangeError(`${name} must be greater than 0 (got ${value})`);
  return value;
};

/** IMO A.562(14) roll period (s): T = 2·C·B/√GM, C = 0.373 + 0.023·B/d − 0.043·L/100. */
export const imoRollPeriodS = (beamM: number, draftM: number, lwlM: number, gmM: number): number => {
  requirePositive("beamM", beamM);
  requirePositive("draftM", draftM);
  requirePositive("lwlM", lwlM);
  requirePositive("assumedGmM", gmM);
  const c = 0.373 + (0.023 * beamM) / draftM - (0.043 * lwlM) / 100;
  return (2 * c * beamM) / Math.sqrt(gmM);
};

/** Capsize screening formula: beam (ft) ÷ (displacement (lb) ÷ 64)^⅓. */
export const capsizeScreening = (beamM: number, displacementKg: number): number =>
  beamM / M_PER_FT / Math.cbrt((displacementKg * LB_PER_KG) / 64);

const LOA_MISSING =
  "Boat length overall (LOA) is not set: enter it in the plugin settings, pick your boat model, or set design.length.overall in Signal K";

/** No source gives the boat's length: something the skipper fills in, unlike a setting that is out of range. */
export type BoatLengthMissing = RangeError & { readonly name: "BoatLengthMissing" };

export const isBoatLengthMissing = (e: unknown): e is BoatLengthMissing => e instanceof RangeError && e.name === "BoatLengthMissing";

const boatLengthMissing = (): BoatLengthMissing => Object.assign(new RangeError(LOA_MISSING), { name: "BoatLengthMissing" as const });

const SIGNAL_K_KEELS: Readonly<Record<string, KeelType>> = {
  centerboard: "lifting",
  daggerboard: "lifting",
  lifting: "lifting",
  kanting: "fin",
  fin: "fin",
  flare: "wing",
  wing: "wing",
  bulb: "bulb",
  long: "long",
};

/** Signal K's keel types in this plugin's terms; null for a type with no equivalent. */
export const mapSignalKKeel = (type: string): KeelType | null =>
  Object.hasOwn(SIGNAL_K_KEELS, type) ? (SIGNAL_K_KEELS[type] ?? null) : null;

/** The figures a source gave, which an estimate may use: numbers, and the keel type as itself. */
type Known = Readonly<Partial<Record<Exclude<Predictor, "keelType">, number>> & { keelType?: KeelType }>;

/** One predictor's terms in the fitted model (a log, the decade since 1980, or the keel dummies). */
const terms = (p: Predictor, v: number | string): readonly number[] => {
  if (p === "keelType") return KEEL_DUMMIES.map((k) => (k === v ? 1 : 0));
  return p === "designYear" ? [(Number(v) - 1980) / 10] : [Math.log(Number(v))];
};

const WORDS: Readonly<Record<Predictor, string>> = {
  loaM: "LOA",
  lwlM: "waterline length",
  beamM: "beam",
  ballastKg: "ballast",
  designYear: "design year",
  keelType: "keel type",
};

const joinWords = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] ?? ""}`;

/** The first fit for the target whose inputs are all known from a source. */
const bestFit = (target: DimensionFit["target"], known: Known): DimensionFit => {
  const fit = DIMENSION_FITS.find((f) => f.target === target && f.inputs.every((i) => known[i] !== undefined));
  if (fit === undefined) throw new RangeError(`No fitted formula for ${target}`);
  return fit;
};

const predict = (fit: DimensionFit, known: Known): number => {
  const x = [1, ...fit.inputs.flatMap((p) => terms(p, known[p] ?? 0))];
  return Math.exp(x.reduce((sum, v, i) => sum + v * (fit.coef[i] ?? 0), 0));
};

const estimateDimension = (target: DimensionFit["target"], known: Known, keel: KeelType | undefined): Valued<number> => {
  const fit = bestFit(target, known);
  const value = predict(fit, known);
  const shown = target === "displacementKg" ? `${Math.round(value / 10) * 10} kg` : `${value.toFixed(2)} m`;
  const kneel = target === "draftM" && keel === "lifting" ? ", keel down" : "";
  return estimated(
    value,
    `estimated ${shown} (typically ±${fit.typicalErrorPct.toFixed(1)}%), from ${joinWords(fit.inputs.map((i) => WORDS[i]))}, fitted to ${fit.n} production boats${kneel}`,
    fit.typicalErrorPct,
  );
};

/** The first of settings, Signal K and the model that has the field. */
const pick = <K extends keyof BoatFields>(s: BoatSources, field: K): Valued<NonNullable<BoatFields[K]>> | null => {
  const fromSettings = s.settings[field];
  const sk = s.signalK[field];
  const fromModelValue = s.model?.fields[field];
  if (fromSettings !== undefined) return entered(fromSettings);
  if (sk !== undefined) return fromSignalK(sk.value, sk.path);
  if (fromModelValue !== undefined && s.model !== null) return fromModel(fromModelValue, s.model.name);
  return null;
};

const NUMERIC_FIELDS = ["loaM", "lwlM", "beamM", "draftM", "displacementKg", "ballastKg", "designYear", "rollPeriodS"] as const;

const conflictFor = (s: BoatSources, field: (typeof NUMERIC_FIELDS)[number], fraction: number): readonly SourceConflict[] => {
  const sk = s.signalK[field];
  const values = [
    ...(s.settings[field] === undefined ? [] : [{ source: "settings", value: s.settings[field] }]),
    ...(sk === undefined ? [] : [{ source: `Signal K ${sk.path}`, value: sk.value }]),
    ...(s.model?.fields[field] === undefined ? [] : [{ source: `model ${s.model.name}`, value: s.model.fields[field] }]),
  ];
  const nums = values.map((v) => v.value);
  return values.length >= 2 && Math.max(...nums) / Math.min(...nums) - 1 > fraction ? [{ field, values }] : [];
};

const estimatedWord = (label: string, v: Valued<unknown>): string => (v.provenance.kind === "estimated" ? `estimated ${label}` : label);

export const resolveBoat = (sources: BoatSources, conflictFraction = 0.05): BoatProfile => {
  const loa = pick(sources, "loaM");
  if (loa === null) throw boatLengthMissing();
  const loaM: Valued<number> = { ...loa, value: requirePositive("loaM", loa.value) };
  const gmM = requirePositive("assumedGmM", sources.assumedGmM);

  const positiveFigure = (name: string, v: Valued<number> | null): Valued<number> | null =>
    v === null ? null : { ...v, value: requirePositive(name, v.value) };

  const ballastKg = positiveFigure("ballastKg", pick(sources, "ballastKg"));
  const designYear = pick(sources, "designYear");
  const keelType = pick(sources, "keelType");
  const sourcedLwl = pick(sources, "lwlM");
  const sourcedBeam = pick(sources, "beamM");

  // Estimates use only values from a source, never another estimate.
  const known: Known = {
    loaM: loaM.value,
    ...(sourcedLwl === null ? {} : { lwlM: sourcedLwl.value }),
    ...(sourcedBeam === null ? {} : { beamM: sourcedBeam.value }),
    ...(ballastKg === null ? {} : { ballastKg: ballastKg.value }),
    ...(designYear === null ? {} : { designYear: designYear.value }),
    ...(keelType === null ? {} : { keelType: keelType.value }),
  };
  const dimension = (target: DimensionFit["target"], sourced: Valued<number> | null): Valued<number> =>
    sourced ?? estimateDimension(target, known, keelType?.value);

  const lwlM = dimension("lwlM", positiveFigure("lwlM", sourcedLwl));
  const beamM = dimension("beamM", positiveFigure("beamM", sourcedBeam));
  const draftM = dimension("draftM", positiveFigure("draftM", pick(sources, "draftM")));
  const displacementKg = dimension("displacementKg", positiveFigure("displacementKg", pick(sources, "displacementKg")));

  const csf = capsizeScreening(beamM.value, displacementKg.value);
  const csfInputs = [estimatedWord("beam", beamM), estimatedWord("displacement", displacementKg)];
  const anyEstimated = (...vs: readonly Valued<unknown>[]): boolean => vs.some((v) => v.provenance.kind === "estimated");
  const designCategory: Valued<DesignCategory> =
    pick(sources, "designCategory") ??
    estimated<DesignCategory>(
      csf <= 2 ? "B" : "C",
      `no CE category entered; assumed from the capsize screening rule, which is coarse${
        anyEstimated(beamM, displacementKg) ? ` (from ${csfInputs.join(" and ")})` : ""
      }`,
    );

  const rollInputs = [estimatedWord("beam", beamM), estimatedWord("draft", draftM), estimatedWord("waterline", lwlM)];
  const rollPeriodS =
    positiveFigure("rollPeriodS", pick(sources, "rollPeriodS")) ??
    estimated(
      imoRollPeriodS(beamM.value, draftM.value, lwlM.value, gmM),
      `estimated with IMO A.562 from ${joinWords(rollInputs)} and an assumed GM of ${gmM} m; yachts vary; time it at the dock`,
    );

  return {
    loaM,
    lwlM,
    beamM,
    draftM,
    displacementKg,
    ballastKg,
    designYear,
    keelType,
    designCategory,
    rollPeriodS,
    csf,
    conflicts: NUMERIC_FIELDS.flatMap((f) => conflictFor(sources, f, conflictFraction)),
  };
};

/** Labels of the profile fields that were estimated, in profile order. */
export const estimatedFields = (b: BoatProfile): readonly string[] =>
  (
    [
      ["waterline length", b.lwlM],
      ["beam", b.beamM],
      ["draft", b.draftM],
      ["displacement", b.displacementKg],
      ["design category", b.designCategory],
      ["roll period", b.rollPeriodS],
    ] as const
  )
    .filter(([, v]) => v.provenance.kind === "estimated")
    .map(([label]) => label);

/**
 * A departure checked against the skipper's per-trip limits, row by row: hazards, then each kind of discomfort.
 * Every row is within, over, or can't tell (forecast gaps); over beats can't tell. No score, no ranking.
 */
import type { DepartureSummary, SegmentHazard } from "./departure";
import { HAZARD_ORDER, type HazardSeverity, type HazardKind } from "./hazards";
import { LEVEL_RANK, type Level } from "./discomfort";
import { DISCOMFORT_KINDS, type DiscomfortKind } from "./discomfortSet";
import { runsBy } from "./runs";
import { forecastCoverage, GAP_TEXT, segmentHazards, type SegmentReport } from "./report";

export type HazardLimit = "none" | "cautions";
export type DiscomfortLimit = "low" | "moderate" | "any";

export interface Limits {
  readonly hazards: HazardLimit;
  readonly discomfort: Readonly<Record<DiscomfortKind, DiscomfortLimit>>;
}

export const DEFAULT_LIMITS: Limits = {
  hazards: "none",
  discomfort: { seasickness: "moderate", slamming: "moderate", roll: "moderate", heel: "moderate", confusedSea: "moderate" },
};

export type RowVerdict =
  | { readonly verdict: "within" }
  | { readonly verdict: "over"; readonly hours: number }
  | { readonly verdict: "cantTell"; readonly unknownHours: number };

export type HazardVerdict =
  | { readonly verdict: "within" }
  | { readonly verdict: "over"; readonly count: number }
  | { readonly verdict: "cantTell"; readonly unknownHours: number };

export interface LimitsVerdict {
  readonly hazards: HazardVerdict;
  readonly discomfort: Readonly<Record<DiscomfortKind, RowVerdict>>;
  /** Every row is within. */
  readonly meets: boolean;
}

/** The lowest rank that is over each limit. */
const OVER_FROM: Readonly<Record<DiscomfortLimit, number>> = {
  low: LEVEL_RANK.moderate,
  moderate: LEVEL_RANK.high,
  any: Infinity,
};

const levelIsOver = (level: Level, limit: DiscomfortLimit): boolean => LEVEL_RANK[level] >= OVER_FROM[limit];

/** A warning never passes; a caution passes only a "cautions" limit. */
const hazardIsOver = (h: Pick<SegmentHazard, "severity">, limit: HazardLimit): boolean => limit === "none" || h.severity === "warning";

const hazardVerdict = (summary: DepartureSummary, limit: HazardLimit): HazardVerdict => {
  const count = summary.hazards.filter((h) => hazardIsOver(h, limit)).length;
  if (count > 0) return { verdict: "over", count };
  return summary.unknownHours > 0 ? { verdict: "cantTell", unknownHours: summary.unknownHours } : { verdict: "within" };
};

const rowVerdict = (hours: DepartureSummary["discomfortHours"][DiscomfortKind], limit: DiscomfortLimit): RowVerdict => {
  const over = (levelIsOver("moderate", limit) ? hours.moderate : 0) + (levelIsOver("high", limit) ? hours.high : 0);
  if (over > 0) return { verdict: "over", hours: over };
  return hours.unknown > 0 ? { verdict: "cantTell", unknownHours: hours.unknown } : { verdict: "within" };
};

export function checkLimits(summary: DepartureSummary, limits: Limits): LimitsVerdict {
  const hazards = hazardVerdict(summary, limits.hazards);
  const discomfort = Object.fromEntries(
    DISCOMFORT_KINDS.map((k) => [k, rowVerdict(summary.discomfortHours[k], limits.discomfort[k])]),
  ) as Readonly<Record<DiscomfortKind, RowVerdict>>;
  return { hazards, discomfort, meets: hazards.verdict === "within" && DISCOMFORT_KINDS.every((k) => discomfort[k].verdict === "within") };
}

export type LimitRun =
  | {
      readonly row: DiscomfortKind;
      readonly status: "over" | "unknown";
      readonly startTime: string;
      readonly endTime: string;
      readonly worst: Level;
      readonly reason: string;
    }
  | {
      readonly row: "hazard";
      readonly status: "over";
      readonly startTime: string;
      readonly endTime: string;
      /** The worst hazard of the run (highest magnitude, the first on a tie). */
      readonly hazard: SegmentHazard;
      readonly segmentCount: number;
    }
  | {
      /** The safety checks could not run over this stretch (a forecast gap). */
      readonly row: "hazard";
      readonly status: "unknown";
      readonly startTime: string;
      readonly endTime: string;
      readonly reason: string;
    };

type Status = "over" | "unknown" | "ok";

const levelAt = (s: SegmentReport, kind: DiscomfortKind): Level => s.options[s.recommended]?.discomfort[kind].level ?? "unknown";

const statusAt = (s: SegmentReport, kind: DiscomfortKind, limit: DiscomfortLimit): Status => {
  const level = levelAt(s, kind);
  if (level === "unknown") return "unknown";
  return levelIsOver(level, limit) ? "over" : "ok";
};

const discomfortRuns = (segments: readonly SegmentReport[], kind: DiscomfortKind, limit: DiscomfortLimit): readonly LimitRun[] =>
  runsBy(segments, (s) => statusAt(s, kind, limit)).flatMap((r): readonly LimitRun[] => {
    if (r.key === "ok") return [];
    const first = r.items[0] as SegmentReport;
    const last = r.items[r.items.length - 1] as SegmentReport;
    const worstRank = Math.max(...r.items.map((s) => LEVEL_RANK[levelAt(s, kind)]));
    const worstSegment = r.items.find((s) => LEVEL_RANK[levelAt(s, kind)] === worstRank) as SegmentReport;
    return [
      {
        row: kind,
        status: r.key,
        startTime: first.startTime,
        endTime: last.endTime,
        worst: levelAt(worstSegment, kind),
        reason: worstSegment.options[worstSegment.recommended]?.discomfort[kind].reason ?? "No forecast",
      },
    ];
  });

/** A hazard kind's severity on a segment, or null: a segment has at most one hazard per kind. */
const hazardOf = (s: SegmentReport, kind: HazardKind): SegmentHazard | undefined =>
  segmentHazards(s)
    .map((h): SegmentHazard => ({ ...h, segmentIndex: s.index, startTime: s.startTime }))
    .find((h) => h.kind === kind);

/** Consecutive segments with the same hazard kind and severity over the limit make one run, shown by its worst segment. */
const hazardRuns = (segments: readonly SegmentReport[], limit: HazardLimit): readonly LimitRun[] =>
  HAZARD_ORDER.flatMap((kind) => {
    const key = (s: SegmentReport): HazardSeverity | null => {
      const h = hazardOf(s, kind);
      return h !== undefined && hazardIsOver(h, limit) ? h.severity : null;
    };
    return runsBy(segments, key).flatMap((r): readonly LimitRun[] => {
      if (r.key === null) return [];
      const hazards = r.items.flatMap((s) => hazardOf(s, kind) ?? []);
      const worst = hazards.reduce((best, h) => (h.magnitude > best.magnitude ? h : best));
      return [
        {
          row: "hazard",
          status: "over",
          startTime: (r.items[0] as SegmentReport).startTime,
          endTime: (r.items[r.items.length - 1] as SegmentReport).endTime,
          hazard: worst,
          segmentCount: r.items.length,
        },
      ];
    });
  });

/** One run per stretch of consecutive segments with the same forecast gap: the hazard checks could not be made there. */
const hazardGapRuns = (segments: readonly SegmentReport[]): readonly LimitRun[] =>
  runsBy(segments, (s) => forecastCoverage(s)).flatMap((r): readonly LimitRun[] => {
    if (r.key === "complete") return [];
    const first = r.items[0] as SegmentReport;
    const last = r.items[r.items.length - 1] as SegmentReport;
    return [{ row: "hazard", status: "unknown", startTime: first.startTime, endTime: last.endTime, reason: GAP_TEXT[r.key] }];
  });

const rowOrder = (row: LimitRun["row"]): number => (row === "hazard" ? -1 : DISCOMFORT_KINDS.indexOf(row));

/** In start-time order; at equal times hazards first, then DISCOMFORT_KINDS order. */
export function limitRuns(segments: readonly SegmentReport[], limits: Limits): readonly LimitRun[] {
  return [
    ...hazardRuns(segments, limits.hazards),
    ...hazardGapRuns(segments),
    ...DISCOMFORT_KINDS.flatMap((k) => discomfortRuns(segments, k, limits.discomfort[k])),
  ].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime) || rowOrder(a.row) - rowOrder(b.row));
}

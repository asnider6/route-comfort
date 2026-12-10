/**
 * The discomfort strip's geometry: one lane per discomfort kind, a cell per segment,
 * and a tick per hazard. Pure: no DOM, no Preact.
 */
import type { Level } from "../src/core/discomfort";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind } from "../src/core/discomfortSet";
import { HAZARD_LABEL, type HazardSeverity } from "../src/core/hazards";
import { runsBy } from "../src/core/runs";
import { isForecastGap, segmentHazards, type SegmentReport } from "../src/core/report";
import { sentenceCase } from "./text";
import type { Departure } from "./view";

export interface LaneCell {
  readonly x: number;
  readonly width: number;
  readonly level: Level;
}

export interface Lane {
  readonly kind: DiscomfortKind;
  readonly label: string;
  readonly cells: readonly LaneCell[];
  /** The lane in words for a screen reader: 'Heel by segment: segments 1–21 low, 22–30 high'. */
  readonly summary: string;
}

/** A run of forecast gaps (the shared rule): the hazard lane is hatched here, never left blank. */
export interface GapSpan {
  readonly x: number;
  readonly width: number;
}

export interface HazardMark {
  readonly x: number;
  readonly severity: HazardSeverity;
  readonly title: string;
}

const oneDp = (n: number): number => Math.round(n * 10) / 10;

/** Consecutive equal levels as one run of segment numbers. */
const levelRuns = <L extends string>(
  levels: readonly { readonly number: number; readonly level: L }[],
): readonly { readonly from: number; readonly to: number; readonly level: L }[] =>
  runsBy(levels, (l) => l.level).map((r) => ({
    from: r.items[0]?.number ?? 0,
    to: r.items.at(-1)?.number ?? 0,
    level: r.key,
  }));

const laneSummary = (label: string, levels: readonly { readonly number: number; readonly level: string }[]): string =>
  `${label} by segment: ${
    levels.length === 0
      ? "no segments"
      : levelRuns(levels)
          .map((r) => `${r.from === r.to ? "" : "segments "}${r.from === r.to ? r.from : `${r.from}–${r.to}`} ${r.level}`)
          .join(", ")
  }`;

/** One segment's hazards in words: 'none', 'unknown' over a gap (never none where a check could not run), or each with its severity. */
const hazardWords = (s: SegmentReport): string => {
  const hazards = segmentHazards(s);
  if (hazards.length === 0) return isForecastGap(s) ? "unknown" : "none";
  return hazards.map((h) => `${h.severity} ${HAZARD_LABEL[h.kind]}${h.otherTackOnly ? " on the other tack" : ""}`).join(" and ");
};

/**
 * Time maps linearly across `width`, from the first start to the last end. A segment with no forecast has level
 * `unknown` in every lane: a gap is never drawn as the lowest level.
 */
export function discomfortLanes(
  segments: readonly SegmentReport[],
  width: number,
): {
  readonly lanes: readonly Lane[];
  readonly hazards: readonly HazardMark[];
  readonly gaps: readonly GapSpan[];
  /** The hazard lane in words for a screen reader: 'Hazards by segment: segments 1–3 none, 4 warning heavy rolling'. */
  readonly hazardSummary: string;
} {
  const starts = segments.map((s) => Date.parse(s.startTime));
  const t0 = Math.min(...starts);
  const span = Math.max(...segments.map((s) => Date.parse(s.endTime))) - t0;
  const x = (timeMs: number): number => (span > 0 ? oneDp(((timeMs - t0) / span) * width) : 0);
  const chosen = (s: SegmentReport): SegmentReport["options"][number] | undefined => s.options[s.recommended];

  return {
    lanes: DISCOMFORT_KINDS.map((kind) => {
      const label = sentenceCase(DISCOMFORT_LABEL[kind]);
      const levels = segments.map((s) => ({ number: s.index + 1, level: chosen(s)?.discomfort[kind].level ?? "unknown" }));
      return {
        kind,
        label,
        cells: segments.map((s, i) => ({
          x: x(Date.parse(s.startTime)),
          width: oneDp(x(Date.parse(s.endTime)) - x(Date.parse(s.startTime))),
          level: levels[i]?.level ?? "unknown",
        })),
        summary: laneSummary(label, levels),
      };
    }),
    gaps: segments.reduce<readonly GapSpan[]>((spans, s, i) => {
      if (!isForecastGap(s)) return spans;
      const start = x(Date.parse(s.startTime));
      const end = x(Date.parse(s.endTime));
      const last = spans[spans.length - 1];
      const joins = i > 0 && segments[i - 1] !== undefined && isForecastGap(segments[i - 1] as SegmentReport);
      return joins && last !== undefined
        ? [...spans.slice(0, -1), { x: last.x, width: oneDp(end - last.x) }]
        : [...spans, { x: start, width: oneDp(end - start) }];
    }, []),
    hazardSummary: laneSummary(
      "Hazards",
      segments.map((s) => ({ number: s.index + 1, level: hazardWords(s) })),
    ),
    hazards: segments.flatMap((s) =>
      segmentHazards(s).map((h) => ({
        x: x(Date.parse(s.startTime)),
        severity: h.severity,
        title: `Segment ${s.index + 1}, ${h.severity}, ${HAZARD_LABEL[h.kind]}${h.otherTackOnly ? " on the other tack" : ""}: ${h.reason}`,
      })),
    ),
  };
}

export interface SailCell {
  readonly x: number;
  readonly width: number;
  /** The step name, 'Motoring' or 'Wind unknown'. */
  readonly label: string;
  /** sail-0 .. sail-3 by depth (a pattern each), sail-motoring, or the existing level-unknown hatch. Never green. */
  readonly className: string;
}

export interface SailLane {
  readonly label: string;
  readonly cells: readonly SailCell[];
  /** The lane in words for a screen reader: 'Sail by segment: segments 1–2 Full sail, 3 First reef'. */
  readonly summary: string;
  /** Each step with its class, for the legend. */
  readonly steps: readonly { readonly name: string; readonly className: string }[];
}

/** The strip's drawing width; the lanes scale to fit. */
export const STRIP_WIDTH = 600;

const DEEPEST_SAIL_CLASS = 5;
/** Six patterns, one per step; past the sixth the marked ones repeat in turn, so no step looks like the one before it. */
const sailClass = (step: number): string => `sail-${step <= DEEPEST_SAIL_CLASS ? step : 1 + ((step - 1) % DEEPEST_SAIL_CLASS)}`;

/** The sail step carried on each segment. Motoring is told apart from unknown wind, which stays hatched. */
export function sailLane(d: Departure, width: number): SailLane {
  const { segments, sailPlan } = d;
  const t0 = Math.min(...segments.map((s) => Date.parse(s.startTime)));
  const span = Math.max(...segments.map((s) => Date.parse(s.endTime))) - t0;
  const x = (iso: string): number => (span > 0 ? oneDp(((Date.parse(iso) - t0) / span) * width) : 0);
  const cells = segments.map((s, i): SailCell => {
    const step = sailPlan.carried[i] ?? null;
    const place = { x: x(s.startTime), width: oneDp(x(s.endTime) - x(s.startTime)) };
    if (step !== null) return { ...place, label: sailPlan.steps[step]?.name ?? `Step ${step + 1}`, className: sailClass(step) };
    return s.options[s.recommended]?.sail.basis === "motoring"
      ? { ...place, label: "Motoring", className: "sail-motoring" }
      : { ...place, label: "Wind unknown", className: "level-unknown" };
  });
  return {
    label: "Sail plan",
    cells,
    summary: laneSummary(
      "Sail",
      cells.map((c, i) => ({ number: i + 1, level: c.label === "Wind unknown" ? "wind unknown" : c.label })),
    ),
    steps: sailPlan.steps.map((s, i) => ({ name: s.name, className: sailClass(i) })),
  };
}

const TICK_HOURS = 3;

export interface ClockTick {
  readonly x: number;
  readonly label: string;
}

const hourOf = (ms: number, timeZone: string): number =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));

const minuteOfZone = (ms: number, timeZone: string): number =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone, minute: "2-digit" }).format(new Date(ms)));

/** Zone offsets are whole multiples of 15 minutes, so a local hour boundary falls on one of these steps. */
const STEP_MS = 15 * 60_000;

/** Ticks on local three-hour marks (00, 03, 06 ...) across the strip, labelled by the hour. */
export function clockTicks(segments: readonly SegmentReport[], width: number, timeZone: string): readonly ClockTick[] {
  if (segments.length === 0) return [];
  const t0 = Math.min(...segments.map((s) => Date.parse(s.startTime)));
  const t1 = Math.max(...segments.map((s) => Date.parse(s.endTime)));
  const span = t1 - t0;
  if (span <= 0) return [];
  const first = Math.ceil(t0 / STEP_MS) * STEP_MS;
  const candidates = Array.from({ length: Math.max(0, Math.floor((t1 - first) / STEP_MS) + 1) }, (_, i) => first + i * STEP_MS);
  return candidates
    .filter((ms) => minuteOfZone(ms, timeZone) === 0 && hourOf(ms, timeZone) % TICK_HOURS === 0)
    .map((ms) => ({ x: oneDp(((ms - t0) / span) * width), label: String(hourOf(ms, timeZone)).padStart(2, "0") }));
}

/** The least width, in px, that 24 hours get, so ticks stay legible and a narrow screen scrolls. */
export const MIN_DAY_PX = 320;

/**
 * CSS width of the strip: 24 hours fill the scroller beside the label column, but never less than MIN_DAY_PX per 24 hours;
 * a longer passage is proportionally wider and scrolls.
 */
export const stripWidthCss = (totalHours: number, labelRoom: string): string => {
  const days = Math.max(1, totalHours / 24);
  return `max(calc((100% - ${labelRoom}) * ${days} + ${labelRoom}), calc(${MIN_DAY_PX * days}px + ${labelRoom}))`;
};

const HOUR_MS = 3_600_000;

/** Hours from the first segment's start to the last one's end; 0 with no segments. */
export const stripHours = (segments: readonly SegmentReport[]): number =>
  segments.length === 0
    ? 0
    : (Math.max(...segments.map((s) => Date.parse(s.endTime))) - Math.min(...segments.map((s) => Date.parse(s.startTime)))) / HOUR_MS;

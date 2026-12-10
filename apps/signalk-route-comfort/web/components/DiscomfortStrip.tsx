import type { Limits } from "../../src/core/limits";
import { clockTicks, discomfortLanes, sailLane, STRIP_WIDTH, stripHours, stripWidthCss } from "../chart";
import { overCells } from "../limitsView";
import type { Departure } from "../view";

export interface DiscomfortStripProps {
  readonly departure: Departure;
  /** Cells in a stretch that is over one of these limits are outlined. */
  readonly limits: Limits;
  readonly timeZone: string;
}

/** Room for the lane labels beside the lanes. */
const LABEL_ROOM = "7.5rem";

const WIDTH = STRIP_WIDTH;
const LOW_MARK_HEIGHT = 3;
const SAIL_MARK_HEIGHT = 3;
const CENTRE_LINE_HEIGHT = 2;
const TICK_WIDTH = 4;

/**
 * Geometry is in chart units (0 to STRIP_WIDTH) but drawn as percentages of the lane, with no viewBox, so the lane can
 * be any width and the patterns keep their size instead of stretching with it.
 */
const pct = (v: number): string => `${((v / WIDTH) * 100).toFixed(3)}%`;
const FULL = "100%";
/** The sail lane's patterns in words: depth is shown by pattern as well as colour, with more ink the deeper the step. */
const SAIL_PATTERN_COUNT = 6;
const SAIL_PATTERN: Readonly<Record<string, string>> = {
  "sail-0": "plain",
  "sail-1": "bottom line",
  "sail-2": "stripes",
  "sail-3": "grid",
  "sail-4": "solid",
  "sail-5": "solid with a centre line",
};
/** Each level and its pattern in words: colour is never the only difference. */
const LEGEND = [
  ["none", "none"],
  ["low", "low (top line)"],
  ["moderate", "moderate (diagonal lines)"],
  ["high", "high (dots)"],
  ["unknown", "unknown (crosshatch)"],
] as const;

/**
 * One lane per discomfort kind across the passage, with a tick for each hazard. Patterns carry the levels as well as
 * colour: low a top line, moderate diagonal lines, high dots, unknown a crosshatch. Over a forecast gap the hazard lane
 * is crosshatched too, so it never reads as checked and clear.
 */
export function DiscomfortStrip({ departure, limits, timeZone }: DiscomfortStripProps) {
  const { lanes, hazards, gaps, hazardSummary } = discomfortLanes(departure.segments, WIDTH);
  const sail = sailLane(departure, WIDTH);
  const ticks = clockTicks(departure.segments, WIDTH, timeZone);
  const totalHours = stripHours(departure.segments);
  const over = overCells(departure.segments, limits);
  return (
    <figure class="strip" aria-label="Discomfort over time">
      <div class="strip-scroll">
        <div class="strip-inner" style={{ width: stripWidthCss(totalHours, LABEL_ROOM) }}>
          <svg width="0" height="0" aria-hidden="true" focusable="false" class="defs">
            <defs>
              <pattern id="hatch-unknown" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" class="hatch-base" />
                <line x1="0" y1="0" x2="6" y2="6" class="hatch-line" />
                <line x1="0" y1="6" x2="6" y2="0" class="hatch-line" />
              </pattern>
              <pattern id="lines-moderate" width="8" height="8" patternUnits="userSpaceOnUse">
                <line x1="0" y1="8" x2="8" y2="0" class="moderate-line" />
              </pattern>
              <pattern id="stripes-sail" width="5" height="8" patternUnits="userSpaceOnUse">
                <line x1="1.5" y1="0" x2="1.5" y2="8" class="sail-stripe" />
              </pattern>
              <pattern id="grid-sail" width="5" height="5" patternUnits="userSpaceOnUse">
                <line x1="1.5" y1="0" x2="1.5" y2="5" class="sail-stripe" />
                <line x1="0" y1="1.5" x2="5" y2="1.5" class="sail-stripe" />
              </pattern>
              <pattern id="dots-high" width="5" height="5" patternUnits="userSpaceOnUse">
                <circle cx="2.5" cy="2.5" r="1.2" class="dot" />
              </pattern>
            </defs>
          </svg>
          <div class="lane-row" aria-hidden="true">
            <span class="lane-label" />
            <div class="clock-ticks">
              {ticks.map((t) => (
                <span key={t.x} class="clock-tick" style={{ left: pct(t.x) }}>
                  {t.label}
                </span>
              ))}
            </div>
          </div>
          {lanes.map((lane) => (
            <div class="lane-row" key={lane.kind}>
              <span class="lane-label">{lane.label}</span>
              <svg class="lane" data-kind={lane.kind} role="img" aria-label={lane.summary}>
                {lane.cells.map((c, i) => (
                  <g key={i} class={`level-${c.level}${over.has(`${lane.kind}:${i}`) ? " over-limit" : ""}`}>
                    <rect class="cell" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />
                    {c.level === "low" && <rect class="cell-low" x={pct(c.x)} y={0} width={pct(c.width)} height={LOW_MARK_HEIGHT} />}
                    {c.level === "moderate" && <rect class="cell-moderate" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />}
                    {c.level === "high" && <rect class="cell-high" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />}
                    <title>{`${lane.label}: ${c.level}`}</title>
                  </g>
                ))}
              </svg>
            </div>
          ))}
          <div class="lane-row">
            <span class="lane-label">{sail.label}</span>
            <svg class="lane sail-lane" role="img" aria-label={sail.summary}>
              {sail.cells.map((c, i) => (
                <g key={i} class={c.className}>
                  <rect class="cell" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />
                  {c.className === "sail-1" && (
                    <rect
                      class="cell-sail-1"
                      x={pct(c.x)}
                      y={FULL}
                      width={pct(c.width)}
                      height={SAIL_MARK_HEIGHT}
                      transform={`translate(0 -${SAIL_MARK_HEIGHT})`}
                    />
                  )}
                  {c.className === "sail-2" && <rect class="cell-sail-stripes" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />}
                  {c.className === "sail-3" && <rect class="cell-sail-grid" x={pct(c.x)} y={0} width={pct(c.width)} height={FULL} />}
                  {c.className === "sail-5" && (
                    <rect
                      class="cell-sail-centre"
                      x={pct(c.x)}
                      y="50%"
                      width={pct(c.width)}
                      height={CENTRE_LINE_HEIGHT}
                      transform={`translate(0 -${CENTRE_LINE_HEIGHT / 2})`}
                    />
                  )}
                  <title>{`${sail.label}: ${c.label}`}</title>
                </g>
              ))}
            </svg>
          </div>
          <div class="lane-row">
            <span class="lane-label">Hazards</span>
            <svg class="hazard-lane" role="img" aria-label={hazardSummary}>
              {gaps.map((g, i) => (
                <g key={`gap-${i}`} class="hazard-gap level-unknown">
                  <rect class="cell" x={pct(g.x)} y={0} width={pct(g.width)} height={FULL} />
                  <title>Hazards: unknown</title>
                </g>
              ))}
              {hazards.map((h, i) => (
                <g key={i} class={`hazard-mark hazard-${h.severity}`}>
                  {/* A tick at the very end is drawn inside the lane, ending at its edge. */}
                  <rect
                    x={h.x >= WIDTH - TICK_WIDTH ? FULL : pct(h.x)}
                    y={0}
                    width={TICK_WIDTH}
                    height={FULL}
                    transform={h.x >= WIDTH - TICK_WIDTH ? `translate(-${TICK_WIDTH} 0)` : undefined}
                  />
                  <title>{h.title}</title>
                </g>
              ))}
            </svg>
          </div>
        </div>
      </div>
      <figcaption>
        <ul class="legend" aria-label="Levels">
          {LEGEND.map(([level, text]) => (
            <li key={level} class={`level-${level}`}>
              <span class="swatch" aria-hidden="true" /> {text}
            </li>
          ))}
        </ul>
        <ul class="legend" aria-label="Sail steps">
          {/* Keyed by position: steps past the sixth reuse a class. */}
          {sail.steps.map((s, i) => (
            <li key={i} class={s.className}>
              <span class="swatch" aria-hidden="true" /> {s.name} ({SAIL_PATTERN[s.className] ?? "solid"})
            </li>
          ))}
          <li class="sail-motoring">
            <span class="swatch" aria-hidden="true" /> motoring (empty)
          </li>
          {sail.steps.length > SAIL_PATTERN_COUNT && <li class="legend-note">Patterns repeat past the sixth step.</li>}
        </ul>
        Discomfort by kind over the passage. Crosshatch means unknown, in the hazard lane too. A tick marks a safety hazard. An outline
        marks a stretch over your limits.
      </figcaption>
    </figure>
  );
}

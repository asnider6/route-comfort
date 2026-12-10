import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind } from "../../src/core/discomfortSet";
import type { DiscomfortLimit, HazardLimit, Limits } from "../../src/core/limits";
import { limitsLine } from "../limitsView";
import { sentenceCase } from "../text";

export interface LimitsPanelProps {
  readonly limits: Limits;
  readonly onChange: (limits: Limits) => void;
}

const HAZARD_CHOICES: readonly (readonly [HazardLimit, string])[] = [
  ["none", "none"],
  ["cautions", "cautions accepted"],
];
const DISCOMFORT_CHOICES: readonly (readonly [DiscomfortLimit, string])[] = [
  ["low", "low"],
  ["moderate", "up to moderate"],
  ["any", "any"],
];

/** One choice per row; a change is applied at once, with no new request. */
export function LimitsPanel({ limits, onChange }: LimitsPanelProps) {
  const setDiscomfort = (kind: DiscomfortKind, value: DiscomfortLimit): void =>
    onChange({ ...limits, discomfort: { ...limits.discomfort, [kind]: value } });
  return (
    <fieldset class="limits">
      <legend>Your limits</legend>
      <p class="limits-line">Limits this trip: {limitsLine(limits)}</p>
      <label>
        Hazards{" "}
        <select value={limits.hazards} onChange={(e) => onChange({ ...limits, hazards: e.currentTarget.value as HazardLimit })}>
          {HAZARD_CHOICES.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
      {DISCOMFORT_KINDS.map((kind) => (
        <label key={kind}>
          {sentenceCase(DISCOMFORT_LABEL[kind])}{" "}
          <select value={limits.discomfort[kind]} onChange={(e) => setDiscomfort(kind, e.currentTarget.value as DiscomfortLimit)}>
            {DISCOMFORT_CHOICES.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}

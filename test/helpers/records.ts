import { entered, estimated } from "../../src/core/provenance";
import type { SeakeepingBoat } from "../../src/core/seakeepingBoat";
import { buildConditions, type ConditionsRecord } from "../../src/core/conditions";
import { MODERATE } from "../../src/core/thresholds";
import type { PointConditions, SailedOption, WaveSystem } from "../../src/core/types";

/** The wind fields of a forecast point. */
export type WindInput = Pick<PointConditions, "twsMps" | "twdRad" | "gustMps">;

/** The PS37 from settings alone: an estimated roll period, an assumed category A. */
export const PS37_PROFILE: SeakeepingBoat = {
  loaM: entered(11.25),
  lwlM: entered(8.46),
  draftM: entered(1.68),
  rollPeriodS: estimated(
    2.735969091428571,
    "estimated with IMO A.562 from beam, draft and waterline and an assumed GM of 1 m; yachts vary; time it at the dock",
  ),
  designCategory: entered("A"),
};

export const PS37_CAT_B: SeakeepingBoat = {
  ...PS37_PROFILE,
  designCategory: entered("B"),
};

export interface RecordOverrides {
  readonly wind?: Partial<WindInput>;
  readonly waves?: readonly WaveSystem[] | null;
  readonly option?: Partial<SailedOption>;
  readonly combinedHsM?: number | null;
  readonly combinedHsSource?: string;
  readonly boat?: SeakeepingBoat;
  readonly night?: boolean;
}

const option = (over: Partial<SailedOption>): SailedOption => ({
  tack: "direct",
  headingRad: 0,
  twaRad: 0,
  boatSpeedMps: 2.5,
  longerTack: true,
  ...over,
});

/** A conditions record for PS37 at heading 0 and 2.5 m/s, with moderate thresholds. */
export const record = (over: RecordOverrides = {}): ConditionsRecord =>
  buildConditions(
    {
      conditions: {
        twsMps: 5,
        twdRad: 0,
        gustMps: null,
        combinedHsM: null,
        waves: over.waves === undefined ? [] : over.waves === null ? null : [...over.waves],
        ...over.wind,
        ...(over.combinedHsM === undefined ? {} : { combinedHsM: over.combinedHsM }),
        ...(over.combinedHsSource === undefined ? {} : { combinedHsSource: over.combinedHsSource }),
      },
      option: option(over.option ?? {}),
      mode: "direct",
      boat: over.boat ?? PS37_PROFILE,
      night: over.night ?? false,
    },
    MODERATE,
  );

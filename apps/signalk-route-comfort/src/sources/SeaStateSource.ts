/** All forecast access goes through this interface. */
import type { ConditionsLookup, LatLon } from "@route-comfort/kernel";

export interface ModelRun {
  model: string;
  /** ISO time the model run was initialised; null when it can't be determined. Never guessed. */
  runTime: string | null;
  /** True when the model is a blend and runTime is that of its main component. */
  approximate: boolean;
}

export interface ForecastMeta {
  provider: string;
  models: string[];
  runs: ModelRun[];
  /** The oldest run among the inputs (an assessment is only as fresh as its stalest input); null if any is unknown. */
  runTime: string | null;
  /** ISO time the oldest data used was fetched. */
  fetchedAt: string;
}

export interface ForecastGrid {
  lookup: ConditionsLookup;
  meta: ForecastMeta;
}

export interface SeaStateSource {
  /** Fetch (or reuse cached) forecasts for every point over the window, then answer lookups from memory. */
  prepare(points: LatLon[], window: { startMs: number; endMs: number }): Promise<ForecastGrid>;
}

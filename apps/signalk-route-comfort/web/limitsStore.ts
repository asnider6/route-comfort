/** The skipper's limits, remembered between visits. The storage is passed in; only the page touches window.localStorage. */
import { DISCOMFORT_KINDS } from "../src/core/discomfortSet";
import { DEFAULT_LIMITS, type DiscomfortLimit, type HazardLimit, type Limits } from "../src/core/limits";

export const LIMITS_KEY = "route-comfort.limits";

const HAZARD_CHOICES: readonly unknown[] = ["none", "cautions"] satisfies readonly HazardLimit[];
const DISCOMFORT_CHOICES: readonly unknown[] = ["low", "moderate", "any"] satisfies readonly DiscomfortLimit[];

const isLimits = (v: unknown): v is Limits => {
  const o = v as { hazards?: unknown; discomfort?: Record<string, unknown> | null } | null;
  return (
    typeof o === "object" &&
    o !== null &&
    HAZARD_CHOICES.includes(o.hazards) &&
    typeof o.discomfort === "object" &&
    o.discomfort !== null &&
    DISCOMFORT_KINDS.every((k) => DISCOMFORT_CHOICES.includes(o.discomfort?.[k]))
  );
};

const parse = (raw: string | null): unknown => {
  try {
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
};

/** What was saved, or the defaults when nothing usable was. */
export const loadLimits = (storage: Pick<Storage, "getItem">): Limits => {
  const saved = ((): unknown => {
    try {
      return parse(storage.getItem(LIMITS_KEY));
    } catch {
      return null;
    }
  })();
  return isLimits(saved) ? { hazards: saved.hazards, discomfort: { ...saved.discomfort } } : DEFAULT_LIMITS;
};

export const saveLimits = (storage: Pick<Storage, "setItem">, limits: Limits): void => {
  try {
    storage.setItem(LIMITS_KEY, JSON.stringify(limits));
  } catch {
    // Storage can be full or blocked; the limits then last for this visit only.
  }
};

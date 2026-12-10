/**
 * The boat-model list (data/sailboats.json): validated at the edge, then offered as a name list and a lookup.
 * Pure: index.ts reads the file and hands the parsed JSON here.
 */
import type { BoatFields, BoatSources, KeelType } from "../core/boat";

export interface BoatModels {
  readonly names: readonly string[];
  fields(name: string): BoatFields | null;
}

const KEEL_TYPES: readonly KeelType[] = ["fin", "bulb", "wing", "long", "lifting"];
const FILE = "sailboats.json";

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

const positive = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

const NUMERIC = ["loaM", "lwlM", "beamM", "draftM", "displacementKg", "ballastKg", "designYear"] as const;

/** One boat's usable figures: a field that is null, not finite or not above 0 is simply absent. */
const boatFields = (boat: Readonly<Record<string, unknown>>): BoatFields => {
  const keel = boat.keelType;
  return {
    ...Object.fromEntries(
      NUMERIC.flatMap((k) => {
        const v = positive(boat[k]);
        return v === undefined ? [] : [[k, v] as const];
      }),
    ),
    ...(typeof keel === "string" && KEEL_TYPES.includes(keel as KeelType) ? { keelType: keel as KeelType } : {}),
  };
};

export const loadBoatModels = (json: unknown): BoatModels => {
  if (!isRecord(json) || !Array.isArray(json.boats)) {
    throw new RangeError(`${FILE} must be an object with a "boats" array`);
  }
  const entries = (json.boats as readonly unknown[]).flatMap((b) =>
    isRecord(b) && typeof b.model === "string" && b.model !== "" ? [[b.model, boatFields(b)] as const] : [],
  );
  const byName = new Map<string, BoatFields>(entries);
  // The names come from the map, so a repeated name is listed once and its fields are the ones the lookup returns (the last).
  return { names: [...byName.keys()], fields: (name) => byName.get(name) ?? null };
};

/** The chosen model as a source for resolveBoat, or a warning if the name is not in the list. */
export const modelSource = (
  models: BoatModels,
  name: string | undefined,
): { readonly model: BoatSources["model"]; readonly warnings: readonly string[] } => {
  if (name === undefined || name === "") return { model: null, warnings: [] };
  const fields = models.fields(name);
  return fields === null
    ? { model: null, warnings: [`Boat model "${name}" is not in the list; ignored`] }
    : { model: { name, fields }, warnings: [] };
};

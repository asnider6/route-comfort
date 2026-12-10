/**
 * The boat's own figures from Signal K. Read only: getSelfPath is called once per assessment,
 * and every value is checked here, because Signal K is outside our control.
 */
import { mapSignalKKeel, type BoatSources } from "../core/boat";

const DEPTH_SURFACE = "environment.depth.surfaceToTransducer";
const DEPTH_KEEL = "environment.depth.transducerToKeel";
const DEPTH_OFFSETS_LABEL = "environment.depth offsets";
const MULTIHULLS: readonly string[] = ["catamaran", "trimaran"];

type Fields = BoatSources["signalK"];

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A Signal K node's value: the `value` of a `{ value }` node, or the node itself when it is bare. */
const unwrap = (node: unknown): unknown => (isRecord(node) && "value" in node ? node.value : node);

const positive = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

const member = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined);

const entry = (key: keyof Fields, value: number | undefined, path: string): Fields =>
  value === undefined ? {} : { [key]: { value, path } };

export const readSignalKBoat = (
  getSelfPath: (path: string) => unknown,
): { readonly fields: Fields; readonly warnings: readonly string[] } => {
  const read = (path: string): unknown => {
    try {
      return unwrap(getSelfPath(path));
    } catch {
      return undefined;
    }
  };

  const length = read("design.length");
  const maxDraft = positive(member(read("design.draft"), "maximum"));
  const surface = positive(read(DEPTH_SURFACE));
  const toKeel = positive(read(DEPTH_KEEL));
  const offsetsDraft = surface !== undefined && toKeel !== undefined ? surface + toKeel : undefined;
  const keel = member(read("design.keel"), "type");
  const mappedKeel = typeof keel === "string" ? mapSignalKKeel(keel) : null;
  const hull = read("design.hullType");

  const fields: Fields = {
    ...entry("loaM", positive(member(length, "overall")), "design.length"),
    ...entry("lwlM", positive(member(length, "waterline")), "design.length"),
    ...entry("beamM", positive(read("design.beam")), "design.beam"),
    ...(maxDraft !== undefined ? entry("draftM", maxDraft, "design.draft") : entry("draftM", offsetsDraft, DEPTH_OFFSETS_LABEL)),
    ...entry("displacementKg", positive(read("design.displacement")), "design.displacement"),
    ...(mappedKeel === null ? {} : { keelType: { value: mappedKeel, path: "design.keel" } }),
  };
  const warnings =
    typeof hull === "string" && MULTIHULLS.includes(hull.toLowerCase())
      ? [`Signal K says this vessel is a ${hull}; Route Comfort's assessments are for monohulls`]
      : [];
  return { fields, warnings };
};

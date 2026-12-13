/**
 * Saved assessments: one gzipped JSON file per assessment, named by its UUID, newest `maxKept` kept.
 * Small enough for a Raspberry Pi: at most a few dozen files, read on demand, each about a tenth of its JSON.
 * Files saved before compression (`<id>.json`) are still read, listed and deleted.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import type { RouteAssessment } from "../core/assess";
import type { BoatProfile } from "@route-comfort/boat";
import type { DiscomfortKind } from "../core/discomfortSet";
import type { HazardKind } from "@route-comfort/sea-state";
import type { LatLon } from "@route-comfort/kernel";
import type { Preset, Thresholds } from "../core/thresholds";
import type { ForecastMeta } from "@route-comfort/open-meteo";
import { createSerializer } from "./serialize";
import { SCHEMA_VERSION } from "./schemaVersion";
import type { PolarInfo } from "./polarManagement";
import type { PluginSettings } from "./settings";

export { SCHEMA_VERSION };

export interface Assessment {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  routeId: string;
  routeName: string | null;
  createdAt: string;
  inputs: {
    departures: string[];
    preset: Preset;
    /** SI, as the rules used them. */
    overrides: Partial<Thresholds>;
    boat: PluginSettings["boat"];
    /** Set when the assessment started from a position: the resolved start, which a later request can replay. */
    from?: { readonly position: LatLon; readonly routePointIndex: number; readonly reverse: boolean };
  };
  forecast: ForecastMeta;
  advisory: string;
  warnings: string[];
  /** The boat as resolved for this assessment: every figure with where it came from. */
  boat: BoatProfile;
  /** Where each hazard and discomfort rule comes from, once for the whole assessment rather than on every rating. */
  sources: {
    hazards: Record<HazardKind, string>;
    discomfort: Record<DiscomfortKind, string>;
  };
  departures: RouteAssessment["departures"];
  /** The polar that timed the route; absent when the boat sailed at the fixed speed. */
  polar?: PolarInfo;
}

export interface AssessmentStore {
  /** Saves, then drops the oldest beyond maxKept. */
  save(a: Assessment): Promise<void>;
  get(id: string): Promise<Assessment | undefined>;
  /** Newest first. */
  list(filter?: { routeId?: string }): Promise<Assessment[]>;
  /** False when there was nothing to delete. */
  delete(id: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a UUID ever becomes a file name, so an id can't reach outside the directory. */
export const isAssessmentId = (id: string): boolean => UUID.test(id);

const errorCode = (e: unknown): unknown => (typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined);
const isMissing = (e: unknown): boolean => errorCode(e) === "ENOENT";
/** A file that is there but cannot be read as a document: not JSON, or a gzip stream that is cut short or corrupt. */
const isDamaged = (e: unknown): boolean =>
  e instanceof SyntaxError || (typeof errorCode(e) === "string" && String(errorCode(e)).startsWith("Z_"));

const COMPRESSED = ".json.gz";
const PLAIN = ".json";
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
/** By content, not by name: gzip always starts with these two bytes, and JSON never does. */
const isGzip = (bytes: Buffer): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b;
const decode = async (bytes: Buffer): Promise<string> =>
  isGzip(bytes) ? (await gunzipAsync(bytes)).toString("utf8") : bytes.toString("utf8");
const idOf = (name: string): string | undefined => {
  const ext = [COMPRESSED, PLAIN].find((e) => name.endsWith(e));
  return ext === undefined ? undefined : name.slice(0, -ext.length);
};
const TEMP = ".tmp";

/** Enough of a shape check that one stray file can't break listing, sorting or pruning. */
function looksLikeAssessment(doc: unknown): doc is Assessment {
  if (typeof doc !== "object" || doc === null) return false;
  const d = doc as Record<string, unknown>;
  return d.schemaVersion === SCHEMA_VERSION && typeof d.id === "string" && typeof d.routeId === "string" && typeof d.createdAt === "string";
}

/**
 * Saved by an earlier version: no schema version at all (the first format) or a lower one. A higher one is a newer
 * plugin's file, which this version cannot read but must not delete.
 */
const savedByOlderVersion = (doc: unknown): boolean => {
  if (typeof doc !== "object" || doc === null) return false;
  const v = (doc as Record<string, unknown>).schemaVersion;
  return v === undefined || (typeof v === "number" && v < SCHEMA_VERSION);
};

export function createStore(dir: string, maxKept = 50, debug: (message: string) => void = () => undefined): AssessmentStore {
  const compressedFile = (id: string): string => join(dir, `${id}${COMPRESSED}`);
  const plainFile = (id: string): string => join(dir, `${id}${PLAIN}`);

  /** One file's document: undefined when it is missing or damaged (not ours to judge); anything else is a real failure. */
  async function parseFile(path: string): Promise<unknown> {
    try {
      return JSON.parse(await decode(await readFile(path))) as unknown;
    } catch (e) {
      if (isMissing(e) || isDamaged(e)) return undefined;
      throw e;
    }
  }

  /** The compressed file when there is one, else one saved before compression. */
  const parse = async (id: string): Promise<unknown> => (await parseFile(compressedFile(id))) ?? parseFile(plainFile(id));

  async function read(id: string): Promise<Assessment | undefined> {
    const doc = await parse(id);
    return looksLikeAssessment(doc) ? doc : undefined;
  }

  async function readdirIfThere(): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch (e) {
      if (isMissing(e)) return [];
      throw e;
    }
  }

  async function ids(): Promise<string[]> {
    const found = (await readdirIfThere()).map(idOf).filter((id): id is string => id !== undefined && isAssessmentId(id));
    return [...new Set(found)];
  }

  async function list(filter: { routeId?: string } = {}): Promise<Assessment[]> {
    const all = (await Promise.all((await ids()).map(read))).filter((a): a is Assessment => a !== undefined);
    return all
      .filter((a) => filter.routeId === undefined || a.routeId === filter.routeId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  /**
   * Files saved by an older version, which parse but which nothing can read: removed on save so they don't pile up.
   * Files from a newer version are left alone.
   */
  async function removeOtherSchemas(): Promise<void> {
    // Saves run one at a time and this runs inside a save after its own rename, so no temp file left in this directory by this store is one a save is about to rename.
    const strays = (await readdirIfThere()).filter((name) => name.endsWith(TEMP));
    await Promise.all(strays.map((name) => unlinkIfThere(join(dir, name))));
    const parsed = await Promise.all((await ids()).map(async (id) => ({ id, doc: await parse(id) })));
    const stale = parsed.flatMap((p) => (savedByOlderVersion(p.doc) ? [p.id] : []));
    await Promise.all(stale.map(remove));
    if (stale.length > 0) debug(`removed ${stale.length} ${stale.length === 1 ? "assessment" : "assessments"} saved by an older version`);
  }

  /** True when the file was there to delete. */
  async function unlinkIfThere(path: string): Promise<boolean> {
    try {
      await unlink(path);
      return true;
    } catch (e) {
      if (isMissing(e)) return false;
      throw e;
    }
  }

  /** Both forms, so an assessment saved before compression goes too. */
  async function remove(id: string): Promise<boolean> {
    if (!isAssessmentId(id)) return false;
    const removed = await Promise.all([compressedFile(id), plainFile(id)].map(unlinkIfThere));
    return removed.some(Boolean);
  }

  async function saveNow(a: Assessment): Promise<void> {
    if (!isAssessmentId(a.id)) throw new Error(`"${a.id}" is not a valid assessment id`);
    await mkdir(dir, { recursive: true });
    // Write then rename, so a power cut never leaves a half-written assessment.
    const tmp = `${compressedFile(a.id)}.${randomUUID()}${TEMP}`;
    await writeFile(tmp, await gzipAsync(JSON.stringify(a)));
    await rename(tmp, compressedFile(a.id));
    await unlinkIfThere(plainFile(a.id));
    await removeOtherSchemas();
    const kept = await list();
    await Promise.all(kept.slice(maxKept).map((old) => remove(old.id)));
  }

  const exclusive = createSerializer();

  return {
    // A failed save settles its own caller's promise but never blocks the next one.
    save: (a) => exclusive(() => saveNow(a)),
    get: (id) => (isAssessmentId(id) ? read(id) : Promise.resolve(undefined)),
    list,
    delete: remove,
  };
}

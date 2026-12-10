import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createStore, SCHEMA_VERSION, type Assessment } from "../../src/plugin/store";
import { assessment } from "../helpers/assessment";

const tempDir = (): string => mkdtempSync(join(tmpdir(), "route-comfort-"));

describe("createStore", () => {
  it("saves and gets an assessment back", async () => {
    const store = createStore(join(tempDir(), "assessments"));
    const a = assessment();
    await store.save(a);
    expect(await store.get(a.id)).toEqual(a);
  });

  it("gives undefined for an id it does not have", async () => {
    expect(await createStore(tempDir()).get(randomUUID())).toBeUndefined();
  });

  it("lists newest first, filtered by route", async () => {
    const store = createStore(tempDir());
    const a = assessment({}, 1);
    const b = assessment({ routeId: "route-b" }, 2);
    const c = assessment({}, 3);
    for (const x of [a, b, c]) await store.save(x);
    expect((await store.list()).map((x) => x.id)).toEqual([c.id, b.id, a.id]);
    expect((await store.list({ routeId: "route-a" })).map((x) => x.id)).toEqual([c.id, a.id]);
  });

  it("keeps only the newest maxKept", async () => {
    const dir = tempDir();
    const store = createStore(dir, 50);
    const saved: Assessment[] = [];
    for (let i = 0; i < 51; i++) {
      const a = assessment({}, i);
      saved.push(a);
      await store.save(a);
    }
    expect(await store.get(saved[0]?.id ?? "")).toBeUndefined();
    expect(await store.get(saved[1]?.id ?? "")).toBeDefined();
    expect(readdirSync(dir)).toHaveLength(50);
  });

  it("saves at once keep exactly maxKept", async () => {
    const dir = tempDir();
    const store = createStore(dir, 2);
    await store.save(assessment({}, 1));
    await store.save(assessment({}, 2));
    const more = [3, 4, 5, 6].map((i) => assessment({}, i));
    await Promise.all(more.map((a) => store.save(a)));
    expect((await store.list()).map((x) => x.id)).toEqual([more[3]?.id, more[2]?.id]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("two saves of the same id at once both complete", async () => {
    const dir = tempDir();
    const store = createStore(dir);
    const a = assessment();
    await Promise.all([store.save(a), store.save({ ...a, routeId: "later" })]);
    expect((await store.get(a.id))?.routeId).toBe("later");
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("a save removes temp files left by a crash", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "x.json.gz.tmp"), "half");
    await createStore(dir).save(assessment());
    expect(existsSync(join(dir, "x.json.gz.tmp"))).toBe(false);
  });

  it("a failed save does not block the next one, and each caller sees its own result", async () => {
    const store = createStore(tempDir());
    const bad = store.save(assessment({ id: "../etc" }));
    const good = assessment();
    const ok = store.save(good);
    await expect(bad).rejects.toThrow(/not a valid assessment id/);
    await expect(ok).resolves.toBeUndefined();
    expect(await store.get(good.id)).toEqual(good);
  });

  it("refuses ids that are not UUIDs, so a path can never leave the directory", async () => {
    const parent = tempDir();
    writeFileSync(join(parent, "etc.json"), JSON.stringify(assessment()));
    const store = createStore(join(parent, "store"));
    expect(await store.get("../etc")).toBeUndefined();
    await expect(store.save(assessment({ id: "../etc" }))).rejects.toThrow(/not a valid assessment id/);
    expect(await store.delete("../etc")).toBe(false);
  });

  it("deletes", async () => {
    const store = createStore(tempDir());
    const a = assessment();
    await store.save(a);
    expect(await store.delete(a.id)).toBe(true);
    expect(await store.get(a.id)).toBeUndefined();
    expect(await store.delete(a.id)).toBe(false);
  });

  it("skips a damaged file instead of failing the list", async () => {
    const dir = tempDir();
    const store = createStore(dir);
    const a = assessment();
    await store.save(a);
    writeFileSync(join(dir, `${randomUUID()}.json`), "{ not json");
    expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
  });

  it("skips a file that is JSON but not an assessment, and still saves", async () => {
    const dir = tempDir();
    const store = createStore(dir);
    writeFileSync(join(dir, `${randomUUID()}.json`), JSON.stringify({ hello: "world" }));
    const a = assessment();
    await store.save(a);
    expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
  });

  // A v1 document: no schemaVersion, and a score and ranking this plugin no longer makes.
  const v1 = (): { id: string; routeId: string; createdAt: string; ranking: unknown[] } => ({
    id: randomUUID(),
    routeId: "route-a",
    createdAt: "2026-12-01T00:00:00.000Z",
    ranking: [],
  });

  it("does not list or get a schema 1 document", async () => {
    const dir = tempDir();
    const old = v1();
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.list()).toEqual([]);
    expect(await store.get(old.id)).toBeUndefined();
  });

  it("removes a schema 1 document from disk when it saves", async () => {
    const dir = tempDir();
    const old = v1();
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    const a = assessment();
    await store.save(a);
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
    expect(readdirSync(dir)).toEqual([`${a.id}.json.gz`]);
  });

  it("removes a document of an older schema version, but leaves a file that does not parse alone", async () => {
    const dir = tempDir();
    const older = { ...v1(), schemaVersion: 2 };
    const damaged = randomUUID();
    writeFileSync(join(dir, `${older.id}.json`), JSON.stringify(older));
    writeFileSync(join(dir, `${damaged}.json`), "{ not json");
    await createStore(dir).save(assessment());
    expect(existsSync(join(dir, `${older.id}.json`))).toBe(false);
    expect(existsSync(join(dir, `${damaged}.json`))).toBe(true);
  });

  it("never deletes a document saved by a newer version: it is skipped as unreadable", async () => {
    const dir = tempDir();
    const newer = { ...assessment({}, 9), schemaVersion: SCHEMA_VERSION + 1 };
    writeFileSync(join(dir, `${newer.id}.json`), JSON.stringify(newer));
    const store = createStore(dir);
    expect(await store.get(newer.id)).toBeUndefined();
    await store.save(assessment());
    expect(existsSync(join(dir, `${newer.id}.json`))).toBe(true);
    expect((await store.list()).map((a) => a.id)).not.toContain(newer.id);
  });

  it("logs how many older assessments it removed, and nothing when there were none", async () => {
    const dir = tempDir();
    const messages: string[] = [];
    const store = createStore(dir, 50, (m) => messages.push(m));
    await store.save(assessment({}, 1));
    expect(messages).toEqual([]);
    [3, 2, 1].forEach((v) => {
      const old = { ...assessment(), id: randomUUID(), schemaVersion: v };
      writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    });
    await store.save(assessment({}, 2));
    expect(messages).toEqual(["removed 3 assessments saved by an older version"]);
  });

  it("skips a schema 3 document, which had a source on every rating, and cleans it up on save", async () => {
    const dir = tempDir();
    const old = { ...assessment(), schemaVersion: 3 };
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.get(old.id)).toBeUndefined();
    await store.save(assessment());
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
  });

  it("skips a schema 2 document and cleans it up on save", async () => {
    const dir = tempDir();
    const old = { ...v1(), schemaVersion: 2 };
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.list()).toEqual([]);
    expect(await store.get(old.id)).toBeUndefined();
    await store.save(assessment());
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
  });

  it("keeps a document of the current schema that it did not write", async () => {
    const dir = tempDir();
    const other = assessment({}, 5);
    writeFileSync(join(dir, `${other.id}.json`), JSON.stringify(other));
    const store = createStore(dir);
    await store.save(assessment({}, 6));
    expect(await store.get(other.id)).toEqual(other);
  });

  describe("compressed on disk", () => {
    it("saves gzip that holds the assessment, smaller than its JSON", async () => {
      const dir = tempDir();
      const a = assessment();
      await createStore(dir).save(a);
      const bytes = readFileSync(join(dir, `${a.id}.json.gz`));
      expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
      expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(a);
      expect(bytes.length).toBeLessThan(JSON.stringify(a).length);
    });

    it("still reads, lists and deletes an uncompressed file saved before compression", async () => {
      const dir = tempDir();
      const old = assessment({}, 1);
      writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
      const store = createStore(dir);
      expect(await store.get(old.id)).toEqual(old);
      expect((await store.list()).map((x) => x.id)).toEqual([old.id]);
      expect(await store.delete(old.id)).toBe(true);
      expect(readdirSync(dir)).toEqual([]);
    });

    it("replaces an uncompressed copy when it saves the same id, so it is listed once", async () => {
      const dir = tempDir();
      const a = assessment();
      writeFileSync(join(dir, `${a.id}.json`), JSON.stringify(a));
      const store = createStore(dir);
      await store.save(a);
      expect(readdirSync(dir)).toEqual([`${a.id}.json.gz`]);
      expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
    });

    it("skips a damaged compressed file instead of failing the list, and leaves it alone", async () => {
      const dir = tempDir();
      const damaged = randomUUID();
      writeFileSync(join(dir, `${damaged}.json.gz`), Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02]));
      const store = createStore(dir);
      const a = assessment();
      await store.save(a);
      expect(await store.get(damaged)).toBeUndefined();
      expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
      expect(existsSync(join(dir, `${damaged}.json.gz`))).toBe(true);
    });

    it("cleans up a compressed document of an older schema on save", async () => {
      const dir = tempDir();
      const old = { ...assessment(), schemaVersion: 3 };
      writeFileSync(join(dir, `${old.id}.json.gz`), gzipSync(JSON.stringify(old)));
      await createStore(dir).save(assessment());
      expect(existsSync(join(dir, `${old.id}.json.gz`))).toBe(false);
    });
  });
});

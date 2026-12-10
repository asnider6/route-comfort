import { describe, expect, it } from "vitest";
import { createSerializer } from "../../src/plugin/serialize";

const gate = () => {
  const open: { readonly release: () => void } = { release: () => undefined };
  const promise = new Promise<void>((resolve) => {
    (open as { release: () => void }).release = resolve;
  });
  return { open, promise };
};

describe("createSerializer", () => {
  it("runs one at a time, in the order asked", async () => {
    const serialize = createSerializer();
    const log: string[] = [];
    const first = gate();
    const a = serialize(async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
      return "a";
    });
    const b = serialize(() => {
      log.push("b start");
      return Promise.resolve("b");
    });
    await Promise.resolve();
    expect(log).toEqual(["a start"]);
    first.open.release();
    expect(await Promise.all([a, b])).toEqual(["a", "b"]);
    expect(log).toEqual(["a start", "a end", "b start"]);
  });

  it("does not let a failure block later runs, and gives each caller its own rejection", async () => {
    const serialize = createSerializer();
    const failed = serialize(() => Promise.reject(new Error("boom")));
    const next = serialize(() => Promise.resolve(2));
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe(2);
  });
});

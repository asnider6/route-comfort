// The course fixtures were recorded from a real signalk-server: on a reversed route pointIndex counts along the direction of travel, so nextPoint is coordinates[pointTotal - 1 - pointIndex].
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CourseInfo } from "@signalk/server-api";
import { describe, expect, it } from "vitest";
import { readHere } from "../../src/plugin/here";

const course = (name: string): CourseInfo => JSON.parse(readFileSync(join(__dirname, "../fixtures/course", name), "utf8")) as CourseInfo;
const selfPath =
  (values: Readonly<Record<string, unknown>>) =>
  (path: string): unknown =>
    values[path];
const POSITION = { "navigation.position": { value: { latitude: 47.7, longitude: -122.4 } } };
const noCourse = (): Promise<CourseInfo> => Promise.resolve({ ...course("active-route.json"), activeRoute: null, nextPoint: null });

describe("readHere", () => {
  it("reads the position and the active route from a recorded course", async () => {
    const here = await readHere(selfPath(POSITION), () => Promise.resolve(course("active-route.json")));
    expect(here).toEqual({
      position: { lat: 47.7, lon: -122.4 },
      activeRoute: {
        routeId: "89a6fe00-3c4a-4bdc-bc3b-1113c2b66a23",
        name: "Neah Bay to Newport via 100 nm offshore (fixture)",
        reverse: false,
        nextPoint: { lat: 48.375, lon: -124.61 },
      },
    });
  });

  it("reads a reversed route, steering for the point the server reports", async () => {
    const here = await readHere(selfPath(POSITION), () => Promise.resolve(course("active-route-reversed.json")));
    expect(here.activeRoute).toEqual({
      routeId: "89a6fe00-3c4a-4bdc-bc3b-1113c2b66a23",
      name: "Neah Bay to Newport via 100 nm offshore (fixture)",
      reverse: true,
      nextPoint: { lat: 44.615, lon: -124.08 },
    });
  });

  it("a position with or without a value wrapper", async () => {
    const bare = await readHere(selfPath({ "navigation.position": { latitude: 1, longitude: 2 } }), noCourse);
    const wrapped = await readHere(selfPath({ "navigation.position": { value: { latitude: 1, longitude: 2 } } }), noCourse);
    expect(bare.position).toEqual({ lat: 1, lon: 2 });
    expect(wrapped.position).toEqual({ lat: 1, lon: 2 });
  });

  it("a null latitude is no position", async () => {
    const here = await readHere(selfPath({ "navigation.position": { value: { latitude: null, longitude: 2 } } }), noCourse);
    expect(here.position).toBeNull();
    expect((await readHere(selfPath({}), noCourse)).position).toBeNull();
  });

  it("nextPoint without a position is null", async () => {
    const base = course("active-route.json");
    const here = await readHere(selfPath(POSITION), () =>
      Promise.resolve({ ...base, nextPoint: { type: "RoutePoint" as never, position: undefined as never } }),
    );
    expect(here.activeRoute?.nextPoint).toBeNull();
    const none = await readHere(selfPath(POSITION), () => Promise.resolve({ ...base, nextPoint: null }));
    expect(none.activeRoute?.nextPoint).toBeNull();
  });

  it("no active route is null", async () => {
    expect((await readHere(selfPath(POSITION), noCourse)).activeRoute).toBeNull();
  });

  it("an href that is not a saved route is no active route", async () => {
    const base = course("active-route.json");
    const here = await readHere(selfPath(POSITION), () =>
      Promise.resolve({
        ...base,
        activeRoute: { ...(base.activeRoute as NonNullable<CourseInfo["activeRoute"]>), href: "/resources/waypoints/abc" },
      }),
    );
    expect(here.activeRoute).toBeNull();
  });

  it("a course read that fails is no active route", async () => {
    const here = await readHere(selfPath(POSITION), () => Promise.reject(new Error("no course")));
    expect(here).toEqual({ position: { lat: 47.7, lon: -122.4 }, activeRoute: null });
  });

  it("a position that is not finite or not on the globe is no position", async () => {
    const pos = (latitude: number, longitude: number) => selfPath({ "navigation.position": { value: { latitude, longitude } } });
    expect((await readHere(pos(NaN, 2), noCourse)).position).toBeNull();
    expect((await readHere(pos(1, Infinity), noCourse)).position).toBeNull();
    expect((await readHere(pos(91, 2), noCourse)).position).toBeNull();
    expect((await readHere(pos(1, -181), noCourse)).position).toBeNull();
  });

  it("a next point that is not finite is null, not a guess", async () => {
    const base = course("active-route.json");
    const withPoint = (latitude: number | null) => () =>
      Promise.resolve({ ...base, nextPoint: { ...base.nextPoint, position: { latitude, longitude: -122.7 } } as never });
    expect((await readHere(selfPath(POSITION), withPoint(NaN))).activeRoute?.nextPoint).toBeNull();
    expect((await readHere(selfPath(POSITION), withPoint(null))).activeRoute?.nextPoint).toBeNull();
  });

  it("a course without reverse is not reversed", async () => {
    const base = course("active-route.json");
    const here = await readHere(selfPath(POSITION), () =>
      Promise.resolve({
        ...base,
        activeRoute: { ...(base.activeRoute as NonNullable<CourseInfo["activeRoute"]>), reverse: undefined as never },
      }),
    );
    expect(here.activeRoute?.reverse).toBe(false);
  });

  it("a course read that throws at once is no active route, and the position is kept", async () => {
    const here = await readHere(selfPath(POSITION), () => {
      throw new Error("getCourse is not a function");
    });
    expect(here).toEqual({ position: { lat: 47.7, lon: -122.4 }, activeRoute: null });
  });

  it("a position read that throws is no position", async () => {
    const here = await readHere(() => {
      throw new Error("no path");
    }, noCourse);
    expect(here.position).toBeNull();
  });
});

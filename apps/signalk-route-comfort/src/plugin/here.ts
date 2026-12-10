/**
 * Where the boat is and which saved route it is following, read from Signal K. Read only:
 * the course is never set from here.
 */
import type { CourseInfo } from "@signalk/server-api";
import type { LatLon } from "@route-comfort/kernel";

export interface ActiveRouteHere {
  readonly routeId: string;
  readonly name: string | null;
  readonly reverse: boolean;
  /** The route point the boat is steering for; null when the server does not say. */
  readonly nextPoint: LatLon | null;
}

export interface Here {
  readonly position: LatLon | null;
  readonly activeRoute: ActiveRouteHere | null;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;

const isCoordinate = (v: unknown, limit: number): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit;

/** A Signal K position ({latitude, longitude}), with or without the `value` wrapper getSelfPath adds. */
function toLatLon(raw: unknown): LatLon | null {
  const inner = isRecord(raw) && isRecord(raw.value) ? raw.value : raw;
  return isRecord(inner) && isCoordinate(inner.latitude, 90) && isCoordinate(inner.longitude, 180)
    ? { lat: inner.latitude, lon: inner.longitude }
    : null;
}

const ROUTE_HREF = /^\/resources\/routes\/([^/]+)$/;

function toActiveRoute(course: CourseInfo): ActiveRouteHere | null {
  // The server sends null for no route; the wider type also covers a course that lacks the field.
  const active = course.activeRoute as CourseInfo["activeRoute"] | undefined;
  const id = active ? (ROUTE_HREF.exec(active.href)?.[1] ?? null) : null;
  return active && id !== null
    ? {
        routeId: id,
        name: typeof active.name === "string" && active.name !== "" ? active.name : null,
        reverse: (active.reverse as boolean | undefined) === true,
        nextPoint: toLatLon(course.nextPoint?.position),
      }
    : null;
}

const attempt = <T>(read: () => T): T | null => {
  try {
    return read();
  } catch {
    return null;
  }
};

export async function readHere(getSelfPath: (path: string) => unknown, getCourse: () => Promise<CourseInfo>): Promise<Here> {
  const activeRoute = await Promise.resolve()
    .then(getCourse)
    .then(toActiveRoute, () => null);
  return { position: toLatLon(attempt(() => getSelfPath("navigation.position"))), activeRoute };
}

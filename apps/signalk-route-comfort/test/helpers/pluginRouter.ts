import type { PluginRouter } from "@signalk/server-api";
import express from "express";

/** An express router standing in for Signal K's PluginRouter; records the access level of each route. */
export function pluginRouter(levels: string[] = []): PluginRouter {
  const router = express.Router();
  return Object.assign(router, {
    access(level: string) {
      const scoped = {
        get: (path: string, ...h: express.RequestHandler[]) => (levels.push(`GET ${path} ${level}`), router.get(path, ...h), scoped),
        post: (path: string, ...h: express.RequestHandler[]) => (levels.push(`POST ${path} ${level}`), router.post(path, ...h), scoped),
        put: () => scoped,
        patch: () => scoped,
        delete: (path: string, ...h: express.RequestHandler[]) => (
          levels.push(`DELETE ${path} ${level}`),
          router.delete(path, ...h),
          scoped
        ),
      };
      return scoped;
    },
  });
}

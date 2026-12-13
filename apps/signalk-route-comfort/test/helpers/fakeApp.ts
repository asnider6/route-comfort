import type { ServerAPI } from "@signalk/server-api";

/**
 * A ServerAPI stand-in for tests. Only the members a test supplies exist;
 * anything else the plugin touches fails loudly instead of silently passing.
 */
export function fakeApp(overrides: Partial<ServerAPI> = {}): ServerAPI {
  const base: Partial<ServerAPI> = {
    debug: Object.assign(() => undefined, { enabled: false }),
    error: () => undefined,
    setPluginStatus: () => undefined,
    setPluginError: () => undefined,
    // Read only: the boat's own Signal K data. Nothing here (or in the plugin) writes to Signal K.
    getSelfPath: () => undefined,
    // No other plugin publishes anything unless a test says so.
    onPropertyValues: () => () => undefined,
    ...overrides,
  };
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop in target || typeof prop === "symbol" || prop === "then") {
        return Reflect.get(target, prop, receiver) as unknown;
      }
      throw new Error(`fakeApp: plugin used app.${prop}, which this test did not provide`);
    },
  }) as ServerAPI;
}

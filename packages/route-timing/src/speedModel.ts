/** What the timeline needs from a boat's polar, and nothing more. */
export interface BoatSpeedModel {
  /** Speed through the water, m/s; 0 where the boat can't sail (in irons, beyond the polar's range). */
  speedAt(twsMps: number, twaRad: number): number;
  /** Best VMG angle (|TWA|, radians) and boat speed upwind or downwind. */
  bestVmg(twsMps: number, dir: "up" | "down"): { readonly angleRad: number; readonly boatSpeedMps: number };
  /** The polar's lightest wind; below it the "light wind" note applies. */
  readonly lightestTwsMps: number;
  /** Why the model could not give a speed just now (its source failed); undefined when the boat simply can't sail that angle. */
  readonly unavailableReason?: () => string | undefined;
}

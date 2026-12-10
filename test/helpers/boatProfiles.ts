import { resolveBoat, type BoatProfile } from "../../src/core/boat";
import { entered } from "../../src/core/provenance";

/** The PS37 from settings alone, resolved by the boat estimator: an estimated roll period, an assumed category A. */
export const PS37_PROFILE: BoatProfile = resolveBoat({
  settings: {
    loaM: 11.25,
    lwlM: 8.46,
    beamM: 3.3,
    draftM: 1.68,
    displacementKg: 7257,
    ballastKg: 2812,
    designYear: 1978,
    keelType: "fin",
    designCategory: "A",
  },
  signalK: {},
  model: null,
  assumedGmM: 1,
});

export const PS37_CAT_B: BoatProfile = { ...PS37_PROFILE, designCategory: entered("B") };

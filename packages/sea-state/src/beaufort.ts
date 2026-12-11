/** Beaufort force from wind speed (m/s), by the WMO upper limits of forces 0 to 11. */
const UPPER_LIMITS_MPS = [0.2, 1.5, 3.3, 5.4, 7.9, 10.7, 13.8, 17.1, 20.7, 24.4, 28.4, 32.6] as const;

export const beaufortForce = (mps: number): number => {
  const i = UPPER_LIMITS_MPS.findIndex((limit) => mps <= limit);
  return i === -1 ? 12 : i;
};

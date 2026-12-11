/**
 * Seasickness incidence from vertical acceleration.
 *
 * The Wf frequency weighting is ISO 2631-1:1997 §6.4 / Table 3 (band-limiting
 * high and low pass, acceleration-velocity transition, upward step). The
 * incidence is the motion sickness dose value of ISO 2631-1:1997 Annex D
 * (from O'Hanlon & McCauley 1974): MSDV = a_w · √t, and the share of
 * unadapted people who vomit is MSDV / 3 percent.
 *
 * Pure: SI units (Hz, m, m/s², s), no I/O.
 */

export const SEASICK_SOURCE = "ISO 2631-1:1997 Annex D (motion sickness dose value, from O'Hanlon & McCauley 1974)";

/** Exposure the incidence is quoted for: 2 hours. */
export const SEASICK_EXPOSURE_S = 7200;

type Complex = { readonly re: number; readonly im: number };

const complex = (re: number, im = 0): Complex => ({ re, im });
const addC = (a: Complex, b: Complex): Complex => complex(a.re + b.re, a.im + b.im);
const mulC = (a: Complex, b: Complex): Complex => complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const divC = (a: Complex, b: Complex): Complex => {
  const d = b.re * b.re + b.im * b.im;
  return complex((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
const scaleC = (a: Complex, k: number): Complex => complex(a.re * k, a.im * k);
const modulus = (a: Complex): number => Math.hypot(a.re, a.im);

/** ISO 2631-1 Table 3, Wf (vertical, motion sickness). f3 is infinite. */
const WF = {
  f1Hz: 0.08,
  f2Hz: 0.63,
  f4Hz: 0.25,
  q4: 0.86,
  f5Hz: 0.0625,
  q5: 0.8,
  f6Hz: 0.1,
  q6: 0.8,
} as const;

const omega = (fHz: number): number => 2 * Math.PI * fHz;

/**
 * |Hh·Hl·Ht·Hs| of ISO 2631-1's Wf filter at f, evaluated at s = j2πf.
 * The filter is a high-pass: its limit at zero frequency is 0, which is what a frequency of zero or less gets.
 */
export const wfWeight = (fHz: number): number => {
  if (!(fHz > 0)) return 0;
  const s = complex(0, omega(fHz));
  const w1 = omega(WF.f1Hz);
  const w2 = omega(WF.f2Hz);
  const w4 = omega(WF.f4Hz);
  const w5 = omega(WF.f5Hz);
  const w6 = omega(WF.f6Hz);
  const one = complex(1);

  // Hh = 1 / (1 + √2·ω1/s + (ω1/s)²)
  const w1OverS = divC(complex(w1), s);
  const hh = divC(one, addC(addC(one, scaleC(w1OverS, Math.SQRT2)), mulC(w1OverS, w1OverS)));

  // Hl = 1 / (1 + √2·s/ω2 + (s/ω2)²)
  const sOverW2 = scaleC(s, 1 / w2);
  const hl = divC(one, addC(addC(one, scaleC(sOverW2, Math.SQRT2)), mulC(sOverW2, sOverW2)));

  // Ht = 1 / (1 + s/(Q4·ω4) + s²/ω4²)
  const ht = divC(one, addC(addC(one, scaleC(s, 1 / (WF.q4 * w4))), scaleC(mulC(s, s), 1 / (w4 * w4))));

  // Hs = (1 + s/(Q5·ω5) + s²/ω5²) / (1 + s/(Q6·ω6) + s²/ω6²) · (ω5/ω6)²
  const num = addC(addC(one, scaleC(s, 1 / (WF.q5 * w5))), scaleC(mulC(s, s), 1 / (w5 * w5)));
  const den = addC(addC(one, scaleC(s, 1 / (WF.q6 * w6))), scaleC(mulC(s, s), 1 / (w6 * w6)));
  const hs = scaleC(divC(num, den), (w5 / w6) ** 2);

  return modulus(mulC(mulC(hh, hl), mulC(ht, hs)));
};

/** RMS vertical acceleration of a narrow-band sea: (2πf)² · Hs/4. */
export const verticalAccelRmsMps2 = (hsM: number, encounterFreqHz: number): number =>
  !(encounterFreqHz > 0) ? 0 : omega(encounterFreqHz) ** 2 * (hsM / 4);

/** Percent of unadapted people who are seasick: MSDV/3, MSDV = a_w · √t. A share of a crew, so at most 100. */
export const seasickPct = (weightedAccelRmsMps2: number, exposureS: number = SEASICK_EXPOSURE_S): number =>
  Math.min(100, (weightedAccelRmsMps2 * Math.sqrt(exposureS)) / 3);

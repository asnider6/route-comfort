/** Unit conversions. Internally everything is SI; these are for the edges (settings, reasons, UI). */

export const M_PER_NM = 1852;
export const MPS_PER_KN = M_PER_NM / 3600;

export const knToMps = (kn: number): number => kn * MPS_PER_KN;
export const mpsToKn = (mps: number): number => mps / MPS_PER_KN;
export const nmToM = (nm: number): number => nm * M_PER_NM;
export const mToNm = (m: number): number => m / M_PER_NM;
export const degToRad = (deg: number): number => (deg * Math.PI) / 180;
export const radToDeg = (rad: number): number => (rad * 180) / Math.PI;

declare module "polar-math" {
  export interface PolarState {
    readonly available: boolean;
    readonly reason?: string;
  }

  export interface PolarResult<T> {
    readonly value: T | null;
    readonly state: PolarState;
  }

  export interface TargetPoint {
    readonly twa: number;
    readonly speed: number;
    readonly vmg: number;
  }

  export interface Targets {
    readonly beat: TargetPoint | null;
    readonly run: TargetPoint | null;
    readonly maxSpeed: { readonly twa: number; readonly speed: number } | null;
  }

  export interface Polar {
    speedAt(query: { tws: number; twa: number; performanceFactor?: number }): PolarResult<number>;
    targetsAt(query: { tws: number; performanceFactor?: number }): PolarResult<Targets>;
  }

  export const Polar: {
    fromTable(table: unknown): Polar;
  };
}

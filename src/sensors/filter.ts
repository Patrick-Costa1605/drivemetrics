import type { Vec3 } from './types';

/**
 * Filtro passa-baixo IIR de 1.ª ordem, independente da frequência de amostragem:
 *   α = dt / (RC + dt), RC = 1 / (2π·fc)
 *   y[n] = y[n-1] + α·(x[n] − y[n-1])
 */
export class LowPassFilter {
  private y: Vec3 | null = null;
  private lastT = 0;

  constructor(private readonly cutoffHz: number) {}

  push(x: Vec3, t: number): Vec3 {
    const dt = (t - this.lastT) / 1000;
    this.lastT = t;
    // Após uma pausa longa (app suspensa) o estado antigo não vale nada.
    if (!this.y || dt > 0.5) return (this.y = [...x]);
    if (dt <= 0) return this.y;
    const rc = 1 / (2 * Math.PI * this.cutoffHz);
    const a = dt / (rc + dt);
    const y = this.y;
    return (this.y = [y[0] + a * (x[0] - y[0]), y[1] + a * (x[1] - y[1]), y[2] + a * (x[2] - y[2])]);
  }

  reset() {
    this.y = null;
  }
}

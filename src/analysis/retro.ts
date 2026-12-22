/**
 * Correção retrospetiva de uma manobra: a velocidade é o integral do
 * acelerómetro, v(τ) = k·I(τ) − b·τ, ancorado num instante de velocidade nula,
 * com a escala k e o viés b ajustados aos fixes de GPS (mínimos quadrados com
 * priores, para que um só fix ruidoso não mande).
 */
export interface Point {
  /** segundos a partir da âncora (negativo antes dela) */
  tau: number;
  /** integral da aceleração desde a âncora, m/s */
  i: number;
}

export interface Measurement extends Point {
  /** velocidade do GPS, m/s */
  v: number;
}

const SIGMA_GPS = 0.25;
const SIGMA_SCALE = 0.04;
const SIGMA_BIAS = 0.2;

export function fitScaleBias(ms: Measurement[]) {
  // Normais de 2×2 para (k − 1, b): v − I = (k − 1)·I − b·τ
  let a11 = 1 / SIGMA_SCALE ** 2;
  let a22 = 1 / SIGMA_BIAS ** 2;
  let a12 = 0;
  let y1 = 0;
  let y2 = 0;
  const w = 1 / SIGMA_GPS ** 2;
  for (const m of ms) {
    const r = m.v - m.i;
    a11 += w * m.i * m.i;
    a12 += -w * m.i * m.tau;
    a22 += w * m.tau * m.tau;
    y1 += w * m.i * r;
    y2 += -w * m.tau * r;
  }
  const det = a11 * a22 - a12 * a12;
  const k = 1 + (a22 * y1 - a12 * y2) / det;
  const b = (a11 * y2 - a12 * y1) / det;
  const rms = ms.length ? Math.sqrt(ms.reduce((s, m) => s + (k * m.i - b * m.tau - m.v) ** 2, 0) / ms.length) : 0;
  return { k, b, rms };
}

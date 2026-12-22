/**
 * A frente do carro, tirada da própria manobra (arranque ou travagem), sem
 * depender do alinhamento pelo GPS. Em reta é a direção da aceleração; em curva
 * a força lateral tem de ser v·guinada, o que também a fixa. O que sobrar dessa
 * conta mede quão pouco se pode confiar no resultado.
 */
export type Horizontal = [lateral: number, longitudinal: number];

export interface Motion {
  /** aceleração horizontal em eixos fixos, g */
  horizontal: Horizontal;
  /** rad/s, positiva à direita; 0 sem giroscópio */
  yawRate: number;
}

export interface Sample extends Motion {
  /** s */
  t: number;
}

const G = 9.80665;
/** janela da média do resíduo, s */
const RESIDUAL_S = 0.5;
/** força lateral por explicar (g) a partir da qual o resultado não é de fiar */
export const MAX_RESIDUAL_G = 0.12;
export const APPROXIMATE_MESSAGE = 'Medição pouco fiável (curva ou GPS sem velocidade): não foi guardada.';

/** Direção unitária da soma (com o sentido trocado se sign < 0). */
export function headingOf(samples: Horizontal[], sign = 1): Horizontal {
  let x = 0;
  let y = 0;
  for (const h of samples) {
    x += h[0];
    y += h[1];
  }
  const n = Math.hypot(x, y) * sign;
  return n ? [x / n, y / n] : [0, 1];
}

export const along = (h: Horizontal, dir: Horizontal) => h[0] * dir[0] + h[1] * dir[1];
const lateral = (h: Horizontal, dir: Horizontal) => h[0] * dir[1] - h[1] * dir[0];

/**
 * Afina a frente por mínimos quadrados: um erro de rumo δ faz aparecer na
 * lateral uma fração δ da aceleração longitudinal.
 * @param speeds velocidade (m/s) em cada amostra, dadas as acelerações longitudinais (g)
 */
export function fitHeading(samples: Sample[], initial: Horizontal, speeds: (long: number[]) => number[]) {
  let dir = initial;
  let error: number[] = [];
  for (let pass = 0; pass < 6; pass++) {
    const long = samples.map((s) => along(s.horizontal, dir));
    const v = speeds(long);
    error = samples.map((s, i) => lateral(s.horizontal, dir) - (s.yawRate * v[i]) / G);
    let num = 0;
    let den = 0;
    for (let i = 0; i < samples.length; i++) {
      num += error[i] * long[i];
      den += long[i] * long[i];
    }
    if (!den) break;
    const d = -num / den;
    dir = [dir[0] * Math.cos(d) - dir[1] * Math.sin(d), dir[0] * Math.sin(d) + dir[1] * Math.cos(d)];
  }
  let residual = 0;
  let sum = 0;
  let from = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += error[i];
    while (samples[i].t - samples[from].t > RESIDUAL_S) sum -= error[from++];
    if (samples[i].t - samples[0].t >= RESIDUAL_S) residual = Math.max(residual, Math.abs(sum / (i - from + 1)));
  }
  return { dir, residual };
}

/** v(t) a partir do repouso no início. */
export const fromRest = (t: number[]) => (long: number[]) => {
  let v = 0;
  return long.map((g, i) => (v += g * G * (t[i] - (i ? t[i - 1] : 0))));
};

/** v(t) até ao repouso no fim. */
export const toRest = (t: number[]) => (long: number[]) => {
  const v = new Array<number>(long.length).fill(0);
  for (let i = long.length - 2; i >= 0; i--) v[i] = v[i + 1] - long[i + 1] * G * (t[i + 1] - t[i]);
  return v;
};

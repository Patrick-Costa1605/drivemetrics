import type { Vec3 } from './types';
import { add, cross, dot, norm, normalize, scale, sub } from './vector';

/**
 * Fusão GPS + acelerómetro + giroscópio. Puro: o tempo vem sempre de fora (ms).
 */

// ---------------------------------------------------------------- velocidade

/** ruído de processo da velocidade com acelerómetro utilizável, m²/s³ */
const Q_ACCEL = 0.08;
/** sem acelerómetro (por alinhar) a velocidade pode variar muito entre fixes, m²/s³ */
const Q_BLIND = 6;
/** passeio aleatório do viés, m²/s⁵ */
const Q_BIAS = 0.0008;
/** variância da medição "parado", (m/s)² */
const R_ZUPT = 0.05 ** 2;
/** ruído da medição do viés em repouso (domina a vibração), (m/s²)² */
const R_BIAS = 0.8 ** 2;
const MAX_BIAS = 1;
/** cobre os 10 s de atraso que device.ts aceita num carimbo do GPS */
const HISTORY_MS = 10_000;
/** passados estes ms sem fix deixa de se integrar: o erro cresceria sem controlo */
const MAX_COAST_MS = 3000;

interface KState {
  v: number;
  b: number;
  pvv: number;
  pvb: number;
  pbb: number;
}

interface Step {
  t: number;
  /** aceleração longitudinal não filtrada, m/s²; null se não for utilizável */
  a: number | null;
  zupt: boolean;
  /** leitura do acelerómetro em repouso, para estimar o viés */
  zBias: number | null;
  /** estado depois deste passo */
  s: KState;
}

const initialK = (): KState => ({ v: 0, b: 0, pvv: 100, pvb: 0, pbb: 0.09 });
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function predict(k: KState, dt: number, a: number | null): KState {
  if (dt <= 0) return k;
  if (a === null || dt > 0.5) {
    return { v: k.v, b: k.b, pvv: k.pvv + Q_BLIND * dt, pvb: 0, pbb: k.pbb + Q_BIAS * dt };
  }
  // F = [[1, −dt], [0, 1]]
  return {
    v: Math.max(0, k.v + (a - k.b) * dt),
    b: k.b,
    pvv: k.pvv - 2 * dt * k.pvb + dt * dt * k.pbb + Q_ACCEL * dt,
    pvb: k.pvb - dt * k.pbb,
    pbb: k.pbb + Q_BIAS * dt,
  };
}

/** Medição da velocidade: H = [1, 0]. */
function updateSpeed(k: KState, z: number, r: number, learnBias: boolean): KState {
  const s = k.pvv + r;
  const kv = k.pvv / s;
  const kb = learnBias ? k.pvb / s : 0;
  const y = z - k.v;
  return {
    v: Math.max(0, k.v + kv * y),
    b: clamp(k.b + kb * y, -MAX_BIAS, MAX_BIAS),
    pvv: k.pvv * (1 - kv),
    pvb: k.pvb * (1 - kv),
    pbb: Math.max(1e-6, k.pbb - kb * k.pvb),
  };
}

/** Medição do viés: H = [0, 1]. */
function updateBias(k: KState, z: number): KState {
  const s = k.pbb + R_BIAS;
  const kv = k.pvb / s;
  const kb = k.pbb / s;
  const y = z - k.b;
  return {
    v: Math.max(0, k.v + kv * y),
    b: clamp(k.b + kb * y, -MAX_BIAS, MAX_BIAS),
    pvv: k.pvv - kv * k.pvb,
    pvb: k.pvb * (1 - kb),
    pbb: k.pbb * (1 - kb),
  };
}

function apply(prev: KState, step: Omit<Step, 's'>, dt: number): KState {
  let k = predict(prev, dt, step.a);
  if (step.zupt) {
    k = updateSpeed(k, 0, R_ZUPT, false);
    if (k.v < 0.15) k = { ...k, v: 0 };
    if (step.zBias !== null) k = updateBias(k, step.zBias);
  }
  return k;
}

/**
 * Kalman [velocidade, viés do acelerómetro]. Os fixes chegam atrasados mas com
 * o instante da medição: o estado recua até esse instante, corrige-se e os
 * passos seguintes são reintegrados.
 */
export class SpeedFilter {
  private k = initialK();
  private history: Step[] = [];
  private t = 0;
  private fixT = -Infinity;
  private rejected = 0;
  private fixes = 0;
  private travelled = 0;

  get speed() {
    return this.k.v;
  }
  get bias() {
    return this.k.b;
  }
  get sigma() {
    return Math.sqrt(Math.max(0, this.k.pvv));
  }
  /** metros, monótono */
  get distance() {
    return this.travelled;
  }

  step(t: number, a: number | null, zupt = false, zBias: number | null = null) {
    if (this.t && t <= this.t) return;
    const dt = this.t ? (t - this.t) / 1000 : 0;
    // Sem GPS há demasiado tempo: a velocidade mantém-se e a incerteza cresce.
    const coasting = t - this.fixT > MAX_COAST_MS;
    const step = { t, a: coasting ? null : a, zupt, zBias };
    this.k = apply(this.k, step, dt);
    this.t = t;
    this.history.push({ ...step, s: this.k });
    while (this.history.length && t - this.history[0].t > HISTORY_MS) this.history.shift();
    if (this.k.v > 0.3) this.travelled += this.k.v * Math.min(dt, 1);
  }

  /** @returns false se a medição foi rejeitada como outlier */
  fix(tz: number, z: number, sigma = 0.25): boolean {
    // Anterior ao histórico: não há estado passado para corrigir, e não é a velocidade de agora.
    if (this.t - tz > HISTORY_MS) return false;
    const r = sigma * sigma;
    if (!this.t || tz > this.t) {
      this.k = predict(this.k, this.t ? (tz - this.t) / 1000 : 0, null);
      if (this.t) this.travelled += this.k.v > 0.3 ? this.k.v * Math.min((tz - this.t) / 1000, 1) : 0;
      this.t = tz;
    }
    this.fixT = Math.max(this.fixT, tz);

    let i = this.history.length - 1;
    while (i >= 0 && this.history[i].t > tz) i--;
    const past = i >= 0 && i < this.history.length - 1;
    let k = this.k;
    let from = tz;
    if (past) {
      const next = this.history[i + 1];
      k = predict(this.history[i].s, (tz - this.history[i].t) / 1000, next.a);
      from = tz;
    }

    const innovation = z - k.v;
    let accepted = true;
    if (this.fixes > 2 && innovation * innovation > 25 * (k.pvv + r)) {
      // Três rejeições seguidas: quem está errado é o filtro.
      if (++this.rejected < 3) accepted = false;
      else k = { ...k, v: z, pvv: r, pvb: 0 };
    }
    if (accepted) {
      this.rejected = 0;
      this.fixes++;
      k = updateSpeed(k, z, r, true);
    }

    if (past) {
      for (let j = i + 1; j < this.history.length; j++) {
        const h = this.history[j];
        k = apply(k, h, (h.t - from) / 1000);
        from = h.t;
        h.s = k;
      }
    }
    this.k = k;
    return accepted;
  }

  /** Descontinuidade na fonte: adota a nova velocidade sem contar o salto como distância. */
  snap(v: number) {
    this.k = { ...initialK(), v: Math.max(0, v), pvv: 1, b: this.k.b };
    this.history = [];
    this.rejected = 0;
  }

  reset() {
    this.k = initialK();
    this.history = [];
    this.t = 0;
    this.fixT = -Infinity;
    this.rejected = this.fixes = 0;
    this.travelled = 0;
  }
}

// ---------------------------------------------------------------- repouso

const REST_MEMORY_MS = 4000;

/**
 * Deteta o veículo parado: acelerómetro calmo durante 1 s E GPS quase a zero.
 * Sem GPS não se decide: a velocidade constante parece-se com repouso.
 */
export class StillDetector {
  private window: { t: number; v: Vec3 }[] = [];
  /** acelerómetro médio do último repouso confirmado */
  private rest: { t: number; v: Vec3 } | null = null;

  private mean() {
    return scale(this.window.reduce((s, x) => add(s, x.v), [0, 0, 0] as Vec3), 1 / this.window.length);
  }

  /**
   * false logo a seguir a um repouso se a leitura se afastou dele: um arranque
   * suave e constante parece "calmo", e o GPS atrasado ainda diz que está parado.
   * Passados REST_MEMORY_MS volta a valer só a calma (o carro pode ter parado numa rampa).
   */
  get likeRest(): boolean {
    const r = this.rest;
    return !r || this.window[this.window.length - 1].t - r.t > REST_MEMORY_MS || norm(sub(this.mean(), r.v)) < 0.45;
  }

  /** Regista que o carro está parado; a referência segue devagar, para não acompanhar um arranque. */
  confirm() {
    const t = this.window[this.window.length - 1].t;
    const mean = this.mean();
    const r = this.rest;
    if (!r || t - r.t > REST_MEMORY_MS) this.rest = { t, v: mean };
    else this.rest = { t, v: add(r.v, scale(sub(mean, r.v), (t - r.t) / (2000 + t - r.t))) };
  }

  push(t: number, accel: Vec3) {
    this.window.push({ t, v: accel });
    while (this.window.length && t - this.window[0].t > 1000) this.window.shift();
  }

  /** true se o vetor não variou no último segundo (tolera o ralenti) */
  get quiet(): boolean {
    const n = this.window.length;
    if (n < 10 || this.window[n - 1].t - this.window[0].t < 500) return false;
    const mean = scale(this.window.reduce((s, x) => add(s, x.v), [0, 0, 0] as Vec3), 1 / n);
    if (this.window.reduce((s, x) => s + norm(sub(x.v, mean)) ** 2, 0) / n > 0.7 ** 2) return false;
    // Um arranque é visível em 150 ms, muito antes de a variância subir.
    const t = this.window[n - 1].t;
    const recent = this.window.filter((x) => t - x.t <= 150);
    const short = scale(recent.reduce((s, x) => add(s, x.v), [0, 0, 0] as Vec3), 1 / recent.length);
    return norm(sub(short, mean)) < 0.45;
  }

  reset() {
    this.window = [];
    this.rest = null;
  }
}

// ---------------------------------------------------------------- atitude

/** A especificação atual diz alpha, beta, gamma = X, Y, Z; implementações antigas usam Z, X, Y. */
export const legacyRates = (w: Vec3): Vec3 => [w[1], w[2], w[0]];

/**
 * Vetor "cima" em coordenadas do dispositivo. O giroscópio propaga-o
 * (du/dt = −ω × u) e a orientação do SO ou a gravidade em repouso corrigem a
 * deriva, sem confundir travagens e acelerações com inclinação.
 */
export class Attitude {
  up: Vec3 | null = null;
  /** true quando a ordem dos eixos do giroscópio é a antiga */
  legacy = false;
  private t = 0;
  private reference: { t: number; up: Vec3 } | null = null;
  private errorSpec = 0;
  private errorLegacy = 0;
  private evidence = 0;

  /** Orientação fundida pelo SO. */
  orientation(t: number, up: Vec3, rate: Vec3 | null) {
    const prev = this.reference;
    if (prev && rate && t > prev.t && t - prev.t < 200) {
      const dt = (t - prev.t) / 1000;
      const measured = scale(sub(up, prev.up), 1 / dt);
      // Só há informação sobre os eixos quando o telemóvel está mesmo a rodar.
      if (norm(measured) > 0.03) {
        this.errorSpec += norm(add(measured, cross(rate, prev.up))) ** 2 * dt;
        this.errorLegacy += norm(add(measured, cross(legacyRates(rate), prev.up))) ** 2 * dt;
        this.evidence += norm(measured) * dt;
        if (this.evidence > 0.15) this.legacy = this.errorLegacy < this.errorSpec * 0.6;
      }
    }
    this.reference = { t, up };
  }

  /**
   * @param still direção da gravidade medida em repouso (ou null)
   * @param coarse direção do acelerómetro, só para limitar a deriva sem outras
   * fontes; null quando |a| ≠ g, porque então não é só gravidade
   */
  step(t: number, rate: Vec3 | null, still: Vec3 | null, coarse: Vec3 | null) {
    const dt = this.t ? Math.min((t - this.t) / 1000, 0.1) : 0;
    this.t = t;
    const os = this.reference && t - this.reference.t < 500 ? this.reference.up : null;
    if (!rate) {
      this.up = os ?? still ?? this.up;
      return;
    }
    if (!this.up) {
      this.up = os ?? still ?? coarse;
      return;
    }
    const w = this.legacy ? legacyRates(rate) : rate;
    let u = sub(this.up, scale(cross(w, this.up), dt));
    const [target, tau] = os ? [os, 0.3] : still ? [still, 1] : [coarse, 60];
    if (target) u = add(u, scale(sub(target, u), dt / (tau + dt)));
    this.up = normalize(u);
  }

  reset() {
    this.up = null;
    this.reference = null;
    this.t = this.errorSpec = this.errorLegacy = this.evidence = 0;
    this.legacy = false;
  }
}

/** Ângulo entre dois vetores unitários, rad. */
export const angleBetween = (a: Vec3, b: Vec3) => Math.acos(clamp(dot(a, b), -1, 1));

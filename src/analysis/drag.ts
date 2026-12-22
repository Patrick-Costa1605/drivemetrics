import { along, APPROXIMATE_MESSAGE, fitHeading, fromRest, headingOf, MAX_RESIDUAL_G, type Motion, type Sample } from './heading';
import { fitScaleBias, type Measurement, type Point } from './retro';

export const DRAG_TARGETS = [30, 50, 80, 100] as const;
export type DragTarget = (typeof DRAG_TARGETS)[number];
export type DragSplits = Partial<Record<DragTarget, number>>;
export type DragPhase = 'idle' | 'armed' | 'running' | 'done';

export interface DragPoint {
  /** segundos desde o arranque */
  t: number;
  kmh: number;
  g: number;
}

export interface DragState {
  phase: DragPhase;
  t0: number;
  elapsed: number;
  splits: DragSplits;
  curve: DragPoint[];
  message: string | null;
  /** força lateral inexplicada: os parciais não são de fiar e não se guardam */
  approximate: boolean;
}

const G = 9.80665;
const ONSET_G = 0.05;
const TRIGGER_G = 0.12;
const TRIGGER_MS = 200;
/** atraso do filtro passa-baixo de 4 Hz do motor: RC ≈ 40 ms */
const FILTER_LAG_MS = 40;
/** acima disto o integral não descreve o que o GPS mediu (frente mal alinhada) */
const MAX_FIT_RMS = 1.2;
/** fixes depois do último parcial que ainda o afinam antes de fechar */
const SETTLE_FIXES = 2;
/** a frente é a direção da aceleração no início: a baixa velocidade uma curva quase não pesa */
const HEADING_S = 1.5;

const initial = (): DragState => ({ phase: 'idle', t0: 0, elapsed: 0, splits: {}, curve: [], message: null, approximate: false });

/**
 * O início é detetado pelo acelerómetro (o GPS a 1 Hz chega tarde). A velocidade
 * é o integral da aceleração desde o arranque, corrigido retrospetivamente a
 * cada fix (ver retro.ts). Se o integral não bater com o GPS, interpola-se entre
 * fixes.
 */
export class DragTimer {
  state: DragState = initial();
  private onset: number | null = null;
  private above: number | null = null;
  private recent: (Motion & { t: number })[] = [];
  private raw: Sample[] = [];
  private trace: (Point & { g: number })[] = [];
  private fixes: { tau: number; v: number }[] = [];
  private maxKmh = 0;
  private settled = 0;
  /** houve velocidades deduzidas de posições: os parciais podem errar mais de 0,5 s */
  private derived = false;

  arm(speed: number, calibrated: boolean): boolean {
    this.reset();
    if (!calibrated) this.state.message = 'Calibra o suporte antes de armar.';
    else if (speed > 1) this.state.message = 'Para o carro antes de armar.';
    else this.state.phase = 'armed';
    return this.state.phase === 'armed';
  }

  reset(message: string | null = null) {
    this.state = { ...initial(), message };
    this.onset = this.above = null;
    this.recent = [];
    this.raw = [];
    this.trace = [];
    this.fixes = [];
    this.maxKmh = 0;
    this.settled = 0;
    this.derived = false;
  }

  /** @param motion aceleração e guinada em eixos fixos; sem elas usa-se só gy */
  sample(t: number, gy: number, speed: number, _distance = 0, motion: Motion = { horizontal: [0, gy], yawRate: 0 }) {
    const { horizontal, yawRate } = motion;
    const s = this.state;
    if (s.phase === 'armed') {
      this.recent.push({ t, horizontal, yawRate });
      // Parado, qualquer força horizontal é o arranque, seja qual for a frente.
      const force = Math.hypot(...horizontal);
      while (this.recent.length && t - this.recent[0].t > 2000) this.recent.shift();
      if (force > ONSET_G) this.onset ??= t;
      else this.onset = null;
      if (force > TRIGGER_G) this.above ??= t;
      else this.above = null;

      if (this.above !== null && t - this.above >= TRIGGER_MS) {
        const onset = this.onset ?? this.above;
        s.phase = 'running';
        s.t0 = onset - FILTER_LAG_MS;
        s.message = null;
        for (const x of this.recent) if (x.t >= onset) this.record(x.t, x);
      } else if (speed > 4) {
        this.reset('Arranque não detetado. Para e volta a armar.');
      }
    } else if (s.phase === 'running') {
      this.record(t, motion);
      s.elapsed = (t - s.t0) / 1000;
      // Um solavanco parado não é um arranque.
      if (s.elapsed > 4 && this.maxKmh < 7) {
        this.reset();
        this.state.phase = 'armed';
      } else if (s.elapsed > 60) this.finish();
    }
  }

  fix(t: number, speed: number, derived = false) {
    const s = this.state;
    if (s.phase !== 'running') return;
    this.derived ||= derived;
    const tau = (t - s.t0) / 1000;
    const lastTau = this.fixes.at(-1)?.tau ?? 0;
    if (tau <= lastTau) return;
    this.fixes.push({ tau, v: speed });
    this.maxKmh = Math.max(this.maxKmh, speed * 3.6);
    this.solve(tau);
    if (s.splits[100] !== undefined) this.settled++;
    // Levantar o pé também fecha a tentativa.
    if (this.settled > SETTLE_FIXES || speed * 3.6 < this.maxKmh - 12) this.finish();
  }

  /** O sinal filtrado vem atrasado: cada amostra representa o instante t − atraso. */
  private record(t: number, { horizontal, yawRate }: Motion) {
    const tau = (t - FILTER_LAG_MS - this.state.t0) / 1000;
    if (tau > (this.raw.at(-1)?.t ?? 0)) this.raw.push({ t: tau, horizontal, yawRate });
  }

  /** Só até ao último parcial: o que vem depois (curvas, travagem) não conta. */
  private integrate(latest: number) {
    const until = Math.min(latest, this.state.splits[100] ?? Infinity);
    const run = this.raw.filter((x) => x.t <= until);
    const start = headingOf(this.raw.filter((x) => x.t <= HEADING_S).map((x) => x.horizontal));
    const { dir, residual } = fitHeading(run, start, fromRest(run.map((x) => x.t)));
    this.state.approximate = this.derived || residual > MAX_RESIDUAL_G;
    this.trace = [{ tau: 0, i: 0, g: 0 }];
    let [tau, i] = [0, 0];
    for (const x of this.raw) {
      const g = along(x.horizontal, dir);
      i += g * G * (x.t - tau);
      tau = x.t;
      this.trace.push({ tau, i, g });
    }
  }

  private integralAt(tau: number) {
    let lo = 0;
    let hi = this.trace.length - 1;
    if (tau >= this.trace[hi].tau) return this.trace[hi].i;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.trace[mid].tau <= tau) lo = mid;
      else hi = mid;
    }
    const [a, b] = [this.trace[lo], this.trace[hi]];
    return a.i + ((b.i - a.i) * (tau - a.tau)) / (b.tau - a.tau || 1);
  }

  /** Recalcula a curva e os parciais confirmados até ao instante do último fix. */
  private solve(latest: number) {
    this.integrate(latest);
    const ms: Measurement[] = this.fixes.map((f) => ({ ...f, i: this.integralAt(f.tau) }));
    const { k, b, rms } = fitScaleBias(ms);
    const speeds =
      rms < MAX_FIT_RMS
        ? this.trace.filter((p) => p.tau <= latest).map((p) => ({ tau: p.tau, v: Math.max(0, k * p.i - b * p.tau), g: p.g }))
        : [{ tau: 0, v: 0, g: 0 }, ...this.fixes.map((f) => ({ ...f, g: 0 }))];

    const splits: DragSplits = {};
    for (const target of DRAG_TARGETS) {
      const goal = target / 3.6;
      const n = speeds.findIndex((p) => p.v >= goal);
      if (n > 0) {
        const [p, q] = [speeds[n - 1], speeds[n]];
        splits[target] = p.tau + ((goal - p.v) / (q.v - p.v)) * (q.tau - p.tau);
      }
    }
    this.state.splits = splits;

    const curve: DragPoint[] = [];
    for (const p of speeds) {
      if (!curve.length || p.tau - curve[curve.length - 1].t >= 0.1) curve.push({ t: p.tau, kmh: p.v * 3.6, g: p.g });
    }
    this.state.curve = curve;
  }

  private finish() {
    const s = this.state;
    const last = DRAG_TARGETS.map((k) => s.splits[k]).filter((v) => v !== undefined).pop();
    if (last === undefined) this.reset('Tentativa abortada antes dos 30 km/h.');
    else {
      s.phase = 'done';
      s.elapsed = last;
      if (s.approximate) s.message = APPROXIMATE_MESSAGE;
      s.curve = s.curve.filter((p) => p.t <= last + 0.1);
    }
  }
}

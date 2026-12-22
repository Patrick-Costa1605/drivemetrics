/** Travagem 100–0 km/h: tempo e distância desde os 100 km/h até parar. */
import { along, APPROXIMATE_MESSAGE, fitHeading, headingOf, MAX_RESIDUAL_G, toRest, type Horizontal, type Motion, type Sample } from './heading';
import { fitScaleBias, type Measurement, type Point } from './retro';

export type BrakePhase = 'idle' | 'armed' | 'braking' | 'done';

export interface BrakeState {
  phase: BrakePhase;
  fromKmh: number;
  /** segundos desde que passou fromKmh em travagem */
  time: number;
  /** metros desde que passou fromKmh em travagem */
  distance: number;
  message: string | null;
  /** força lateral inexplicada: o resultado não é de fiar e não se guarda */
  approximate: boolean;
}

const G = 9.80665;
const FROM_KMH = 100;
const FILTER_LAG_MS = 40;
/** desaceleração que marca o início de uma travagem a sério */
const START_G = -0.3;
/** abaixo disto considera-se que o travão ainda está aplicado */
const HOLD_G = -0.15;
/** o filtro de velocidade deixa de integrar aos 3 s sem fix */
const GPS_LOST_MS = 3000;
/** a frente é o oposto da desaceleração neste início de travagem */
const HEADING_MS = 1000;
/** largar o travão isto, ainda no início, foi um toque: volta-se a armar */
const TAP_RELEASE_MS = 200;
/** armado: chegar aqui e parar sem travagem detetada é de avisar */
const NEAR_KMH = 90;

const initial = (): BrakeState => ({ phase: 'idle', fromKmh: FROM_KMH, time: 0, distance: 0, message: null, approximate: false });

/**
 * O fim da travagem é o instante em que o carro para (a desaceleração cessa a
 * baixa velocidade). A partir dessa âncora de velocidade zero integra-se o
 * acelerómetro para trás, ajustado aos fixes de GPS.
 */
export class BrakeTimer {
  state: BrakeState = initial();
  private trace: (Motion & { t: number; speed: number })[] = [];
  private brakingFrom = 0;
  private dir: Horizontal = [0, 1];
  private fixes: { t: number; v: number; derived: boolean }[] = [];
  private maxKmh = 0;
  private slowSince: number | null = null;
  private stoppedAt: number | null = null;
  private releasedSince: number | null = null;
  private lastFixT: number | null = null;

  arm(_speed: number, calibrated: boolean): boolean {
    this.reset();
    if (!calibrated) this.state.message = 'Calibra o suporte antes de armar.';
    else this.state.phase = 'armed';
    return calibrated;
  }

  reset(message: string | null = null) {
    this.state = { ...initial(), message };
    this.trace = [];
    this.fixes = [];
    this.maxKmh = 0;
    this.stoppedAt = this.releasedSince = this.slowSince = null;
  }

  /** @param motion aceleração e guinada em eixos fixos; sem elas usa-se só gy */
  sample(t: number, gy: number, speed: number, _distance: number, motion: Motion = { horizontal: [0, gy], yawRate: 0 }) {
    const { horizontal, yawRate } = motion;
    const s = this.state;
    if (s.phase !== 'armed' && s.phase !== 'braking') return;
    this.trace.push({ t, horizontal, yawRate, speed });
    if (s.phase === 'armed') {
      while (this.trace.length && t - this.trace[0].t > 4000) this.trace.shift();
      while (this.fixes.length && t - this.fixes[0].t > 4000) this.fixes.shift();
      this.maxKmh = Math.max(this.maxKmh, speed * 3.6);
      // Só conta se a travagem começar acima dos 100 km/h. Sem a frente alinhada a
      // velocidade fundida é a do último fix, que pode estar mais de 1 s atrasada.
      if (gy < START_G && Math.max(speed, this.estimate(t, [0, 1]) ?? 0) * 3.6 >= FROM_KMH) {
        s.phase = 'braking';
        s.message = null;
        this.brakingFrom = t;
        this.dir = headingOf([horizontal], -1);
        this.releasedSince = null;
      } else {
        this.slowSince = speed < 1 ? (this.slowSince ?? t) : null;
        if (this.slowSince !== null && t - this.slowSince > 3000) this.missed();
      }
      return;
    }

    if (this.stoppedAt === null) {
      // A frente só se estima com amostras em que se está mesmo a travar.
      if (t - this.brakingFrom <= HEADING_MS && along(horizontal, this.dir) <= HOLD_G) {
        const braking = this.trace.filter((x) => x.t >= this.brakingFrom && along(x.horizontal, this.dir) <= HOLD_G);
        this.dir = headingOf(braking.map((x) => x.horizontal), -1);
      }
      if (along(horizontal, this.dir) > HOLD_G) {
        this.releasedSince ??= t;
        const early = this.releasedSince - this.brakingFrom <= HEADING_MS;
        const now = Math.min(speed, this.estimate(t, this.dir) ?? speed);
        if (early && now >= 4) {
          if (t - this.releasedSince >= TAP_RELEASE_MS) {
            s.phase = 'armed';
            s.time = 0;
          }
        } else if (now < 4) this.stoppedAt = this.stopInstant(this.releasedSince);
        else if (t - this.releasedSince > 1000) {
          // Sem fixes a velocidade fundida congela e a paragem não se confirma.
          this.reset(
            this.lastFixT !== null && t - this.lastFixT > GPS_LOST_MS
              ? 'Sem GPS durante a travagem: não foi possível confirmar a paragem.'
              : 'Travagem interrompida. Trava a fundo até parar.',
          );
          this.state.phase = 'armed';
          return;
        }
      } else this.releasedSince = null;
      const from = this.trace.findIndex((x) => x.speed * 3.6 <= FROM_KMH);
      if (from >= 0) s.time = (t - this.trace[from].t) / 1000;
      if (t - this.trace[0].t > 40_000) this.reset('Travagem demasiado longa.');
    } else if (t - this.stoppedAt > 3000) {
      this.solve();
    }
  }

  fix(t: number, speed: number, derived = false) {
    const phase = this.state.phase;
    if (phase !== 'armed' && phase !== 'braking') return;
    this.lastFixT = t;
    this.fixes.push({ t, v: speed, derived });
    if (phase === 'armed') {
      this.maxKmh = Math.max(this.maxKmh, speed * 3.6);
      if (speed < 1) this.missed();
    }
    // Um fix posterior à paragem completa os dados.
    if (this.stoppedAt !== null && t > this.stoppedAt && speed < 1) this.solve();
  }

  /** Armado e o carro parou depois de ter andado depressa: diz-se, em vez de esperar calado. */
  private missed() {
    if (this.maxKmh < NEAR_KMH) return;
    this.maxKmh = 0;
    this.state.message = 'Travagem não detetada. Acelera acima de 100 km/h e trava a fundo.';
  }

  /** Velocidade agora: último fix mais o que o acelerómetro mediu desde então. */
  private estimate(t: number, dir: Horizontal): number | null {
    const fix = this.fixes.at(-1);
    if (!fix || t - fix.t > GPS_LOST_MS) return null;
    let v = fix.v;
    let last = fix.t;
    for (const x of this.trace) {
      const at = x.t - FILTER_LAG_MS;
      if (at <= fix.t) continue;
      v += along(x.horizontal, dir) * G * ((at - last) / 1000);
      last = at;
    }
    return v;
  }

  /**
   * O sinal filtrado decai depois da paragem: o instante certo é quando a
   * desaceleração cai para metade da que havia, não quando quase se anula.
   */
  private stopInstant(released: number) {
    const before = this.trace.filter((x) => x.t < released && x.t >= released - 600);
    if (!before.length) return released;
    const half = before.reduce((s, x) => s + along(x.horizontal, this.dir), 0) / before.length / 2;
    for (let i = before.length - 1; i >= 0; i--) {
      if (along(before[i].horizontal, this.dir) < half) return before[i + 1]?.t ?? released;
    }
    return released;
  }

  private solve() {
    const stop = this.stoppedAt! - FILTER_LAG_MS;
    const run: Sample[] = this.trace
      .filter((x) => x.t >= this.brakingFrom && x.t - FILTER_LAG_MS <= stop)
      .map((x) => ({ ...x, t: x.t / 1000 }));
    const { dir, residual } = fitHeading(run, this.dir, toRest(run.map((x) => x.t)));
    this.dir = dir;
    // Integral com τ = 0 na paragem, percorrido para trás.
    const points: Point[] = [];
    let i = 0;
    let next = stop;
    for (let n = this.trace.length - 1; n >= 0; n--) {
      const t = this.trace[n].t - FILTER_LAG_MS;
      if (t > stop) continue;
      i -= along(this.trace[n].horizontal, this.dir) * G * ((next - t) / 1000);
      next = t;
      points.push({ tau: (t - stop) / 1000, i });
    }
    points.reverse();

    const ms: Measurement[] = [];
    let derived = false;
    for (const f of this.fixes) {
      const braking = f.t >= this.brakingFrom && f.t <= stop;
      // Uma velocidade deduzida só serve (e só estraga) dentro da própria travagem.
      if (f.derived && !braking) continue;
      derived ||= f.derived;
      const tau = (f.t - stop) / 1000;
      if (tau > -0.05 || !points.length || tau < points[0].tau || f.v < 0.5) continue;
      const after = points.findIndex((p) => p.tau >= tau);
      ms.push({ tau, v: f.v, i: points[Math.max(0, after)].i });
    }
    const { k, b } = fitScaleBias(ms);
    const v = points.map((p) => Math.max(0, k * p.i - b * p.tau));

    const goal = FROM_KMH / 3.6;
    let n = v.length - 1;
    while (n >= 0 && v[n] < goal) n--;
    if (n < 0 || n >= v.length - 1) {
      this.reset('Não foi possível medir: a travagem começou abaixo dos 100 km/h.');
      return;
    }
    const frac = (v[n] - goal) / (v[n] - v[n + 1] || 1);
    const t100 = points[n].tau + frac * (points[n + 1].tau - points[n].tau);
    let distance = 0;
    let [pt, pv] = [t100, goal];
    for (let j = n + 1; j < points.length; j++) {
      distance += ((pv + v[j]) / 2) * (points[j].tau - pt);
      [pt, pv] = [points[j].tau, v[j]];
    }
    distance += (pv / 2) * -pt;

    const approximate = derived || residual > MAX_RESIDUAL_G;
    const message = approximate ? APPROXIMATE_MESSAGE : null;
    Object.assign(this.state, { phase: 'done', time: -t100, distance, message, approximate });
  }
}

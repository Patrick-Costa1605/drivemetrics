/** Delta em tempo real contra uma passagem anterior no mesmo trajeto. */
import { angleDiff, bearingDeg, distanceM } from '../sensors/geo';
import type { StoredSample } from '../storage/db';

export interface StageTrack {
  points: { lat: number; lon: number; /** s desde a partida */ t: number; /** m desde a partida */ s: number }[];
  total: number;
  length: number;
  /** sem eixos calibrados no arranque, o relógio começa quando chega o GPS (~1 s tarde) */
  lateStart?: boolean;
}

export type StagePhase = 'idle' | 'armed' | 'running' | 'done';

export interface StageState {
  phase: StagePhase;
  elapsed: number;
  /** segundos; negativo = mais rápido do que a referência */
  delta: number | null;
  /** 0–1 ao longo da referência */
  progress: number;
  /** tempo final, s */
  total: number | null;
  message: string | null;
}

const initial = (): StageState => ({ phase: 'idle', elapsed: 0, delta: null, progress: 0, total: null, message: null });

const MIN_LENGTH_M = 200;
const POINT_SPACING_M = 5;
const GATE_M = 30;
const MOVING = 1;
/** o arranque conta desde a última leitura parada, se tiver sido há menos do que isto */
const ONSET_MS = 3000;
/** g; com força horizontal acima disto o carro já arrancou, mesmo que a velocidade ainda diga 0 */
const AT_REST_G = 0.05;
const LOOK_AHEAD_M = 150;
const OFF_TRACK_M = 60;
const FINISH_M = 10;
/** posição parada mais do que isto = sem GPS (a extrapolação do motor acaba aos 3 s) */
const GAP_MS = 2000;
/** limite de avanço plausível durante uma falha, m/s */
const GAP_SPEED = 60;

type Track = StageTrack['points'];

/** Projeção local em metros em torno de um ponto. */
const local = (lat0: number, lat: number, lon: number): [number, number] => [
  lon * 111_320 * Math.cos((lat0 * Math.PI) / 180),
  lat * 111_320,
];

/** Ponto do segmento mais próximo de p: fração ao longo dele e distância. */
function project(a: Track[number], b: Track[number], lat: number, lon: number) {
  const [ax, ay] = local(lat, a.lat, a.lon);
  const [bx, by] = local(lat, b.lat, b.lon);
  const [px, py] = local(lat, lat, lon);
  const [dx, dy] = [bx - ax, by - ay];
  const k = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return { k, d: Math.hypot(px - ax - k * dx, py - ay - k * dy) };
}

export class StageTimer {
  state: StageState = initial();
  reference: StageTrack | null = null;

  private index = 0;
  private s = 0;
  private t0 = 0;
  /** candidato a partida, à espera de confirmar o sentido */
  private candidate: { t: number; lat: number; lon: number } | null = null;
  private stoppedAtLine = false;
  private lastStill: number | null = null;
  private offSince: number | null = null;
  /** última posição diferente da anterior */
  private moved: { t: number; lat: number; lon: number } | null = null;
  /** metros extra a procurar para reencontrar o trajeto depois de uma falha de GPS */
  private reach = 0;

  static buildTrack(samples: StoredSample[]): StageTrack | null {
    const valid = samples.filter((x) => x.lat !== null && x.lon !== null);
    const first = valid.findIndex((x) => x.speed > MOVING);
    if (first < 0) return null;
    const points: Track = [];
    // O tempo conta desde que o carro se mexeu, como na partida de uma passagem.
    let still = first - 1;
    // Sem a frente alinhada a velocidade só sobe quando chega o GPS; o acelerómetro não espera.
    while (still >= 0 && (valid[still].speed > 0 || (valid[still].cal && Math.hypot(valid[still].gx, valid[still].gy) > AT_REST_G))) still--;
    const t0 = still >= 0 && valid[first].t - valid[still].t <= ONSET_MS ? valid[still].t : valid[first].t;
    let s = 0;
    for (let i = first; i < valid.length; i++) {
      const x = valid[i];
      const last = points[points.length - 1];
      const d = last ? distanceM(last.lat, last.lon, x.lat!, x.lon!) : 0;
      // Parado, a posição só deriva.
      if (last && (d < POINT_SPACING_M || x.speed <= MOVING)) continue;
      s += d;
      points.push({ lat: x.lat!, lon: x.lon!, t: (x.t - t0) / 1000, s });
    }
    if (s < MIN_LENGTH_M) return null;
    return { points, length: s, total: points[points.length - 1].t, lateStart: still >= 0 && !valid[first].cal };
  }

  setReference(track: StageTrack | null) {
    this.reference = track;
    this.reset();
  }

  /** metros em linha reta até à partida da referência; null sem referência ou posição */
  distanceToStart(lat: number | null, lon: number | null): number | null {
    const start = this.reference?.points[0];
    return start && lat !== null && lon !== null ? distanceM(lat, lon, start.lat, start.lon) : null;
  }

  arm(): boolean {
    this.reset();
    if (!this.reference) this.state.message = 'Escolhe primeiro uma passagem de referência.';
    else this.state.phase = 'armed';
    return this.state.phase === 'armed';
  }

  reset(message: string | null = null) {
    this.state = { ...initial(), message };
    this.index = this.s = this.t0 = 0;
    this.candidate = null;
    this.stoppedAtLine = false;
    this.lastStill = null;
    this.offSince = null;
    this.moved = null;
    this.reach = 0;
  }

  /** @param force força horizontal, g */
  sample(t: number, lat: number | null, lon: number | null, speed: number, force = 0) {
    const { phase } = this.state;
    if (lat === null || lon === null || !this.reference) return;
    if (phase === 'armed') this.gate(t, lat, lon, speed, force);
    else if (phase === 'running') this.follow(t, lat, lon);
  }

  /** Parte-se junto ao início e no sentido certo: parado na linha ou lançado. */
  private gate(t: number, lat: number, lon: number, speed: number, force: number) {
    const points = this.reference!.points;
    const start = points[0];
    const near = distanceM(lat, lon, start.lat, start.lon) <= GATE_M;
    if (near && speed <= MOVING) {
      this.stoppedAtLine = true;
      if (speed === 0 && force <= AT_REST_G) this.lastStill = t;
      this.candidate = null;
      return;
    }
    if (!this.candidate) {
      if (near && speed > MOVING) {
        const still = this.lastStill !== null && t - this.lastStill <= ONSET_MS ? this.lastStill : t;
        this.candidate = { t: still, lat, lon };
      }
      return;
    }
    const travelled = distanceM(this.candidate.lat, this.candidate.lon, lat, lon);
    if (travelled < 12) return;
    const ahead = points.find((p) => p.s >= 25) ?? points[points.length - 1];
    const wanted = bearingDeg(start.lat, start.lon, ahead.lat, ahead.lon);
    const actual = bearingDeg(this.candidate.lat, this.candidate.lon, lat, lon);
    if (Math.abs(angleDiff(wanted, actual)) > 60) {
      this.candidate = null;
      this.stoppedAtLine = false;
      return;
    }
    this.t0 = this.candidate.t;
    // Lançado: o candidato surge antes da linha; desconta o tempo até lá.
    if (!this.stoppedAtLine && project(start, ahead, this.candidate.lat, this.candidate.lon).k === 0) {
      const before = distanceM(this.candidate.lat, this.candidate.lon, start.lat, start.lon);
      this.t0 += (t - this.candidate.t) * Math.min(1, before / travelled);
    }
    this.state.phase = 'running';
    this.state.message = null;
    this.follow(t, lat, lon);
  }

  private follow(t: number, lat: number, lon: number) {
    const { points, length, total } = this.reference!;
    const s = this.state;
    s.elapsed = (t - this.t0) / 1000;

    const last = this.moved;
    if (!last || last.lat !== lat || last.lon !== lon) {
      if (last && t - last.t > GAP_MS) this.reach = ((t - last.t) / 1000) * GAP_SPEED;
      this.moved = { t, lat, lon };
    }

    // Só avança: procura do segmento atual até LOOK_AHEAD_M à frente.
    const search = (ahead: number) => {
      let found = { d: Infinity, i: this.index, k: 0 };
      for (let i = this.index; i < points.length - 1 && points[i].s <= this.s + ahead; i++) {
        const p = project(points[i], points[i + 1], lat, lon);
        if (p.d < found.d) found = { d: p.d, i, k: p.k };
      }
      return found;
    };
    let best = search(LOOK_AHEAD_M);
    // Depois de uma falha o carro pode reaparecer muito à frente.
    if (best.d > OFF_TRACK_M && this.reach) best = search(LOOK_AHEAD_M + this.reach);

    if (best.d > OFF_TRACK_M) {
      this.offSince ??= t;
      if (t - this.offSince > 5000) this.reset('Saíste do trajeto de referência.');
      return;
    }
    this.offSince = null;
    this.reach = 0;

    const a = points[best.i];
    const b = points[best.i + 1];
    const along = a.s + best.k * (b.s - a.s);
    if (along > this.s) {
      this.s = along;
      this.index = best.i;
    }
    const [p, q] = [points[this.index], points[this.index + 1]];
    const refT = p.t + (q.t - p.t) * Math.min(1, Math.max(0, (this.s - p.s) / (q.s - p.s || 1)));
    s.progress = Math.min(1, this.s / length);
    s.delta = s.elapsed - refT;

    if (this.s >= length - FINISH_M) {
      s.phase = 'done';
      // A meta dispara até FINISH_M antes do fim: o delta compara o mesmo ponto
      // e o tempo final é o da referência inteira mais esse delta.
      s.total = total + s.delta;
      s.progress = 1;
    } else if (s.elapsed > total * 3 + 60) this.reset('Passagem abandonada.');
  }
}

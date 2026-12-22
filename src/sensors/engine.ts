import {
  ALIGNED_CONFIDENCE,
  averageStillGravity,
  basisOf,
  createCalibration,
  isCalibration,
  toVehicle,
  YawAligner,
  type Basis,
  type Calibration,
  type StillResult,
} from './calibration';
import { LowPassFilter } from './filter';
import { Attitude, legacyRates, SpeedFilter, StillDetector } from './fusion';
import { angleDiff, bearingDeg, distanceM } from './geo';
import type { LiveState, RawMotion, RawOrientation, RawPosition, SensorListener, Vec3 } from './types';
import { add, dot, G, norm, normalize, scale, sub } from './vector';

const CUTOFF_HZ = 4;
const STILL_WINDOW_MS = 1500;
/** atraso com que o viés é aprendido, para o início de um arranque não o contaminar */
const BIAS_DELAY_MS = 500;
const MAX_DEAD_RECKON_MS = 3000;
/** acima desta incerteza não se deriva a velocidade de duas posições */
const MAX_DERIVE_ACCURACY_M = 30;
/** constante de tempo da gravidade em repouso, s */
const STILL_GRAVITY_TAU = 2;

/**
 * @param t instante a que a velocidade diz respeito
 * @param source `held` = não houve medição nova, é a anterior repetida
 */
type FixListener = (t: number, speed: number, p: RawPosition, source: SpeedSource) => void;
export type SpeedSource = 'gps' | 'derived' | 'held';

const initialState = (): LiveState => ({
  t: 0,
  lat: null,
  lon: null,
  speed: 0,
  gx: 0,
  gy: 0,
  horizontal: [0, 0],
  yawRate: 0,
  pitch: 0,
  roll: 0,
  calibrated: false,
  distance: 0,
  alt: null,
  alignment: 0,
  speedSigma: 0,
  stationary: false,
  headingAligned: false,
  gpsAccuracy: null,
  gpsFresh: false,
  motionFresh: false,
  error: null,
});

/**
 * Transforma leituras cruas em telemetria no referencial do veículo.
 * Não usa o relógio nem APIs do browser: o tempo vem sempre dos eventos.
 */
export class SensorEngine implements SensorListener {
  state: LiveState = initialState();

  private calibration: Calibration | null = null;
  private basis: Basis | null = null;
  private readonly accelFilter = new LowPassFilter(CUTOFF_HZ);
  private readonly yawFilter = new LowPassFilter(CUTOFF_HZ);
  private readonly gravityFilter = new LowPassFilter(1);
  private readonly coarseFilter = new LowPassFilter(1);
  private readonly aligner = new YawAligner();
  private readonly filter = new SpeedFilter();
  private readonly still = new StillDetector();
  private readonly attitude = new Attitude();
  private stillBuffer: { t: number; v: Vec3 }[] = [];
  private orientationUp: Vec3 | null = null;
  private lastOrientationT = 0;
  private lastRate: Vec3 | null = null;
  private lastMotionT = 0;
  private lastFix: RawPosition | null = null;
  private lastFixSpeed = 0;
  private lastHeading: number | null = null;
  /** média lenta da gravidade, atualizada só em repouso */
  private stillGravity: Vec3 | null = null;
  /** desvio entre o acelerómetro e a orientação no momento da calibração */
  private gravityOffset: Vec3 | null = null;
  /** acelerações recentes no dispositivo, por instante, para alinhar com os fixes atrasados */
  private trace: { t: number; a: Vec3; odo: number }[] = [];
  private stillSince: number | null = null;
  private sampleListeners = new Set<(s: LiveState) => void>();
  private errorListeners = new Set<() => void>();
  private fixListeners = new Set<FixListener>();

  /**
   * @param flipSign o iOS reporta a aceleração com o sinal contrário ao da
   * especificação W3C; é confirmado pela orientação quando esta existe.
   */
  constructor(private flipSign = false) {}

  onSample(fn: (s: LiveState) => void) {
    this.sampleListeners.add(fn);
    return () => void this.sampleListeners.delete(fn);
  }

  onFix(fn: FixListener) {
    this.fixListeners.add(fn);
    return () => void this.fixListeners.delete(fn);
  }

  getCalibration() {
    return this.calibration;
  }

  setCalibration(c: Calibration | null) {
    if (c && !isCalibration(c)) c = null;
    this.calibration = c;
    this.basis = c && basisOf(c);
    this.aligner.reset();
    if (c?.aligned) this.aligner.seed(c.yaw);
    this.accelFilter.reset();
    this.yawFilter.reset();
    this.trace = [];
    this.gravityOffset = null;
    this.stillGravity = c ? [...c.gravity] : null;
    Object.assign(this.state, {
      calibrated: !!c,
      headingAligned: c?.aligned ?? false,
      alignment: c?.aligned ? Math.max(ALIGNED_CONFIDENCE, this.aligner.confidence) : 0,
      gx: 0,
      gy: 0,
      horizontal: [0, 0],
      yawRate: 0,
      pitch: 0,
      roll: 0,
    });
  }

  /** "Calibrar Suporte": usa o último 1,5 s de leituras com o carro parado. */
  calibrate(): StillResult {
    if (this.state.gpsFresh && this.state.speed > 1.5) {
      return { ok: false, reason: 'O carro está em movimento. Calibra parado.' };
    }
    const result = averageStillGravity(this.stillBuffer.map((s) => s.v));
    if (result.ok) {
      this.setCalibration(createCalibration(result.gravity));
      // A média parada é o melhor ponto de partida para a atitude.
      this.attitude.up = normalize(result.gravity);
      if (this.orientationUp) this.gravityOffset = sub(result.gravity, scale(this.orientationUp, norm(result.gravity)));
    }
    return result;
  }

  orientation(o: RawOrientation) {
    const b = (o.beta * Math.PI) / 180;
    const g = (o.gamma * Math.PI) / 180;
    // Vetor "para cima" em coordenadas do dispositivo, segundo os ângulos W3C.
    this.orientationUp = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
    this.lastOrientationT = o.t;
    this.attitude.orientation(o.t, this.orientationUp, this.lastRate);
  }

  motion(m: RawMotion) {
    let sign = this.flipSign ? -1 : 1;
    const hasOrientation = this.orientationUp !== null && m.t - this.lastOrientationT < 1000;
    if (hasOrientation) {
      const agreement = dot(normalize(m.accelerationIncludingGravity), this.orientationUp!);
      if (Math.abs(agreement) > 0.7) {
        sign = Math.sign(agreement);
        this.flipSign = sign < 0;
      }
    }
    const aig = scale(m.accelerationIncludingGravity, sign);
    const linear = m.acceleration && scale(m.acceleration, sign);

    this.stillBuffer.push({ t: m.t, v: aig });
    while (this.stillBuffer.length && m.t - this.stillBuffer[0].t > STILL_WINDOW_MS) this.stillBuffer.shift();

    const dt = this.lastMotionT ? Math.min((m.t - this.lastMotionT) / 1000, 0.1) : 0;
    this.lastMotionT = m.t;
    this.lastRate = m.angularVelocity ?? null;

    const s = this.state;
    s.t = m.t;
    s.motionFresh = true;
    s.gpsFresh = !!this.lastFix && m.t - this.lastFix.t < 5000;

    this.still.push(m.t, linear ?? aig);
    // Parado: GPS quase a zero, acelerómetro calmo e sem rotação.
    const stationary =
      s.gpsFresh &&
      this.lastFixSpeed < 0.6 &&
      this.filter.speed < 2 &&
      this.still.quiet &&
      this.still.likeRest &&
      (!this.lastRate || norm(this.lastRate) < 0.15);
    this.stillSince = stationary ? (this.stillSince ?? m.t) : null;
    s.stationary = stationary;
    if (stationary) this.still.confirm();

    if (stationary && !linear) {
      const k = dt / (STILL_GRAVITY_TAU + dt);
      this.stillGravity = this.stillGravity ? add(this.stillGravity, scale(sub(aig, this.stillGravity), k)) : aig;
    }
    // Gravidade instantânea: exata se o SO separar a aceleração linear.
    const osGravity = linear && this.gravityFilter.push(sub(aig, linear), m.t);
    const smooth = this.coarseFilter.push(aig, m.t);
    const coarse = Math.abs(norm(smooth) - (this.calibration ? norm(this.calibration.gravity) : G)) < 0.15 ? normalize(smooth) : null;
    this.attitude.step(m.t, this.lastRate, stationary && this.stillGravity ? normalize(this.stillGravity) : null, coarse);

    let forwardRaw: number | null = null;
    let zBias: number | null = null;

    if (this.basis && this.calibration) {
      const gravity = this.calibration.gravity;
      const hasTilt = hasOrientation || !!this.lastRate;
      let a: Vec3;
      let up: Vec3 | null;
      if (linear && osGravity) {
        a = linear;
        up = hasOrientation ? this.orientationUp! : normalize(osGravity);
      } else if (hasTilt && this.attitude.up) {
        up = this.attitude.up;
        a = sub(aig, scale(up, norm(gravity)));
        if (this.gravityOffset) a = sub(a, this.gravityOffset);
      } else {
        // Sem giroscópio nem orientação não se distingue uma rampa de uma aceleração.
        up = null;
        a = sub(aig, gravity);
      }

      const rawForward = toVehicle(this.basis, a)[1];
      this.trace.push({ t: m.t, a, odo: this.filter.distance });
      while (this.trace.length && m.t - this.trace[0].t > 4000) this.trace.shift();

      const filtered = this.accelFilter.push(a, m.t);
      const [right, forward] = toVehicle(this.basis, filtered);
      const [r0, f0] = toVehicle(basisOf({ ...this.calibration, yaw: 0 }), filtered);
      s.horizontal = [r0 / G, f0 / G];
      const rate = this.lastRate && (this.attitude.legacy ? legacyRates(this.lastRate) : this.lastRate);
      const yaw = rate ? -dot(rate, normalize(gravity)) : 0;
      s.yawRate = this.yawFilter.push([yaw, 0, 0], m.t)[0];
      const bias = s.headingAligned ? this.filter.bias : 0;
      s.gx = right / G;
      s.gy = (forward - bias) / G;

      if (s.headingAligned) {
        forwardRaw = rawForward;
        if (this.stillSince !== null && m.t - this.stillSince > BIAS_DELAY_MS) {
          const past = this.trace.find((x) => x.t >= m.t - BIAS_DELAY_MS);
          if (past) zBias = toVehicle(this.basis, past.a)[1];
        }
      }

      if (up) {
        const [r, f, u] = toVehicle(this.basis, up);
        s.pitch = (Math.atan2(f, u) * 180) / Math.PI;
        s.roll = (-Math.atan2(r, u) * 180) / Math.PI;
      }
    }

    this.filter.step(m.t, forwardRaw, stationary, zBias);
    this.publishSpeed();
    this.deadReckon(m.t);

    this.sampleListeners.forEach((fn) => fn(s));
  }

  private publishSpeed() {
    const s = this.state;
    s.speed = this.filter.speed < 0.25 ? 0 : this.filter.speed;
    s.speedSigma = this.filter.sigma;
    s.distance = this.filter.distance;
  }

  /** Posição entre fixes: avança sobre o rumo a distância percorrida desde a medição. */
  private deadReckon(t: number) {
    const p = this.lastFix;
    if (!p || this.lastHeading === null || t - p.t > MAX_DEAD_RECKON_MS || this.state.speed < 1) return;
    let odo = this.filter.distance;
    for (let i = this.trace.length - 1; i >= 0 && this.trace[i].t >= p.t; i--) odo = this.trace[i].odo;
    const d = this.trace.length
      ? this.filter.distance - odo
      : (this.state.speed * Math.max(0, t - p.t)) / 1000;
    const h = (this.lastHeading * Math.PI) / 180;
    this.state.lat = p.lat + (d * Math.cos(h)) / 111_320;
    this.state.lon = p.lon + (d * Math.sin(h)) / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  }

  position(p: RawPosition) {
    const prev = this.lastFix;
    if (prev && p.t <= prev.t) return;
    const dt = prev ? (p.t - prev.t) / 1000 : 0;

    let speed = p.speed;
    // Sem velocidade do GPS e com um fix grosseiro, o deslocamento não mede movimento.
    let blind = false;
    // Derivada de duas posições é a média do intervalo: diz respeito ao meio dele.
    let speedT = p.t;
    let source: SpeedSource = 'gps';
    if (speed === null || !Number.isFinite(speed) || speed < 0) {
      // Deslocamentos menores do que a incerteza são ruído, não movimento.
      const d = prev ? distanceM(prev.lat, prev.lon, p.lat, p.lon) : 0;
      blind = !!prev && Math.max(prev.accuracy, p.accuracy) > MAX_DERIVE_ACCURACY_M;
      speed = blind ? this.lastFixSpeed : prev && d > Math.max(2, p.accuracy * 0.5) ? d / dt : 0;
      source = blind || !prev ? 'held' : 'derived';
      if (source === 'derived') speedT = (prev!.t + p.t) / 2;
    }

    // Salto impossível (restart do simulador, GPS a reencontrar-se): recomeçar, sem o seguir.
    const jumped =
      !!prev && distanceM(prev.lat, prev.lon, p.lat, p.lon) > Math.max(speed, this.lastFixSpeed) * dt + 60 + 2 * p.accuracy;
    if (jumped) {
      if (p.speed === null) speed = 0;
      this.filter.snap(speed);
      this.trace = [];
      this.lastHeading = null;
    }

    let heading = p.heading !== null && Number.isFinite(p.heading) ? p.heading : null;
    if (heading === null && prev && !jumped && distanceM(prev.lat, prev.lon, p.lat, p.lon) > 3) {
      heading = bearingDeg(prev.lat, prev.lon, p.lat, p.lon);
    }

    if (prev && !jumped && !blind && dt < 3 && this.calibration && p.accuracy <= 25) this.align(prev.t, p.t, speed, heading, dt);

    const sigma = p.speed === null ? 1 : p.accuracy > 25 ? 1 : 0.25;
    if (!blind) this.filter.fix(speedT, speed, sigma);

    this.lastFix = p;
    this.lastFixSpeed = speed;
    this.lastHeading = heading;

    const s = this.state;
    const alt = p.altitude ?? null;
    Object.assign(s, {
      lat: p.lat,
      lon: p.lon,
      // A altitude do GPS é ruidosa: média exponencial.
      alt: alt === null ? s.alt : s.alt === null ? alt : s.alt + 0.3 * (alt - s.alt),
      gpsAccuracy: p.accuracy,
      gpsFresh: true,
      t: Math.max(s.t, p.t),
      error: null,
    });
    this.publishSpeed();
    this.deadReckon(s.t);
    this.fixListeners.forEach((fn) => fn(speedT, speed, p, source));
  }

  /** Usa a aceleração média entre os instantes das duas MEDIÇÕES, não entre as chegadas. */
  private align(from: number, to: number, speed: number, heading: number | null, dt: number) {
    const meanSpeed = (speed + this.lastFixSpeed) / 2;
    const known = heading !== null && this.lastHeading !== null;
    // Sem rumo só se aceita a baixa velocidade, onde a força lateral é desprezável.
    if (!known && meanSpeed >= 3) return;
    let sum: Vec3 = [0, 0, 0];
    let n = 0;
    for (const x of this.trace) {
      if (x.t > from && x.t <= to) {
        sum = add(sum, x.a);
        n++;
      }
    }
    if (n < 5) return;
    const turnRate = known ? (angleDiff(this.lastHeading!, heading!) * Math.PI) / 180 / dt : 0;
    const [r0, f0] = toVehicle(basisOf({ ...this.calibration!, yaw: 0 }), scale(sum, 1 / n));
    const yaw = this.aligner.push([r0, f0], [meanSpeed * turnRate, (speed - this.lastFixSpeed) / dt]);
    const s = this.state;
    if (yaw !== null) {
      this.calibration = { ...this.calibration!, yaw, aligned: true, confidence: this.aligner.confidence };
      this.basis = basisOf(this.calibration);
      s.headingAligned = true;
    }
    s.alignment = s.headingAligned ? Math.max(ALIGNED_CONFIDENCE, this.aligner.confidence) : this.aligner.confidence;
  }

  onError(fn: () => void) {
    this.errorListeners.add(fn);
    return () => void this.errorListeners.delete(fn);
  }

  error(message: string) {
    this.state.error = message;
    // Sem sensores de movimento não há amostras que levem o erro ao ecrã.
    this.errorListeners.forEach((fn) => fn());
  }

  /** Limpa o estado ao trocar de fonte (real ↔ simulador). */
  reset() {
    this.state = initialState();
    this.stillBuffer = [];
    this.orientationUp = null;
    this.lastRate = null;
    this.lastOrientationT = this.lastMotionT = 0;
    this.lastFix = null;
    this.lastFixSpeed = 0;
    this.lastHeading = null;
    this.stillSince = null;
    this.gravityFilter.reset();
    this.coarseFilter.reset();
    this.filter.reset();
    this.still.reset();
    this.attitude.reset();
    this.setCalibration(null);
  }
}

import { angleDiff, bearingDeg, distanceM } from './geo';
import { SIM_ELEVATION, SIM_ROUTE } from './simRoute';
import type { SensorListener, SensorSource, Vec3 } from './types';
import { add, cross, G, scale } from './vector';

/**
 * Modelo físico de um automóvel num percurso real, que emite eventos crus iguais
 * aos de um telemóvel num suporte inclinado e rodado para o condutor. Assim todo
 * o pipeline (filtro, calibração, alinhamento, fusão) é exercitado no PC.
 *
 * Longitudinal: m·a = F_motor − F_travões − ½ρ·CdA·v² − Crr·m·g·cosθ − m·g·sinθ
 */

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const AIR = 1.2;
const DRIVELINE = 0.92;

/** Montagem simulada: ecrã recuado 25° e rodado 18° para o condutor. */
export const SIM_MOUNT = { pitchDeg: 25, yawDeg: 18 };

/** Eixos do veículo (direita, frente, cima) expressos no referencial do dispositivo. */
function mountAxes() {
  const p = rad(SIM_MOUNT.pitchDeg);
  const y = rad(SIM_MOUNT.yawDeg);
  const up: Vec3 = [0, Math.cos(p), Math.sin(p)];
  const f0: Vec3 = [0, Math.sin(p), -Math.cos(p)];
  const r0 = cross(f0, up);
  // A frente real está rodada em relação às costas do telemóvel.
  const forward = add(scale(f0, Math.cos(y)), scale(r0, Math.sin(y)));
  return { forward, up, right: cross(forward, up) };
}

export type VehicleProfileId = 'eco' | 'hothatch' | 'ev';

export interface VehicleProfile {
  label: string;
  /** kg, com condutor */
  mass: number;
  /** W */
  power: number;
  /** Nm no motor */
  torque: number;
  /** relações de caixa; uma só no elétrico */
  gears: number[];
  finalDrive: number;
  /** m */
  wheelRadius: number;
  idleRpm: number;
  redlineRpm: number;
  /** duração da passagem de caixa, s */
  shiftTime: number;
  /** área frontal × Cd, m² */
  cdA: number;
  crr: number;
  /** coeficiente de atrito dos pneus */
  mu: number;
  /** tração e distribuição de peso/geometria para a transferência de carga */
  drive: 'front' | 'rear';
  frontWeight: number;
  /** altura do centro de gravidade / distância entre eixos */
  cgRatio: number;
  /** graus de afundamento/rolamento da carroçaria por g */
  pitchPerG: number;
  rollPerG: number;
  /** estilo de condução em estrada, m/s² */
  style: { accel: number; brake: number; corner: number; cruise: number };
}

export const VEHICLE_PROFILES: Record<VehicleProfileId, VehicleProfile> = {
  eco: {
    label: 'Utilitário Económico',
    mass: 1150, power: 55_000, torque: 135,
    gears: [3.73, 2.05, 1.39, 1.03, 0.8], finalDrive: 4.07, wheelRadius: 0.29,
    idleRpm: 850, redlineRpm: 6000, shiftTime: 0.45,
    cdA: 0.68, crr: 0.012, mu: 0.9, drive: 'front', frontWeight: 0.62, cgRatio: 0.22,
    pitchPerG: 2.8, rollPerG: 4.5,
    style: { accel: 1.8, brake: 2.2, corner: 2, cruise: 16 },
  },
  hothatch: {
    label: 'Hot Hatch Desportivo',
    mass: 1400, power: 155_000, torque: 330,
    gears: [3.36, 2.09, 1.47, 1.1, 0.89, 0.74], finalDrive: 4.0, wheelRadius: 0.315,
    idleRpm: 850, redlineRpm: 6500, shiftTime: 0.22,
    cdA: 0.69, crr: 0.011, mu: 1.05, drive: 'front', frontWeight: 0.62, cgRatio: 0.2,
    pitchPerG: 1.8, rollPerG: 2.8,
    style: { accel: 3.4, brake: 4, corner: 3.2, cruise: 19 },
  },
  ev: {
    label: 'Elétrico',
    mass: 1760, power: 220_000, torque: 420,
    gears: [1], finalDrive: 9, wheelRadius: 0.33,
    idleRpm: 0, redlineRpm: 17_000, shiftTime: 0,
    cdA: 0.55, crr: 0.01, mu: 1, drive: 'rear', frontWeight: 0.48, cgRatio: 0.18,
    pitchPerG: 1.4, rollPerG: 2.2,
    style: { accel: 2.6, brake: 3, corner: 2.6, cruise: 18 },
  },
};

class Path {
  private readonly cum: number[] = [0];
  private readonly heights: number[];
  constructor(private readonly pts: ReadonlyArray<readonly [number, number]>, elevation: ReadonlyArray<number>) {
    for (let i = 1; i < pts.length; i++) {
      this.cum.push(this.cum[i - 1] + distanceM(...pts[i - 1], ...pts[i]));
    }
    this.heights = [...elevation];
  }
  get length() {
    return this.cum[this.cum.length - 1];
  }
  private locate(s: number): [index: number, fraction: number] {
    const d = clamp(s, 0, this.length);
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    return [lo, (d - this.cum[lo]) / (this.cum[lo + 1] - this.cum[lo] || 1)];
  }
  at(s: number): [number, number] {
    const [i, k] = this.locate(s);
    const [a, b] = [this.pts[i], this.pts[i + 1]];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  private rawAltitude(s: number) {
    const [i, k] = this.locate(s);
    return this.heights[i] + (this.heights[i + 1] - this.heights[i]) * k;
  }
  /** Média numa janela de 200 m: o modelo de elevação tem células de 90 m. */
  altitude(s: number) {
    let sum = 0;
    for (let d = -100; d <= 100; d += 25) sum += this.rawAltitude(s + d);
    return sum / 9;
  }
  /** inclinação da estrada no sentido crescente de s, radianos (limitada a ±10 %) */
  slope(s: number) {
    const a = clamp(s - 40, 0, this.length - 80);
    return Math.atan(clamp((this.altitude(a + 80) - this.altitude(a)) / 80, -0.1, 0.1));
  }
  heading(s: number) {
    return bearingDeg(...this.at(s - 8), ...this.at(s + 8));
  }
  /** 1/m, positivo para a direita */
  curvature(s: number) {
    const a = Math.max(8, Math.min(s - 15, this.length - 38));
    return rad(angleDiff(this.heading(a), this.heading(a + 30))) / 30;
  }
}

/** Oscilador de 2.ª ordem amortecido: suspensão (1,5 Hz, ζ = 0,55). */
class Spring {
  x = 0;
  v = 0;
  step(target: number, dt: number) {
    const w = 2 * Math.PI * 1.5;
    this.v += (w * w * (target - this.x) - 2 * 0.55 * w * this.v) * dt;
    this.x += this.v * dt;
  }
}

type Phase = 'idle' | 'drive' | 'stopping' | 'staged' | 'launch' | 'brakeAccel' | 'brakeStop';

interface Command {
  /** 0–1 */
  throttle: number;
  /** desaceleração pedida aos travões, m/s² */
  brake: number;
}

interface PendingFix {
  due: number;
  send: () => void;
}

/** Estado verdadeiro do veículo, sem ruído (para testes). */
export interface SimTruth {
  /** m/s */
  speed: number;
  /** odómetro, m */
  distance: number;
  /** longitudinal, m/s² */
  accel: number;
  /** centrípeta, m/s², positiva à direita */
  lateral: number;
  /** declive da estrada no sentido da marcha (0,05 = 5 %) */
  grade: number;
  altitude: number;
  /** inclinação da carroçaria (estrada + suspensão), graus */
  pitch: number;
  roll: number;
  rpm: number;
  shifting: boolean;
}

export class Simulator implements SensorSource {
  readonly simulated = true;
  profile: VehicleProfileId = 'hothatch';
  /** mudança engatada; 0 = sem caixa (elétrico) ou parado */
  gear = 0;
  /** atraso entre a medição do GPS e a entrega do fix */
  gpsLatencyMs = 300;

  private timer: ReturnType<typeof setInterval> | null = null;
  private listener: SensorListener | null = null;
  private readonly path = new Path(SIM_ROUTE, SIM_ELEVATION);
  private readonly axes = mountAxes();
  private t = 0;
  private clock = 0;
  private s = 0;
  private v = 0;
  private odometer = 0;
  private accel = 0;
  private lateral = 0;
  private direction = 1;
  private phase: Phase = 'idle';
  private after: Phase = 'staged';
  private phaseTime = 0;
  private autoLaunch = false;
  private run = 1;
  private engineGear = 1;
  private shiftLeft = 0;
  private shiftCooldown = 0;
  private driveForce = 0;
  private brakeForce = 0;
  private rpm = 0;
  private roadPitch = 0;
  private readonly pitchSpring = new Spring();
  private readonly rollSpring = new Spring();
  private previousAttitude = { pitch: 0, roll: 0 };
  private vibrationPhase = 0;
  private nextFix = 0;
  private pending: PendingFix[] = [];
  private gpsError: Vec3 = [0, 0, 0];
  private accelDrift: Vec3 = [0, 0, 0];
  private seed = 1234;

  get truth(): SimTruth {
    return {
      speed: this.v,
      distance: this.odometer,
      accel: this.accel,
      lateral: this.lateral,
      grade: Math.tan(this.roadPitch),
      altitude: this.path.altitude(this.s),
      pitch: deg(this.roadPitch) + this.pitchSpring.x,
      roll: this.rollSpring.x,
      rpm: this.rpm,
      shifting: this.shiftLeft > 0,
    };
  }

  private get car() {
    return VEHICLE_PROFILES[this.profile];
  }

  start(listener: SensorListener, realtime = true, startTime = Date.now()) {
    this.stop();
    this.reset();
    this.listener = listener;
    this.t = startTime;
    this.nextFix = startTime;
    if (!realtime) return;
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      // Separadores em segundo plano atrasam o intervalo; limita o salto.
      let pending = Math.min((now - last) / 1000, 1);
      last = now;
      for (; pending > 0.001; pending -= 0.02) this.step(Math.min(0.02, pending));
    }, 20);
  }

  stop() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.listener = null;
    this.pending = [];
  }

  private reset() {
    this.seed = 1234;
    this.run = 1;
    this.odometer = this.clock = this.vibrationPhase = 0;
    this.gpsError = [0, 0, 0];
    this.accelDrift = [0, 0, 0];
    this.placeAtStart();
  }

  private placeAtStart() {
    this.s = this.v = this.accel = this.lateral = 0;
    this.direction = 1;
    this.engineGear = 1;
    this.shiftLeft = this.shiftCooldown = this.driveForce = this.brakeForce = this.gear = 0;
    this.rpm = this.car.idleRpm;
    this.roadPitch = this.path.slope(0);
    for (const spring of [this.pitchSpring, this.rollSpring]) spring.x = spring.v = 0;
    this.previousAttitude = { pitch: this.roadPitch, roll: 0 };
    // Fix imediato, para o salto de posição não ficar um segundo por anunciar.
    this.pending = [];
    this.nextFix = this.t;
    this.autoLaunch = false;
    this.enter('idle');
  }

  setProfile(id: VehicleProfileId) {
    this.profile = id;
    this.engineGear = 1;
    this.shiftLeft = 0;
  }

  /** imobiliza o carro e mantém-no parado até launch(), resume() ou brakeTest() */
  halt() {
    this.autoLaunch = false;
    this.after = 'staged';
    this.enter(this.v > 0 ? 'stopping' : 'staged');
  }

  /** arranque a fundo imediato */
  launch() {
    if (this.v === 0) this.ensureRoad(600);
    this.engineGear = 1;
    this.shiftLeft = 0;
    this.enter('launch');
  }

  /** halt() seguido de launch() automático passados 4 s */
  stageLaunch() {
    this.halt();
    this.autoLaunch = true;
  }

  /** acelera acima de 105 km/h e trava a fundo até parar */
  brakeTest() {
    if (this.roadAhead() >= 800) return this.enter('brakeAccel');
    // Sem estrada suficiente: para, inverte o sentido e só depois acelera.
    this.after = 'brakeAccel';
    this.enter('stopping');
  }

  /** volta ao início do percurso, parado, e depois segue viagem */
  restart() {
    this.run++;
    this.placeAtStart();
  }

  /** retoma a condução normal */
  resume() {
    this.autoLaunch = false;
    if (this.phase !== 'idle') this.enter('drive');
  }

  private enter(phase: Phase) {
    this.phase = phase;
    this.phaseTime = 0;
  }

  private roadAhead() {
    return this.direction > 0 ? this.path.length - this.s : this.s;
  }

  /** Só se chama com o carro parado: inverte o sentido se faltar estrada. */
  private ensureRoad(metres: number) {
    if (this.roadAhead() >= metres) return;
    this.direction *= -1;
    this.roadPitch = this.path.slope(this.s) * this.direction;
    this.previousAttitude.pitch = this.roadPitch;
  }

  private random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private gauss(sigma: number) {
    return sigma * Math.sqrt(-2 * Math.log(this.random())) * Math.cos(2 * Math.PI * this.random());
  }

  /** Acelerador/travão para obter uma dada aceleração, compensando as resistências. */
  private pedalFor(accel: number): Command {
    const needed = this.car.mass * accel + this.resistance();
    if (needed >= 0) {
      const available = this.availableForce();
      return { throttle: clamp(needed / Math.max(available, 1), 0, 1), brake: 0 };
    }
    return { throttle: 0, brake: -needed / this.car.mass };
  }

  private resistance() {
    const { mass, cdA, crr } = this.car;
    const rolling = this.v > 0 ? crr * mass * G * Math.cos(this.roadPitch) : 0;
    return 0.5 * AIR * cdA * this.v * this.v + rolling + mass * G * Math.sin(this.roadPitch);
  }

  private rpmFor(gear: number) {
    const { gears, finalDrive, wheelRadius } = this.car;
    return (this.v / wheelRadius) * gears[gear - 1] * finalDrive * (30 / Math.PI);
  }

  /** Força máxima nas rodas na mudança atual: binário, potência e aderência. */
  private availableForce() {
    const car = this.car;
    const overall = car.gears[this.engineGear - 1] * car.finalDrive;
    // Embraiagem/conversor: no arranque o motor trabalha acima do que as rodas pedem.
    const rpm = Math.max(this.rpmFor(this.engineGear), car.idleRpm * 2.5);
    let torque = car.torque;
    if (rpm > 0) torque = Math.min(torque, (car.power * 30) / (Math.PI * rpm));
    if (rpm > car.redlineRpm) torque = 0;
    const engine = (torque * overall * DRIVELINE) / car.wheelRadius;
    // Acelerar descarrega o eixo da frente e carrega o de trás.
    const grip =
      car.drive === 'front'
        ? (car.mu * car.mass * G * car.frontWeight) / (1 + car.mu * car.cgRatio)
        : (car.mu * car.mass * G * (1 - car.frontWeight)) / (1 - car.mu * car.cgRatio);
    return Math.min(engine, grip);
  }

  private gearbox(dt: number, throttle: number) {
    const car = this.car;
    this.shiftLeft = Math.max(0, this.shiftLeft - dt);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    if (car.gears.length === 1) return;
    if (this.v < 1) {
      this.engineGear = 1;
      return;
    }
    if (this.shiftLeft > 0 || this.shiftCooldown > 0) return;
    // A fundo estica as rotações; com pouco acelerador passa cedo.
    const up = 2400 + (car.redlineRpm - 250 - 2400) * clamp((throttle - 0.2) / 0.75, 0, 1);
    const down = 1300 + 1500 * throttle;
    if (this.engineGear < car.gears.length && this.rpmFor(this.engineGear) > up && throttle > 0.05) {
      this.engineGear++;
      this.shiftLeft = car.shiftTime;
      this.shiftCooldown = car.shiftTime + 0.6;
    } else if (this.engineGear > 1 && this.rpmFor(this.engineGear) < down) {
      this.engineGear--;
      this.shiftCooldown = 0.5;
    }
  }

  /** Comandos do condutor para a fase atual. */
  private driver(dt: number): Command {
    this.phaseTime += dt;
    const { style, mu } = this.car;
    const hold: Command = { throttle: 0, brake: this.v > 0 ? 4 : 0 };
    switch (this.phase) {
      case 'idle':
        if (this.phaseTime > 5) this.enter('drive');
        return hold;
      case 'stopping':
        if (this.v <= 0) {
          if (this.after === 'brakeAccel') this.ensureRoad(800);
          this.enter(this.after);
        }
        return { throttle: 0, brake: 5 };
      case 'staged':
        if (this.autoLaunch && this.phaseTime > 4) {
          this.autoLaunch = false;
          this.launch();
        }
        return hold;
      case 'launch':
        if (this.v > 31 || this.roadAhead() < 250) this.enter('drive');
        return { throttle: 1, brake: 0 };
      case 'brakeAccel':
        if (this.v > 30 || this.roadAhead() < 150) this.enter('brakeStop');
        return { throttle: 1, brake: 0 };
      case 'brakeStop':
        if (this.v <= 0) this.enter('staged');
        // ABS: todo o atrito disponível.
        return { throttle: 0, brake: mu * G };
      case 'drive': {
        const remaining = this.roadAhead();
        if (remaining < 15 && this.v < 3) {
          if (this.v === 0) {
            this.ensureRoad(Infinity);
            this.enter('idle');
          }
          return { throttle: 0, brake: 4 };
        }
        const variation = 1 + 0.06 * Math.sin(this.run * 2.3);
        // Velocidade de cruzeiro em função da posição, para as passagens serem comparáveis.
        let target = style.cruise * (1 + 0.25 * Math.sin(this.s / 260) + 0.15 * Math.sin(this.s / 97)) * variation;
        const plan = style.brake * 0.6;
        // Olha em frente e respeita a velocidade de curva e a distância de travagem.
        for (let d = 0; d <= 150; d += 15) {
          const k = Math.abs(this.path.curvature(this.s + this.direction * d));
          const corner = Math.max(6, Math.sqrt((style.corner * variation) / Math.max(k, 1e-4)));
          target = Math.min(target, Math.sqrt(corner ** 2 + 2 * plan * d));
        }
        target = Math.min(target, Math.sqrt(2 * plan * Math.max(0, remaining - 5)));
        const wanted = clamp((target - this.v) * 0.6, -style.brake, style.accel * variation);
        if (this.v === 0 && wanted <= 0) return hold;
        return this.pedalFor(wanted);
      }
    }
  }

  private physics(dt: number) {
    const car = this.car;
    const command = this.driver(dt);
    this.gearbox(dt, command.throttle);

    const shifting = this.shiftLeft > 0;
    const wantedDrive = shifting ? 0 : command.throttle * this.availableForce();
    // O binário responde em ~120 ms; o corte na passagem de caixa é mais brusco.
    this.driveForce += (wantedDrive - this.driveForce) * Math.min(1, dt / (shifting ? 0.03 : 0.12));
    const wantedBrake = command.brake * car.mass;
    this.brakeForce += (wantedBrake - this.brakeForce) * Math.min(1, dt / 0.08);

    const previous = this.v;
    const net = this.driveForce - this.brakeForce - this.resistance();
    this.v = Math.max(0, this.v + (net / car.mass) * dt);
    // Parado, o carro não recua: travão de mão / ponto de embraiagem.
    if (previous === 0 && command.throttle === 0) this.v = 0;
    this.accel = (this.v - previous) / dt;

    const ds = this.v * dt;
    const next = clamp(this.s + this.direction * ds, 0, this.path.length);
    this.odometer += Math.abs(next - this.s);
    this.s = next;

    const grip = Math.min(4.5, car.mu * G);
    this.lateral = clamp(this.v * this.v * this.path.curvature(this.s) * this.direction, -grip, grip);

    const target = this.path.slope(this.s) * this.direction;
    this.roadPitch += (target - this.roadPitch) * Math.min(1, dt / 0.3);
    // Transferência de peso: acelerar levanta a frente, travar afunda; em curva rola para fora.
    this.pitchSpring.step((car.pitchPerG * this.accel) / G, dt);
    this.rollSpring.step((-car.rollPerG * this.lateral) / G, dt);

    this.rpm = car.gears.length === 1 ? this.rpmFor(1) : Math.max(car.idleRpm, this.rpmFor(this.engineGear));
    this.gear = car.gears.length === 1 || this.v < 0.3 ? 0 : this.engineGear;
  }

  step(dt: number) {
    const listener = this.listener;
    if (!listener || dt <= 0) return;
    this.t += dt * 1000;
    this.clock += dt;
    this.physics(dt);
    this.emitInertial(listener, dt);
    if (this.t >= this.nextFix) {
      this.nextFix += 1000;
      this.measureGps(listener);
    }
    while (this.pending.length && this.t >= this.pending[0].due) this.pending.shift()!.send();
  }

  private emitInertial(listener: SensorListener, dt: number) {
    const { right, forward, up } = this.axes;
    const toDevice = (x: number, y: number, z: number): Vec3 => [
      right[0] * x + forward[0] * y + up[0] * z,
      right[1] * x + forward[1] * y + up[1] * z,
      right[2] * x + forward[2] * y + up[2] * z,
    ];

    const pitch = this.roadPitch + rad(this.pitchSpring.x);
    const roll = rad(this.rollSpring.x);
    // "Cima" do mundo visto pela carroçaria.
    const worldUp = toDevice(-Math.sin(roll) * Math.cos(pitch), Math.sin(pitch), Math.cos(roll) * Math.cos(pitch));

    const car = this.car;
    const combustion = car.gears.length > 1;
    // 4 cilindros: a vibração dominante é a 2.ª ordem das rotações.
    this.vibrationPhase += 2 * Math.PI * (combustion ? this.rpm / 30 : 0) * dt;
    const engine = combustion ? Math.sin(this.vibrationPhase) * (0.3 + 0.2 * (this.driveForce / (car.mass * 5))) : 0;
    const road = 0.004 * this.v;
    const vibration = toDevice(this.gauss(road), this.gauss(road), this.gauss(road * 2) + engine);

    // Deriva térmica: o viés sobe lentamente à medida que o telemóvel aquece.
    const warm = 1 - Math.exp(-this.clock / 600);
    const bias: Vec3 = [0.05 * warm, -0.035 * warm, 0.04 * warm];
    for (let i = 0; i < 3; i++) this.accelDrift[i] = this.accelDrift[i] * (1 - dt / 120) + this.gauss(0.003 * Math.sqrt(dt));

    const body = toDevice(this.lateral, this.accel, 0);
    const linear: Vec3 = [0, 0, 0];
    const withGravity: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      linear[i] = body[i] + vibration[i] + bias[i] + this.accelDrift[i] + this.gauss(0.05);
      withGravity[i] = linear[i] + G * worldUp[i];
    }

    const pitchRate = (pitch - this.previousAttitude.pitch) / dt;
    const rollRate = (roll - this.previousAttitude.roll) / dt;
    this.previousAttitude = { pitch, roll };
    // Curva à direita é rotação negativa em torno de "cima".
    const yawRate = this.v > 0.5 ? -this.lateral / this.v : 0;
    const omega = toDevice(pitchRate, rollRate, yawRate);
    const angularVelocity: Vec3 = [
      omega[0] + this.gauss(0.004) + 0.002 * warm,
      omega[1] + this.gauss(0.004) - 0.0015 * warm,
      omega[2] + this.gauss(0.004) + 0.001 * warm,
    ];

    const [ux, uy, uz] = worldUp;
    listener.orientation({
      t: this.t,
      beta: deg(Math.asin(clamp(uy, -1, 1))) + this.gauss(0.08),
      gamma: deg(Math.atan2(-ux, uz)) + this.gauss(0.08),
    });
    listener.motion({ t: this.t, acceleration: linear, accelerationIncludingGravity: withGravity, angularVelocity });
  }

  private measureGps(listener: SensorListener) {
    // Erro correlacionado (AR1): o GPS deriva, não salta ponto a ponto.
    const [n, e, h] = this.gpsError;
    this.gpsError = [0.95 * n + this.gauss(0.45), 0.95 * e + this.gauss(0.45), 0.97 * h + this.gauss(0.7)];
    const [lat, lon] = this.path.at(this.s);
    const heading = (this.path.heading(this.s) + (this.direction < 0 ? 180 : 0)) % 360;
    const fix = {
      t: this.t,
      lat: lat + this.gpsError[0] / 111_320,
      lon: lon + this.gpsError[1] / (111_320 * Math.cos(rad(lat))),
      altitude: this.path.altitude(this.s) + this.gpsError[2],
      speed: this.v < 0.1 ? 0 : Math.max(0, this.v + this.gauss(0.1)),
      heading: this.v > 1 ? heading : null,
      accuracy: 4 + this.random() * 2,
    };
    this.pending.push({ due: this.t + this.gpsLatencyMs, send: () => listener.position(fix) });
  }
}

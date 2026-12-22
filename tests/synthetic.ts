/**
 * Mundo sintético independente do simulador: cinemática exata, montagem
 * arbitrária, rampas, ruído, viés e GPS atrasado.
 */
import { SensorEngine } from '../src/sensors/engine';
import type { Vec3 } from '../src/sensors/types';
import { add, cross, dot, G, normalize, scale, sub } from '../src/sensors/vector';

export interface Mount {
  right: Vec3;
  forward: Vec3;
  up: Vec3;
}

/** Montagem a partir da direção "cima" do carro e da frente aproximada, em eixos do telemóvel. */
export function mount(up: Vec3, forward: Vec3): Mount {
  const u = normalize(up);
  const f = normalize(sub(forward, scale(u, dot(forward, u))));
  return { up: u, forward: f, right: cross(f, u) };
}

const d2r = Math.PI / 180;

export const MOUNTS: Record<string, Mount> = {
  'deitado, topo para a frente': mount([0, 0, 1], [0, 1, 0]),
  'deitado, rodado 130°': mount([0, 0, 1], [Math.sin(130 * d2r), Math.cos(130 * d2r), 0]),
  'inclinado 45°': mount([0, Math.SQRT1_2, Math.SQRT1_2], [0, 0.3, -1]),
  retrato: mount([0, 1, 0], [0, 0, -1]),
  'retrato virado 30° para o condutor': mount([0, 1, 0], [Math.sin(30 * d2r), 0, -Math.cos(30 * d2r)]),
  'paisagem esquerda': mount([1, 0, 0], [0, 0, -1]),
  'paisagem direita': mount([-1, 0.1, 0.4], [0.2, 0.1, -1]),
  'ângulo qualquer': mount([0.4, 0.8, -0.3], [0.7, -0.2, 0.5]),
};

export const toDevice = (m: Mount, [r, f, u]: Vec3): Vec3 => add(add(scale(m.right, r), scale(m.forward, f)), scale(m.up, u));

export interface World {
  mount: Mount;
  /** aceleração longitudinal, m/s² */
  accel: (t: number) => number;
  /** força lateral, m/s² (o rumo roda em conformidade) */
  lateral: (t: number) => number;
  /** declive da estrada, graus */
  pitch: (t: number) => number;
  latencyMs: number;
  gpsSigma: number;
  /** viés do acelerómetro no eixo da frente, m/s² */
  bias: number;
  noise: number;
  vibration: number;
  linear: boolean;
  orientation: boolean;
  gyro: boolean;
  /** true enquanto o GPS estiver sem sinal */
  dropout: (t: number) => boolean;
  /** altera a velocidade reportada (para injetar outliers) */
  corrupt: (t: number, v: number) => number;
  seed: number;
}

const DEFAULTS: World = {
  mount: MOUNTS.retrato,
  accel: () => 0,
  lateral: () => 0,
  pitch: () => 0,
  latencyMs: 300,
  gpsSigma: 0.15,
  bias: 0,
  noise: 0.1,
  vibration: 0.3,
  linear: true,
  orientation: true,
  gyro: true,
  dropout: () => false,
  corrupt: (_, v) => v,
  seed: 7,
};

export const T0 = 1_700_000_000_000;

export function world(options: Partial<World> = {}) {
  const w = { ...DEFAULTS, ...options };
  const engine = new SensorEngine();
  let seed = w.seed;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const gauss = (s: number) => s * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());

  const truth = { t: 0, v: 0, distance: 0, heading: 0, north: 0, east: 0, accel: 0 };
  let tick = 0;
  let pending: { due: number; send: () => void }[] = [];

  const step = () => {
    const dt = 0.02;
    const t = tick * dt;
    tick++;
    const v0 = truth.v;
    truth.v = Math.max(0, v0 + w.accel(t) * dt);
    truth.accel = (truth.v - v0) / dt;
    const lateral = truth.v > 0.5 ? w.lateral(t) : 0;
    const yawRate = truth.v > 0.5 ? lateral / truth.v : 0;
    truth.heading += yawRate * dt;
    const d = ((v0 + truth.v) / 2) * dt;
    truth.distance += d;
    truth.north += d * Math.cos(truth.heading);
    truth.east += d * Math.sin(truth.heading);
    truth.t = t + dt;
    const ms = T0 + Math.round(truth.t * 1000);

    const theta = w.pitch(t) * d2r;
    const thetaRate = ((w.pitch(t + dt) - w.pitch(t)) * d2r) / dt;
    const up = toDevice(w.mount, [0, Math.sin(theta), Math.cos(theta)]);
    const vib = Math.sin(2 * Math.PI * 27 * truth.t) * w.vibration;
    const linear = add(toDevice(w.mount, [lateral, truth.accel + w.bias, 0]), [
      gauss(w.noise),
      gauss(w.noise) + vib,
      gauss(w.noise) + vib / 2,
    ]);
    if (w.orientation) {
      engine.orientation({
        t: ms,
        beta: Math.asin(Math.max(-1, Math.min(1, up[1]))) / d2r,
        gamma: Math.atan2(-up[0], up[2]) / d2r,
      });
    }
    engine.motion({
      t: ms,
      acceleration: w.linear ? linear : null,
      accelerationIncludingGravity: add(linear, scale(up, G)),
      angularVelocity: w.gyro ? toDevice(w.mount, [thetaRate, 0, -yawRate]) : null,
    });

    if (tick % 50 === 0 && !w.dropout(t)) {
      const fix = {
        t: ms,
        lat: 41.16 + truth.north / 111_320,
        lon: -7.78 + truth.east / (111_320 * Math.cos(41.16 * d2r)),
        speed: Math.max(0, w.corrupt(t, truth.v < 0.05 ? 0 : truth.v + gauss(w.gpsSigma))),
        heading: truth.v > 1 ? (((truth.heading / d2r) % 360) + 360) % 360 : null,
        accuracy: 5,
      };
      pending.push({ due: ms + w.latencyMs, send: () => engine.position(fix) });
    }
    while (pending.length && pending[0].due <= ms) pending.shift()!.send();
  };

  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < Math.round(seconds * 50); i++) {
      step();
      each?.();
    }
  };
  return { engine, truth, run };
}

/** Perfil por troços: [[duração s, valor], …]; depois do último mantém 0. */
export const profile = (...parts: [number, number][]) => (t: number) => {
  let end = 0;
  for (const [duration, value] of parts) {
    end += duration;
    if (t < end) return value;
  }
  return 0;
};

export { cross };

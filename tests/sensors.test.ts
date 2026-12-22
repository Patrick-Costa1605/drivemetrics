import { describe, expect, it } from 'vitest';
import { basisOf, createCalibration, toVehicle, YawAligner } from '../src/sensors/calibration';
import { SensorEngine } from '../src/sensors/engine';
import { LowPassFilter } from '../src/sensors/filter';
import { SIM_MOUNT } from '../src/sensors/simulator';
import type { Vec3 } from '../src/sensors/types';
import { dot, G, norm } from '../src/sensors/vector';
import { rig } from './helpers';

describe('filtro passa-baixo', () => {
  it('mantém a componente contínua e atenua a vibração do motor', () => {
    const f = new LowPassFilter(4);
    const out: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t = i * 10;
      out.push(f.push([2 + Math.sin((2 * Math.PI * 30 * t) / 1000), 0, 0], t)[0]);
    }
    const tail = out.slice(100);
    expect(tail.reduce((a, b) => a + b) / tail.length).toBeCloseTo(2, 1);
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.35);
  });
});

describe('calibração', () => {
  it.each<Vec3>([
    [0, G, 0],
    [0, 0, G],
    [0, 7, 6.87],
    [5, 6, 5.9],
  ])('cria uma base ortonormal para a gravidade %s %s %s', (x, y, z) => {
    const b = basisOf(createCalibration([x, y, z]));
    for (const v of [b.right, b.forward, b.up]) expect(norm(v)).toBeCloseTo(1);
    expect(dot(b.right, b.forward)).toBeCloseTo(0);
    expect(dot(b.right, b.up)).toBeCloseTo(0);
    expect(toVehicle(b, [x, y, z])[2]).toBeCloseTo(norm([x, y, z]));
  });

  it('com o telemóvel ao alto, a direita do ecrã é a direita do carro', () => {
    const b = basisOf(createCalibration([0, G, 0]));
    expect(b.forward[2]).toBeCloseTo(-1);
    expect(b.right[0]).toBeCloseTo(1);
  });

  it('o alinhador recupera a guinada, incluindo com força lateral', () => {
    const a = new YawAligner();
    const yaw = 0.3;
    let est: number | null = null;
    for (let i = 0; i < 10; i++) {
      const er = i % 3 ? 2 : -1;
      const ef = i % 2 ? 2 : -3;
      // m = e rodado de yaw
      const m: [number, number] = [er * Math.cos(yaw) + ef * Math.sin(yaw), ef * Math.cos(yaw) - er * Math.sin(yaw)];
      est = a.push(m, [er, ef]);
    }
    expect(est).toBeCloseTo(yaw);
  });

  it('recusa calibrar sem dados', () => {
    expect(new SensorEngine().calibrate().ok).toBe(false);
  });
});

describe('pipeline com o simulador', () => {
  it('calibra parado e alinha a frente pelo GPS', () => {
    const { engine, run } = rig();
    run(2);
    expect(engine.calibrate().ok).toBe(true);
    expect(engine.state.headingAligned).toBe(false);
    run(60);
    expect(engine.state.headingAligned).toBe(true);
    const error = () => Math.abs((engine.getCalibration()!.yaw * 180) / Math.PI - SIM_MOUNT.yawDeg);
    // Estimativa inicial utilizável ao fim de um minuto, que afina com a condução.
    expect(error()).toBeLessThan(6);
    run(600);
    expect(error()).toBeLessThan(2);
  });

  it('parado, mede ~0 g apesar da vibração', () => {
    const { engine, run } = rig();
    run(2);
    engine.calibrate();
    let max = 0;
    run(2, () => (max = Math.max(max, Math.hypot(engine.state.gx, engine.state.gy))));
    expect(max).toBeLessThan(0.05);
  });

  it('produz forças plausíveis ao longo de uma viagem', () => {
    const { engine, sim, run } = rig();
    run(2);
    engine.calibrate();
    // A inclinação é relativa à da calibração (o carro pode estar numa rampa).
    const pitch0 = sim.truth.pitch;
    let accel = 0, brake = 0, lateral = 0, speed = 0, incline = 0;
    const real = { accel: 0, brake: 0, lateral: 0 };
    run(400, () => {
      real.accel = Math.max(real.accel, sim.truth.accel / G);
      real.brake = Math.min(real.brake, sim.truth.accel / G);
      real.lateral = Math.max(real.lateral, Math.abs(sim.truth.lateral) / G);
      const s = engine.state;
      accel = Math.max(accel, s.gy);
      brake = Math.min(brake, s.gy);
      lateral = Math.max(lateral, Math.abs(s.gx));
      speed = Math.max(speed, s.speed);
      incline = Math.max(incline, Math.abs(s.pitch - (sim.truth.pitch - pitch0)), Math.abs(s.roll - sim.truth.roll));
    });
    // Os picos medidos seguem os reais, seja o percurso calmo ou sinuoso.
    expect(real.accel).toBeGreaterThan(0.15);
    expect(real.brake).toBeLessThan(-0.15);
    expect(real.lateral).toBeGreaterThan(0.15);
    expect(Math.abs(accel - real.accel)).toBeLessThan(0.08);
    expect(Math.abs(brake - real.brake)).toBeLessThan(0.08);
    expect(Math.abs(lateral - real.lateral)).toBeLessThan(0.08);
    expect(speed).toBeGreaterThan(20);
    expect(incline).toBeLessThan(1.5);
  });

  it('corrige o sinal invertido do iOS', () => {
    const e = new SensorEngine();
    for (let t = 0; t < 2000; t += 20) {
      e.orientation({ t, beta: 90, gamma: 0 });
      e.motion({ t, acceleration: [0, 0, 0], accelerationIncludingGravity: [0, -G, 0] });
    }
    expect(e.calibrate().ok).toBe(true);
    expect(e.getCalibration()!.gravity[1]).toBeCloseTo(G);
  });
});

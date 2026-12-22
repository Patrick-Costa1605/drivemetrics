import { describe, expect, it } from 'vitest';
import { SIM_ELEVATION, SIM_ROUTE } from '../src/sensors/simRoute';
import { Simulator, VEHICLE_PROFILES, type VehicleProfileId } from '../src/sensors/simulator';
import type { RawMotion, RawOrientation, RawPosition, SensorListener } from '../src/sensors/types';

const G = 9.80665;
const IDS: VehicleProfileId[] = ['eco', 'hothatch', 'ev'];

function record(profile: VehicleProfileId = 'hothatch', latency?: number) {
  const motion: RawMotion[] = [];
  const orientation: RawOrientation[] = [];
  const fixes: { p: RawPosition; deliveredAt: number }[] = [];
  const sim = new Simulator();
  sim.setProfile(profile);
  if (latency !== undefined) sim.gpsLatencyMs = latency;
  let now = 0;
  const listener: SensorListener = {
    motion: (m) => motion.push(m),
    orientation: (o) => orientation.push(o),
    position: (p) => fixes.push({ p, deliveredAt: now }),
    error: () => {},
  };
  sim.start(listener, false, 0);
  const run = (seconds: number, each?: (t: number) => void) => {
    for (let i = 0; i < Math.round(seconds * 50); i++) {
      now += 20;
      sim.step(0.02);
      each?.(now / 1000);
    }
  };
  return { sim, run, motion, orientation, fixes };
}

/** Arranque a partir de parado; devolve tempos, rpm e mínimos de aceleração nas trocas. */
function launch(profile: VehicleProfileId) {
  const r = record(profile);
  r.run(1);
  r.sim.halt();
  r.run(1);
  r.sim.launch();
  let elapsed = 0;
  let t50 = 0;
  let t100 = 0;
  let dips = 0;
  let inDip = false;
  let peak = 0;
  r.run(25, () => {
    elapsed += 0.02;
    const { speed, accel } = r.sim.truth;
    if (!t50 && speed >= 50 / 3.6) t50 = elapsed;
    if (!t100 && speed >= 100 / 3.6) t100 = elapsed;
    if (t100 || speed < 3) return;
    if (!inDip && accel < 0.5) {
      dips++;
      inDip = true;
    } else if (accel > 1) inDip = false;
    peak = Math.max(peak, accel);
  });
  return { t50, t100, dips, peak };
}

function brake100(profile: VehicleProfileId) {
  const r = record(profile);
  r.run(1);
  r.sim.brakeTest();
  let from: number | null = null;
  let distance = 0;
  let top = 0;
  let minPitch = 0;
  r.run(60, () => {
    const t = r.sim.truth;
    top = Math.max(top, t.speed);
    if (from === null && top > 105 / 3.6 && t.accel < -1 && t.speed <= 100 / 3.6) from = t.distance;
    if (from !== null) {
      minPitch = Math.min(minPitch, t.pitch);
      if (t.speed === 0 && !distance) distance = t.distance - from;
    }
  });
  return { distance, top: top * 3.6, minPitch, final: r.sim.truth.speed };
}

describe('perfis de veículo', () => {
  const runs = Object.fromEntries(IDS.map((id) => [id, launch(id)])) as Record<VehicleProfileId, ReturnType<typeof launch>>;

  it('0–100 plausível e ordenado: elétrico < hot hatch < utilitário', () => {
    console.log(Object.entries(runs).map(([id, r]) => `${id} 0-50 ${r.t50.toFixed(2)} 0-100 ${r.t100.toFixed(2)} pico ${(r.peak / G).toFixed(2)}g`).join(' | '));
    expect(runs.ev.t100).toBeGreaterThan(4);
    expect(runs.ev.t100).toBeLessThan(6.5);
    expect(runs.hothatch.t100).toBeGreaterThan(6);
    expect(runs.hothatch.t100).toBeLessThan(8.5);
    expect(runs.eco.t100).toBeGreaterThan(11);
    expect(runs.eco.t100).toBeLessThan(17);
    expect(runs.ev.t100).toBeLessThan(runs.hothatch.t100);
    expect(runs.hothatch.t100).toBeLessThan(runs.eco.t100);
  });

  it('as caixas manuais têm quebras nas passagens; o elétrico não', () => {
    expect(runs.hothatch.dips).toBeGreaterThanOrEqual(2);
    expect(runs.eco.dips).toBeGreaterThanOrEqual(2);
    expect(runs.ev.dips).toBe(0);
  });

  it('trava de 100 a 0 numa distância realista e afunda a frente', () => {
    const results = IDS.map(brake100);
    console.log(results.map((r, i) => `${IDS[i]} ${r.distance.toFixed(1)} m (máx ${r.top.toFixed(0)} km/h)`).join(' | '));
    for (const r of results) {
      expect(r.top).toBeGreaterThan(105);
      expect(r.final).toBe(0);
      expect(r.distance).toBeGreaterThan(33);
      expect(r.distance).toBeLessThan(48);
      expect(r.minPitch).toBeLessThan(-0.8);
    }
  });
});

describe('estrada e sensores', () => {
  it('tem uma altitude por ponto e declives realistas', () => {
    expect(SIM_ELEVATION).toHaveLength(SIM_ROUTE.length);
    const r = record();
    let min = 0;
    let max = 0;
    r.run(500, () => {
      min = Math.min(min, r.sim.truth.grade);
      max = Math.max(max, r.sim.truth.grade);
    });
    expect(max - min).toBeGreaterThan(0.02);
    expect(Math.max(max, -min)).toBeLessThanOrEqual(0.101);
    expect(r.fixes.every((f) => typeof f.p.altitude === 'number')).toBe(true);
  });

  it('gravidade, orientação e giroscópio são coerentes entre si', () => {
    const r = record();
    r.run(120);
    for (let i = 500; i < r.motion.length; i += 97) {
      const m = r.motion[i];
      const g = m.accelerationIncludingGravity.map((v, k) => v - m.acceleration![k]);
      expect(Math.hypot(...g)).toBeCloseTo(G, 6);
      const o = r.orientation[i];
      const b = (o.beta * Math.PI) / 180;
      const c = (o.gamma * Math.PI) / 180;
      const up = [-Math.cos(b) * Math.sin(c), Math.sin(b), Math.cos(b) * Math.cos(c)];
      expect((g[0] * up[0] + g[1] * up[1] + g[2] * up[2]) / G).toBeGreaterThan(0.9999);
      expect(m.angularVelocity!.every(Number.isFinite)).toBe(true);
    }
  });

  it('entrega o GPS atrasado, com o instante da medição', () => {
    const r = record('hothatch', 400);
    r.run(10);
    expect(r.fixes.length).toBeGreaterThanOrEqual(9);
    for (const f of r.fixes) {
      expect(f.deliveredAt - f.p.t).toBeGreaterThanOrEqual(399);
      expect(f.deliveredAt - f.p.t).toBeLessThan(430);
    }
  });

  it('halt mantém o carro parado; restart volta ao início com uma passagem diferente', () => {
    const r = record();
    r.run(30);
    r.sim.halt();
    r.run(30);
    expect(r.sim.truth.speed).toBe(0);
    const speeds = () => {
      const out: number[] = [];
      let i = 0;
      r.run(40, () => i++ % 100 === 0 && out.push(r.sim.truth.speed));
      return out;
    };
    r.sim.restart();
    const second = speeds();
    r.sim.restart();
    const third = speeds();
    expect(third).not.toEqual(second);
    expect(Math.max(...third.map((v, i) => Math.abs(v - second[i])))).toBeLessThan(8);
    r.sim.restart();
    r.run(1);
    expect(r.sim.truth.speed).toBe(0);
    expect(r.fixes.at(-1)!.p.lat).toBeCloseTo(SIM_ROUTE[0][0], 3);
  });

  it('é determinístico', () => {
    const a = record('eco');
    const b = record('eco');
    a.run(60);
    b.run(60);
    expect(a.motion).toEqual(b.motion);
    expect(a.fixes.map((f) => f.p)).toEqual(b.fixes.map((f) => f.p));
  });

  it('todos os perfis percorrem o troço nos dois sentidos sem bloquear', () => {
    for (const id of IDS) {
      const r = record(id);
      r.run(1200);
      expect(r.sim.truth.distance).toBeGreaterThan(9000);
    }
    expect(Object.keys(VEHICLE_PROFILES)).toEqual(IDS);
  }, 60_000);
});

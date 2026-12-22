/** Corre arranques e travagens no simulador, a partir de vários pontos da estrada, contra sim.truth. */
import { BrakeTimer } from '../src/analysis/braking';
import { DRAG_TARGETS, DragTimer } from '../src/analysis/drag';
import type { VehicleProfileId } from '../src/sensors/simulator';
import { rig } from './helpers';

/** Conduz `drive` segundos, imobiliza o carro e calibra (antes ou depois do percurso). */
export function parkedAt(profile: VehicleProfileId, drive: number, aligned: boolean) {
  const r = rig(1_700_000_000_000, profile);
  r.run(2);
  if (aligned) r.engine.calibrate();
  r.run(drive);
  r.sim.halt();
  for (let n = 0; n < 4000 && r.sim.truth.speed > 0; n++) r.run(0.02);
  r.run(3);
  if (!aligned) r.engine.calibrate();
  return r;
}

/** Erros (s) de cada parcial; NaN se o parcial não foi medido. */
export function dragErrors(profile: VehicleProfileId, drive: number, aligned: boolean) {
  const { engine, sim, run } = parkedAt(profile, drive, aligned);
  const d = new DragTimer();
  engine.onSample((s) => d.sample(s.t, s.gy, s.speed, s.distance, s));
  engine.onFix((t, v, _p, src) => src !== 'held' && d.fix(t, v, src === 'derived'));
  d.arm(engine.state.speed, true);
  sim.launch();
  let start = 0;
  const real: Record<number, number> = {};
  run(30, () => {
    const v = sim.truth.speed * 3.6;
    if (!start && v > 0) start = engine.state.t - 20;
    for (const k of DRAG_TARGETS) if (!real[k] && v >= k) real[k] = (engine.state.t - start) / 1000;
  });
  return { approximate: d.state.approximate, aligned: engine.state.headingAligned, errors: DRAG_TARGETS.map((k) => (d.state.splits[k] ?? NaN) - real[k]) };
}

export function brakeErrors(profile: VehicleProfileId, drive: number, aligned: boolean) {
  const { engine, sim, run } = parkedAt(profile, drive, aligned);
  const b = new BrakeTimer();
  engine.onSample((s) => b.sample(s.t, s.gy, s.speed, s.distance, s));
  engine.onFix((t, v, _p, src) => src !== 'held' && b.fix(t, v, src === 'derived'));
  b.arm(engine.state.speed, true);
  sim.brakeTest();
  let from: { d: number; t: number } | null = null;
  let end: { d: number; t: number } | null = null;
  let top = 0;
  run(60, () => {
    const t = sim.truth;
    top = Math.max(top, t.speed);
    if (!from && top > 105 / 3.6 && t.accel < -1 && t.speed <= 100 / 3.6) from = { d: t.distance, t: engine.state.t };
    if (from && !end && t.speed === 0) end = { d: t.distance, t: engine.state.t };
  });
  const measured = b.state.phase === 'done';
  return {
    aligned: engine.state.headingAligned,
    approximate: b.state.approximate,
    distance: measured ? b.state.distance - (end!.d - from!.d) : NaN,
    time: measured ? b.state.time - (end!.t - from!.t) / 1000 : NaN,
  };
}

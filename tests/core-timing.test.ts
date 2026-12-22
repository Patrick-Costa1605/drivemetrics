/** Tempos de drag, travagem e partida de troço contra sim.truth, a partir de vários pontos da estrada. */
import { describe, expect, it } from 'vitest';
import { DragTimer } from '../src/analysis/drag';
import { StageTimer } from '../src/analysis/stage';
import { VEHICLE_PROFILES, type VehicleProfileId } from '../src/sensors/simulator';
import type { StoredSample } from '../src/storage/db';
import { rig } from './helpers';
import { brakeErrors, dragErrors, parkedAt } from './sim-runs';

const PROFILES = Object.keys(VEHICLE_PROFILES) as VehicleProfileId[];
/** 0 = o primeiro toque em SIM → Drag, ainda no início da estrada */
const POINTS = [0, 47, 185, 254, 392];

describe.each(PROFILES)('%s: a estrada tem curvas e a frente pode não estar alinhada', (profile) => {
  it.each([
    ['por alinhar', false],
    ['alinhado', true],
  ])('%s, os parciais erram menos de 0,15 s', (_, aligned) => {
    for (const point of POINTS) {
      const r = dragErrors(profile, aligned ? point + 40 : point, aligned);
      expect(r.approximate, `ponto ${point}`).toBe(false);
      for (const e of r.errors) expect(Math.abs(e), `ponto ${point}: ${r.errors}`).toBeLessThan(0.15);
    }
  });

  it.each([
    ['por alinhar', false],
    ['alinhado', true],
  ])('%s, a travagem erra menos de 1 m e 0,05 s', (_, aligned) => {
    for (const point of POINTS) {
      const r = brakeErrors(profile, aligned ? point + 40 : point, aligned);
      expect(r.approximate, `ponto ${point}`).toBe(false);
      expect(Math.abs(r.distance), `ponto ${point}`).toBeLessThan(1);
      expect(Math.abs(r.time), `ponto ${point}`).toBeLessThan(0.05);
    }
  });
});

/** Arranque a partir de parado, com os eventos do motor alterados. */
function launch(change: { gyro?: boolean; coarseAt?: number; noSpeed?: boolean }) {
  const r = parkedAt('eco', 1, false);
  const motion = r.engine.motion.bind(r.engine);
  const position = r.engine.position.bind(r.engine);
  let n = 0;
  r.engine.motion = (m) => motion(change.gyro === false ? { ...m, angularVelocity: null } : m);
  r.engine.position = (p) => {
    if (change.noSpeed) return position({ ...p, speed: null, heading: null });
    position(n++ === change.coarseAt ? { ...p, speed: null, heading: null, accuracy: 60 } : p);
  };
  const d = new DragTimer();
  r.engine.onSample((s) => d.sample(s.t, s.gy, s.speed, s.distance, s));
  r.engine.onFix((t, v, _p, src) => src !== 'held' && d.fix(t, v, src === 'derived'));
  d.arm(0, true);
  r.sim.launch();
  let start = 0;
  let real100 = 0;
  r.run(30, () => {
    const v = r.sim.truth.speed;
    if (!start && v > 0) start = r.engine.state.t - 20;
    if (!real100 && v * 3.6 >= 100) real100 = (r.engine.state.t - start) / 1000;
  });
  return { state: d.state, error: d.state.splits[100]! - real100 };
}

describe('quando a medição não dá para confiar', () => {
  it.each([2, 4, 6])('um fix grosseiro sem velocidade (o %i.º) não deita fora o arranque', (coarseAt) => {
    const { state, error } = launch({ coarseAt });
    expect(state.phase).toBe('done');
    expect(Math.abs(error)).toBeLessThan(0.15);
  });

  it('sem giroscópio, uma curva marca o resultado como pouco fiável', () => {
    const { state } = launch({ gyro: false });
    expect(state.approximate).toBe(true);
    expect(state.message).toContain('pouco fiável');
  });

  it('com velocidades deduzidas de posições, o resultado é pouco fiável', () => {
    const { state } = launch({ noSpeed: true });
    expect(state.phase).toBe('done');
    expect(state.approximate).toBe(true);
  });
});

describe('partida de troço com arranque suave', () => {
  it.each(PROFILES)('%s: o relógio começa a menos de 0,4 s do arranque e o delta bate certo', (profile) => {
    const { engine, sim, run } = rig(1_700_000_000_000, profile);
    run(2);
    engine.calibrate();
    run(120);

    /** volta ao início e devolve o instante real do arranque e o tempo real até cada distância */
    const restart = () => {
      sim.restart();
      run(2);
      const odo = sim.truth.distance;
      const log: [number, number][] = [];
      let start = 0;
      const tick = () => {
        if (!start && sim.truth.speed > 0) start = engine.state.t;
        if (start) log.push([sim.truth.distance - odo, (engine.state.t - start) / 1000]);
      };
      return { tick, log, start: () => start, timeAt: (d: number) => log.find(([x]) => x >= d)![1] };
    };

    const first = restart();
    const samples: StoredSample[] = [];
    let n = 0;
    run(100, () => {
      first.tick();
      if (n++ % 5 === 0) samples.push({ ...engine.state, cal: true });
    });
    const track = StageTimer.buildTrack(samples)!;
    const timer = new StageTimer();
    timer.setReference(track);

    const second = restart();
    const off = engine.onSample((s) => timer.sample(s.t, s.lat, s.lon, s.speed));
    timer.arm();
    let t0 = 0;
    run(160, () => {
      second.tick();
      if (!t0 && timer.state.phase === 'running') t0 = engine.state.t - timer.state.elapsed * 1000;
    });
    off();
    expect(timer.state.phase).toBe('done');
    expect(Math.abs(t0 - second.start()) / 1000).toBeLessThan(0.4);
    // A meta dispara 10 m antes do fim; o delta refere-se a esse ponto.
    const d = first.log.at(-1)![0] - 10;
    expect(Math.abs(timer.state.delta! - (second.timeAt(d) - first.timeAt(d)))).toBeLessThan(0.7);
  });
});

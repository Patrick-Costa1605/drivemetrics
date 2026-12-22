/** Travagem interrompida/não detetada, referência de troço por alinhar e fixes sem velocidade. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { BrakeTimer } from '../src/analysis/braking';
import { DragTimer } from '../src/analysis/drag';
import { StageTimer } from '../src/analysis/stage';
import { VEHICLE_PROFILES, type VehicleProfileId } from '../src/sensors/simulator';
import { getSamples } from '../src/storage/db';
import { Recorder } from '../src/storage/recorder';
import { rig } from './helpers';

const G = 9.80665;
const PROFILES = Object.keys(VEHICLE_PROFILES) as VehicleProfileId[];

/** Alimenta o BrakeTimer a 50 Hz; `g(t)` é a aceleração longitudinal, fixes a 1 Hz com 300 ms de atraso. */
function brake(seconds: number, v0: number, g: (t: number) => number, opts: { lag?: boolean; derivedAt?: number } = {}) {
  const b = new BrakeTimer();
  b.arm(v0, true);
  let v = v0;
  let seen = v0;
  const queue: { t: number; v: number; due: number }[] = [];
  let d100: number | null = null;
  let d = 0;
  let end = 0;
  for (let i = 1; i <= seconds * 50; i++) {
    const t = i * 20;
    const a = v > 0 || g(t / 1000) > 0 ? g(t / 1000) : 0;
    v = Math.max(0, v + a * G * 0.02);
    d += v * 0.02;
    if (i % 50 === 0) queue.push({ t, v, due: t + 300 });
    while (queue[0]?.due <= t) {
      const f = queue.shift()!;
      seen = f.v;
      b.fix(f.t, f.v, f.t === opts.derivedAt);
    }
    // sem frente alinhada a velocidade fundida é só o último fix
    b.sample(t, a, opts.lag ? seen : v, 0);
    if (d100 === null && a < -0.3 && v * 3.6 <= 100) d100 = d;
    if (!end && d100 !== null && v === 0) end = d;
  }
  return { state: b.state, error: b.state.distance - (end - d100!) };
}

describe('travagem 100–0 com ruído do condutor', () => {
  const tap = (t: number) => (t < 2 ? 0 : t < 2.2 ? -0.4 : t < 2.9 ? 0.3 : -0.9);

  it('um toque no travão seguido de aceleração não estraga a travagem a fundo', () => {
    const { state, error } = brake(12, 115 / 3.6, tap);
    expect(state.message).toBeNull();
    expect(state.phase).toBe('done');
    expect(Math.abs(error)).toBeLessThan(1);
  });

  it('um toque curto volta a armar em silêncio', () => {
    const { state } = brake(4, 115 / 3.6, (t) => (t > 2 && t < 2.2 ? -0.4 : 0));
    expect(state).toMatchObject({ phase: 'armed', message: null, time: 0 });
  });

  it('acelerar até 108 e travar logo, com a velocidade atrasada do GPS, é detetado', () => {
    // 0,4 g até 30 m/s; o último fix antes de travar ainda diz menos de 100 km/h
    const { state, error } = brake(16, 11.6, (t) => (t < 4.7 ? 0.4 : -0.95), { lag: true });
    expect(state.phase).toBe('done');
    expect(Math.abs(error)).toBeLessThan(1.5);
  });

  it('parar depois de chegar perto dos 100 sem travagem a sério diz que não foi detetada', () => {
    const { state } = brake(40, 108 / 3.6, (t) => (t < 2 ? 0 : -0.25));
    expect(state.phase).toBe('armed');
    expect(state.message).toContain('não detetada');
  });

  it('um fix sem velocidade ainda armado não marca a tentativa', () => {
    const { state } = brake(12, 115 / 3.6, (t) => (t < 4 ? 0 : -0.9), { derivedAt: 2000 });
    expect(state).toMatchObject({ phase: 'done', approximate: false });
  });

  it('um fix sem velocidade durante a travagem marca-a', () => {
    const { state } = brake(12, 115 / 3.6, (t) => (t < 4 ? 0 : -0.9), { derivedAt: 5000 });
    expect(state).toMatchObject({ phase: 'done', approximate: true });
  });
});

describe.each(PROFILES)('%s: 100–0 logo a seguir a um drag', (profile) => {
  it.each([false, true])('mede sempre (alinhado: %s)', (aligned) => {
    const failed: string[] = [];
    for (let wait = 0; wait <= 7.5; wait += 0.5) {
      const { engine, sim, run } = rig(1_700_000_000_000, profile);
      run(2);
      engine.calibrate();
      run(aligned ? 60 : 1);
      const d = new DragTimer();
      const b = new BrakeTimer();
      engine.onSample((s) => {
        d.sample(s.t, s.gy, s.speed, s.distance, s);
        b.sample(s.t, s.gy, s.speed, s.distance, s);
      });
      engine.onFix((t, v) => {
        d.fix(t, v);
        b.fix(t, v);
      });
      sim.halt();
      for (let n = 0; n < 4000 && sim.truth.speed > 0; n++) run(0.02);
      run(3);
      d.arm(0, true);
      sim.launch();
      for (let n = 0; n < 2000 && d.state.phase !== 'done'; n++) run(0.02);
      run(wait);
      // como o controlador: cancelar o anterior, armar, pedir o teste ao simulador
      d.reset();
      sim.resume();
      b.arm(engine.state.speed, true);
      sim.brakeTest();
      run(60);
      if (b.state.phase !== 'done') failed.push(`${wait}s: ${b.state.phase} ${b.state.message}`);
    }
    expect(failed).toEqual([]);
  });
});

it('uma referência gravada sem calibração é assinalada', () => {
  const samples = Array.from({ length: 600 }, (_, i) => ({
    t: i * 100, lat: 41.16 + Math.max(0, i - 30) / 111_320, lon: -7.78, speed: i > 30 ? 10 : 0,
    gx: 0, gy: 0, pitch: 0, roll: 0, cal: false,
  }));
  expect(StageTimer.buildTrack(samples)!.lateStart).toBe(true);
  expect(StageTimer.buildTrack(samples.map((s) => ({ ...s, cal: true })))!.lateStart).toBe(false);
});

describe.each(PROFILES)('%s: referência de troço gravada com a frente por alinhar', (profile) => {
  it.each([
    ['referência por alinhar', 0],
    ['referência alinhada', 120],
  ])('%s: o delta seguinte bate certo', async (_, warmup) => {
    const { engine, sim, run } = rig(1_700_000_000_000, profile);
    run(2);
    engine.calibrate();
    run(warmup);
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
      return { tick, log, timeAt: (d: number) => log.find(([x]) => x >= d)![1] };
    };
    const first = restart();
    const recorder = new Recorder();
    const stop = [engine.onSample((s) => recorder.sample(s)), engine.onFix((_t, v, p) => recorder.fix(v, p))];
    await recorder.start(engine.state.t, true);
    run(100, first.tick);
    const session = (await recorder.stop(engine.state.t))!;
    stop.forEach((off) => off());
    const track = StageTimer.buildTrack(await getSamples(session.id))!;
    const timer = new StageTimer();
    timer.setReference(track);
    run(60);

    const second = restart();
    engine.onSample((s) => timer.sample(s.t, s.lat, s.lon, s.speed, Math.hypot(s.gx, s.gy)));
    timer.arm();
    run(160, second.tick);
    expect(timer.state.phase).toBe('done');
    const d = first.log.at(-1)![0] - 10;
    const error = timer.state.delta! - (second.timeAt(d) - first.timeAt(d));
    expect(Math.abs(error), `erro do delta ${error.toFixed(2)} s`).toBeLessThan(0.6);
  });
});

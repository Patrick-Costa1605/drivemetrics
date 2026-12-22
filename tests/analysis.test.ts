import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { BrakeTimer } from '../src/analysis/braking';
import { DragTimer } from '../src/analysis/drag';
import { smoothness } from '../src/analysis/smoothness';
import { StageTimer } from '../src/analysis/stage';
import { getSamples, getSession, listSessions, type StoredSample } from '../src/storage/db';
import { Recorder, recoverSessions } from '../src/storage/recorder';
import { rig } from './helpers';
import { MOUNTS, profile, world } from './synthetic';

const samples = (seconds: number, g: (t: number) => number): StoredSample[] =>
  Array.from({ length: seconds * 10 }, (_, i) => ({
    t: i * 100, lat: null, lon: null, speed: 15, gx: 0, gy: g(i / 10), pitch: 0, roll: 0, cal: true,
  }));

describe('score de suavidade', () => {
  const score = (g: (t: number) => number) => smoothness(samples(300, g))!.score;
  it('separa condução calma, decidida e brusca', () => {
    const calm = score((t) => 0.1 * Math.sin(t / 5));
    const brisk = score((t) => 0.33 * Math.sin(t / 3));
    const harsh = score((t) => (Math.floor(t / 2) % 2 ? 0.55 : -0.55));
    expect(calm).toBeGreaterThan(95);
    expect(brisk).toBeGreaterThan(50);
    expect(brisk).toBeLessThan(90);
    expect(harsh).toBeLessThan(30);
  });
  it('um susto isolado numa viagem curta não arrasa o score', () => {
    expect(score((t) => (t > 100 && t < 102 ? -0.6 : 0.05))).toBeGreaterThan(80);
  });
  it('é null sem dados calibrados suficientes', () => {
    expect(smoothness(samples(10, () => 0))).toBeNull();
    expect(smoothness(samples(120, () => 0).map((s) => ({ ...s, cal: false })))).toBeNull();
  });
});

/** Arranque sintético: devolve erros (s) de cada parcial face à verdade. */
function dragRun(seed: number, latencyMs: number) {
  const start = 14 + (seed % 10) / 10;
  // 4,5 m/s² a cair com a velocidade, com uma passagem de caixa.
  const accel = (t: number) =>
    t < 3 ? 0 : t < 8 ? 2.5 : t < 9 ? 0 : t < 12.5 ? -4 : t < start ? 0
      : t > start + 2.2 && t < start + 2.5 ? 0 : Math.max(2.5, 4.8 - (t - start) * 0.35);
  const { engine, truth, run } = world({ seed, latencyMs, accel, bias: 0.25, noise: 0.4, vibration: 0.6, gpsSigma: 0.2, mount: MOUNTS['inclinado 45°'] });
  run(2.5);
  engine.calibrate();
  run(start - 3.5);
  const d = new DragTimer();
  engine.onSample((s) => d.sample(s.t, s.gy, s.speed, s.distance));
  engine.onFix((t, v) => d.fix(t, v));
  expect(d.arm(engine.state.speed, true)).toBe(true);
  const real: Record<number, number> = {};
  run(16, () => {
    for (const k of [30, 50, 80, 100]) if (!real[k] && truth.t > start && truth.v * 3.6 >= k) real[k] = truth.t - start;
  });
  expect(d.state.phase).toBe('done');
  return ([30, 50, 80, 100] as const).map((k) => d.state.splits[k]! - real[k]);
}

describe('modo drag', () => {
  it('erro < 0,1 s com GPS ruidoso a 1 Hz, viés, vibração e 300 ms de atraso', () => {
    const errors = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((seed) => dragRun(seed * 7919, 300));
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.1);
  });

  it('tolera outros atrasos do GPS', () => {
    const errors = [100, 600, 900].flatMap((latency) => dragRun(31337, latency));
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.15);
  });

  it.each(['hothatch', 'eco', 'ev'] as const)('mede o 0–100 do simulador (%s) face à verdade', (vehicle) => {
    const { engine, sim, run } = rig(1_700_000_000_000, vehicle);
    run(2);
    engine.calibrate();
    run(90);
    const d = new DragTimer();
    engine.onSample((s) => d.sample(s.t, s.gy, s.speed, s.distance));
    engine.onFix((t, v) => d.fix(t, v));
    sim.halt();
    for (let n = 0; n < 3000 && (engine.state.speed > 0.3 || sim.truth.speed > 0); n++) run(0.02);
    run(3);
    d.arm(engine.state.speed, true);
    sim.launch();
    let start = 0;
    const real: Record<number, number> = {};
    run(30, () => {
      const v = sim.truth.speed * 3.6;
      if (!start && v > 0) start = engine.state.t - 20;
      for (const k of [30, 50, 80, 100]) if (!real[k] && v >= k) real[k] = (engine.state.t - start) / 1000;
    });
    for (const k of [30, 50, 80, 100] as const) expect(Math.abs(d.state.splits[k]! - real[k])).toBeLessThan(0.1);
  });

  it('volta a armar depois de um solavanco parado', () => {
    const d = new DragTimer();
    d.arm(0, true);
    for (let t = 0; t < 6000; t += 20) d.sample(t, t < 500 ? 0.3 : 0, 0);
    expect(d.state.phase).toBe('armed');
  });

  it('não arma em movimento nem sem calibração', () => {
    expect(new DragTimer().arm(5, true)).toBe(false);
    expect(new DragTimer().arm(0, false)).toBe(false);
  });

  it('termina com os parciais obtidos quando se levanta o pé', () => {
    const d = new DragTimer();
    d.arm(0, true);
    for (let t = 0; t <= 14_000; t += 20) {
      const s = t / 1000;
      const v = s < 1 ? 0 : s < 6 ? 3.6 * (s - 1) : Math.max(0, 18 - 4 * (s - 6));
      d.sample(t, s < 1 ? 0 : s < 6 ? 3.6 / 9.80665 : -4 / 9.80665, v);
      if (t % 1000 === 500) d.fix(t, v);
    }
    expect(d.state.phase).toBe('done');
    expect(d.state.splits[50]).toBeCloseTo(50 / 3.6 / 3.6, 1);
    expect(d.state.splits[80]).toBeUndefined();
  });
});

describe('travagem 100–0', () => {
  const measure = (brake: number, seed: number) => {
    // acelera até ~115 km/h, segura, trava a fundo
    const accel = (t: number) => (t < 3 ? 0 : t < 13 ? 3.2 : t < 16 ? 0 : -brake);
    const { engine, truth, run } = world({ accel, seed, bias: 0.2, noise: 0.3, gpsSigma: 0.2 });
    run(2.5);
    engine.calibrate();
    run(9.5);
    const b = new BrakeTimer();
    engine.onSample((s) => b.sample(s.t, s.gy, s.speed, s.distance));
    engine.onFix((t, v) => b.fix(t, v));
    expect(b.arm(engine.state.speed, true)).toBe(true);
    let from: { d: number; t: number } | null = null;
    let end: { d: number; t: number } | null = null;
    run(16, () => {
      if (!from && truth.t > 16 && truth.v * 3.6 <= 100) from = { d: truth.distance, t: truth.t };
      if (from && !end && truth.v === 0) end = { d: truth.distance, t: truth.t };
    });
    expect(b.state.phase).toBe('done');
    return { distance: b.state.distance - (end!.d - from!.d), time: b.state.time - (end!.t - from!.t) };
  };

  it.each([9.5, 7, 5])('a %s m/s² mede distância e tempo', (brake) => {
    for (const seed of [3, 11, 99]) {
      const e = measure(brake, seed);
      expect(Math.abs(e.distance)).toBeLessThan(1);
      expect(Math.abs(e.time)).toBeLessThan(0.1);
    }
  });

  it('ignora travagens que começam abaixo de 100 km/h e exige calibração', () => {
    const b = new BrakeTimer();
    expect(b.arm(0, false)).toBe(false);
    b.arm(20, true);
    for (let t = 0; t < 3000; t += 20) b.sample(t, -0.8, 20, 0);
    expect(b.state.phase).toBe('armed');
  });

  it('volta a armar se a travagem for interrompida', () => {
    const b = new BrakeTimer();
    b.arm(30, true);
    for (let t = 0; t < 1500; t += 20) b.sample(t, -0.6, 30, 0);
    for (let t = 1500; t < 3500; t += 20) b.sample(t, 0, 25, 0);
    expect(b.state.phase).toBe('armed');
    expect(b.state.message).toContain('interrompida');
  });
});

/** trajeto em L: 600 m para norte, 400 m para leste */
function path(s: number): [number, number] {
  const north = Math.min(s, 600);
  const east = Math.max(0, s - 600);
  return [41.16 + north / 111_320, -7.78 + east / (111_320 * Math.cos((41.16 * Math.PI) / 180))];
}

function pass(speed: number, jitter = 0): StoredSample[] {
  const out: StoredSample[] = [];
  for (let i = 0; ; i++) {
    const t = i / 10;
    const s = Math.max(0, t - 3) * speed;
    const [lat, lon] = path(Math.min(s, 1000));
    out.push({
      t: i * 100, lat: lat + (Math.sin(i * 1.7) * jitter) / 111_320, lon: lon + (Math.cos(i * 2.3) * jitter) / 111_320,
      speed: t > 3 && s < 1000 ? speed : 0, gx: 0, gy: 0, pitch: 0, roll: 0, cal: true,
    });
    if (s >= 1005) return out;
  }
}

describe('troço com delta', () => {
  const drive = (timer: StageTimer, samples_: StoredSample[]) => {
    for (const x of samples_) timer.sample(x.t, x.lat, x.lon, x.speed);
    return timer.state;
  };
  const timer = () => {
    const t = new StageTimer();
    t.setReference(StageTimer.buildTrack(pass(15)));
    t.arm();
    return t;
  };

  it('constrói o trajeto e recusa trajetos curtos ou parados', () => {
    const track = StageTimer.buildTrack(pass(15))!;
    expect(track.length).toBeGreaterThan(970);
    expect(track.length).toBeLessThan(1010);
    expect(track.total).toBeCloseTo(1000 / 15, 0);
    expect(StageTimer.buildTrack(pass(15).slice(0, 100))).toBeNull();
    expect(StageTimer.buildTrack(pass(0.5).slice(0, 100))).toBeNull();
  });

  it.each([
    [18, 'mais rápido'],
    [12, 'mais lento'],
  ])('a %s m/s o delta tem o sinal certo (%s), com GPS ruidoso', (speed) => {
    const s = drive(timer(), pass(speed, 4));
    expect(s.phase).toBe('done');
    const expected = 1000 / speed - 1000 / 15;
    expect(Math.abs(s.delta! - expected)).toBeLessThan(0.5);
    expect(Math.abs(s.total! - 1000 / speed)).toBeLessThan(0.7);
  });

  it('o delta a meio é proporcional e o progresso só avança', () => {
    const t = timer();
    let last = 0;
    for (const x of pass(12, 6)) {
      t.sample(x.t, x.lat, x.lon, x.speed);
      expect(t.state.progress).toBeGreaterThanOrEqual(last);
      last = t.state.progress;
      if (t.state.progress > 0.5) break;
    }
    expect(t.state.delta).toBeGreaterThan(6);
    expect(t.state.delta).toBeLessThan(11);
  });

  it('não parte no sentido errado', () => {
    const t = timer();
    for (let i = 0; i < 200; i++) {
      const [lat, lon] = [41.16 - (i * 1) / 111_320, -7.78];
      t.sample(i * 100, lat, lon, 10);
    }
    expect(t.state.phase).toBe('armed');
  });

  it('parte lançado', () => {
    const t = timer();
    for (let i = 0; i < 900; i++) {
      const s = -80 + i * 1.5;
      const [lat, lon] = s < 0 ? [41.16 + s / 111_320, -7.78] : path(Math.min(s, 1000));
      t.sample(i * 100, lat, lon, 15);
      if (t.state.phase === 'done') break;
    }
    expect(t.state.phase).toBe('done');
    expect(Math.abs(t.state.total! - 1000 / 15)).toBeLessThan(2);
  });

  it('aborta ao sair do trajeto e exige referência', () => {
    const t = timer();
    drive(t, pass(15).slice(0, 200));
    for (let i = 200; i < 300; i++) t.sample(i * 100, 41.17, -7.79, 15);
    expect(t.state.phase).toBe('idle');
    expect(t.state.message).toContain('trajeto');
    expect(new StageTimer().arm()).toBe(false);
  });
});

describe('gravador', () => {
  it('persiste amostras a 10 Hz, calcula estatísticas e recupera sessões interrompidas', async () => {
    const start = 1_700_000_000_000;
    const { engine, run } = rig(start);
    run(2);
    engine.calibrate();
    const rec = new Recorder();
    engine.onSample((s) => rec.sample(s));
    engine.onFix((_, v, p) => rec.fix(v, p));
    await rec.start(engine.state.t, true);
    run(90);
    const done = (await rec.stop(engine.state.t))!;
    const stored = await getSamples(done.id);
    expect(stored.length).toBeGreaterThan(880);
    expect(stored.length).toBeLessThan(920);
    expect(done.stats.distance).toBeGreaterThan(500);
    expect(done.smoothness!.score).toBeGreaterThan(0);

    const crashed = new Recorder();
    engine.onSample((s) => crashed.sample(s));
    await crashed.start(engine.state.t, true);
    const id = crashed.session!.id;
    run(10);
    await crashed.flush();
    await recoverSessions();
    expect((await getSession(id))!.endedAt).not.toBeNull();
    expect(await listSessions()).toHaveLength(2);
  });
});

describe('perfil sintético', () => {
  it('devolve 0 depois do último troço', () => {
    expect(profile([1, 2])(5)).toBe(0);
  });
});

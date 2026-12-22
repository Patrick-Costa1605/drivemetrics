/** Invariantes e casos de estrada do motor que não estavam cobertos: dropout, fixes fora de ordem, iOS, velocidade em falta. */
import { describe, expect, it, vi } from 'vitest';
import { basisOf } from '../src/sensors/calibration';
import { SensorEngine } from '../src/sensors/engine';
import { SpeedFilter } from '../src/sensors/fusion';
import type { RawMotion, RawPosition, Vec3 } from '../src/sensors/types';
import { dot, G } from '../src/sensors/vector';
import { rig } from './helpers';
import { MOUNTS, profile, T0, world } from './synthetic';

const LAT = 41.16;
const fixAt = (t: number, north: number, speed: number | null, accuracy = 5): RawPosition => ({
  t,
  lat: LAT + north / 111_320,
  lon: -7.78,
  speed,
  heading: null,
  accuracy,
});

const negate = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
const asIOS = (m: RawMotion): RawMotion => ({
  ...m,
  acceleration: m.acceleration && negate(m.acceleration),
  accelerationIncludingGravity: negate(m.accelerationIncludingGravity),
});

describe('sinal do iOS em andamento', () => {
  const launch = profile([3, 0], [6, 3], [5, 0], [6, -3]);

  it.each([
    ['com orientação e aceleração linear', { orientation: true, linear: true }, false],
    ['sem orientação (só o isIOS)', { orientation: false, linear: true }, true],
    ['sem aceleração linear', { orientation: true, linear: false }, false],
  ])('%s: acelerar é gy > 0 e travar é gy < 0', (_, sensors, flip) => {
    const w = world({ accel: launch, ...sensors });
    // O construtor recebe o isIOS; com orientação o motor tem de o descobrir sozinho.
    Object.assign(w.engine, { flipSign: flip });
    const original = w.engine.motion.bind(w.engine);
    w.engine.motion = (m) => original(asIOS(m));
    w.run(2.5);
    expect(w.engine.calibrate().ok).toBe(true);
    w.run(6);
    expect(w.engine.state.gy).toBeCloseTo(3 / G, 1);
    // O alinhamento pelo GPS esconderia um sinal errado rodando a frente 180°.
    expect(dot(basisOf(w.engine.getCalibration()!).forward, MOUNTS.retrato.forward)).toBeGreaterThan(0.99);
    w.run(8);
    expect(w.engine.state.gy).toBeCloseTo(-3 / G, 1);
  });
});

describe('tempo e ordem dos eventos', () => {
  it('não lê o relógio: corre com Date.now e performance.now a falhar', () => {
    const boom = () => {
      throw new Error('o motor leu o relógio');
    };
    const spies = [vi.spyOn(Date, 'now').mockImplementation(boom), vi.spyOn(performance, 'now').mockImplementation(boom)];
    try {
      const { engine, run } = world({ accel: profile([3, 0], [5, 3]) });
      run(2.5);
      engine.calibrate();
      run(6);
      expect(engine.state.speed).toBeGreaterThan(10);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });

  it('ignora fixes repetidos ou anteriores ao último', () => {
    const e = new SensorEngine();
    const seen: number[] = [];
    e.onFix((t) => seen.push(t));
    e.position(fixAt(1000, 0, 10));
    e.position(fixAt(3000, 20, 10));
    e.position(fixAt(2000, 500, 40));
    e.position(fixAt(3000, 500, 40));
    expect(seen).toEqual([1000, 3000]);
    expect(e.state.lat).toBeCloseTo(LAT + 20 / 111_320, 8);
    expect(e.state.speed).toBeCloseTo(10, 1);
  });
});

describe('perda de GPS', () => {
  const driven = () => {
    const f = new SpeedFilter();
    for (let t = 20; t <= 5000; t += 20) {
      f.step(t, 0);
      if (t % 1000 === 0) f.fix(t, 10);
    }
    return f;
  };

  it('passados 3 s sem fix deixa de integrar o acelerómetro', () => {
    const f = driven();
    for (let t = 5020; t <= 8000; t += 20) f.step(t, 2);
    expect(f.speed).toBeCloseTo(16, 0);
    const frozen = f.speed;
    for (let t = 8020; t <= 30_000; t += 20) f.step(t, 2);
    expect(f.speed).toBeCloseTo(frozen, 6);
  });

  it('a travar sem GPS a velocidade não fica negativa', () => {
    const f = driven();
    for (let t = 5020; t <= 8000; t += 20) {
      f.step(t, -9);
      expect(f.speed).toBeGreaterThanOrEqual(0);
    }
    expect(f.speed).toBe(0);
  });

  it('deixa de extrapolar a posição ao fim de 3 s', () => {
    const { engine, run } = world({ accel: profile([3, 0], [6, 3]), dropout: (t) => t > 14 });
    run(2.5);
    engine.calibrate();
    run(15);
    const { lat, lon } = engine.state;
    run(10);
    expect(engine.state.speed).toBeGreaterThan(15);
    expect([engine.state.lat, engine.state.lon]).toEqual([lat, lon]);
    expect(engine.state.gpsFresh).toBe(false);
  });
});

describe('GPS sem velocidade (speed: null)', () => {
  it('deriva a velocidade do deslocamento', () => {
    const e = new SensorEngine();
    for (let i = 0; i < 10; i++) e.position(fixAt(i * 1000, i * 15, null));
    expect(e.state.speed).toBeCloseTo(15, 0);
  });

  it('parado, o ruído dentro da incerteza não é movimento', () => {
    const e = new SensorEngine();
    for (let i = 0; i < 30; i++) e.position(fixAt(i * 1000, i % 2 ? 2 : -2, null, 10));
    expect(e.state.speed).toBe(0);
    expect(e.state.distance).toBe(0);
  });

  // Regressão: o primeiro fix costuma ser grosseiro (rede/wifi) e a correção para o fix de
  // GPS era lida como movimento (~1400 km/h com o carro parado).
  it('a correção de um primeiro fix grosseiro não é velocidade', () => {
    const e = new SensorEngine();
    e.position(fixAt(0, 800, null, 1500));
    e.position(fixAt(1000, 0, null, 5));
    expect(e.state.speed).toBeLessThan(10);
  });
});

describe('calibração e viés', () => {
  it('recusa calibrar em movimento', () => {
    const { engine, run } = world({ accel: profile([3, 0], [5, 3]) });
    run(12);
    const r = engine.calibrate();
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('movimento') });
    expect(engine.state.calibrated).toBe(false);
  });

  it('parado depois de andar, aprende o viés novo e o medidor volta a zero', () => {
    let biased = false;
    const w = world({ accel: profile([3, 0], [6, 3], [5, 0], [6, -3]), noise: 0.05, vibration: 0.1 });
    const original = w.engine.motion.bind(w.engine);
    // O viés só aparece já parado (no eixo da frente, −Z em retrato): só o repouso o pode aprender.
    w.engine.motion = (m) =>
      original(biased ? { ...m, acceleration: [m.acceleration![0], m.acceleration![1], m.acceleration![2] - 0.5] } : m);
    w.run(2.5);
    w.engine.calibrate();
    w.run(30);
    expect(w.engine.state.stationary).toBe(true);
    biased = true;
    w.run(30);
    expect(w.engine.state.headingAligned).toBe(true);
    expect(w.engine.state.stationary).toBe(true);
    // Sem correção seria 0,5 / g ≈ 0,051.
    expect(Math.abs(w.engine.state.gy)).toBeLessThan(0.015);
  });

  it('trocar de fonte limpa calibração, velocidade e distância', () => {
    const { engine, run } = rig(T0);
    run(2);
    engine.calibrate();
    run(40);
    expect(engine.state.distance).toBeGreaterThan(100);
    engine.reset();
    expect(engine.getCalibration()).toBeNull();
    expect(engine.state).toMatchObject({ speed: 0, distance: 0, calibrated: false, headingAligned: false, lat: null });
    // A fonte nova pode ter um relógio anterior ao da antiga.
    engine.position(fixAt(1000, 0, 7));
    expect(engine.state.speed).toBeCloseTo(7, 0);
  });
});

describe('fixes muito atrasados', () => {
  // Regressão: um fix mais antigo do que o histórico era comparado com a velocidade de agora;
  // três seguidos venciam a rejeição de outliers. device.ts aceita carimbos até 10 s atrás.
  it('fixes com 6 s de atraso não puxam a velocidade atual para a antiga', () => {
    const f = new SpeedFilter();
    let v = 0;
    for (let t = 20; t <= 14_000; t += 20) {
      v += 1 * 0.02;
      f.step(t, 1);
      // fixes em tempo real até aos 8 s; depois atrasam-se
      if (t % 1000 === 0 && t <= 11_000) f.fix(t, v);
    }
    const before = f.speed;
    f.fix(8000 - 1, 8);
    f.fix(8000 + 1, 8);
    f.fix(8000 + 2, 8);
    expect(Math.abs(f.speed - before)).toBeLessThan(1);
  });

  it('um fix anterior a todo o histórico é recusado', () => {
    const f = new SpeedFilter();
    for (let t = 20; t <= 30_000; t += 20) {
      f.step(t, 0);
      if (t % 1000 === 0) f.fix(t, 10);
    }
    for (const t of [15_000, 16_000, 17_000, 18_000]) expect(f.fix(t, 30)).toBe(false);
    expect(f.speed).toBeCloseTo(10, 1);
  });
});

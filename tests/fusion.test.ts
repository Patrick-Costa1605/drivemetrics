import { describe, expect, it } from 'vitest';
import { basisOf, createCalibration, toVehicle, YawAligner } from '../src/sensors/calibration';
import { SensorEngine } from '../src/sensors/engine';
import { Attitude, legacyRates, SpeedFilter } from '../src/sensors/fusion';
import type { Vec3 } from '../src/sensors/types';
import { cross, dot, G, norm, normalize, scale, sub } from '../src/sensors/vector';
import { MOUNTS, profile, world } from './synthetic';

/** graus entre a frente estimada e a verdadeira */
const headingError = (engine: SensorEngine, forward: Vec3) =>
  (Math.acos(Math.min(1, dot(basisOf(engine.getCalibration()!).forward, forward))) * 180) / Math.PI;

/** parado 3 s, arranque de 6 s a 3 m/s², cruzeiro, travagem */
const launch = profile([3, 0], [6, 3], [5, 0], [6, -3]);

describe('invariantes da base', () => {
  it('é ortonormal e direita para qualquer gravidade', () => {
    let seed = 1;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 200; i++) {
      const g = scale(normalize([r(), r(), r()]), G);
      const c = createCalibration(g);
      const b = basisOf({ ...c, yaw: r() * Math.PI });
      for (const v of [b.right, b.forward, b.up]) expect(norm(v)).toBeCloseTo(1, 8);
      expect(dot(b.right, b.forward)).toBeCloseTo(0, 8);
      expect(dot(b.forward, b.up)).toBeCloseTo(0, 8);
      expect(norm(sub(b.right, cross(b.forward, b.up)))).toBeCloseTo(0, 8);
      expect(toVehicle(b, g)[2]).toBeCloseTo(G, 6);
    }
  });
});

describe.each(Object.entries(MOUNTS))('telemóvel %s', (_, m) => {
  it('calibra, alinha no primeiro arranque e mede as forças no referencial do carro', () => {
    const { engine, run } = world({ mount: m, accel: launch });
    run(2.5);
    expect(engine.calibrate().ok).toBe(true);
    expect(dot(basisOf(engine.getCalibration()!).up, m.up)).toBeGreaterThan(0.999);
    let alignedAt = 0;
    let peak = 0;
    run(8.5, () => {
      if (!alignedAt && engine.state.headingAligned) alignedAt = engine.state.t;
      peak = Math.max(peak, engine.state.gy);
    });
    // O arranque começa aos 3 s: alinhado em menos de 5 s.
    expect((alignedAt - 1_700_000_000_000) / 1000 - 3).toBeLessThan(5);
    expect(headingError(engine, m.forward)).toBeLessThan(3);
    expect(engine.state.alignment).toBeGreaterThanOrEqual(0.5);
    run(8);
    expect(engine.state.gy).toBeCloseTo(-3 / G, 1);
    expect(Math.abs(engine.state.gx)).toBeLessThan(0.05);
  });
});

describe('confiança no alinhamento', () => {
  it('um único arranque fraco não a leva a 1, e evidência repetida aumenta-a', () => {
    const a = new YawAligner();
    expect(a.confidence).toBe(0);
    a.push([0, 1.2], [0, 1.2]);
    expect(a.confidence).toBeLessThan(0.2);
    expect(a.push([0, 1.2], [0, 1.2])).toBeNull();
    for (let i = 0; i < 20; i++) a.push([0, 3], [0, 3]);
    expect(a.confidence).toBeGreaterThan(0.9);
  });

  it('medições incoerentes com o GPS não dão confiança', () => {
    const a = new YawAligner();
    for (let i = 0; i < 40; i++) a.push([Math.sin(i * 2.4) * 3, Math.cos(i * 2.4) * 3], [0, 3]);
    expect(a.confidence).toBeLessThan(0.3);
  });

  it('a calibração persiste e é reposta; dados corrompidos são recusados', () => {
    const first = world({ accel: launch });
    first.run(2.5);
    first.engine.calibrate();
    first.run(12);
    const saved = JSON.parse(JSON.stringify(first.engine.getCalibration()));
    const other = new SensorEngine();
    other.setCalibration(saved);
    expect(other.state.headingAligned).toBe(true);
    expect(other.state.alignment).toBeGreaterThanOrEqual(0.5);
    other.setCalibration({ gravity: [0, 0, 0] } as never);
    expect(other.state.calibrated).toBe(false);
  });
});

describe('compensação de inclinação sem event.acceleration', () => {
  // Plano, depois entra numa subida de 6° (≈ 10 %) a velocidade constante.
  const hill = (t: number) => Math.min(6, Math.max(0, (t - 14) * 2));
  const accel = profile([3, 0], [5, 3]);

  it.each([
    ['com orientação', { orientation: true, gyro: true }],
    ['só com orientação', { orientation: true, gyro: false }],
    ['só com giroscópio', { orientation: false, gyro: true }],
  ])('%s, uma rampa não é uma aceleração', (_, sensors) => {
    const { engine, run } = world({ accel, pitch: hill, linear: false, ...sensors });
    run(2.5);
    engine.calibrate();
    run(11);
    expect(engine.state.headingAligned).toBe(true);
    let worst = 0;
    run(12, () => {
      if (engine.state.t > 1_700_000_015_000) worst = Math.max(worst, Math.abs(engine.state.gy));
    });
    // Sem compensação seria sin 6° ≈ 0,10 g.
    expect(worst).toBeLessThan(0.04);
    expect(engine.state.pitch).toBeCloseTo(6, 0);
  });

  it('sem giroscópio nem orientação a rampa aparece (limitação assumida)', () => {
    const { engine, run } = world({ accel, pitch: hill, linear: false, orientation: false, gyro: false });
    run(2.5);
    engine.calibrate();
    run(11);
    let peak = 0;
    run(12, () => (peak = Math.max(peak, engine.state.gy)));
    // O viés do Kalman acaba por absorver parte, mas só ao fim de muitos segundos.
    expect(peak).toBeGreaterThan(0.06);
  });

  it('deteta a ordem antiga dos eixos do giroscópio pela orientação', () => {
    for (const legacy of [false, true]) {
      const a = new Attitude();
      for (let i = 0; i < 100; i++) {
        const theta = 0.3 * Math.sin(i / 10);
        const rate: Vec3 = [(0.3 * Math.cos(i / 10)) / 0.2, 0, 0];
        // legacyRates converte [α,β,γ] antigos em XYZ; aqui faz-se o inverso.
        const reported: Vec3 = legacy ? [rate[2], rate[0], rate[1]] : rate;
        if (legacy) expect(legacyRates(reported)).toEqual(rate);
        a.orientation(i * 20, [0, Math.sin(theta), Math.cos(theta)], reported);
      }
      expect(a.legacy).toBe(legacy);
    }
  });
});

describe('Kalman de velocidade', () => {
  it('não diverge com ruído, viés e atraso, e estima o viés', () => {
    const accel = (t: number) => (t < 3 ? 0 : t < 9 ? 3 : 1.5 * Math.sin(t / 3));
    const { engine, truth, run } = world({ accel, noise: 0.5, vibration: 1, bias: 0.3 });
    run(2.5);
    engine.calibrate();
    run(20);
    let sum = 0;
    let n = 0;
    let worst = 0;
    run(120, () => {
      const e = engine.state.speed - truth.v;
      sum += e * e;
      n++;
      worst = Math.max(worst, Math.abs(e));
      expect(engine.state.speed).toBeGreaterThanOrEqual(0);
    });
    expect(Math.sqrt(sum / n)).toBeLessThan(0.25);
    expect(worst).toBeLessThan(0.8);
  });

  it('sem GPS mantém a velocidade, aumenta a incerteza e recupera', () => {
    const { engine, truth, run } = world({ accel: launch, bias: 0.3, dropout: (t) => t > 12 && t < 42 });
    run(2.5);
    engine.calibrate();
    run(9.5);
    const before = engine.state.speed;
    const sigma = engine.state.speedSigma;
    run(12);
    expect(engine.state.gpsFresh).toBe(false);
    run(18);
    expect(engine.state.speed).toBeLessThan(before + 3);
    expect(engine.state.speed).toBeGreaterThan(0);
    expect(engine.state.speedSigma).toBeGreaterThan(sigma * 5);
    run(5);
    expect(Math.abs(engine.state.speed - truth.v)).toBeLessThan(0.6);
  });

  it('rejeita um fix absurdo isolado', () => {
    const { engine, truth, run } = world({ accel: launch, corrupt: (t, v) => (t > 11.5 && t < 12.5 ? 80 : v) });
    run(2.5);
    engine.calibrate();
    let worst = 0;
    run(12, () => (worst = Math.max(worst, engine.state.speed - truth.v)));
    expect(worst).toBeLessThan(1.5);
  });

  it('mas aceita a nova velocidade se as rejeições se repetirem', () => {
    const f = new SpeedFilter();
    for (let t = 20; t <= 5000; t += 20) f.step(t, 0);
    for (let t = 1000; t <= 5000; t += 1000) f.fix(t, 10);
    expect(f.fix(5100, 30)).toBe(false);
    expect(f.fix(5200, 30)).toBe(false);
    expect(f.fix(5300, 30)).toBe(true);
    expect(f.speed).toBeCloseTo(30, 0);
  });

  it('um fix atrasado corrige o instante em que foi medido', () => {
    const f = new SpeedFilter();
    f.step(1, 0);
    f.fix(1, 0);
    // 2 m/s² durante 2 s; o fix de t=1 s (2 m/s) só chega aos 2 s.
    for (let t = 20; t <= 2000; t += 20) f.step(t, 2);
    f.fix(1000, 2);
    expect(f.speed).toBeCloseTo(4, 1);
  });

  it('parado com vibração: velocidade 0, repouso e posição sem deriva', () => {
    const { engine, run } = world({ vibration: 0.5, bias: 0.2, gpsSigma: 0.3 });
    run(2.5);
    engine.calibrate();
    run(30, () => {
      expect(engine.state.speed).toBe(0);
      expect(Math.hypot(engine.state.gx, engine.state.gy)).toBeLessThan(0.05);
    });
    expect(engine.state.stationary).toBe(true);
    expect(engine.state.distance).toBe(0);
  });

  it('distância fundida próxima da verdadeira e monótona', () => {
    const twice = profile([3, 0], [6, 3], [5, 0], [6, -3], [4, 0], [6, 3], [10, 0]);
    const { engine, truth, run } = world({ accel: twice });
    run(2.5);
    engine.calibrate();
    run(21);
    // Medida já com a frente alinhada.
    const [d0, t0] = [engine.state.distance, truth.distance];
    let last = d0;
    run(16, () => {
      expect(engine.state.distance).toBeGreaterThanOrEqual(last);
      last = engine.state.distance;
    });
    const real = truth.distance - t0;
    expect(Math.abs(engine.state.distance - d0 - real) / real).toBeLessThan(0.02);
  });

  it('um salto de posição (restart) não conta como distância nem prende o filtro', () => {
    const engine = new SensorEngine();
    for (let i = 0; i < 6; i++) engine.position({ t: 1000 * i, lat: 41.16 + i * 0.0002, lon: -7.78, speed: 22, heading: 0, accuracy: 5 });
    const before = engine.state.distance;
    engine.position({ t: 6000, lat: 41.14, lon: -7.74, speed: 0, heading: null, accuracy: 5 });
    expect(engine.state.speed).toBe(0);
    expect(engine.state.lat).toBeCloseTo(41.14);
    expect(engine.state.distance).toBe(before);
  });

  it('interpola a posição entre fixes', () => {
    const { engine, truth, run } = world({ accel: launch });
    run(2.5);
    engine.calibrate();
    run(9);
    let worst = 0;
    run(3, () => {
      worst = Math.max(worst, Math.abs((engine.state.lat! - 41.16) * 111_320 - truth.north));
    });
    // A 18 m/s, sem interpolação o erro chegaria a ~23 m.
    expect(worst).toBeLessThan(3);
  });
});

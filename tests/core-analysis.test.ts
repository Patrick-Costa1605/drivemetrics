/** Troço, drag e travagem quando as coisas correm mal. */
import { describe, expect, it } from 'vitest';
import { BrakeTimer } from '../src/analysis/braking';
import { DragTimer } from '../src/analysis/drag';
import { StageTimer } from '../src/analysis/stage';
import type { StoredSample } from '../src/storage/db';
import { world } from './synthetic';

const G = 9.80665;
const at = (north: number, east = 0): [number, number] => [
  41.16 + north / 111_320,
  -7.78 + east / (111_320 * Math.cos((41.16 * Math.PI) / 180)),
];

/** Passagem em reta para norte: parado 3 s, depois velocidade constante. */
function pass(speed: number, length = 1000): StoredSample[] {
  const out: StoredSample[] = [];
  for (let i = 0; ; i++) {
    const s = Math.max(0, i / 10 - 3) * speed;
    const [lat, lon] = at(Math.min(s, length));
    out.push({ t: i * 100, lat, lon, speed: i > 30 && s < length ? speed : 0, gx: 0, gy: 0, pitch: 0, roll: 0, cal: true });
    if (s >= length + 5) return out;
  }
}

function armed(speed = 15) {
  const timer = new StageTimer();
  timer.setReference(StageTimer.buildTrack(pass(speed)));
  timer.arm();
  return timer;
}
const feed = (timer: StageTimer, samples: StoredSample[]) => samples.forEach((x) => timer.sample(x.t, x.lat, x.lon, x.speed));

describe('troço', () => {
  // Regressão: a chegada dispara 10 m antes do fim e comparava com o tempo total (−0,6 s).
  it('repetir a referência exatamente dá delta final ≈ 0', () => {
    const timer = armed();
    feed(timer, pass(15));
    expect(timer.state.phase).toBe('done');
    expect(Math.abs(timer.state.delta!)).toBeLessThan(0.15);
    expect(timer.state.total).toBeCloseTo(1000 / 15, 0);
  });

  it('um desvio curto para fora do trajeto não aborta a passagem', () => {
    const timer = armed();
    const run = pass(15);
    feed(timer, run.slice(0, 200));
    for (const x of run.slice(200, 240)) {
      timer.sample(x.t, x.lat, at(0, 100)[1], x.speed);
    }
    feed(timer, run.slice(240));
    expect(timer.state.phase).toBe('done');
  });

  // Regressão: depois de um túnel o carro reaparecia para lá de LOOK_AHEAD_M e a passagem
  // era abortada com "Saíste do trajeto".
  it('retoma depois de 15 s sem GPS a seguir o trajeto', () => {
    const timer = armed();
    const run = pass(15);
    feed(timer, run.slice(0, 200));
    const frozen = run[199];
    for (const x of run.slice(200, 350)) timer.sample(x.t, frozen.lat, frozen.lon, x.speed);
    feed(timer, run.slice(350));
    expect(timer.state.message).toBeNull();
    expect(timer.state.phase).toBe('done');
  });

  it('parado no trajeto demasiado tempo, a passagem é abandonada', () => {
    const timer = armed();
    const run = pass(15);
    feed(timer, run.slice(0, 200));
    const stop = run[199];
    // limite: 3 × referência (≈ 67 s) + 60 s
    for (let t = stop.t; t < 250_000; t += 100) timer.sample(t, stop.lat, stop.lon, 0);
    expect(timer.state.phase).toBe('running');
    for (let t = 250_000; t < 290_000; t += 100) timer.sample(t, stop.lat, stop.lon, 0);
    expect(timer.state).toMatchObject({ phase: 'idle', message: 'Passagem abandonada.' });
  });

  it('um atalho depois de uma paragem sem falha de GPS continua a abortar', () => {
    const timer = armed();
    const run = pass(15);
    feed(timer, run.slice(0, 200));
    for (let i = 200; i < 300; i++) timer.sample(i * 100, ...at(600, i - 100), 15);
    expect(timer.state.message).toContain('trajeto');
  });

  it('sem posição não parte nem conta', () => {
    const timer = armed();
    for (let t = 0; t < 5000; t += 100) timer.sample(t, null, null, 20);
    expect(timer.state).toMatchObject({ phase: 'armed', elapsed: 0 });
  });
});

describe('drag abortado', () => {
  /** v(s) em m/s, amostrado a 50 Hz com fixes a 1 Hz. */
  const drive = (d: DragTimer, seconds: number, a: (s: number) => number) => {
    let v = 0;
    for (let t = 0; t <= seconds * 1000; t += 20) {
      const g = a(t / 1000) / G;
      v = Math.max(0, v + a(t / 1000) * 0.02);
      d.sample(t, v > 0 ? g : 0, v);
      if (t % 1000 === 500) d.fix(t, v);
    }
  };

  it('levantar o pé antes dos 30 km/h anula a tentativa, sem parciais', () => {
    const d = new DragTimer();
    d.arm(0, true);
    drive(d, 8, (s) => (s < 1 ? 0 : s < 3 ? 3 : -3));
    expect(d.state).toMatchObject({ phase: 'idle', splits: {} });
    expect(d.state.message).toContain('abortada');
  });

  it('cancelar a meio: amostras e fixes seguintes não a ressuscitam', () => {
    const d = new DragTimer();
    d.arm(0, true);
    drive(d, 3, (s) => (s < 1 ? 0 : 3));
    expect(d.state.phase).toBe('running');
    d.reset();
    d.sample(3100, 0.4, 8);
    d.fix(3200, 8);
    expect(d.state).toMatchObject({ phase: 'idle', splits: {}, curve: [] });
  });

  it('um fix repetido ou fora de ordem não altera os parciais', () => {
    const d = new DragTimer();
    d.arm(0, true);
    drive(d, 6, (s) => (s < 1 ? 0 : 3));
    const splits = { ...d.state.splits };
    expect(splits[30]).toBeGreaterThan(0);
    d.fix(3500, 0);
    d.fix(5500, 0);
    expect(d.state.phase).toBe('running');
    expect(d.state.splits).toEqual(splits);
  });
});

describe('travagem sem GPS', () => {
  it('se a paragem não se confirma por falta de GPS, a mensagem diz isso', () => {
    const b = new BrakeTimer();
    b.arm(30, true);
    b.fix(0, 30);
    // sem mais fixes: a velocidade fundida congela nos 12 m/s
    for (let t = 20; t < 6000; t += 20) b.sample(t, t < 3500 ? -0.6 : 0, t < 3500 ? 30 - t / 200 : 12, 0);
    expect(b.state.message).toContain('Sem GPS');
  });

  // Só se testa a perda de ~3 s: se o carro não parar até 3 s após o último fix, a velocidade
  // fundida congela (invariante 5) e a tentativa é recusada como "interrompida".
  it('sem o fix final, fecha sozinha e mede a distância face à verdade', () => {
    const accel = (t: number) => (t < 3 ? 0 : t < 13 ? 3.2 : t < 16 ? 0 : -8);
    const { engine, truth, run } = world({ accel, seed: 11, bias: 0.2, noise: 0.3, dropout: (t) => t > 17 });
    run(2.5);
    engine.calibrate();
    run(9.5);
    const b = new BrakeTimer();
    engine.onSample((s) => b.sample(s.t, s.gy, s.speed, s.distance));
    engine.onFix((t, v) => b.fix(t, v));
    expect(b.arm(engine.state.speed, true)).toBe(true);
    let from: number | null = null;
    run(16, () => {
      if (from === null && truth.t > 16 && truth.v * 3.6 <= 100) from = truth.distance;
    });
    expect(b.state.phase).toBe('done');
    expect(Math.abs(b.state.distance - (truth.distance - from!))).toBeLessThan(3);
  });
});

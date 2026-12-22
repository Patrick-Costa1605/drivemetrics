/** Gravador e recuperação: o que fica em disco quando algo corre mal. */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveState, RawPosition } from '../src/sensors/types';

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock('../src/storage/db');
  vi.stubGlobal('indexedDB', new IDBFactory());
});

const load = async () => ({ ...(await import('../src/storage/recorder')), db: await import('../src/storage/db') });

const T0 = 1_700_000_000_000;
const state = (t: number, patch: Partial<LiveState> = {}) =>
  ({ t, lat: 41, lon: -8, speed: 10, gx: 0, gy: 0.2, pitch: 0, roll: 0, calibrated: true, distance: 0, alt: null, gpsFresh: true, ...patch }) as LiveState;
const position = (t: number, lat: number): RawPosition => ({ t, lat, lon: -8, speed: 10, heading: 0, accuracy: 5 });

describe('recuperação de sessões interrompidas', () => {
  it('fecha a sessão no instante da última amostra gravada, sem perder os totais', async () => {
    const { Recorder, recoverSessions, db } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    for (let i = 1; i <= 100; i++) r.sample(state(T0 + i * 100, { gy: 0.3 }));
    await r.flush(T0 + 10_000);
    // a app é terminada aqui; nunca há stop()
    await recoverSessions();
    const [s] = await db.listSessions();
    expect(s.endedAt).toBe(T0 + 10_000);
    expect(s.stats.maxAccelG).toBeCloseTo(0.3);
    expect(await db.getSamples(s.id)).toHaveLength(100);
  });

  it('uma sessão sem amostras fica fechada com duração zero, e as já fechadas não mudam', async () => {
    const { Recorder, recoverSessions, db } = await load();
    const done = new Recorder();
    await done.start(T0, false);
    await done.stop(T0 + 5000);
    await new Recorder().start(T0 + 60_000, true);
    await recoverSessions();
    const [empty, closed] = await db.listSessions();
    expect(empty.endedAt).toBe(T0 + 60_000);
    expect(empty.smoothness).toBeNull();
    expect(closed.endedAt).toBe(T0 + 5000);
  });
});

describe('gravador', () => {
  it('os blocos saem pela ordem de gravação mesmo com mais de dez', async () => {
    const { Recorder, db } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    for (let i = 1; i <= 12; i++) {
      r.sample(state(T0 + i * 100));
      await r.flush(T0 + i * 100);
    }
    const times = (await db.getSamples(r.session!.id)).map((s) => s.t);
    expect(times).toEqual(Array.from({ length: 12 }, (_, i) => T0 + (i + 1) * 100));
  });

  it('parar duas vezes, ou sem gravar, não cria nem altera sessões', async () => {
    const { Recorder, db } = await load();
    const r = new Recorder();
    expect(await r.stop(T0)).toBeNull();
    await r.start(T0, false);
    const [a, b] = await Promise.all([r.stop(T0 + 1000), r.stop(T0 + 9000)]);
    expect(a!.endedAt).toBe(T0 + 1000);
    expect(b).toBeNull();
    expect((await db.listSessions()).map((s) => s.endedAt)).toEqual([T0 + 1000]);
  });

  it('uma falha de escrita é assinalada e a gravação continua nos blocos seguintes', async () => {
    let fail = true;
    vi.doMock('../src/storage/db', async () => {
      const real = await vi.importActual<typeof import('../src/storage/db')>('../src/storage/db');
      return {
        ...real,
        appendChunk: (...args: Parameters<typeof real.appendChunk>) =>
          fail ? Promise.reject(new Error('quota')) : real.appendChunk(...args),
      };
    });
    const { Recorder, db } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    r.sample(state(T0 + 100));
    await r.flush(T0 + 100);
    expect(r.error).toMatch(/Falha ao gravar/);
    fail = false;
    r.sample(state(T0 + 200));
    await r.flush(T0 + 200);
    expect(await db.getSamples(r.session!.id)).toHaveLength(1);
    // uma sessão nova não herda o aviso
    await r.start(T0 + 1000, false);
    expect(r.error).toBeNull();
  });

  it('fixes imprecisos ou com o carro parado não somam distância', async () => {
    const { Recorder } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    r.fix(10, position(T0, 41));
    r.fix(10, { ...position(T0 + 1000, 41.002), accuracy: 80 });
    r.fix(0.3, position(T0 + 2000, 41.0005));
    expect(r.session!.stats.distance).toBe(0);
    r.fix(10, position(T0 + 3000, 41.0001));
    expect(r.session!.stats.distance).toBeCloseTo(11.1, 0);
  });

  it('depois de um túnel, o percurso plausível sem GPS continua a contar', async () => {
    const { Recorder } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    r.fix(20, position(T0, 41));
    r.fix(20, position(T0 + 30_000, 41.005)); // ~556 m em 30 s
    expect(r.session!.stats.distance).toBeCloseTo(556, -1);
  });

  it('um salto de posição impossível não conta como distância percorrida', async () => {
    const { Recorder } = await load();
    const r = new Recorder();
    await r.start(T0, false);
    r.fix(10, position(T0, 41));
    r.fix(10, position(T0 + 1000, 41.05)); // 5,5 km num segundo
    expect(r.session!.stats.distance).toBeLessThan(100);
  });
});

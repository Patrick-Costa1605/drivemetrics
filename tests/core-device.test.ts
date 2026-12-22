/** Fronteira com o browser: mapeamento de eventos, permissões e wake lock. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceSensorSource, isIOS, requestSensorPermissions } from '../src/sensors/device';
import type { RawMotion, RawOrientation, RawPosition } from '../src/sensors/types';
import { ScreenWakeLock } from '../src/sensors/wakeLock';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NOW = 1_800_000_000_000;

function browser(secure = true) {
  const win = Object.assign(new EventTarget(), { isSecureContext: secure });
  let success!: (p: unknown) => void;
  let failure!: (e: unknown) => void;
  const geolocation = {
    watchPosition: vi.fn((ok, ko) => {
      success = ok;
      failure = ko;
      return 42;
    }),
    clearWatch: vi.fn(),
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { geolocation });
  const motion: RawMotion[] = [];
  const orientation: RawOrientation[] = [];
  const fixes: RawPosition[] = [];
  const errors: string[] = [];
  const listener = {
    motion: (m: RawMotion) => motion.push(m),
    orientation: (o: RawOrientation) => orientation.push(o),
    position: (p: RawPosition) => fixes.push(p),
    error: (e: string) => errors.push(e),
  };
  const emit = (type: string, data: object) => win.dispatchEvent(Object.assign(new Event(type), data));
  return {
    listener, motion, orientation, fixes, errors, emit, geolocation,
    gps: (timestamp: number) =>
      success({ timestamp, coords: { latitude: 1, longitude: 2, speed: 3, heading: 4, accuracy: 5, altitude: 6 } }),
    gpsError: (code: number) => failure({ code, PERMISSION_DENIED: 1 }),
  };
}

const xyz = (x: number | null, y: number | null, z: number | null) => ({ x, y, z });

describe('DeviceSensorSource', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('mapeia DeviceMotion: eixos, e rotationRate em graus/s para rad/s em X, Y, Z', () => {
    const b = browser();
    new DeviceSensorSource().start(b.listener);
    b.emit('devicemotion', {
      accelerationIncludingGravity: xyz(1, 2, 3),
      acceleration: xyz(4, 5, 6),
      rotationRate: { alpha: 180, beta: 90, gamma: -45 },
    });
    expect(b.motion).toEqual([
      {
        t: NOW,
        accelerationIncludingGravity: [1, 2, 3],
        acceleration: [4, 5, 6],
        angularVelocity: [Math.PI, Math.PI / 2, -Math.PI / 4],
      },
    ]);
  });

  it('campos em falta passam a null; sem gravidade o evento é descartado', () => {
    const b = browser();
    new DeviceSensorSource().start(b.listener);
    b.emit('devicemotion', { accelerationIncludingGravity: xyz(null, 2, 3), acceleration: null, rotationRate: null });
    b.emit('devicemotion', { accelerationIncludingGravity: null, acceleration: null, rotationRate: null });
    expect(b.motion).toHaveLength(0);
    b.emit('devicemotion', {
      accelerationIncludingGravity: xyz(0, 9.8, 0),
      acceleration: xyz(null, null, null),
      rotationRate: { alpha: null, beta: null, gamma: null },
    });
    expect(b.motion[0]).toMatchObject({ acceleration: null, angularVelocity: null });
    b.emit('deviceorientation', { beta: null, gamma: null });
    b.emit('deviceorientation', { beta: 0, gamma: 0 });
    expect(b.orientation).toEqual([{ t: NOW, beta: 0, gamma: 0 }]);
  });

  it('mantém o instante da medição do GPS; só o substitui se for de outra época', () => {
    const b = browser();
    new DeviceSensorSource().start(b.listener);
    b.gps(NOW - 900);
    b.gps(12_345);
    expect(b.fixes.map((f) => f.t)).toEqual([NOW - 900, NOW]);
    expect(b.fixes[0]).toMatchObject({ lat: 1, lon: 2, speed: 3, heading: 4, accuracy: 5, altitude: 6 });
    expect(b.geolocation.watchPosition.mock.calls[0]).toHaveLength(3);
  });

  it('distingue permissão de localização recusada de falta de sinal, e avisa fora de HTTPS', () => {
    const b = browser(false);
    new DeviceSensorSource().start(b.listener);
    b.gpsError(1);
    b.gpsError(3);
    expect(b.errors[0]).toContain('HTTPS');
    expect(b.errors[1]).toContain('recusada');
    expect(b.errors[2]).toContain('Sem sinal');
  });

  it('stop() desliga tudo e um segundo start() não duplica eventos', () => {
    const b = browser();
    const source = new DeviceSensorSource();
    source.start(b.listener);
    source.start(b.listener);
    b.emit('deviceorientation', { beta: 1, gamma: 1 });
    expect(b.orientation).toHaveLength(1);
    source.stop();
    b.emit('deviceorientation', { beta: 1, gamma: 1 });
    b.emit('devicemotion', { accelerationIncludingGravity: xyz(0, 0, 9.8), acceleration: null, rotationRate: null });
    expect(b.orientation).toHaveLength(1);
    expect(b.motion).toHaveLength(0);
    expect(b.geolocation.clearWatch).toHaveBeenCalledTimes(2);
  });
});

describe('permissões dos sensores', () => {
  const grant = (value: string) => vi.fn(() => Promise.resolve(value));

  it('pede movimento e orientação de forma síncrona, ainda dentro do toque (iOS)', async () => {
    const motion = grant('granted');
    const orientation = grant('granted');
    vi.stubGlobal('window', { DeviceMotionEvent: { requestPermission: motion }, DeviceOrientationEvent: { requestPermission: orientation } });
    const pending = requestSensorPermissions();
    // Antes de qualquer await: o Safari recusa pedidos fora do gesto.
    expect(motion).toHaveBeenCalledOnce();
    expect(orientation).toHaveBeenCalledOnce();
    expect(await pending).toEqual({ ok: true });
  });

  it('sem requestPermission (Android) segue; recusa e erro são explicados', async () => {
    vi.stubGlobal('window', { DeviceMotionEvent: {}, DeviceOrientationEvent: undefined });
    expect(await requestSensorPermissions()).toEqual({ ok: true });
    vi.stubGlobal('window', { DeviceMotionEvent: { requestPermission: grant('denied') } });
    expect(await requestSensorPermissions()).toMatchObject({ ok: false, reason: expect.stringContaining('recusada') });
    vi.stubGlobal('window', { DeviceMotionEvent: { requestPermission: () => Promise.reject(new Error('gesture')) } });
    expect(await requestSensorPermissions()).toMatchObject({ ok: false, reason: expect.stringContaining('pedir') });
  });

  it('reconhece o iPad que se anuncia como Mac', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 });
    expect(isIOS()).toBe(false);
  });
});

describe('wake lock', () => {
  function screen() {
    const locks: { released: boolean; release: () => Promise<void> }[] = [];
    const request = vi.fn(async () => {
      const lock = {
        released: false,
        release: async () => {
          lock.released = true;
        },
      };
      locks.push(lock);
      return lock;
    });
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { wakeLock: { request } });
    const show = async (state: string) => {
      doc.visibilityState = state;
      doc.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 0));
    };
    const held = () => locks.filter((l) => !l.released).length;
    return { locks, request, show, held };
  }

  it('volta a pedir o lock ao regressar à app, mas não depois de libertado', async () => {
    const s = screen();
    const w = new ScreenWakeLock();
    await w.acquire();
    s.locks[0].released = true; // o browser liberta ao ocultar
    await s.show('hidden');
    expect(s.request).toHaveBeenCalledTimes(1);
    await s.show('visible');
    expect(s.held()).toBe(1);
    await w.release();
    expect(s.held()).toBe(0);
    await s.show('visible');
    expect(s.request).toHaveBeenCalledTimes(2);
  });

  it('libertar com o pedido pendente não deixa o ecrã preso', async () => {
    const s = screen();
    const w = new ScreenWakeLock();
    const pending = w.acquire();
    await w.release();
    await pending;
    expect(s.held()).toBe(0);
  });

  it('um pedido recusado não rebenta com a gravação', async () => {
    vi.stubGlobal('navigator', { wakeLock: { request: () => Promise.reject(new Error('low battery')) } });
    await expect(new ScreenWakeLock().acquire()).resolves.toBeUndefined();
  });

  // Regressão: dois acquire() seguidos criavam dois locks e release() só libertava um.
  it('dois acquire() seguidos não deixam um lock órfão', async () => {
    const s = screen();
    const w = new ScreenWakeLock();
    await Promise.all([w.acquire(), w.acquire()]);
    await w.release();
    expect(s.held()).toBe(0);
  });
});

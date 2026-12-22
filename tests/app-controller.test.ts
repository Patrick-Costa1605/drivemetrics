/** Ciclo de vida no controlador: gravação, cancelamentos, alertas, wake lock e sensores reais. */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveState } from '../src/sensors/types';

type Controller = (typeof import('../src/app/controller'))['controller'];

let live: Controller | null = null;
let stored: Map<string, string>;
let locks: { released: boolean }[];
let windowListeners: Map<string, Set<(e: unknown) => void>>;
let documentListeners: (() => void)[];
let fakeDocument: { visibilityState: string; documentElement: { dataset: Record<string, string> }; addEventListener: unknown };

const storage = () => ({
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  stored = new Map();
  locks = [];
  windowListeners = new Map();
  documentListeners = [];
  fakeDocument = {
    visibilityState: 'visible',
    documentElement: { dataset: {} },
    addEventListener: (_: string, fn: () => void) => documentListeners.push(fn),
  };
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('navigator', {
    userAgent: 'node',
    platform: 'node',
    geolocation: { watchPosition: () => 1, clearWatch: () => {} },
    wakeLock: {
      request: async () => {
        const lock = {
          released: false,
          release: async () => void (lock.released = true),
        };
        locks.push(lock);
        return lock;
      },
    },
  });
  vi.stubGlobal('window', {
    isSecureContext: true,
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => void windowListeners.get(type)?.delete(fn),
  });
});

afterEach(async () => {
  live?.disconnect();
  live = null;
  await vi.advanceTimersByTimeAsync(100);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('../src/storage/db');
});

/** Controlador e base de dados novos (a app acabada de abrir). */
async function open() {
  vi.resetModules();
  const c = (await import('../src/app/controller')).controller;
  const db = await import('../src/storage/db');
  const settings = await import('../src/app/settings');
  live = c;
  await c.ready;
  return { c, db, settings };
}

const tick = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

async function openSimulator() {
  const app = await open();
  await app.c.toggleSimulator();
  await tick(3);
  expect(app.c.engine.state.calibrated).toBe(true);
  return app;
}

const heldLocks = () => locks.filter((l) => !l.released).length;

/** Telemóvel parado, direito no suporte. */
async function feedStillPhone(seconds: number) {
  for (let i = 0; i < seconds * 50; i++) {
    await vi.advanceTimersByTimeAsync(20);
    windowListeners.get('devicemotion')!.forEach((fn) =>
      fn({ accelerationIncludingGravity: { x: 0, y: 9.81, z: 0 }, acceleration: { x: 0, y: 0, z: 0 }, rotationRate: null }),
    );
  }
}

describe('ciclo de vida da gravação', () => {
  it('um duplo toque em "Iniciar gravação" cria uma só sessão', async () => {
    const { c, db } = await openSimulator();
    await Promise.all([c.startRecording(), c.startRecording()]);
    expect(await db.listSessions()).toHaveLength(1);
    expect(c.recording).toBe(true);
  });

  it('sem sensores ligados não grava', async () => {
    const { c, db } = await open();
    await c.startRecording();
    expect(c.recording).toBe(false);
    expect(await db.listSessions()).toEqual([]);
  });

  it('desligar o simulador a meio fecha a sessão como simulada e conserva as amostras', async () => {
    const { c, db } = await openSimulator();
    await c.startRecording();
    await tick(5);
    await c.toggleSimulator();
    const [session] = await db.listSessions();
    expect(c.mode).toBe('off');
    expect(c.recording).toBe(false);
    expect(session.endedAt).not.toBeNull();
    expect(session.simulated).toBe(true);
    // 5 s a 10 Hz, incluindo as que ainda esperavam por um fix
    expect((await db.getSamples(session.id)).length).toBeGreaterThanOrEqual(48);
  });

  it('ir para segundo plano grava logo o que está em memória', async () => {
    const { c, db } = await openSimulator();
    await c.startRecording();
    await tick(1.5); // menos do que o intervalo de gravação periódica
    const id = c.recorder.session!.id;
    expect(await db.getSamples(id)).toHaveLength(0);
    fakeDocument.visibilityState = 'hidden';
    documentListeners.forEach((fn) => fn());
    await c.recorder.flush();
    expect((await db.getSamples(id)).length).toBeGreaterThanOrEqual(14);
  });

  it('dois toques em SIM durante uma gravação deixam o simulador desligado', async () => {
    const { c } = await openSimulator();
    await c.startRecording();
    await tick(2);
    await Promise.all([c.toggleSimulator(), c.toggleSimulator()]);
    expect(c.mode).toBe('off');
  });

  it('desligar a fonte enquanto a gravação está a arrancar não deixa uma gravação órfã', async () => {
    const { c } = await openSimulator();
    const starting = c.startRecording();
    const off = c.toggleSimulator();
    await Promise.all([starting, off]);
    expect(c.mode).toBe('off');
    expect(c.recording).toBe(false);
  });
});

describe('falhas de armazenamento', () => {
  const mockDb = (patch: (real: typeof import('../src/storage/db')) => object) =>
    vi.doMock('../src/storage/db', async () => {
      const real = await vi.importActual<typeof import('../src/storage/db')>('../src/storage/db');
      return { ...real, ...patch(real) };
    });

  it('se não for possível abrir a sessão, avisa, liberta o ecrã e deixa tentar de novo', async () => {
    let fail = true;
    mockDb((real) => ({
      putSession: (s: Parameters<typeof real.putSession>[0]) => (fail ? Promise.reject(new Error('quota')) : real.putSession(s)),
    }));
    const { c } = await openSimulator();
    await c.startRecording();
    await tick(0.1);
    expect(c.recording).toBe(false);
    expect(c.notice).toMatch(/armazenamento/);
    expect(heldLocks()).toBe(0);
    fail = false;
    await c.startRecording();
    expect(c.recording).toBe(true);
  });

  it('se o fecho da sessão falhar, o utilizador é avisado', async () => {
    let fail = false;
    mockDb((real) => ({
      putSession: (s: Parameters<typeof real.putSession>[0]) => (fail ? Promise.reject(new Error('quota')) : real.putSession(s)),
    }));
    const { c } = await openSimulator();
    await c.startRecording();
    await tick(3);
    fail = true;
    await c.stopRecording();
    expect(c.recorder.error ?? c.notice).toMatch(/Falha|armazenamento|espaço/);
  });

  it('se o resultado de um drag não puder ser guardado, o utilizador é avisado', async () => {
    mockDb(() => ({
      // thenable: se ninguém tratar a falha, fica apenas ignorada (sem rejeição solta no vitest)
      putDrag: () => ({ then: (_: unknown, onError?: (e: Error) => void) => onError?.(new Error('quota')) }),
    }));
    const { c } = await openSimulator();
    Object.assign(c.drag.state, { phase: 'done', t0: 123, splits: { 30: 2 }, curve: [] });
    await tick(0.5);
    expect(c.recorder.error ?? c.notice).toMatch(/Falha|armazenamento|espaço|guardar/);
  });
});

describe('cancelar testes', () => {
  async function armedSimulator() {
    const app = await openSimulator();
    const beep = vi.spyOn(app.c.synth, 'countdownBeep');
    const launch = vi.spyOn(app.c.simulator!, 'launch');
    return { ...app, beep, launch };
  }

  it('armar duas vezes corre uma só árvore de luzes', async () => {
    const { c, beep, launch } = await armedSimulator();
    c.armDrag();
    c.armDrag();
    await tick(4);
    expect(beep).toHaveBeenCalledTimes(4);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['enquanto o simulador se imobiliza', 0, 0],
    ['a meio das luzes', 0.9, 1],
    ['no verde, antes da reação do simulador', 2.4, 4],
  ])('cancelar %s não deixa nada agendado', async (_, wait, beeps) => {
    const { c, beep, launch } = await armedSimulator();
    c.armDrag();
    await tick(wait);
    c.cancelTests();
    await tick(10);
    expect(beep).toHaveBeenCalledTimes(beeps);
    expect(launch).not.toHaveBeenCalled();
    expect(c.tree).toBe('off');
    expect(c.drag.state).toMatchObject({ phase: 'idle', message: null });
  });

  it('desligar o simulador a meio das luzes pára a árvore e o arranque', async () => {
    const { c, beep, launch } = await armedSimulator();
    c.armDrag();
    await tick(0.9);
    await c.toggleSimulator();
    await tick(10);
    expect(beep).toHaveBeenCalledTimes(1);
    expect(launch).not.toHaveBeenCalled();
    expect(c.tree).toBe('off');
    expect(c.drag.state.phase).toBe('idle');
  });

  it.each(['cancelar', 'desligar o simulador'])('%s a meio de uma travagem não regista resultado', async (how) => {
    const { c, db } = await openSimulator();
    c.armBrake();
    await tick(4);
    if (how === 'cancelar') c.cancelTests();
    else await c.toggleSimulator();
    await tick(90);
    expect(c.brake.state.phase).toBe('idle');
    expect(await db.listBrakes()).toEqual([]);
  });

  it('cancelar o troço mantém a referência escolhida', async () => {
    const { c } = await openSimulator();
    const reference = { points: [], length: 500, total: 60 };
    c.stage.setReference(reference);
    c.armStage();
    expect(c.stage.state.phase).toBe('armed');
    c.cancelTests();
    expect(c.stage.state.phase).toBe('idle');
    expect(c.stage.reference).toBe(reference);
  });

  it('uma referência sem trajeto utilizável é recusada com explicação', async () => {
    const { c, db } = await openSimulator();
    await c.startRecording();
    await tick(2); // parado: não há trajeto
    const session = await c.stopRecording();
    await c.setStageReference(session!.id);
    expect(c.stageReferenceId).toBeNull();
    expect(c.stage.state.message).toMatch(/trajeto/);
    expect(await db.getSession(session!.id)).toBeDefined();
  });
});

describe('ecrã ligado (wake lock)', () => {
  it('cancelar um teste durante a gravação mantém o ecrã ligado; parar liberta-o', async () => {
    const { c } = await openSimulator();
    await c.startRecording();
    c.armDrag();
    c.cancelTests();
    await tick(0.1);
    expect(heldLocks()).toBeGreaterThan(0);
    await c.stopRecording();
    await tick(0.1);
    expect(heldLocks()).toBe(0);
  });

  it('o ecrã fica ligado enquanto o simulador se imobiliza e as luzes correm', async () => {
    const { c } = await openSimulator();
    c.armDrag();
    for (let i = 0; i < 20; i++) {
      await tick(0.1);
      expect(heldLocks()).toBe(1);
    }
  });

  it('uma falsa partida liberta o ecrã', async () => {
    const { c } = await openSimulator();
    c.armDrag();
    await tick(0.9);
    c.simulator!.launch();
    await tick(1);
    expect(c.tree).toBe('red');
    expect(heldLocks()).toBe(0);
  });

  it.each(['drag', 'stage'] as const)('uma tentativa abortada pelo cronómetro (%s) liberta o ecrã', async (timer) => {
    const { c } = await openSimulator();
    if (timer === 'drag') c.armDrag();
    else {
      c.stage.setReference({ points: [{ lat: 0, lon: 0, t: 0, s: 0 }, { lat: 0, lon: 0.01, t: 60, s: 1000 }], length: 1000, total: 60 });
      c.armStage();
    }
    await tick(4);
    expect(heldLocks()).toBe(1);
    c[timer].reset('Tentativa abortada.');
    await tick(0.2);
    expect(heldLocks()).toBe(0);
  });

  it('desligar o simulador com um teste armado liberta o ecrã', async () => {
    const { c } = await openSimulator();
    c.armDrag();
    await tick(0.1);
    await c.toggleSimulator();
    await tick(1);
    expect(heldLocks()).toBe(0);
  });
});

describe('alertas sonoros e silêncio', () => {
  async function withAlerts() {
    const app = await open();
    const alert = vi.spyOn(app.c.synth, 'gAlert').mockImplementation(() => {});
    const feed = (patch: Partial<LiveState>) => {
      alert.mockClear();
      app.c['onSample']({ ...app.c.engine.state, t: 1000, calibrated: true, speed: 10, gx: 0, gy: 0, ...patch });
      return alert.mock.calls[0]?.[0];
    };
    return { ...app, feed };
  }

  it('só alerta acima dos limites, em andamento e com o suporte calibrado', async () => {
    const { feed } = await withAlerts();
    expect(feed({ gx: 0.44, gy: -0.49 })).toBeUndefined();
    expect(feed({ gy: 0.9 })).toBeUndefined(); // acelerar não é alerta
    expect(feed({ gx: -0.6 })).toBeCloseTo(0.5);
    expect(feed({ gy: -0.65 })).toBeCloseTo(0.5);
    expect(feed({ gx: 2 })).toBe(1);
    expect(feed({ gx: 0.8, speed: 2 })).toBeUndefined(); // mexer no telemóvel parado
    expect(feed({ gx: 0.8, calibrated: false })).toBeUndefined();
  });

  it('um novo limite nas definições aplica-se de imediato', async () => {
    const { feed, settings } = await withAlerts();
    settings.updateSettings({ lateralAlertG: 0.8, brakeAlertG: 0.3 });
    expect(feed({ gx: 0.6 })).toBeUndefined();
    expect(feed({ gy: -0.45 })).toBeCloseTo(0.5);
  });

  it('o silêncio guardado vale no arranque e o botão aplica-se logo', async () => {
    stored.set('drivemetrics.settings', JSON.stringify({ muted: true }));
    const { c, settings } = await open();
    expect(c.synth.muted).toBe(true);
    settings.updateSettings({ muted: false });
    expect(c.synth.muted).toBe(false);
  });
});

describe('sensores do telemóvel e calibração guardada', () => {
  const KEY = 'drivemetrics.calibration';
  const listening = () => windowListeners.get('devicemotion')?.size ?? 0;

  it('um duplo toque em "Ligar sensores" não duplica os listeners, e desligar remove-os', async () => {
    const { c } = await open();
    await Promise.all([c.connectDevice(), c.connectDevice()]);
    expect(listening()).toBe(1);
    c.disconnect();
    expect(listening()).toBe(0);
  });

  it('permissão recusada: fica desligado e explica porquê', async () => {
    (window as unknown as { DeviceMotionEvent: unknown }).DeviceMotionEvent = { requestPermission: async () => 'denied' };
    const { c } = await open();
    await c.connectDevice();
    expect(c.mode).toBe('off');
    expect(c.notice).toMatch(/recusada/);
    expect(listening()).toBe(0);
  });

  it('a calibração é reposta ao reabrir a app; o simulador não a substitui', async () => {
    const first = await open();
    await first.c.connectDevice();
    await feedStillPhone(2);
    first.c.calibrate();
    const saved = stored.get(KEY);
    expect(saved).toBeDefined();
    await first.c.toggleSimulator();
    await tick(3);
    first.c.disconnect();
    expect(stored.get(KEY)).toBe(saved);

    const second = await open();
    await second.c.connectDevice();
    expect(second.c.engine.state.calibrated).toBe(true);
  });

  it('uma calibração corrompida é apagada e não impede a ligação', async () => {
    stored.set(KEY, '{lixo');
    const { c } = await open();
    await c.connectDevice();
    expect(c.mode).toBe('device');
    expect(c.engine.state.calibrated).toBe(false);
    expect(stored.has(KEY)).toBe(false);
  });

  it('ligar sensores funciona com o localStorage bloqueado', async () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    const { c } = await open();
    const notified = vi.fn();
    c.subscribe(notified);
    await c.connectDevice();
    expect(c.mode).toBe('device');
    expect(notified).toHaveBeenCalled();
  });

  it('não anuncia uma calibração reposta que nunca existiu', async () => {
    const { c } = await open();
    await c.connectDevice();
    await c.startRecording();
    await c.stopRecording();
    c.disconnect();
    await c.connectDevice();
    expect(c.engine.state.calibrated).toBe(false);
    expect(c.notice ?? '').not.toMatch(/reposta/);
  });
});

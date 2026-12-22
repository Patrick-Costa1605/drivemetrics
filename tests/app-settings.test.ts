/** Persistência das definições e desbloqueio do áudio. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelemetrySynth } from '../src/audio/telemetrySynth';

afterEach(() => vi.unstubAllGlobals());

async function load(storage: Partial<Storage> | undefined) {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  return import('../src/app/settings');
}

const holding = (value: string | null) => {
  let v = value;
  return { getItem: () => v, setItem: (_: string, next: string) => void (v = next) };
};

describe('definições', () => {
  it.each([['JSON inválido', '{night'], ['"null"', 'null'], ['vazio', null]])('usa os valores de origem com %s', async (_, value) => {
    const { getSettings } = await load(holding(value));
    expect(getSettings()).toMatchObject({ theme: 'night', muted: false, lateralAlertG: 0.45, brakeAlertG: 0.5, simProfile: 'hothatch' });
  });

  it('completa definições antigas com os campos novos', async () => {
    const { getSettings } = await load(holding('{"theme":"day"}'));
    expect(getSettings()).toMatchObject({ theme: 'day', brakeAlertG: 0.5 });
  });

  it('as alterações sobrevivem a reabrir a app', async () => {
    const storage = holding(null);
    (await load(storage)).updateSettings({ muted: true, brakeAlertG: 0.7 });
    expect((await load(storage)).getSettings()).toMatchObject({ muted: true, brakeAlertG: 0.7 });
  });

  it('com o armazenamento bloqueado continua a funcionar em memória', async () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    const { getSettings, updateSettings, subscribeSettings } = await load({ getItem: blocked, setItem: blocked });
    const seen: boolean[] = [];
    const unsubscribe = subscribeSettings(() => seen.push(getSettings().muted));
    updateSettings({ muted: true });
    unsubscribe();
    updateSettings({ muted: false });
    expect(seen).toEqual([true]);
    expect(getSettings().muted).toBe(false);
  });

  it('um perfil de veículo desconhecido é substituído por um válido', async () => {
    const { getSettings } = await load(holding('{"simProfile":"turbo"}'));
    expect(['eco', 'hothatch', 'ev']).toContain(getSettings().simProfile);
  });
});

describe('áudio', () => {
  it('um AudioContext que recusa ser criado não rebenta e permite tentar no toque seguinte', () => {
    let attempts = 0;
    vi.stubGlobal('AudioContext', function () {
      attempts++;
      throw new Error('NotAllowedError');
    });
    const synth = new TelemetrySynth();
    expect(() => {
      synth.unlock();
      synth.countdownBeep(true);
      synth.unlock();
    }).not.toThrow();
    expect(attempts).toBe(2);
  });

  it('silenciado antes do primeiro toque, o áudio nasce calado', () => {
    const gain = { gain: { value: 1 }, connect: () => {} };
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        createGain = () => gain;
        createBuffer = () => ({});
        createBufferSource = () => ({ connect: () => {}, start: () => {} });
      },
    );
    const synth = new TelemetrySynth();
    synth.setMuted(true);
    synth.unlock();
    expect(gain.gain.value).toBe(0);
  });
});

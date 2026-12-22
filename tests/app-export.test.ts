/** Cartão PNG com sessões vazias ou curtas, e partilha/descarga do ficheiro. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Palette } from '../src/components/theme';
import { drawCard, renderTelemetryCard, shareOrDownload, type CardData } from '../src/export/telemetryCard';
import type { Session, StoredSample } from '../src/storage/db';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const colors = new Proxy({}, { get: (_, k) => String(k) }) as Palette;

/** Contexto 2D que regista os textos e todos os números que recebe. */
function draw(data: CardData) {
  const texts: string[] = [];
  const bad: string[] = [];
  const ctx = new Proxy(
    { measureText: (s: string) => ({ width: s.length * 10 }) } as Record<string, unknown>,
    {
      get: (target, key: string) =>
        target[key] ??
        ((...args: unknown[]) => {
          if (key === 'fillText') texts.push(String(args[0]));
          if (args.some((a) => typeof a === 'number' && !Number.isFinite(a))) bad.push(key);
        }),
      set: () => true,
    },
  );
  drawCard(ctx as unknown as CanvasRenderingContext2D, data, colors);
  return { texts, bad };
}

const T0 = 1_700_000_000_000;
const session = (patch: Partial<Session> = {}): Session => ({
  id: 's', startedAt: T0, endedAt: T0, simulated: false,
  stats: { distance: 0, maxSpeed: 0, maxAccelG: 0, maxBrakeG: 0, maxLateralG: 0 }, smoothness: null, ...patch,
});
const sample = (patch: Partial<StoredSample> = {}): StoredSample => ({
  t: T0, lat: 41, lon: -8, speed: 0, gx: 0, gy: 0, pitch: 0, roll: 0, cal: true, ...patch,
});

describe('cartão de sessões vazias ou curtas', () => {
  it.each<[string, StoredSample[]]>([
    ['sem amostras', []],
    ['sem GPS', [sample({ lat: null, lon: null }), sample({ lat: null, lon: null })]],
    ['com uma só posição', [sample()]],
    ['parado sempre no mesmo sítio', [sample(), sample({ t: T0 + 100 })]],
    ['sem calibração', [sample({ cal: false, gy: 3 })]],
  ])('%s: desenha com textos de recurso e sem coordenadas inválidas', (_, samples) => {
    const { texts, bad } = draw({ session: session({ endedAt: null }), samples, drags: [], brakes: [] });
    expect(bad).toEqual([]);
    expect(texts.join('|')).not.toMatch(/NaN|undefined|Infinity|null/);
    expect(texts).toContain('Sem traçado GPS');
    expect(texts).toContain('0:00');
    expect(texts).toContain('—');
    // sem tentativas não há painel vazio: o mapa fica com o espaço
    expect(texts.join('|')).not.toMatch(/arranques|0–/);
  });

  it('um perfil de veículo antigo aparece pelo nome guardado', () => {
    const { texts } = draw({ session: session({ simulated: true, vehicle: 'antigo' }), samples: [], drags: [], brakes: [] });
    expect(texts).toContain('Simulador · antigo');
  });
});

describe('partilha do PNG', () => {
  const blob = new Blob(['x'], { type: 'image/png' });

  function browser(share?: () => Promise<void>) {
    vi.useFakeTimers();
    const click = vi.fn();
    const anchor = { href: '', download: '', click };
    const revoke = vi.fn();
    vi.stubGlobal('navigator', share ? { canShare: () => true, share } : {});
    vi.stubGlobal('document', { createElement: () => anchor });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: revoke });
    return { click, anchor, revoke };
  }
  const failing = (name: string) => () => Promise.reject(Object.assign(new Error(), { name }));

  it('sem partilha nativa descarrega, e só liberta o URL depois', async () => {
    const { click, anchor, revoke } = browser();
    expect(await shareOrDownload(blob, 'a.png')).toBe('downloaded');
    expect(anchor.download).toBe('a.png');
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('fechar a folha de partilha não descarrega nada', async () => {
    const { click } = browser(failing('AbortError'));
    expect(await shareOrDownload(blob, 'a.png')).toBe('cancelled');
    expect(click).not.toHaveBeenCalled();
  });

  it('se a partilha falhar por outro motivo, descarrega', async () => {
    const { click } = browser(failing('NotAllowedError'));
    expect(await shareOrDownload(blob, 'a.png')).toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
  });

  it('se o canvas não gerar o PNG, a promessa rejeita (a UI mostra o erro)', async () => {
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => new Proxy({}, { get: () => () => ({ width: 0 }), set: () => true }),
        toBlob: (done: (b: Blob | null) => void) => done(null),
      }),
    });
    await expect(renderTelemetryCard({ session: session(), samples: [], drags: [], brakes: [] }, colors)).rejects.toThrow(/toBlob/);
  });
});

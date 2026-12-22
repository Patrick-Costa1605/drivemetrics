import { describe, expect, it } from 'vitest';
import { bestSplits, COLORINGS, fitTrack, gPeaks, heading, runsInSession, segments } from '../src/export/layout';
import type { DragRun, Session, StoredSample } from '../src/storage/db';

const sample = (patch: Partial<StoredSample>): StoredSample => ({
  t: 0, lat: 41.16, lon: -7.78, speed: 10, gx: 0, gy: 0, pitch: 0, roll: 0, cal: true, ...patch,
});

describe('traçado do cartão', () => {
  const box = { x: 100, y: 50, w: 800, h: 400 };
  const corners = [sample({ lat: 41, lon: -8 }), sample({ lat: 41.01, lon: -7.99 })];

  it('encaixa dentro da caixa, centrado, com o norte para cima e sem distorção', () => {
    const project = fitTrack(corners, box)!;
    const [x0, y0] = project(41, -8);
    const [x1, y1] = project(41.01, -7.99);
    for (const [x, y] of [[x0, y0], [x1, y1]]) {
      expect(x).toBeGreaterThanOrEqual(box.x - 1e-6);
      expect(x).toBeLessThanOrEqual(box.x + box.w + 1e-6);
      expect(y).toBeGreaterThanOrEqual(box.y - 1e-6);
      expect(y).toBeLessThanOrEqual(box.y + box.h + 1e-6);
    }
    expect(y1).toBeLessThan(y0);
    expect((x0 + x1) / 2).toBeCloseTo(box.x + box.w / 2);
    expect((x1 - x0) / (y0 - y1)).toBeCloseTo(Math.cos((41.005 * Math.PI) / 180), 4);
  });

  it('aceita uma reta norte-sul e recusa um ponto parado', () => {
    expect(fitTrack([sample({ lat: 41 }), sample({ lat: 41.01 })], box)!(41, -7.78)[0]).toBeCloseTo(500);
    expect(fitTrack([sample({}), sample({})], box)).toBeNull();
    expect(fitTrack([sample({ lat: null, lon: null })], box)).toBeNull();
  });

  it('quebra o traçado quando falta GPS e liga as mudanças de cor', () => {
    const parts = segments(
      [
        sample({ lon: -8.001 }),
        sample({ lon: -8.002, gy: -0.3 }),
        sample({ lat: null, lon: null }),
        sample({ lon: -8.004 }),
      ],
      COLORINGS.pedals.token,
    );
    expect(parts.map((p) => [p.token, p.points.length])).toEqual([['neutral', 1], ['brake', 2], ['neutral', 1]]);
  });

  it('calcula o rumo a partir das amostras vizinhas', () => {
    const east = [sample({ lon: -8.001 }), sample({ lon: -8 }), sample({ lon: -7.999 })];
    expect(heading(east, 1)).toBeCloseTo(90);
    expect(heading(east, 0)).toBeCloseTo(90);
    expect(heading([sample({})], 0)).toBe(0);
  });
});

describe('dados do cartão', () => {
  it('separa os picos e ignora amostras sem calibração', () => {
    expect(gPeaks([sample({ gy: 0.3, gx: -0.4 }), sample({ gy: -0.6, gx: 0.2 }), sample({ gy: 2, cal: false })])).toEqual({
      accel: 0.3, brake: 0.6, left: 0.4, right: 0.2,
    });
  });

  it('só junta tentativas feitas durante a sessão e escolhe o melhor parcial', () => {
    const session = { startedAt: 10_000, endedAt: 60_000, simulated: true } as Session;
    const run = (at: number, splits: DragRun['splits'], simulated = true): DragRun => ({ id: String(at), at, simulated, splits, curve: [] });
    const runs = [run(20_000, { 50: 3.2, 100: 7 }), run(40_000, { 50: 3 }), run(90_000, { 50: 1 }), run(30_000, { 50: 1 }, false)];
    const mine = runsInSession(runs, session, []);
    expect(mine.map((r) => r.at)).toEqual([20_000, 40_000]);
    expect(bestSplits(mine)).toEqual([[50, 3], [100, 7]]);
  });
});

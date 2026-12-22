/** Dados derivados para a interface: score explicado, recordes, miniatura e distância à partida. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { bestBrake, bestSplits } from '../src/analysis/records';
import { scoreBreakdown, smoothness, type Smoothness } from '../src/analysis/smoothness';
import { StageTimer } from '../src/analysis/stage';
import { routePath } from '../src/analysis/thumbnail';
import { controller } from '../src/app/controller';
import { deleteBrake, listBrakes, putBrake, type BrakeRun, type DragRun, type StoredSample } from '../src/storage/db';

const sample = (i: number, extra: Partial<StoredSample> = {}): StoredSample => ({
  t: i * 100, lat: 41, lon: -7.8, speed: 15, gx: 0, gy: 0, pitch: 0, roll: 0, cal: true, distance: 0, alt: null, ...extra,
});

describe('scoreBreakdown', () => {
  const total = (s: Smoothness) => scoreBreakdown(s).reduce((a, p) => a + p.penalty, 0);

  it('soma 100 − score em sessões calculadas, em vários estilos de condução', () => {
    for (const amp of [0, 0.1, 0.25, 0.4, 0.6]) {
      for (const period of [7, 23, 90]) {
        const sm = smoothness(Array.from({ length: 1200 }, (_, i) => sample(i, { gy: amp * Math.sin(i / period), gx: amp * Math.cos(i / 41) })))!;
        const parts = scoreBreakdown(sm);
        expect(parts.map((p) => p.label)).toEqual(['Solavancos', 'Tempo acima de 0,3 g', 'Manobras bruscas']);
        expect(total(sm)).toBe(100 - sm.score);
        for (const p of parts) expect(p.penalty).toBeGreaterThanOrEqual(0);
        if (!sm.harshEvents) expect(parts[2].penalty).toBe(0);
      }
    }
  });

  it('atribui às manobras bruscas o que os outros termos não explicam', () => {
    // J = 0,5 → 20; I = 0,5 → 17,5; E = 0,4 → 10
    const parts = scoreBreakdown({ score: 53, jerk: 0.245, intenseShare: 0.15, harshEvents: 2 });
    expect(Math.abs(parts[2].penalty - 10)).toBeLessThanOrEqual(1);
    expect(total({ score: 53, jerk: 0.245, intenseShare: 0.15, harshEvents: 2 })).toBe(47);
  });

  it('devolve [] sem os campos necessários ou com um score incoerente', () => {
    expect(scoreBreakdown({ score: 80 } as Smoothness)).toEqual([]);
    expect(scoreBreakdown({ score: 80, jerk: 0, intenseShare: 0, harshEvents: 0 })).toEqual([]);
  });
});

describe('recordes', () => {
  const drag = (id: string, simulated: boolean, splits: DragRun['splits']): DragRun => ({ id, at: 0, simulated, splits, curve: [] });
  const brake = (id: string, simulated: boolean, distance: number, time = 3): BrakeRun => ({ id, at: 0, simulated, fromKmh: 100, distance, time });
  const drags = [drag('a', false, { 30: 2, 100: 9 }), drag('b', false, { 30: 1.8 }), drag('s', true, { 30: 1, 100: 4 })];

  it('melhor de cada parcial, sem misturar o simulador', () => {
    expect(bestSplits(drags, { simulated: false })).toEqual({ 30: 1.8, 100: 9 });
    expect(bestSplits(drags, { simulated: true })).toEqual({ 30: 1, 100: 4 });
    expect(bestSplits(drags, { simulated: false, excludeId: 'b' })).toEqual({ 30: 2, 100: 9 });
    expect(bestSplits([], { simulated: false })).toEqual({});
  });

  it('melhor travagem é a mais curta', () => {
    const runs = [brake('a', false, 40), brake('b', false, 38, 3.1), brake('c', false, 38, 2.9), brake('s', true, 30)];
    expect(bestBrake(runs, { simulated: false })!.id).toBe('c');
    expect(bestBrake(runs, { simulated: false, excludeId: 'c' })!.id).toBe('b');
    expect(bestBrake(runs, { simulated: true })!.id).toBe('s');
    expect(bestBrake([], { simulated: false })).toBeNull();
    expect(runs.map((r) => r.id)).toEqual(['a', 'b', 'c', 's']);
  });

  it('apaga uma travagem guardada', async () => {
    await putBrake(brake('x', false, 40));
    await deleteBrake('x');
    expect(await listBrakes()).toEqual([]);
  });
});

describe('routePath', () => {
  const at = (i: number, lat: number, lon: number) => sample(i, { lat, lon });

  it("é '' sem posições ou sem dois pontos distintos", () => {
    expect(routePath([], 80, 60)).toBe('');
    expect(routePath([sample(0, { lat: null, lon: null })], 80, 60)).toBe('');
    expect(routePath([sample(0), sample(1)], 80, 60)).toBe('');
  });

  it('simplifica uma reta, mantém o ida-e-volta e fica dentro da caixa', () => {
    const out = Array.from({ length: 500 }, (_, i) => at(i, 41, -7.8 + i * 1e-5));
    expect(routePath(out, 80, 60)).toBe('M12.0 30.0L68.0 30.0');
    expect(routePath([...out, ...[...out].reverse()], 80, 60)).toBe('M12.0 30.0L68.0 30.0L12.0 30.0');
  });

  it('o norte fica em cima e uma falha de GPS abre um novo subtraçado', () => {
    const d = routePath([at(0, 41, -7.8), at(1, 41.001, -7.8), sample(2, { lat: null, lon: null }), at(3, 41.001, -7.799), at(4, 41, -7.799)], 80, 60);
    expect(d.match(/M/g)).toHaveLength(2);
    const [, y0, , y1] = d.match(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/)!.slice(1).map(Number);
    expect(y1).toBeLessThan(y0);
    for (const n of d.match(/[\d.]+/g)!.map(Number)) expect(n).toBeLessThanOrEqual(78);
  });
});

describe('distância à partida do troço', () => {
  const track = { points: [{ lat: 41, lon: -7.8, t: 0, s: 0 }, { lat: 41.002, lon: -7.8, t: 10, s: 222 }], total: 10, length: 222 };

  it('precisa de referência e de posição', () => {
    const stage = new StageTimer();
    expect(stage.distanceToStart(41, -7.8)).toBeNull();
    stage.setReference(track);
    expect(stage.distanceToStart(null, null)).toBeNull();
    expect(stage.distanceToStart(41.001, -7.8)).toBeCloseTo(111.2, 0);
  });

  it('o controlador lê a posição atual sem emitir', () => {
    expect(controller.distanceToStageStart).toBeNull();
    controller.stage.setReference(track);
    const version = controller.version;
    Object.assign(controller.engine.state, { lat: 41.001, lon: -7.8 });
    expect(controller.distanceToStageStart).toBeCloseTo(111.2, 0);
    expect(controller.version).toBe(version);
  });
});

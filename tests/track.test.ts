import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { SIM_ROUTE } from '../src/sensors/simRoute';
import { getSamples } from '../src/storage/db';
import { Recorder } from '../src/storage/recorder';
import { rig } from './helpers';

const M = 111_320;
const K = Math.cos((41.15 * Math.PI) / 180);
const route = SIM_ROUTE.map(([lat, lon]) => [lon * M * K, lat * M]);

/** distância em metros à estrada */
const offRoad = (lat: number, lon: number) => {
  const [x, y] = [lon * M * K, lat * M];
  return Math.min(
    ...route.slice(1).map(([bx, by], i) => {
      const [ax, ay] = route[i];
      const [dx, dy] = [bx - ax, by - ay];
      const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - ax - k * dx, y - ay - k * dy);
    }),
  );
};

it('o traçado gravado segue a estrada, mesmo nas curvas, com GPS atrasado', async () => {
  const { engine, run } = rig(undefined, 'hothatch');
  run(2);
  engine.calibrate();
  run(60);
  const recorder = new Recorder();
  engine.onSample((s) => recorder.sample(s));
  engine.onFix((_t, v, p) => recorder.fix(v, p));
  await recorder.start(engine.state.t, true);
  run(120);
  const session = (await recorder.stop(engine.state.t))!;
  const samples = await getSamples(session.id);
  expect(samples.length).toBeGreaterThan(1150);
  expect(samples.every((s, i) => i === 0 || s.t > samples[i - 1].t)).toBe(true);
  expect(Math.max(...samples.filter((s) => s.lat !== null).map((s) => offRoad(s.lat!, s.lon!)))).toBeLessThan(8);
});

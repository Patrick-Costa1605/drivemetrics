/** Um resultado marcado como pouco fiável nunca vai para o histórico. */
import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { controller as c } from '../src/app/controller';
import { listBrakes, listDrags } from '../src/storage/db';

it('o controlador não guarda drag nem travagem pouco fiáveis', async () => {
  const persist = () => (c as unknown as { persistResults(): void }).persistResults();
  Object.assign(c.drag.state, { phase: 'done', t0: 5, splits: { 30: 2 }, approximate: true });
  Object.assign(c.brake.state, { phase: 'done', distance: 40, time: 3, approximate: true });
  persist();
  expect(await listDrags()).toHaveLength(0);
  expect(await listBrakes()).toHaveLength(0);
  c.drag.state.approximate = c.brake.state.approximate = false;
  persist();
  expect(await listDrags()).toHaveLength(1);
  expect(await listBrakes()).toHaveLength(1);
});

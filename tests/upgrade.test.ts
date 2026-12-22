import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';

it('atualiza a base de dados do MVP (v1) sem perder viagens', async () => {
  const old = await openDB('drivemetrics', 1, {
    upgrade(d) {
      d.createObjectStore('sessions', { keyPath: 'id' });
      d.createObjectStore('chunks', { keyPath: ['sessionId', 'seq'] });
      d.createObjectStore('drags', { keyPath: 'id' });
    },
  });
  await old.put('sessions', { id: 'antiga', startedAt: 1, endedAt: 2 });
  old.close();

  const db = await import('../src/storage/db');
  expect((await db.listSessions()).map((s) => s.id)).toEqual(['antiga']);
  expect(await db.listBrakes()).toEqual([]);
  expect(await db.listStages()).toEqual([]);
});

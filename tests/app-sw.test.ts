/** Regras de cache do service worker, executado com Cache Storage e rede falsos. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://app.example';
const BASE = `${ORIGIN}/drive/`;

type Req = { url: string; method: string; mode: string };
const req = (url: string, patch: Partial<Req> = {}): Req => ({ url: new URL(url, BASE).href, method: 'GET', mode: 'cors', ...patch });
const res = (body: string, ok = true) => ({ body, ok, clone: () => res(body, ok) });
type Res = ReturnType<typeof res>;

function worker() {
  const stores = new Map<string, Map<string, Res>>();
  const key = (r: Req | string) => (typeof r === 'string' ? new URL(r, BASE).href : r.url);
  const full = { quota: false, offline: false };
  const fetched: string[] = [];
  const fetch = async (r: Req | string) => {
    if (full.offline) throw new TypeError('offline');
    fetched.push(key(r));
    return res(`rede:${key(r)}`, !key(r).includes('missing'));
  };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const m = stores.get(name) ?? new Map<string, Res>();
      stores.set(name, m);
      return {
        match: async (r: Req | string) => m.get(key(r)),
        put: async (r: Req, value: Res) => {
          if (full.quota) throw new Error('QuotaExceededError');
          m.set(key(r), value);
        },
        keys: async () => [...m.keys()].map((url) => req(url)),
        delete: async (r: Req) => m.delete(key(r)),
        addAll: async (urls: string[]) => {
          for (const u of urls) m.set(key(u), await fetch(u));
        },
      };
    },
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
  };
  const code = source.replace('__VERSION__', 'v2').replace('__PRECACHE__', JSON.stringify(['./', 'assets/app.js']));
  new Function('self', 'caches', 'fetch', code)(self, caches, fetch);

  const lifecycle = async (type: 'install' | 'activate') => {
    let done: Promise<unknown> = Promise.resolve();
    handlers[type]({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  /** undefined = o worker não intercetou o pedido */
  const request = (r: Req) => {
    let answer: Promise<Res> | undefined;
    handlers.fetch({ request: r, respondWith: (p: Promise<Res>) => (answer = p) });
    return answer;
  };
  return { stores, full, fetched, lifecycle, request };
}

const tile = (n: number) => req(`https://tile.openstreetmap.org/14/1/${n}.png`);

describe('service worker', () => {
  it('o modelo tem cada marcador uma só vez (o build só substitui o primeiro)', () => {
    expect(source.split('__VERSION__')).toHaveLength(2);
    expect(source.split('__PRECACHE__')).toHaveLength(2);
  });

  it('depois de instalado, abre e carrega a app sem rede', async () => {
    const sw = worker();
    await sw.lifecycle('install');
    sw.full.offline = true;
    // uma navegação com query (ex.: atalho do ecrã principal) recebe a shell
    expect((await sw.request(req('./?source=pwa', { mode: 'navigate' })))!.body).toBe(`rede:${BASE}`);
    expect((await sw.request(req('assets/app.js')))!.body).toBe(`rede:${BASE}assets/app.js`);
  });

  it('ao ativar apaga shells antigas mas conserva as tiles', async () => {
    const sw = worker();
    sw.stores.set('shell-v1', new Map()).set('tiles-v1', new Map([['t', res('t')]]));
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['shell-v2', 'tiles-v1']);
    expect(sw.stores.get('tiles-v1')!.size).toBe(1);
  });

  it('não interceta escritas nem outros domínios', () => {
    const sw = worker();
    expect(sw.request(req('./', { method: 'POST' }))).toBeUndefined();
    expect(sw.request(req('https://router.project-osrm.org/route'))).toBeUndefined();
  });

  it.each(['https://tile.openstreetmap.org/1/2/3.png', 'https://a.basemaps.cartocdn.com/dark_all/1/2/3.png?key=k'])(
    'guarda a tile %s e serve-a sem rede',
    async (url) => {
      const sw = worker();
      await sw.request(req(url));
      sw.full.offline = true;
      expect((await sw.request(req(url)))!.body).toBe(`rede:${url}`);
    },
  );

  it('não guarda respostas de erro', async () => {
    const sw = worker();
    const missing = req('https://tile.openstreetmap.org/missing.png');
    await sw.request(missing);
    await sw.request(missing);
    expect(sw.fetched).toHaveLength(2);
  });

  it('limita a cache a 400 tiles, deitando fora as mais antigas', async () => {
    const sw = worker();
    for (let i = 0; i < 405; i++) await sw.request(tile(i));
    const keys = [...sw.stores.get('tiles-v1')!.keys()];
    expect(keys).toHaveLength(400);
    expect(keys[0]).toBe(tile(5).url);
    expect(keys.at(-1)).toBe(tile(404).url);
  });

  it('com a quota esgotada, a tile vinda da rede é entregue na mesma', async () => {
    const sw = worker();
    sw.full.quota = true;
    expect((await sw.request(tile(1)))!.body).toBe(`rede:${tile(1).url}`);
  });
});

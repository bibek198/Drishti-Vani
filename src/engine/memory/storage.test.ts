import { describe, expect, it } from 'vitest';
import {
  createDefaultMemoryStorage,
  DeferredStorage,
  EncryptedStorage,
  generateMemoryKey,
  getOrCreateMemoryKey,
  IndexedDbStorage,
  InMemoryStorage,
  openMemoryDatabase,
  type MemoryStorage,
} from './storage';

// ── minimal in-process IndexedDB fake (open / transaction / get / put / delete / keys / clear)
interface FakeRequest {
  result: unknown;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
}

function request(run: () => unknown): FakeRequest {
  const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => {
    req.result = run();
    req.onsuccess?.();
  });
  return req;
}

function createFakeIndexedDb(): IDBFactory {
  const stores = new Map<string, Map<string, unknown>>();
  const db = {
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore: (n: string) => {
      stores.set(n, new Map());
    },
    transaction: (name: string) => ({
      objectStore: () => {
        const s = stores.get(name);
        if (!s) throw new Error(`no store ${name}`);
        return {
          get: (k: string) => request(() => s.get(k)),
          put: (v: unknown, k: string) => request(() => s.set(k, v)),
          delete: (k: string) => request(() => s.delete(k)),
          getAllKeys: () => request(() => [...s.keys()]),
          clear: () =>
            request(() => {
              s.clear();
            }),
        };
      },
    }),
  };
  let opened = false;
  return {
    open: () => {
      const req: FakeRequest = {
        result: db,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        if (!opened) req.onupgradeneeded?.();
        opened = true;
        req.onsuccess?.();
      });
      return req;
    },
  } as unknown as IDBFactory;
}

async function roundTrip(store: MemoryStorage): Promise<void> {
  await store.put('a', { x: 1, list: [1, 2] });
  expect(await store.get('a')).toEqual({ x: 1, list: [1, 2] });
  expect(await store.keys()).toEqual(['a']);
  await store.delete('a');
  expect(await store.get('a')).toBeUndefined();
  await store.put('b', 2);
  await store.clear();
  expect(await store.keys()).toEqual([]);
}

describe('InMemoryStorage', () => {
  it('round-trips and isolates values', async () => {
    const s = new InMemoryStorage();
    await roundTrip(s);
    const v = { n: 1 };
    await s.put('k', v);
    v.n = 2;
    expect(await s.get('k')).toEqual({ n: 1 });
  });
});

describe('EncryptedStorage (AES-GCM)', () => {
  it('stores ciphertext and decrypts on read', async () => {
    const inner = new InMemoryStorage();
    const key = await generateMemoryKey();
    expect(key.extractable).toBe(false);
    const enc = new EncryptedStorage(inner, key);
    await enc.put('place:1', { name: 'ghar' });
    const raw = inner.peek('place:1') as { iv: Uint8Array; data: ArrayBuffer };
    expect(raw.iv).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(raw.data)).not.toContain('ghar');
    expect(await enc.get('place:1')).toEqual({ name: 'ghar' });
    await enc.delete('place:1');
    await roundTrip(enc);
  });

  it('a different key cannot read the data', async () => {
    const inner = new InMemoryStorage();
    await new EncryptedStorage(inner, await generateMemoryKey()).put('k', 'secret');
    const other = new EncryptedStorage(inner, await generateMemoryKey());
    expect(await other.get('k')).toBeUndefined();
    await inner.put('junk', 'not encrypted');
    expect(await other.get('junk')).toBeUndefined();
  });
});

describe('IndexedDbStorage', () => {
  it('round-trips through the raw IndexedDB API', async () => {
    const db = await openMemoryDatabase(createFakeIndexedDb());
    await roundTrip(new IndexedDbStorage(db));
  });

  it('keeps one non-extractable key per device', async () => {
    const db = await openMemoryDatabase(createFakeIndexedDb());
    const k1 = await getOrCreateMemoryKey(db);
    const k2 = await getOrCreateMemoryKey(db);
    expect(k1).toBe(k2);
    expect(k1.extractable).toBe(false);
  });

  it('createDefaultMemoryStorage encrypts into IndexedDB, or falls back to memory', async () => {
    const store = await createDefaultMemoryStorage(createFakeIndexedDb(), crypto);
    expect(store).toBeInstanceOf(EncryptedStorage);
    await roundTrip(store);
    expect(await createDefaultMemoryStorage(null, null)).toBeInstanceOf(InMemoryStorage);
  });
});

describe('DeferredStorage', () => {
  it('waits for the real store', async () => {
    await roundTrip(new DeferredStorage(Promise.resolve(new InMemoryStorage())));
  });
});

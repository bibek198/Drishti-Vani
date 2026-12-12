/**
 * L3 persistence. Everything goes through `MemoryStorage`, so tests use the in-memory store
 * and the browser uses IndexedDB wrapped in AES-GCM encryption. Values are JSON-serializable;
 * readers validate shape because stored data is untrusted after a schema change.
 */
export interface MemoryStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

/** Volatile store (tests, and browsers without IndexedDB / WebCrypto). */
export class InMemoryStorage implements MemoryStorage {
  private readonly data = new Map<string, unknown>();

  get(key: string): Promise<unknown> {
    const v = this.data.get(key);
    return Promise.resolve(v === undefined ? undefined : structuredClone(v));
  }

  put(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.data.delete(key);
    return Promise.resolve();
  }

  keys(): Promise<string[]> {
    return Promise.resolve([...this.data.keys()]);
  }

  clear(): Promise<void> {
    this.data.clear();
    return Promise.resolve();
  }

  /** Test hook: the raw stored value (to check that it is ciphertext). */
  peek(key: string): unknown {
    return this.data.get(key);
  }
}

/** Lets synchronous constructors take storage that is still opening (IndexedDB is async). */
export class DeferredStorage implements MemoryStorage {
  constructor(private readonly pending: Promise<MemoryStorage>) {}

  async get(key: string): Promise<unknown> {
    return (await this.pending).get(key);
  }

  async put(key: string, value: unknown): Promise<void> {
    await (await this.pending).put(key, value);
  }

  async delete(key: string): Promise<void> {
    await (await this.pending).delete(key);
  }

  async keys(): Promise<string[]> {
    return (await this.pending).keys();
  }

  async clear(): Promise<void> {
    await (await this.pending).clear();
  }
}

// ───────────────────────────── encryption ─────────────────────────────

interface EncryptedRecord {
  v: 1;
  iv: Uint8Array;
  data: ArrayBuffer;
}

function isEncryptedRecord(value: unknown): value is EncryptedRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Partial<EncryptedRecord>;
  return r.v === 1 && r.iv instanceof Uint8Array && r.data instanceof ArrayBuffer;
}

/** Generates the at-rest key: AES-GCM 256, non-extractable (raw bytes never reach JS). */
export function generateMemoryKey(subtle: SubtleCrypto = crypto.subtle): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/**
 * Encrypts every value with AES-GCM (fresh 96-bit IV per write) before it reaches `inner`.
 * Keys are left in clear and should be opaque ids. Undecryptable records read as undefined.
 */
export class EncryptedStorage implements MemoryStorage {
  constructor(
    private readonly inner: MemoryStorage,
    private readonly key: CryptoKey,
    private readonly cryptoImpl: Crypto = crypto,
  ) {}

  async get(key: string): Promise<unknown> {
    const raw = await this.inner.get(key);
    if (!isEncryptedRecord(raw)) return undefined;
    try {
      const plain = await this.cryptoImpl.subtle.decrypt(
        { name: 'AES-GCM', iv: raw.iv as Uint8Array<ArrayBuffer> },
        this.key,
        raw.data,
      );
      return JSON.parse(new TextDecoder().decode(plain)) as unknown;
    } catch {
      return undefined;
    }
  }

  async put(key: string, value: unknown): Promise<void> {
    const iv = this.cryptoImpl.getRandomValues(new Uint8Array(12));
    const data = await this.cryptoImpl.subtle.encrypt(
      { name: 'AES-GCM', iv },
      this.key,
      new TextEncoder().encode(JSON.stringify(value)),
    );
    const record: EncryptedRecord = { v: 1, iv, data };
    await this.inner.put(key, record);
  }

  delete(key: string): Promise<void> {
    return this.inner.delete(key);
  }

  keys(): Promise<string[]> {
    return this.inner.keys();
  }

  clear(): Promise<void> {
    return this.inner.clear();
  }
}

// ───────────────────────────── IndexedDB ─────────────────────────────

const DB_NAME = 'drishti-vani-memory';
const DB_VERSION = 1;
const RECORDS = 'records';
const KEYS = 'keys';
const AES_KEY_ID = 'aes-gcm-v1';

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

export function openMemoryDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS);
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB open failed'));
    };
  });
}

/** Raw IndexedDB key/value store (no dependencies). Stores values as structured clones. */
export class IndexedDbStorage implements MemoryStorage {
  constructor(
    private readonly db: IDBDatabase,
    private readonly storeName: string = RECORDS,
  ) {}

  get(key: string): Promise<unknown> {
    return promisify(this.store('readonly').get(key));
  }

  async put(key: string, value: unknown): Promise<void> {
    await promisify(this.store('readwrite').put(value, key));
  }

  async delete(key: string): Promise<void> {
    await promisify(this.store('readwrite').delete(key));
  }

  async keys(): Promise<string[]> {
    const keys = await promisify(this.store('readonly').getAllKeys());
    return keys.filter((k): k is string => typeof k === 'string');
  }

  async clear(): Promise<void> {
    await promisify(this.store('readwrite').clear());
  }

  private store(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(this.storeName, mode).objectStore(this.storeName);
  }
}

/** Loads the non-extractable AES key from IndexedDB, creating it on first use. */
export async function getOrCreateMemoryKey(
  db: IDBDatabase,
  cryptoImpl: Crypto = crypto,
): Promise<CryptoKey> {
  const keyStore = new IndexedDbStorage(db, KEYS);
  const existing = await keyStore.get(AES_KEY_ID);
  if (existing instanceof CryptoKey) return existing;
  const key = await generateMemoryKey(cryptoImpl.subtle);
  await keyStore.put(AES_KEY_ID, key);
  return key;
}

/**
 * Production storage: IndexedDB records encrypted with a device-bound key. Falls back to
 * volatile memory when IndexedDB or WebCrypto is unavailable (private mode, old browsers).
 */
export async function createDefaultMemoryStorage(
  factory: IDBFactory | null = typeof indexedDB !== 'undefined' ? indexedDB : null,
  cryptoImpl: Crypto | null = typeof crypto !== 'undefined' && 'subtle' in crypto ? crypto : null,
): Promise<MemoryStorage> {
  if (!factory || !cryptoImpl) return new InMemoryStorage();
  try {
    const db = await openMemoryDatabase(factory);
    const key = await getOrCreateMemoryKey(db, cryptoImpl);
    return new EncryptedStorage(new IndexedDbStorage(db), key, cryptoImpl);
  } catch (error) {
    console.warn('[Memory] IndexedDB unavailable, memory will not persist:', error);
    return new InMemoryStorage();
  }
}

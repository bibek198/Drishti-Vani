/**
 * Cloud-processing consent (DPDP Act 2023 style: notice first, affirmative opt-in, easy
 * withdrawal). Stored on the device only, with the notice version and the date, so a new
 * notice version asks again.
 */

/** Bump when docs/PRIVACY.md or the consent text changes materially. */
export const CONSENT_VERSION = '2026-12-v1';
export const CONSENT_STORAGE_KEY = 'drishti-vani.cloudConsent';

export type ConsentMethod = 'voice' | 'button';

export interface ConsentRecord {
  granted: boolean;
  /** Notice version the decision was made against. */
  version: string;
  /** ISO-8601 time of the decision. */
  at: string;
  method: ConsentMethod;
}

export interface ConsentStoreOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now?: () => Date;
  version?: string;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function parseRecord(raw: string | null): ConsentRecord | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const r = value as Partial<ConsentRecord>;
    if (typeof r.granted !== 'boolean' || typeof r.version !== 'string') return null;
    if (typeof r.at !== 'string') return null;
    return {
      granted: r.granted,
      version: r.version,
      at: r.at,
      method: r.method === 'voice' ? 'voice' : 'button',
    };
  } catch {
    return null;
  }
}

export class ConsentStore {
  readonly version: string;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly now: () => Date;
  private record: ConsentRecord | null;
  private readonly listeners = new Set<() => void>();
  /** When the consent question was last put to the user (voice prompt or spoken notice). */
  private promptedAtMs: number | null = null;

  constructor(options: ConsentStoreOptions = {}) {
    this.storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.now = options.now ?? (() => new Date());
    this.version = options.version ?? CONSENT_VERSION;
    let raw: string | null;
    try {
      raw = this.storage?.getItem(CONSENT_STORAGE_KEY) ?? null;
    } catch {
      raw = null;
    }
    this.record = parseRecord(raw);
  }

  /** The stored decision (any version), or null if the user never decided. */
  get(): ConsentRecord | null {
    return this.record;
  }

  /** Cloud processing allowed: granted against the current notice version. */
  hasConsent(): boolean {
    return this.record?.granted === true && this.record.version === this.version;
  }

  /** The user has decided (yes or no) on the current notice; false shows the first-run card. */
  isDecided(): boolean {
    return this.record !== null && this.record.version === this.version;
  }

  grant(method: ConsentMethod): ConsentRecord {
    return this.save(true, method);
  }

  /** Withdraw (or decline). Takes effect immediately for the next cloud request. */
  withdraw(method: ConsentMethod): ConsentRecord {
    return this.save(false, method);
  }

  /**
   * Records that the consent question was just asked (by the voice prompt or by the consent
   * card reading the notice aloud), so a spoken "haan" right after counts as the answer.
   * Session-only; never persisted.
   */
  markPrompted(atMs: number): void {
    this.promptedAtMs = atMs;
  }

  getPromptedAt(): number | null {
    return this.promptedAtMs;
  }

  clearPrompt(): void {
    this.promptedAtMs = null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private save(granted: boolean, method: ConsentMethod): ConsentRecord {
    const record: ConsentRecord = {
      granted,
      version: this.version,
      at: this.now().toISOString(),
      method,
    };
    this.record = record;
    try {
      this.storage?.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // Storage full or disabled: the decision still holds for this session.
    }
    this.listeners.forEach((l) => {
      l();
    });
    return record;
  }
}

/** App-wide consent (localStorage). The cloud client and the UI read the same instance. */
export const cloudConsent = new ConsentStore();

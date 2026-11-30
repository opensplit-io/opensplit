import { useEffect, useState, useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { refreshAll } from './query';

/**
 * Offline outbox. A new expense or payment saved without a connection goes
 * into this queue (IndexedDB, so it survives a reload) and is sent when the
 * connection is back. Every item carries the client id the server uses to
 * spot a retry, so sending one twice never makes two expenses.
 *
 * Only creates are queued. An edit or a delete needs the current version from
 * the server, so those still need a connection.
 */

export interface OutboxItem {
  /** The client id of the expense or payment (also the queue key). */
  id: string;
  path: '/api/expenses' | '/api/payments';
  body: Record<string, unknown>;
  /** What to show in the "waiting to sync" list. */
  label: string;
  createdAt: number;
}

export interface OutboxStore {
  all(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  remove(id: string): Promise<void>;
}

// ------------------------------------------------------------ storage

const DB_NAME = 'opensplit';
const STORE = 'outbox';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexeddb'));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('indexeddb'));
  });
  return dbPromise;
}

export const indexedDbStore: OutboxStore = {
  async all() {
    const db = await openDb();
    const items = await request(db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<OutboxItem[]>);
    return items.sort((a, b) => a.createdAt - b.createdAt);
  },
  async put(item) {
    const db = await openDb();
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).put(item));
  },
  async remove(id) {
    const db = await openDb();
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
  },
};

/** For tests, and for browsers without IndexedDB (the queue then lasts until reload). */
export function memoryStore(): OutboxStore {
  const items = new Map<string, OutboxItem>();
  return {
    all: async () => [...items.values()].sort((a, b) => a.createdAt - b.createdAt),
    put: async (item) => void items.set(item.id, item),
    remove: async (id) => void items.delete(id),
  };
}

let store: OutboxStore = typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore;

/** Tests only. */
export function setOutboxStore(next: OutboxStore): void {
  store = next;
  pending = [];
  emit();
}

// ------------------------------------------------------------ state for the UI

let pending: OutboxItem[] = [];
const listeners = new Set<() => void>();
function emit(): void {
  for (const listener of listeners) listener();
}

async function reload(): Promise<void> {
  try {
    pending = await store.all();
  } catch {
    // IndexedDB can be blocked (private mode): fall back to memory.
    store = memoryStore();
    pending = [];
  }
  emit();
}

export function useOutbox(): OutboxItem[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
}

// ------------------------------------------------------------ queue and send

/** A save failed because there is no connection: is this the kind of error to queue? */
export function isOffline(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

export async function enqueue(item: Omit<OutboxItem, 'createdAt'>): Promise<void> {
  await store.put({ ...item, createdAt: Date.now() });
  await reload();
}

export interface FlushResult {
  sent: number;
  /** Refused by the server for good (for example the group was deleted); removed from the queue. */
  rejected: { item: OutboxItem; code: string }[];
  /** True when the connection is still down or the server had a problem: try again later. */
  stopped: boolean;
}

let flushing: Promise<FlushResult> | null = null;

/** Send everything in order. Stops at the first network or server error, so order is kept. */
export function flushOutbox(): Promise<FlushResult> {
  flushing ??= (async () => {
    const result: FlushResult = { sent: 0, rejected: [], stopped: false };
    try {
      for (const item of await store.all()) {
        try {
          await api(item.path, { json: { ...item.body, id: item.id } });
          await store.remove(item.id);
          result.sent += 1;
        } catch (error) {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 408 && error.status !== 429) {
            await store.remove(item.id);
            result.rejected.push({ item, code: error.code });
            continue;
          }
          result.stopped = true;
          break;
        }
      }
    } finally {
      flushing = null;
      await reload();
      if (result.sent > 0) await refreshAll();
    }
    return result;
  })();
  return flushing;
}

/**
 * Keep the outbox moving: send at start, when the browser says it is online,
 * and every 20 seconds while something waits. Returns what was refused, so
 * the app can tell the person.
 */
export function useOutboxSync(enabled: boolean, onRejected: (rejected: FlushResult['rejected']) => void): void {
  const [tick, setTick] = useState(0);
  const items = useOutbox();
  useEffect(() => {
    if (!enabled) return;
    void reload();
    const online = () => setTick((n) => n + 1);
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void flushOutbox().then((result) => {
      if (!cancelled && result.rejected.length > 0) onRejected(result.rejected);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tick]);
  useEffect(() => {
    if (!enabled || items.length === 0) return;
    const timer = setInterval(() => setTick((n) => n + 1), 20_000);
    return () => clearInterval(timer);
  }, [enabled, items.length]);
}

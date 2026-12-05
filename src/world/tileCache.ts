/**
 * Dual-Layer Persistent Tile Cache (In-Memory LRU + IndexedDB / OPFS)
 * Used in Web Worker & Main Thread so elevation, satellite, and vector tiles
 * persist locally across sessions with zero main-thread blocking.
 */

const DB_NAME = 'aero-horizon-tiles-v1';
const STORE_NAME = 'tiles';
const MAX_MEM_ITEMS = 320;

interface CacheEntry {
  key: string;
  buffer: ArrayBuffer;
  timestamp: number;
}

class TileCacheManager {
  private memory = new Map<string, ArrayBuffer>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private getDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const mem = this.memory.get(key);
    if (mem) {
      // Refresh LRU order
      this.memory.delete(key);
      this.memory.set(key, mem);
      return mem;
    }

    const db = await this.getDB();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const res = req.result as CacheEntry | undefined;
          if (res?.buffer) {
            this.setMemory(key, res.buffer);
            resolve(res.buffer);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async put(key: string, buffer: ArrayBuffer): Promise<void> {
    this.setMemory(key, buffer);
    const db = await this.getDB();
    if (!db) return;

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({ key, buffer, timestamp: Date.now() } satisfies CacheEntry);
    } catch {
      // Quota exceeded or private mode — memory cache still works
    }
  }

  private setMemory(key: string, buffer: ArrayBuffer): void {
    if (this.memory.size >= MAX_MEM_ITEMS) {
      const firstKey = this.memory.keys().next().value;
      if (firstKey !== undefined) this.memory.delete(firstKey);
    }
    this.memory.set(key, buffer);
  }
}

export const tileCache = new TileCacheManager();

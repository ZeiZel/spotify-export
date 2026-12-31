/**
 * Local asset cache for covers.
 *
 * Every cover image is downloaded once and stored locally in IndexedDB (Blob)
 * plus the browser Cache API, so the site keeps all artwork offline and never
 * re-requests remote CDN images on subsequent visits.
 *
 * Additionally, `uriCovers` remembers which cover belongs to which Spotify URI,
 * allowing lazy recovery when an entity's export record had no cover URL: when
 * a related resource's image arrives, we can adopt it immediately.
 */

const DB_NAME = 'spotify-export-assets';
const DB_VERSION = 1;
const COVERS = 'covers';
const URI_COVERS = 'uriCovers';
const CACHE_NAME = 'spotify-export-covers-v1';

const objectUrlCache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(COVERS)) db.createObjectStore(COVERS);
      if (!db.objectStoreNames.contains(URI_COVERS)) db.createObjectStore(URI_COVERS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  }));
}

function idbSet<T>(store: string, key: string, value: T): Promise<void> {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

export async function rememberUriCover(uri: string, url: string): Promise<void> {
  if (!uri || !url) return;
  await idbSet(URI_COVERS, uri, url);
}

export async function getUriCover(uri: string): Promise<string | null> {
  if (!uri) return null;
  return (await idbGet<string>(URI_COVERS, uri)) ?? null;
}

export async function getCachedCover(url: string): Promise<string | null> {
  if (!url) return null;
  const existing = objectUrlCache.get(url);
  if (existing) return existing;
  try {
    const cached = await idbGet<Blob>(COVERS, url);
    if (cached) {
      const objUrl = URL.createObjectURL(cached);
      objectUrlCache.set(url, objUrl);
      return objUrl;
    }
  } catch { /* IndexedDB unavailable */ }
  return null;
}

export async function cacheBlob(url: string, blob: Blob): Promise<string> {
  const existing = objectUrlCache.get(url);
  if (existing) return existing;
  const objUrl = URL.createObjectURL(blob);
  objectUrlCache.set(url, objUrl);
  try {
    await idbSet(COVERS, url, blob);
    const cache = await caches.open(CACHE_NAME);
    await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } }));
  } catch { /* storage quota / private mode — still works in memory */ }
  return objUrl;
}

export async function fetchAndCacheCover(url: string): Promise<string | null> {
  if (!url) return null;
  const cached = await getCachedCover(url);
  if (cached) return cached;
  const running = inflight.get(url);
  if (running) return running;

  const task = (async () => {
    try {
      // Cache API first (fast, already stored on disk by the browser)
      try {
        const cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(url);
        if (hit) {
          const blob = await hit.blob();
          return await cacheBlob(url, blob);
        }
      } catch { /* ignore */ }

      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) return null;
      return await cacheBlob(url, blob);
    } catch {
      return null;
    } finally {
      inflight.delete(url);
    }
  })();

  inflight.set(url, task);
  return task;
}

export async function discoverCoverViaOembed(uri: string): Promise<string | null> {
  if (!uri) return null;
  try {
    const res = await fetch(`/api/oembed?url=${encodeURIComponent(uri)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { thumbnail_url?: string };
    return data.thumbnail_url ?? null;
  } catch {
    return null;
  }
}

export async function cacheStats(): Promise<{ count: number }> {
  try {
    const db = await openDb();
    const count = await new Promise<number>((resolve, reject) => {
      const req = db.transaction(COVERS, 'readonly').objectStore(COVERS).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return { count };
  } catch {
    return { count: objectUrlCache.size };
  }
}

import { db } from './supabase';

const photoCache = new Map<number, string>();
const inFlight = new Map<number, Promise<string>>();

interface PendingRequest {
  id: number;
  resolve: (url: string) => void;
}

const CHUNK_SIZE = 6;
const BATCH_DELAY_MS = 35;

let pendingQueue: PendingRequest[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchChunk(ids: number[]): Promise<Record<number, string>> {
  const uniqueIds = Array.from(new Set(ids)).filter((id) => Number.isFinite(id));
  const result: Record<number, string> = {};
  if (uniqueIds.length === 0) return result;

  try {
    const { data, error } = await db
      .from('comidas_servidas')
      .select('id, foto_url')
      .in('id', uniqueIds);

    if (!error && data) {
      for (const row of data as Array<{ id: number; foto_url?: string | null }>) {
        const url = row.foto_url || '';
        photoCache.set(row.id, url);
        result[row.id] = url;
      }
    }
  } catch {
    // Fallback to empty string so thumbnail renders default image
  }

  for (const id of uniqueIds) {
    if (!(id in result)) {
      result[id] = photoCache.get(id) || '';
    }
  }
  return result;
}

async function flushQueue(): Promise<void> {
  flushTimer = null;
  if (pendingQueue.length === 0) return;

  const batch = pendingQueue;
  pendingQueue = [];

  // Group requests by dish ID
  const resolversById = new Map<number, Array<(url: string) => void>>();
  for (const item of batch) {
    const list = resolversById.get(item.id) || [];
    list.push(item.resolve);
    resolversById.set(item.id, list);
  }

  const allIds = Array.from(resolversById.keys());

  // Process in small chunks so Postgres never hits statement_timeout
  for (let i = 0; i < allIds.length; i += CHUNK_SIZE) {
    const chunkIds = allIds.slice(i, i + CHUNK_SIZE);
    const chunkData = await fetchChunk(chunkIds);
    for (const id of chunkIds) {
      const url = chunkData[id] || '';
      const resolvers = resolversById.get(id) || [];
      resolvers.forEach((fn) => fn(url));
      inFlight.delete(id);
    }
  }
}

export function getCachedDishPhoto(id: number): string | undefined {
  return photoCache.get(id);
}

export function setCachedDishPhoto(id: number, url: string): void {
  if (url) {
    photoCache.set(id, url);
  }
}

export function fetchDishPhoto(id: number): Promise<string> {
  if (photoCache.has(id)) {
    return Promise.resolve(photoCache.get(id) || '');
  }

  const existing = inFlight.get(id);
  if (existing) {
    return existing;
  }

  const promise = new Promise<string>((resolve) => {
    pendingQueue.push({ id, resolve });
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        void flushQueue();
      }, BATCH_DELAY_MS);
    }
  });

  inFlight.set(id, promise);
  return promise;
}

export async function loadDishPhotos(ids: number[]): Promise<Record<number, string>> {
  const result: Record<number, string> = {};
  const missing: number[] = [];

  for (const id of Array.from(new Set(ids))) {
    if (photoCache.has(id)) {
      result[id] = photoCache.get(id) || '';
    } else {
      missing.push(id);
    }
  }

  for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
    const chunkIds = missing.slice(i, i + CHUNK_SIZE);
    const chunkData = await fetchChunk(chunkIds);
    Object.assign(result, chunkData);
  }

  return result;
}

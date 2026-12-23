// Tiny promise wrapper around IndexedDB. Stores:
//   projects: { id, name, updatedAt, doc, thumb }  — autosaved plans
//   blobs:    key → Blob                            — raw scans, custom GLB models
//   cache:    key → any                             — rendered library thumbnails
import type { PlanDoc } from '../model/types';

const DB_NAME = 'planform';
const VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
        if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface ProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  doc: PlanDoc;
  thumb?: string; // SVG data URL
}
export type ProjectSummary = Omit<ProjectRecord, 'doc'> & { rooms: number; area?: number };

export const saveProject = (p: ProjectRecord) => tx('projects', 'readwrite', (s) => s.put(p));
export const loadProject = (id: string) => tx<ProjectRecord | undefined>('projects', 'readonly', (s) => s.get(id));
export const deleteProject = async (id: string) => {
  await tx('projects', 'readwrite', (s) => s.delete(id));
  await tx('blobs', 'readwrite', (s) => s.delete(`scan:${id}`));
};
export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await tx<ProjectRecord[]>('projects', 'readonly', (s) => s.getAll());
  return all
    .map(({ doc, ...rest }) => ({ ...rest, rooms: doc.rooms.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export const putBlob = (key: string, b: Blob) => tx('blobs', 'readwrite', (s) => s.put(b, key));
export const getBlob = (key: string) => tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(key));
export const deleteBlob = (key: string) => tx('blobs', 'readwrite', (s) => s.delete(key));
export async function listBlobKeys(prefix: string): Promise<string[]> {
  const keys = await tx<IDBValidKey[]>('blobs', 'readonly', (s) => s.getAllKeys());
  return keys.map(String).filter((k) => k.startsWith(prefix));
}

export const cacheGet = <T>(key: string) => tx<T | undefined>('cache', 'readonly', (s) => s.get(key)).catch(() => undefined);
export const cacheSet = (key: string, v: unknown) => tx('cache', 'readwrite', (s) => s.put(v, key)).catch(() => undefined);

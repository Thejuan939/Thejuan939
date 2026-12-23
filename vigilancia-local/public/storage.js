/**
 * storage.js - Almacenamiento de grabaciones en IndexedDB
 * ------------------------------------------------------------------
 * Los clips grabados por la camara se guardan AQUI, dentro del
 * navegador del propio telefono-camara. Persisten aunque cierres
 * la pestana o el navegador, y aunque nadie este mirando.
 *
 * Cada registro:
 *   { id, name, mime, size, durationMs, createdAt, trigger, blob }
 */

const DB_NAME = 'vigilancia-local';
const DB_VERSION = 1;
const STORE = 'recordings';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode) {
  return openDB().then((db) => db.transaction(STORE, mode).objectStore(STORE));
}

/** Guarda un clip. Devuelve el registro (sin el blob pesado). */
export async function saveRecording({ blob, mime, durationMs, trigger, cameraName }) {
  const id = 'rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const createdAt = Date.now();
  const record = {
    id,
    name: buildName(cameraName, createdAt),
    mime,
    size: blob.size,
    durationMs,
    createdAt,
    trigger, // 'motion' | 'manual'
    blob,
  };
  const store = await tx('readwrite');
  await promisify(store.add(record));
  const { blob: _omit, ...meta } = record;
  return meta;
}

/** Lista las grabaciones (metadatos, sin blob) ordenadas de nueva a vieja. */
export async function listRecordings() {
  const store = await tx('readonly');
  const all = await promisify(store.getAll());
  return all
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(({ blob, ...meta }) => meta);
}

/** Obtiene el blob de un clip para reproducir o descargar. */
export async function getRecordingBlob(id) {
  const store = await tx('readonly');
  const rec = await promisify(store.get(id));
  return rec ? rec.blob : null;
}

/** Borra un clip por id. */
export async function deleteRecording(id) {
  const store = await tx('readwrite');
  await promisify(store.delete(id));
}

/** Borra todas las grabaciones. */
export async function clearRecordings() {
  const store = await tx('readwrite');
  await promisify(store.clear());
}

/** Espacio usado/estimado (si el navegador lo soporta). */
export async function storageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  }
  return { usage: 0, quota: 0 };
}

// ---------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------
function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function buildName(cameraName, ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const safe = (cameraName || 'camara').replace(/[^\w\-]+/g, '-').slice(0, 20);
  return `${safe}_${stamp}`;
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
}

export function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

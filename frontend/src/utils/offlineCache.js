/**
 * Stockage hors-ligne léger via IndexedDB pour lire des chapitres sans connexion.
 * Chaque chapitre stocke ses planches sous forme de Blobs binaires + métadonnées.
 */
import { api } from '../api/client.js';

const DB_NAME = 'scan-aggregator-offline';
const DB_VERSION = 1;
const STORE_NAME = 'chapters';

let dbPromise = null;

function openOfflineDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB non disponible dans ce navigateur.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'chapterUrl' });
        store.createIndex('mangaUrl', 'mangaUrl', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Impossible d’ouvrir le stockage hors-ligne.'));
  });

  return dbPromise;
}

function txRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function fetchImageBlob(imageUrl, referer) {
  const proxied = api.getProxyUrl(imageUrl, referer);
  const res = await fetch(proxied, { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.blob();
}

/**
 * Télécharge toutes les planches d'un chapitre (concurrence 3) et les stocke en IndexedDB.
 */
export async function downloadOfflineChapter({
  mangaUrl,
  mangaTitle,
  source,
  chapter,
  onProgress,
}) {
  const data = await api.getPages(source, chapter.url);
  const urls = Array.isArray(data?.pages) ? data.pages : [];
  if (urls.length === 0) {
    throw new Error('Aucune planche disponible pour ce chapitre.');
  }

  const referer = data.referer || mangaUrl;
  const blobs = new Array(urls.length);
  let completed = 0;
  let totalBytes = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < urls.length) {
      const idx = cursor++;
      const blob = await fetchImageBlob(urls[idx], referer);
      blobs[idx] = blob;
      totalBytes += blob.size || 0;
      completed++;
      onProgress?.(completed, urls.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, () => worker()));

  const db = await openOfflineDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const record = {
    chapterUrl: chapter.url,
    mangaUrl,
    mangaTitle: mangaTitle || '',
    source,
    chapterNumber: Number(chapter.number) || 0,
    chapterTitle: chapter.title || `Chapitre ${chapter.number}`,
    pageCount: blobs.length,
    sizeBytes: totalBytes,
    downloadedAt: Date.now(),
    blobs,
  };
  await txRequest(tx.objectStore(STORE_NAME).put(record));

  return {
    chapterUrl: record.chapterUrl,
    pageCount: record.pageCount,
    sizeBytes: record.sizeBytes,
  };
}

/**
 * Lit un chapitre stocké hors-ligne et renvoie ses Blobs (ou null si absent).
 */
export async function getOfflineChapter(chapterUrl) {
  if (!chapterUrl) return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const record = await txRequest(tx.objectStore(STORE_NAME).get(chapterUrl));
    if (!record || !Array.isArray(record.blobs) || record.blobs.length === 0) return null;
    return record;
  } catch {
    return null;
  }
}

/**
 * Liste les chapitres hors-ligne d'une œuvre donnée (sans charger les blobs en mémoire inutilement).
 */
export async function listOfflineChaptersForManga(mangaUrl) {
  if (!mangaUrl) return { urls: new Set(), count: 0, totalBytes: 0 };
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const idx = tx.objectStore(STORE_NAME).index('mangaUrl');
    const rows = await txRequest(idx.getAll(mangaUrl));
    const urls = new Set();
    let totalBytes = 0;
    for (const row of rows || []) {
      urls.add(row.chapterUrl);
      totalBytes += Number(row.sizeBytes) || 0;
    }
    return { urls, count: urls.size, totalBytes };
  } catch {
    return { urls: new Set(), count: 0, totalBytes: 0 };
  }
}

export async function deleteOfflineChapter(chapterUrl) {
  if (!chapterUrl) return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    await txRequest(tx.objectStore(STORE_NAME).delete(chapterUrl));
  } catch {
    // Ignore
  }
}

export async function deleteOfflineByManga(mangaUrl) {
  if (!mangaUrl) return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const idx = store.index('mangaUrl');
    const keys = await txRequest(idx.getAllKeys(mangaUrl));
    for (const key of keys || []) {
      store.delete(key);
    }
  } catch {
    // Ignore
  }
}

export function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} Ko`;
  return `${(b / (1024 * 1024)).toFixed(1)} Mo`;
}

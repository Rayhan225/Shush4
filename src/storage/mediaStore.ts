// IndexedDB encrypted media & resumable chunk store + 3-stage progressive image pipeline + real audio waveform extraction

import { getShushAndroidBridge } from '../config/relayEndpoint';

const DB_NAME = 'shush_media_vault_v2';
const STORE_NAME = 'media_blobs';
const CHUNK_STORE = 'resumable_chunks';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(CHUNK_STORE)) {
        db.createObjectStore(CHUNK_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putLocalMediaRecord(id: string, value: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB restricted
  }
}

export async function getLocalMediaRecord(id: string): Promise<string | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteLocalMediaRecord(id: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function deleteLocalMediaRecords(ids: string[]): Promise<void> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of unique) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function pruneOrphanedMediaRecords(activeIds: Set<string>): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, CHUNK_STORE], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const key = String(cursor.key);
        if (!activeIds.has(key)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.objectStore(CHUNK_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

// Resumable chunk checkpoint helpers (resume exact missing chunk across Wi-Fi / mobile / offline handoffs)
export async function putChunkCheckpoint(
  blobId: string,
  index: number,
  chunkData: string
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE, 'readwrite');
      tx.objectStore(CHUNK_STORE).put(chunkData, `${blobId}:${index}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getChunkCheckpoint(blobId: string, index: number): Promise<string | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE, 'readonly');
      const req = tx.objectStore(CHUNK_STORE).get(`${blobId}:${index}`);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearChunkCheckpoints(blobId: string, totalChunks: number): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE, 'readwrite');
      const store = tx.objectStore(CHUNK_STORE);
      for (let i = 0; i < totalChunks; i++) {
        store.delete(`${blobId}:${i}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function clearAllLocalMedia(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, CHUNK_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(CHUNK_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getDeviceStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
} | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage || 0,
        quotaBytes: est.quota || 0,
      };
    }
  } catch {
    // Ignore
  }
  return null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function renderResizedJpeg(img: HTMLImageElement, maxDim: number, quality: number): string {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Math.round((b64.length * 3) / 4);
}

export async function createAvatarDataUrl(file: Blob): Promise<string> {
  const raw = await readFileAsDataUrl(file);
  const img = await loadImageElement(raw);
  const size = 220;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return raw;

  const minSide = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - minSide) / 2;
  const sy = (img.naturalHeight - minSide) / 2;
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.8);
}

// 3-Stage Progressive Delivery:
// 1) Micro preview (~2-4 KB) for instant display even on weak 2G links
// 2) Light preview (adaptive quality when bandwidth saver is active)
// 3) Full HD original uploaded via content-addressed resumable chunks
export async function prepareLightAndHdImage(
  fileOrDataUrl: Blob | string,
  lowBandwidth = false
): Promise<{
  microPreviewDataUrl: string;
  lightDataUrl: string;
  lightBytes: number;
  hdDataUrl: string;
  hdBytes: number;
}> {
  const raw = typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await readFileAsDataUrl(fileOrDataUrl);
  const img = await loadImageElement(raw);
  const microPreviewDataUrl = renderResizedJpeg(img, 96, 0.42) || raw;
  const lightDataUrl =
    renderResizedJpeg(img, lowBandwidth ? 380 : 560, lowBandwidth ? 0.5 : 0.64) || raw;
  const hdDataUrl = renderResizedJpeg(img, 1920, 0.9) || raw;
  return {
    microPreviewDataUrl,
    lightDataUrl,
    lightBytes: estimateDataUrlBytes(lightDataUrl),
    hdDataUrl,
    hdBytes: estimateDataUrlBytes(hdDataUrl),
  };
}

export async function extractRealWaveform(audioBlob: Blob, bars = 24): Promise<number[]> {
  try {
    const arrayBuf = await audioBlob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const channel = decoded.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channel.length / bars));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < bars; i++) {
      let sum = 0;
      const start = i * blockSize;
      for (let j = 0; j < blockSize && start + j < channel.length; j++) {
        sum += Math.abs(channel[start + j]);
      }
      const avg = sum / blockSize;
      peaks.push(avg);
      if (avg > maxPeak) maxPeak = avg;
    }
    await ctx.close();
    return peaks.map((p) => Math.max(0.14, Math.min(1, p / maxPeak)));
  } catch {
    return Array.from({ length: bars }, () => 0.35);
  }
}

export function triggerDeviceDownload(dataUrl: string, fileName: string) {
  let mime = 'application/octet-stream';
  if (dataUrl.startsWith('data:')) {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx > 0) {
      mime = dataUrl.slice(5, commaIdx).split(';')[0] || mime;
    }
  }
  const bridge = getShushAndroidBridge();
  if (bridge?.saveFileToDownloads) {
    try {
      const saved = bridge.saveFileToDownloads(dataUrl, fileName, mime);
      if (saved) return;
    } catch {
      // Fall back to Blob URL download below
    }
  }
  let href = dataUrl;
  let objectUrl: string | null = null;
  if (dataUrl.startsWith('data:')) {
    try {
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx > 0) {
        const meta = dataUrl.slice(5, commaIdx);
        const mime = meta.split(';')[0] || 'application/octet-stream';
        const isBase64 = meta.includes(';base64');
        const raw = dataUrl.slice(commaIdx + 1);
        const bytes = isBase64
          ? Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
          : new TextEncoder().encode(decodeURIComponent(raw));
        const blob = new Blob([bytes], { type: mime });
        objectUrl = URL.createObjectURL(blob);
        href = objectUrl;
      }
    } catch {
      href = dataUrl;
    }
  }
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (objectUrl) {
    setTimeout(() => URL.revokeObjectURL(objectUrl!), 60_000);
  }
}

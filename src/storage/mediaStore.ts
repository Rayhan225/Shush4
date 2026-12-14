// IndexedDB binary-first media & resumable chunk store + 3-stage progressive image pipeline + real audio waveform extraction

import { getShushAndroidBridge } from '../config/relayEndpoint';

const DB_NAME = 'shush_media_vault_v2';
const DB_VERSION = 3;
const STORE_NAME = 'media_blobs';
const CHUNK_STORE = 'resumable_chunks';
const P2P_CHUNK_STORE = 'p2p_binary_chunks';

// Cache ephemeral blob: object URLs for binary records so UI components can render with zero Base64 bloat
const activeObjectUrls = new Map<string, string>();

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(CHUNK_STORE)) {
        db.createObjectStore(CHUNK_STORE);
      }
      if (!db.objectStoreNames.contains(P2P_CHUNK_STORE)) {
        db.createObjectStore(P2P_CHUNK_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getOrCreateObjectUrl(id: string, blob: Blob): string {
  const existing = activeObjectUrls.get(id);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  activeObjectUrls.set(id, url);
  return url;
}

export function revokeLocalMediaObjectUrl(id: string): void {
  const existing = activeObjectUrls.get(id);
  if (existing) {
    try {
      URL.revokeObjectURL(existing);
    } catch {
      // Ignore
    }
    activeObjectUrls.delete(id);
  }
}

export function revokeAllMediaObjectUrls(): void {
  for (const url of activeObjectUrls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }
  activeObjectUrls.clear();
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    return new Blob([dataUrl], { type: 'application/octet-stream' });
  }
  const meta = dataUrl.slice(5, commaIdx);
  const mime = meta.split(';')[0] || 'application/octet-stream';
  const isBase64 = meta.includes(';base64');
  const raw = dataUrl.slice(commaIdx + 1);
  if (!isBase64) {
    return new Blob([new TextEncoder().encode(decodeURIComponent(raw))], { type: mime });
  }
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function putLocalMediaRecord(id: string, value: string): Promise<void> {
  revokeLocalMediaObjectUrl(id);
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

export async function putLocalMediaBlob(id: string, blob: Blob): Promise<void> {
  revokeLocalMediaObjectUrl(id);
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB restricted
  }
}

/**
 * Returns a directly renderable src string for <img>, <video>, or <audio>:
 * - If stored as a native binary Blob, returns a cached ephemeral blob: URL (zero Base64 RAM copy).
 * - If stored as a legacy data: URL string, returns the string directly.
 */
export async function getLocalMediaRecord(id: string): Promise<string | null> {
  try {
    const db = await openMediaDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (typeof raw === 'string') return raw;
    if (raw instanceof Blob) return getOrCreateObjectUrl(id, raw);
    return null;
  } catch {
    return null;
  }
}

/**
 * Returns a native Blob regardless of whether the underlying IndexedDB record is a Blob or legacy data: URL.
 */
export async function getLocalMediaBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openMediaDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (raw instanceof Blob) return raw;
    if (typeof raw === 'string' && raw.startsWith('data:')) {
      return dataUrlToBlob(raw);
    }
    return null;
  } catch {
    return null;
  }
}

export async function deleteLocalMediaRecord(id: string): Promise<void> {
  revokeLocalMediaObjectUrl(id);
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
  for (const id of unique) {
    revokeLocalMediaObjectUrl(id);
  }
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

/**
 * Removes orphaned media records while strictly preserving active resumable download checkpoints
 * and active P2P binary transfer chunks.
 */
export async function pruneOrphanedMediaRecords(
  activeIds: Set<string>,
  activeTransferOrBlobIds?: Set<string>
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = [STORE_NAME, CHUNK_STORE, P2P_CHUNK_STORE].filter((s) =>
        db.objectStoreNames.contains(s)
      );
      const tx = db.transaction(storeNames, 'readwrite');

      const mediaStore = tx.objectStore(STORE_NAME);
      const mediaReq = mediaStore.openKeyCursor();
      mediaReq.onsuccess = () => {
        const cursor = mediaReq.result;
        if (!cursor) return;
        const key = String(cursor.key);
        if (!activeIds.has(key)) {
          revokeLocalMediaObjectUrl(key);
          cursor.delete();
        }
        cursor.continue();
      };

      // Only prune chunk checkpoints whose parent blobId/transferId is no longer referenced
      if (activeTransferOrBlobIds && db.objectStoreNames.contains(CHUNK_STORE)) {
        const chunkReq = tx.objectStore(CHUNK_STORE).openKeyCursor();
        chunkReq.onsuccess = () => {
          const cursor = chunkReq.result;
          if (!cursor) return;
          const key = String(cursor.key);
          const parentId = key.split(':')[0] || '';
          if (parentId && !activeTransferOrBlobIds.has(parentId)) {
            cursor.delete();
          }
          cursor.continue();
        };
      }

      if (activeTransferOrBlobIds && db.objectStoreNames.contains(P2P_CHUNK_STORE)) {
        const p2pReq = tx.objectStore(P2P_CHUNK_STORE).openKeyCursor();
        p2pReq.onsuccess = () => {
          const cursor = p2pReq.result;
          if (!cursor) return;
          const key = String(cursor.key);
          const parentId = key.split(':')[0] || '';
          if (parentId && !activeTransferOrBlobIds.has(parentId)) {
            cursor.delete();
          }
          cursor.continue();
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

// --- Zero-Server Binary P2P Chunk Store (Constant-RAM Streaming for Multi-GB Files) ---

export async function putBinaryP2PChunk(
  transferId: string,
  index: number,
  bytes: Uint8Array
): Promise<void> {
  const db = await openMediaDb();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  // Store each chunk as a disk-backed Blob so assembling multi-GB files creates a composite Blob with near-zero RAM
  const chunkBlob = new Blob([copy.buffer]);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(P2P_CHUNK_STORE, 'readwrite');
    tx.objectStore(P2P_CHUNK_STORE).put(chunkBlob, `${transferId}:${index}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getBinaryP2PChunk(
  transferId: string,
  index: number
): Promise<Uint8Array | null> {
  try {
    const db = await openMediaDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(P2P_CHUNK_STORE, 'readonly');
      const req = tx.objectStore(P2P_CHUNK_STORE).get(`${transferId}:${index}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (raw instanceof Blob) return new Uint8Array(await raw.arrayBuffer());
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    if (raw instanceof Uint8Array) return raw;
    return null;
  } catch {
    return null;
  }
}

export async function listBinaryP2PChunkIndices(transferId: string): Promise<number[]> {
  try {
    const db = await openMediaDb();
    const prefix = `${transferId}:`;
    return await new Promise<number[]>((resolve, reject) => {
      const indices: number[] = [];
      const tx = db.transaction(P2P_CHUNK_STORE, 'readonly');
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = tx.objectStore(P2P_CHUNK_STORE).openKeyCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          indices.sort((a, b) => a - b);
          resolve(indices);
          return;
        }
        const idx = Number(String(cursor.key).slice(prefix.length));
        if (Number.isInteger(idx) && idx >= 0) {
          indices.push(idx);
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function assembleBinaryP2PChunksToBlob(
  transferId: string,
  totalChunks: number,
  mimeType: string
): Promise<Blob | null> {
  try {
    const db = await openMediaDb();
    const parts: BlobPart[] = new Array(totalChunks);
    const BATCH = 64;
    for (let start = 0; start < totalChunks; start += BATCH) {
      const end = Math.min(totalChunks, start + BATCH);
      const slice = await new Promise<Array<BlobPart | null>>((resolve, reject) => {
        const tx = db.transaction(P2P_CHUNK_STORE, 'readonly');
        const store = tx.objectStore(P2P_CHUNK_STORE);
        const results: Array<BlobPart | null> = new Array(end - start).fill(null);
        for (let i = start; i < end; i++) {
          const offset = i - start;
          const req = store.get(`${transferId}:${i}`);
          req.onsuccess = () => {
            if (req.result instanceof Blob) {
              results[offset] = req.result;
            } else if (req.result instanceof ArrayBuffer) {
              results[offset] = new Blob([req.result]);
            } else if (req.result instanceof Uint8Array) {
              results[offset] = new Blob([
                req.result.buffer.slice(
                  req.result.byteOffset,
                  req.result.byteOffset + req.result.byteLength
                ) as ArrayBuffer,
              ]);
            }
          };
        }
        tx.oncomplete = () => resolve(results);
        tx.onerror = () => reject(tx.error);
      });
      for (let i = 0; i < slice.length; i++) {
        if (!slice[i]) return null;
        parts[start + i] = slice[i]!;
      }
    }
    return new Blob(parts, { type: mimeType || 'application/octet-stream' });
  } catch {
    return null;
  }
}

export async function clearBinaryP2PChunks(transferId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    const prefix = `${transferId}:`;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(P2P_CHUNK_STORE, 'readwrite');
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = tx.objectStore(P2P_CHUNK_STORE).openKeyCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

// --- Legacy / Relay Resumable Chunk Checkpoints ---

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
  revokeAllMediaObjectUrls();
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = [STORE_NAME, CHUNK_STORE, P2P_CHUNK_STORE].filter((s) =>
        db.objectStoreNames.contains(s)
      );
      const tx = db.transaction(storeNames, 'readwrite');
      for (const s of storeNames) {
        tx.objectStore(s).clear();
      }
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

export async function getLocalMediaByteInventory(): Promise<{
  totalBytes: number;
  chunkBytes: number;
  byId: Record<string, number>;
}> {
  const byId: Record<string, number> = {};
  let totalBytes = 0;
  let chunkBytes = 0;
  try {
    const db = await openMediaDb();
    const storeNames = [STORE_NAME, CHUNK_STORE, P2P_CHUNK_STORE].filter((s) =>
      db.objectStoreNames.contains(s)
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readonly');

      const measureVal = (val: unknown): number => {
        if (val instanceof Blob) return val.size;
        if (val instanceof ArrayBuffer) return val.byteLength;
        if (val instanceof Uint8Array) return val.byteLength;
        if (typeof val === 'string') {
          return val.startsWith('data:') ? estimateDataUrlBytes(val) : val.length;
        }
        return 0;
      };

      if (storeNames.includes(STORE_NAME)) {
        const req = tx.objectStore(STORE_NAME).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const bytes = measureVal(cursor.value);
          byId[String(cursor.key)] = bytes;
          totalBytes += bytes;
          cursor.continue();
        };
      }

      for (const cs of [CHUNK_STORE, P2P_CHUNK_STORE]) {
        if (!storeNames.includes(cs)) continue;
        const req = tx.objectStore(cs).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const bytes = measureVal(cursor.value);
          chunkBytes += bytes;
          totalBytes += bytes;
          cursor.continue();
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful empty inventory if IndexedDB unavailable
  }
  return { totalBytes, chunkBytes, byId };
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

export async function extractRealWaveform(audioBlob: Blob, bars = 28): Promise<number[]> {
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

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/**
 * Streams a native Blob to the user's device storage with flat RAM usage:
 * - Inside the Shush Android APK: writes in 192 KB chunks via streaming MediaStore JNI bridge (supports multi-GB files!).
 * - On Web / PWA: creates an ephemeral Blob URL and triggers native download.
 */
export async function saveBlobToDevice(
  blob: Blob,
  fileName: string,
  onProgress?: (ratio: number) => void
): Promise<boolean> {
  const mime = blob.type || 'application/octet-stream';
  const bridge = getShushAndroidBridge();

  // Preferred path on Android APK: chunked native MediaStore OutputStream (zero OOM on multi-GB files)
  if (
    bridge?.beginNativeFileSave &&
    bridge?.appendNativeFileChunk &&
    bridge?.finishNativeFileSave
  ) {
    const saveId = `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const started = bridge.beginNativeFileSave(saveId, fileName, mime);
      if (started) {
        const CHUNK_BYTES = 192 * 1024;
        const total = Math.max(1, blob.size);
        let offset = 0;
        while (offset < blob.size) {
          const slice = blob.slice(offset, Math.min(blob.size, offset + CHUNK_BYTES));
          const buf = await slice.arrayBuffer();
          const ok = bridge.appendNativeFileChunk(saveId, uint8ToBase64(new Uint8Array(buf)));
          if (!ok) {
            bridge.abortNativeFileSave?.(saveId);
            throw new Error('Chunk append failed');
          }
          offset += buf.byteLength;
          onProgress?.(Math.min(1, offset / total));
          // Yield periodically to keep UI smooth on huge exports
          if (offset % (CHUNK_BYTES * 8) === 0) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        const finished = bridge.finishNativeFileSave(saveId);
        if (finished) {
          onProgress?.(1);
          return true;
        }
      }
    } catch {
      bridge.abortNativeFileSave?.(saveId);
      // Fall through to legacy bridge for small files or browser blob download
    }
  }

  // Legacy Android single-call bridge only for small files (< 8 MB)
  if (bridge?.saveFileToDownloads && blob.size <= 8 * 1024 * 1024) {
    try {
      const dataUrl = await readFileAsDataUrl(blob);
      const saved = bridge.saveFileToDownloads(dataUrl, fileName, mime);
      if (saved) {
        onProgress?.(1);
        return true;
      }
    } catch {
      // Fall through to browser download
    }
  }

  // Standard Web / PWA download using zero-copy Blob object URL (no target="_blank" so Android WebView handles it)
  try {
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onProgress?.(1);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 90_000);
    return true;
  } catch {
    return false;
  }
}

export function triggerDeviceDownload(dataUrlOrBlobUrl: string, fileName: string) {
  if (dataUrlOrBlobUrl.startsWith('blob:')) {
    void fetch(dataUrlOrBlobUrl)
      .then((r) => r.blob())
      .then((blob) => saveBlobToDevice(blob, fileName))
      .catch(() => {
        const a = document.createElement('a');
        a.href = dataUrlOrBlobUrl;
        a.download = fileName;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      });
    return;
  }
  if (dataUrlOrBlobUrl.startsWith('data:')) {
    const blob = dataUrlToBlob(dataUrlOrBlobUrl);
    void saveBlobToDevice(blob, fileName);
    return;
  }
  const a = document.createElement('a');
  a.href = dataUrlOrBlobUrl;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

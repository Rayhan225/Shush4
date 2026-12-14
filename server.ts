import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  getOnlineAnimatedPackDef,
  getStickerPackById,
  listStickerPackSummaries,
} from './src/data/stickerPacksCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

interface PeerConnection {
  ws: WebSocket;
  rendezvousId: string;
  publicKeyJwk?: JsonWebKey;
  showActiveStatus: boolean;
  powerSave: boolean;
  connectedAt: number;
  lastPong: number;
}

interface QueuedPacket {
  id: string;
  targetRendezvousId: string;
  senderRendezvousId: string;
  packetType: string;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

interface EncryptedContactBlob {
  ciphertext: string;
  iv: string;
  updatedAt: number;
}

interface EncryptedMediaBlob {
  ciphertext: string;
  iv: string;
  mimeType: string;
  createdAt: number;
  expiresAt: number;
}

interface ChunkedEncryptedBlob {
  iv: string;
  mimeType: string;
  totalChunks: number;
  chunks: Map<number, { data: string; sha256: string }>;
  createdAt: number;
  expiresAt: number;
}

// Strict zero-duplicate identity ownership registry (maps rendezvousId -> SHA-256 public key thumbprint)
// Zero usernames, zero codes, zero plaintext PII stored!
const claimedIdentities = new Map<string, { pubKeyHash: string; claimedAt: number }>();

// Ephemeral in-memory zero-knowledge relay (zero plaintext inspected or written to disk)
const activePeers = new Map<string, Set<PeerConnection>>();
const offlineQueues = new Map<string, QueuedPacket[]>();
const encryptedContactBlobs = new Map<string, EncryptedContactBlob>();
const encryptedMediaBlobs = new Map<string, EncryptedMediaBlob>();
const chunkedMediaBlobs = new Map<string, ChunkedEncryptedBlob>();

const MAX_QUEUE_PER_PEER = 260;
const MAX_MEDIA_BLOBS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

function sendJson(ws: WebSocket, data: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function hashPublicKeyJwk(jwk?: JsonWebKey): string {
  if (!jwk) return '';
  return crypto.createHash('sha256').update(JSON.stringify(jwk)).digest('hex');
}

function hasVisiblePresence(rendezvousId: string): { visible: boolean; publicKeyJwk?: JsonWebKey } {
  const conns = activePeers.get(rendezvousId);
  if (!conns || conns.size === 0) return { visible: false };
  for (const c of conns) {
    if (c.showActiveStatus) {
      return { visible: true, publicKeyJwk: c.publicKeyJwk };
    }
  }
  return { visible: false };
}

function broadcastPresence(rendezvousId: string, online: boolean, publicKeyJwk?: JsonWebKey) {
  const msg = JSON.stringify({
    type: 'presence:update',
    rendezvousId,
    online,
    publicKeyJwk,
    timestamp: Date.now(),
  });
  for (const [, conns] of activePeers) {
    for (const conn of conns) {
      if (conn.rendezvousId !== rendezvousId && conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.send(msg);
      }
    }
  }
}

function purgeExpired() {
  const now = Date.now();
  for (const [key, list] of offlineQueues.entries()) {
    const kept = list.filter((item) => item.expiresAt > now);
    if (kept.length === 0) offlineQueues.delete(key);
    else offlineQueues.set(key, kept);
  }
  for (const [id, blob] of encryptedMediaBlobs.entries()) {
    if (blob.expiresAt <= now) encryptedMediaBlobs.delete(id);
  }
  for (const [id, blob] of chunkedMediaBlobs.entries()) {
    if (blob.expiresAt <= now) chunkedMediaBlobs.delete(id);
  }
}

function deliverOrQueue(
  targetId: string,
  senderId: string,
  packetId: string,
  packetType: string,
  payload: Record<string, unknown>,
  ttlMs: number
): 'delivered' | 'queued' {
  const targetConns = activePeers.get(targetId);
  if (targetConns && targetConns.size > 0) {
    for (const tc of targetConns) {
      sendJson(tc.ws, { ...payload, type: packetType });
    }
    return 'delivered';
  }

  const queue = offlineQueues.get(targetId) || [];
  if (!queue.some((q) => q.id === packetId)) {
    const now = Date.now();
    queue.push({
      id: packetId,
      targetRendezvousId: targetId,
      senderRendezvousId: senderId,
      packetType,
      payload,
      createdAt: now,
      expiresAt: now + ttlMs,
    });
    if (queue.length > MAX_QUEUE_PER_PEER) {
      queue.shift();
    }
    offlineQueues.set(targetId, queue);
  }
  return 'queued';
}

// Privacy-preserving online GIF & transparent Sticker proxy (WhatsApp-grade Tenor media library)
// Strictly validates query strings, caches for 90s to avoid rate limits, and never exposes client IP
interface GifResultItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
}

const mediaQueryCache = new Map<string, { items: GifResultItem[]; expiresAt: number }>();

async function fetchLiveTenorCatalog(
  kind: 'gifs' | 'stickers',
  mode: 'trending' | 'search',
  rawQuery: string
): Promise<GifResultItem[]> {
  const safeQuery = rawQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);

  const cacheKey = `${kind}:${mode}:${safeQuery}`;
  const cached = mediaQueryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  let targetUrl: string;
  if (kind === 'stickers') {
    const slug = safeQuery ? safeQuery.replace(/\s+/g, '-') : 'trending-cute-reactions';
    targetUrl = `https://tenor.com/search/${encodeURIComponent(slug)}-stickers`;
  } else {
    targetUrl =
      mode === 'search' && safeQuery
        ? `https://tenor.com/search/${encodeURIComponent(safeQuery.replace(/\s+/g, '-'))}-gifs`
        : 'https://tenor.com/';
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const html = await res.text();
    const rawMatches = Array.from(
      new Set(
        html.match(
          /https:\/\/media[0-9a-z.-]*\.tenor\.com\/(?:m\/)?[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:gif|webp)/g
        ) || []
      )
    );

    const grouped = new Map<
      string,
      { id: string; title: string; tinyGif?: string; fullGif?: string; stickerWebp?: string }
    >();

    for (const u of rawMatches) {
      const m = u.match(
        /tenor\.com\/(?:m\/)?([A-Za-z0-9_-]{8,14})(AAA[A-Za-z0-9]{2,3})\/([^/]+)\.(gif|webp)$/
      );
      if (!m) continue;
      const [, id, fmt, slug, ext] = m;
      let entry = grouped.get(id);
      if (!entry) {
        entry = {
          id,
          title: slug.replace(/[-_]+/g, ' ').trim().slice(0, 60) || (kind === 'stickers' ? 'Sticker' : 'GIF'),
        };
        grouped.set(id, entry);
      }
      if (ext === 'webp' && (fmt === 'AAAAm' || fmt === 'AAAAi' || fmt === 'AAAAj')) {
        entry.stickerWebp = u;
      } else if (ext === 'gif' && fmt === 'AAAAM') {
        entry.tinyGif = u;
      } else if (ext === 'gif' && fmt === 'AAAAC') {
        entry.fullGif = u;
      } else if (ext === 'webp' && !entry.stickerWebp) {
        entry.stickerWebp = u;
      }
    }

    const items: GifResultItem[] = [];
    for (const g of grouped.values()) {
      if (kind === 'stickers') {
        const stickerUrl = g.stickerWebp || g.tinyGif || g.fullGif;
        if (!stickerUrl) continue;
        items.push({
          id: g.id,
          title: g.title,
          previewUrl: stickerUrl,
          url: stickerUrl,
          width: 240,
          height: 240,
        });
      } else {
        const preview = g.tinyGif || g.fullGif || g.stickerWebp;
        const full = g.fullGif || g.tinyGif || g.stickerWebp;
        if (!preview || !full) continue;
        items.push({
          id: g.id,
          title: g.title,
          previewUrl: preview,
          url: full,
          width: 240,
          height: 180,
        });
      }
      if (items.length >= 36) break;
    }

    if (items.length > 0) {
      if (mediaQueryCache.size > 120) {
        const firstKey = mediaQueryCache.keys().next().value;
        if (firstKey) mediaQueryCache.delete(firstKey);
      }
      mediaQueryCache.set(cacheKey, { items, expiresAt: Date.now() + 90_000 });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Allow cross-origin API access from installed Capacitor Android WebView (https://localhost)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    purgeExpired();
    res.json({ ok: true });
  });

  app.get('/api/ice-servers', async (_req, res) => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.relay.metered.ca:80' },
    ];
    let hasCustomTurn = false;
    const customJson = process.env.ICE_SERVERS_JSON?.trim();
    if (customJson) {
      try {
        const parsed = JSON.parse(customJson);
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && entry.urls) {
              iceServers.push(entry);
              const u = Array.isArray(entry.urls) ? entry.urls.join(',') : String(entry.urls);
              if (/^turns?:/i.test(u)) hasCustomTurn = true;
            }
          }
        }
      } catch {
        // Ignore malformed ICE_SERVERS_JSON
      }
    }
    const turnUrlsRaw = (process.env.TURN_URLS || process.env.TURN_URL || '').trim();
    if (turnUrlsRaw) {
      const urls = turnUrlsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (urls.length > 0) {
        hasCustomTurn = true;
        iceServers.push({
          urls: urls.length === 1 ? urls[0] : urls,
          ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
          ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
        });
      }
    }
    const cfTokenId = process.env.CLOUDFLARE_TURN_TOKEN_ID?.trim();
    const cfApiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim();
    if (cfTokenId && cfApiToken) {
      try {
        const cfRes = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfApiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 3600 }),
          }
        );
        if (cfRes.ok) {
          const cfJson = (await cfRes.json()) as {
            iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }>;
          };
          if (Array.isArray(cfJson.iceServers) && cfJson.iceServers.length > 0) {
            hasCustomTurn = true;
            iceServers.push(...cfJson.iceServers);
          }
        }
      } catch {
        // Ignore transient Cloudflare TURN API errors
      }
    }
    const meteredDomain = process.env.METERED_DOMAIN?.trim();
    const meteredKey = process.env.METERED_API_KEY?.trim();
    if (meteredDomain && meteredKey) {
      try {
        const mRes = await fetch(
          `https://${encodeURIComponent(meteredDomain)}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`
        );
        if (mRes.ok) {
          const mJson = (await mRes.json()) as Array<{ urls: string | string[]; username?: string; credential?: string }>;
          if (Array.isArray(mJson) && mJson.length > 0) {
            hasCustomTurn = true;
            iceServers.push(...mJson);
          }
        }
      } catch {
        // Ignore transient Metered TURN API errors
      }
    }
    // Note: Do not inject unauthenticated or expired public TURN credentials here—
    // rejected TURN allocations delay WebRTC ICE by 10-15s. When no custom TURN env vars
    // are configured, Shush automatically falls back to its built-in E2E encrypted
    // real-time WebSocket/Relay media bridge if P2P ICE is blocked by CGNAT/symmetric NAT.
    void hasCustomTurn;
    res.json({ iceServers });
  });

  // Strict single-account / unique-ID check & claim (zero duplicate accounts or IDs)
  app.get('/api/identity/check/:rendezvousId', (req, res) => {
    const rid = String(req.params.rendezvousId || '').trim();
    if (!rid || rid.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(rid)) {
      res.status(400).json({ error: 'Invalid ID' });
      return;
    }
    const existing = claimedIdentities.get(rid);
    res.json({ available: !existing });
  });

  app.post('/api/identity/claim', (req, res) => {
    const { rendezvousId, publicKeyJwk } = req.body as {
      rendezvousId?: string;
      publicKeyJwk?: JsonWebKey;
    };
    const rid = String(rendezvousId || '').trim();
    if (!rid || rid.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(rid) || !publicKeyJwk) {
      res.status(400).json({ ok: false, error: 'Invalid identity payload' });
      return;
    }
    const pubKeyHash = hashPublicKeyJwk(publicKeyJwk);
    const existing = claimedIdentities.get(rid);
    if (existing && existing.pubKeyHash !== pubKeyHash) {
      res.status(409).json({
        ok: false,
        available: false,
        error: 'That username & code combination is already taken. Try a different code.',
      });
      return;
    }
    if (!existing) {
      claimedIdentities.set(rid, { pubKeyHash, claimedAt: Date.now() });
    }
    res.json({ ok: true, available: true });
  });

  // On-demand downloadable sticker packs (zero device storage until user taps Download)
  app.get('/api/sticker-packs', (_req, res) => {
    res.json({ packs: listStickerPackSummaries() });
  });

  app.get('/api/sticker-packs/:id', async (req, res) => {
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const staticPack = getStickerPackById(id);
    if (staticPack) {
      res.json({ pack: staticPack });
      return;
    }
    const onlineDef = getOnlineAnimatedPackDef(id);
    if (onlineDef) {
      const items = await fetchLiveTenorCatalog('stickers', 'search', onlineDef.searchQuery);
      if (items.length === 0) {
        res.status(503).json({ error: 'Sticker pack temporarily unavailable online' });
        return;
      }
      res.json({
        pack: {
          id: onlineDef.id,
          name: onlineDef.name,
          author: onlineDef.author,
          stickers: items.slice(0, 16).map((it) => ({
            id: `${onlineDef.id}-${it.id}`,
            label: it.title,
            dataUrl: it.url,
          })),
        },
      });
      return;
    }
    res.status(404).json({ error: 'Sticker pack not found' });
  });

  // Online-only privacy-proxied GIF & WhatsApp-style Sticker search & trending
  app.get('/api/gifs/trending', async (_req, res) => {
    const items = await fetchLiveTenorCatalog('gifs', 'trending', '');
    res.json({ items, online: items.length > 0 });
  });

  app.get('/api/gifs/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const items = await fetchLiveTenorCatalog('gifs', q ? 'search' : 'trending', q);
    res.json({ items, online: items.length > 0 });
  });

  app.get('/api/stickers/trending', async (_req, res) => {
    const items = await fetchLiveTenorCatalog('stickers', 'trending', 'bubu dudu love cat cute');
    res.json({ items, online: items.length > 0 });
  });

  app.get('/api/stickers/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const items = await fetchLiveTenorCatalog('stickers', 'search', q || 'cute love funny');
    res.json({ items, online: items.length > 0 });
  });

  // Built-in privacy-preserving auto-detect translator proxy
  app.post('/api/translate', async (req, res) => {
    const { text, targetLang, sourceLang } = req.body as {
      text?: string;
      targetLang?: string;
      sourceLang?: string;
    };
    const clean = String(text || '').trim().slice(0, 800);
    const tl = String(targetLang || 'en').replace(/[^a-zA-Z-]/g, '').slice(0, 10) || 'en';
    const sl =
      !sourceLang || sourceLang === 'auto'
        ? 'autodetect'
        : String(sourceLang).replace(/[^a-zA-Z-]/g, '').slice(0, 10);
    if (!clean) {
      res.status(400).json({ ok: false, error: 'Empty text' });
      return;
    }
    try {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        clean.slice(0, 500)
      )}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
      const r = await fetch(mmUrl, { headers: { Accept: 'application/json' } });
      if (!r.ok) {
        res.status(502).json({ ok: false });
        return;
      }
      const data = (await r.json()) as {
        responseStatus?: number;
        responseData?: { translatedText?: string; detectedLanguage?: string };
      };
      const translatedText = data.responseData?.translatedText?.trim();
      if (!translatedText || data.responseStatus === 403) {
        res.status(502).json({ ok: false });
        return;
      }
      res.json({
        ok: true,
        translatedText,
        detectedLanguage: data.responseData?.detectedLanguage || (sl === 'autodetect' ? 'auto' : sl),
      });
    } catch {
      res.status(502).json({ ok: false });
    }
  });

  // Single-shot zero-knowledge encrypted media blob
  app.post('/api/blob/:id', (req, res) => {
    purgeExpired();
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const { ciphertext, iv, mimeType, ttlMs } = req.body as {
      ciphertext?: string;
      iv?: string;
      mimeType?: string;
      ttlMs?: number;
    };
    if (!id || id.length > 80 || !ciphertext || !iv) {
      res.status(400).json({ error: 'Invalid encrypted media payload' });
      return;
    }
    if (encryptedMediaBlobs.size >= MAX_MEDIA_BLOBS) {
      const oldestKey = encryptedMediaBlobs.keys().next().value;
      if (oldestKey) encryptedMediaBlobs.delete(oldestKey);
    }
    const now = Date.now();
    const boundedTtl = Math.min(WEEK_MS, Math.max(60_000, Number(ttlMs) || 3 * DAY_MS));
    encryptedMediaBlobs.set(id, {
      ciphertext,
      iv,
      mimeType: String(mimeType || 'application/octet-stream'),
      createdAt: now,
      expiresAt: now + boundedTtl,
    });
    res.json({ ok: true, id });
  });

  app.get('/api/blob/:id', (req, res) => {
    purgeExpired();
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const blob = encryptedMediaBlobs.get(id);
    if (!blob) {
      res.status(404).json({ error: 'Media no longer available' });
      return;
    }
    res.json({
      id,
      ciphertext: blob.ciphertext,
      iv: blob.iv,
      mimeType: blob.mimeType,
    });
  });

  // Content-addressed resumable chunked encrypted blobs (SHA-256 verified per chunk)
  app.post('/api/blob/:id/chunk/:index', (req, res) => {
    purgeExpired();
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const index = Number(req.params.index);
    const { data, sha256, totalChunks, iv, mimeType } = req.body as {
      data?: string;
      sha256?: string;
      totalChunks?: number;
      iv?: string;
      mimeType?: string;
    };

    if (
      !id ||
      id.length > 80 ||
      !Number.isInteger(index) ||
      index < 0 ||
      !data ||
      !totalChunks ||
      totalChunks < 1 ||
      totalChunks > 4096 ||
      index >= totalChunks
    ) {
      res.status(400).json({ error: 'Invalid chunk payload' });
      return;
    }

    if (sha256) {
      const computed = crypto.createHash('sha256').update(data).digest('hex');
      if (computed !== sha256) {
        res.status(400).json({ error: 'Chunk integrity mismatch' });
        return;
      }
    }

    let entry = chunkedMediaBlobs.get(id);
    if (!entry) {
      if (chunkedMediaBlobs.size >= MAX_MEDIA_BLOBS) {
        const oldestKey = chunkedMediaBlobs.keys().next().value;
        if (oldestKey) chunkedMediaBlobs.delete(oldestKey);
      }
      const now = Date.now();
      entry = {
        iv: String(iv || ''),
        mimeType: String(mimeType || 'application/octet-stream'),
        totalChunks,
        chunks: new Map(),
        createdAt: now,
        expiresAt: now + 3 * DAY_MS,
      };
      chunkedMediaBlobs.set(id, entry);
    }

    if (iv && !entry.iv) entry.iv = iv;
    entry.chunks.set(index, {
      data,
      sha256: sha256 || crypto.createHash('sha256').update(data).digest('hex'),
    });

    res.json({
      ok: true,
      id,
      index,
      receivedCount: entry.chunks.size,
      totalChunks: entry.totalChunks,
    });
  });

  app.get('/api/blob/:id/meta', (req, res) => {
    purgeExpired();
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const entry = chunkedMediaBlobs.get(id);
    if (!entry) {
      res.status(404).json({ error: 'Chunked media not found' });
      return;
    }
    res.json({
      id,
      iv: entry.iv,
      mimeType: entry.mimeType,
      totalChunks: entry.totalChunks,
      receivedIndices: Array.from(entry.chunks.keys()).sort((a, b) => a - b),
    });
  });

  app.get('/api/blob/:id/chunk/:index', (req, res) => {
    purgeExpired();
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const index = Number(req.params.index);
    const entry = chunkedMediaBlobs.get(id);
    const chunk = entry?.chunks.get(index);
    if (!entry || !chunk) {
      res.status(404).json({ error: 'Chunk unavailable' });
      return;
    }
    res.json({
      id,
      index,
      data: chunk.data,
      sha256: chunk.sha256,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Adaptive power-conscious keepalive heartbeat
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [rendezvousId, conns] of activePeers.entries()) {
      for (const conn of conns) {
        const timeoutMs = conn.powerSave ? 95_000 : 50_000;
        if (now - conn.lastPong > timeoutMs) {
          conn.ws.terminate();
          conns.delete(conn);
          continue;
        }
        if (conn.ws.readyState === WebSocket.OPEN) {
          sendJson(conn.ws, { type: 'ping', ts: now });
        }
      }
      if (conns.size === 0) {
        activePeers.delete(rendezvousId);
        broadcastPresence(rendezvousId, false);
      }
    }
  }, 20_000);

  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', (ws: WebSocket) => {
    let currentConn: PeerConnection | null = null;

    ws.on('message', (raw, isBinary) => {
      // Fast-path zero-copy binary call:media relay frame (magic: 0x53 0x01)
      if (isBinary) {
        try {
          const buf = Buffer.isBuffer(raw)
            ? raw
            : Array.isArray(raw)
              ? Buffer.concat(raw)
              : Buffer.from(raw as ArrayBuffer);
          if (buf.length > 12 && buf[0] === 0x53 && buf[1] === 0x01 && currentConn?.rendezvousId) {
            const targetLen = buf[2];
            const callIdLen = buf[3];
            const headerTailStart = 11 + targetLen;
            if (targetLen > 0 && headerTailStart + callIdLen <= buf.length) {
              const targetId = buf.subarray(11, headerTailStart).toString('utf8');
              const senderBytes = Buffer.from(currentConn.rendezvousId, 'utf8');
              const targetConns = activePeers.get(targetId);
              if (targetConns && targetConns.size > 0 && senderBytes.length <= 255) {
                const rest = buf.subarray(headerTailStart);
                const out = Buffer.allocUnsafe(11 + senderBytes.length + rest.length);
                buf.copy(out, 0, 0, 11);
                out[2] = senderBytes.length;
                senderBytes.copy(out, 11);
                rest.copy(out, 11 + senderBytes.length);
                for (const tc of targetConns) {
                  if (tc.ws.readyState === WebSocket.OPEN && tc.ws.bufferedAmount < 512_000) {
                    tc.ws.send(out, { binary: true });
                  }
                }
              }
            }
          }
        } catch {
          // Drop malformed binary frame
        }
        return;
      }

      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'pong') {
          if (currentConn) currentConn.lastPong = Date.now();
          return;
        }

        if (type === 'power:state') {
          if (currentConn) {
            currentConn.powerSave = Boolean(msg.powerSave);
            currentConn.lastPong = Date.now();
          }
          return;
        }

        if (type === 'presence:visibility') {
          if (currentConn) {
            const nextVis = Boolean(msg.showActiveStatus);
            currentConn.showActiveStatus = nextVis;
            const status = hasVisiblePresence(currentConn.rendezvousId);
            broadcastPresence(currentConn.rendezvousId, status.visible, status.publicKeyJwk);
          }
          return;
        }

        if (type === 'register') {
          const rendezvousId = String(msg.rendezvousId || '').trim();
          if (!rendezvousId || rendezvousId.length > 128) return;
          const publicKeyJwk = msg.publicKeyJwk as JsonWebKey | undefined;
          const pubKeyHash = hashPublicKeyJwk(publicKeyJwk);

          // Record/verify single-owner uniqueness for this rendezvousId
          if (pubKeyHash) {
            const owner = claimedIdentities.get(rendezvousId);
            if (!owner) {
              claimedIdentities.set(rendezvousId, { pubKeyHash, claimedAt: Date.now() });
            } else if (owner.pubKeyHash !== pubKeyHash) {
              sendJson(ws, {
                type: 'identity:conflict',
                error: 'Another account already owns this username and code.',
              });
              return;
            }
          }

          if (currentConn) {
            const prevSet = activePeers.get(currentConn.rendezvousId);
            prevSet?.delete(currentConn);
            if (prevSet && prevSet.size === 0) activePeers.delete(currentConn.rendezvousId);
          }

          // Close stale duplicate sockets for the exact same rendezvousId so accounts stay strictly singular
          const existingSet = activePeers.get(rendezvousId);
          if (existingSet && existingSet.size > 0) {
            for (const stale of existingSet) {
              if (stale.ws !== ws) {
                try {
                  stale.ws.close(4001, 'Replaced by active session');
                } catch {
                  // Ignore
                }
                existingSet.delete(stale);
              }
            }
          }

          const showActiveStatus = msg.showActiveStatus !== false;
          currentConn = {
            ws,
            rendezvousId,
            publicKeyJwk,
            showActiveStatus,
            powerSave: Boolean(msg.powerSave),
            connectedAt: Date.now(),
            lastPong: Date.now(),
          };

          const peerSet = new Set<PeerConnection>([currentConn]);
          activePeers.set(rendezvousId, peerSet);

          const visiblePeers: string[] = [];
          for (const id of activePeers.keys()) {
            if (id !== rendezvousId && hasVisiblePresence(id).visible) {
              visiblePeers.push(id);
            }
          }

          sendJson(ws, {
            type: 'registered',
            rendezvousId,
            onlinePeers: visiblePeers,
          });

          if (showActiveStatus) {
            broadcastPresence(rendezvousId, true, currentConn.publicKeyJwk);
          }

          // Flush all queued encrypted envelopes, pings, moods, profile updates, reactions, and moments
          purgeExpired();
          const queued = offlineQueues.get(rendezvousId);
          if (queued && queued.length > 0) {
            for (const item of queued) {
              sendJson(ws, {
                ...item.payload,
                type: item.packetType,
                fromRelayQueue: true,
              });
              if (item.packetType === 'relay:envelope') {
                const senderConns = activePeers.get(item.senderRendezvousId);
                if (senderConns) {
                  for (const sc of senderConns) {
                    sendJson(sc.ws, {
                      type: 'relay:receipt',
                      messageId: item.id,
                      fromRendezvousId: rendezvousId,
                      status: 'delivered',
                      custodyHeld: false,
                    });
                  }
                }
              }
            }
            offlineQueues.delete(rendezvousId);
          }
          return;
        }

        if (type === 'presence:check') {
          const ids = Array.isArray(msg.rendezvousIds) ? msg.rendezvousIds.map(String) : [];
          const statuses: Record<string, { online: boolean; publicKeyJwk?: JsonWebKey }> = {};
          for (const id of ids) {
            const vis = hasVisiblePresence(id);
            statuses[id] = {
              online: vis.visible,
              publicKeyJwk: vis.publicKeyJwk,
            };
          }
          sendJson(ws, { type: 'presence:result', statuses });
          return;
        }

        if (type === 'typing:state') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          if (!targetId || !senderId) return;
          const targetConns = activePeers.get(targetId);
          if (targetConns) {
            for (const tc of targetConns) {
              sendJson(tc.ws, {
                type: 'typing:state',
                fromRendezvousId: senderId,
                isTyping: Boolean(msg.isTyping),
              });
            }
          }
          return;
        }

        // Global lightweight Ping / Tap across the world
        if (type === 'ping:tap') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const pingId = String(msg.pingId || `ping-${senderId}-${Date.now()}`);
          const kind = String(msg.kind || 'ping').slice(0, 24);
          if (!targetId || !senderId) return;
          deliverOrQueue(
            targetId,
            senderId,
            pingId,
            'ping:tap',
            {
              pingId,
              senderRendezvousId: senderId,
              senderDisplayName: String(msg.senderDisplayName || 'Contact').slice(0, 48),
              kind,
              timestamp: Date.now(),
            },
            DAY_MS
          );
          return;
        }

        // Live Sketch & Co-Canvas 1-on-1 real-time stroke & session relay
        if (type === 'sketch:event') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          if (!targetId || !senderId) return;
          const targetConns = activePeers.get(targetId);
          if (targetConns) {
            for (const tc of targetConns) {
              sendJson(tc.ws, {
                type: 'sketch:event',
                fromRendezvousId: senderId,
                action: msg.action,
                stroke: msg.stroke,
                strokeId: msg.strokeId,
                timestamp: Date.now(),
              });
            }
          }
          return;
        }

        // Two-person Watch / Listen Together lockstep timestamp sync
        if (type === 'media:sync') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          if (!targetId || !senderId) return;
          const targetConns = activePeers.get(targetId);
          if (targetConns) {
            for (const tc of targetConns) {
              sendJson(tc.ws, {
                type: 'media:sync',
                fromRendezvousId: senderId,
                event: msg.event,
              });
            }
          }
          return;
        }

        if (type === 'relay:envelope') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const messageId = String(msg.messageId || '');
          if (!targetId || !senderId || !messageId) return;

          const outcome = deliverOrQueue(targetId, senderId, messageId, 'relay:envelope', msg, WEEK_MS);
          sendJson(ws, {
            type: 'relay:receipt',
            messageId,
            fromRendezvousId: targetId,
            status: outcome === 'delivered' ? 'delivered' : 'sent',
            custodyHeld: outcome === 'queued',
          });
          return;
        }

        if (type === 'profile:update') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const updateId = String(msg.updateId || `prof-${senderId}-${Date.now()}`);
          if (!targetId || !senderId) return;
          deliverOrQueue(targetId, senderId, updateId, 'profile:update', msg, WEEK_MS);
          return;
        }

        if (type === 'contact:add') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const addId = String(msg.addId || `cadd-${senderId}-${Date.now()}`);
          if (!targetId || !senderId || targetId === senderId) return;
          deliverOrQueue(
            targetId,
            senderId,
            addId,
            'contact:add',
            {
              ...msg,
              addId,
              senderRendezvousId: senderId,
              timestamp: Number(msg.timestamp) || Date.now(),
            },
            WEEK_MS
          );
          return;
        }

        if (type === 'contact:remove') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const remId = String(msg.remId || `crem-${senderId}-${Date.now()}`);
          if (!targetId || !senderId || targetId === senderId) return;
          deliverOrQueue(
            targetId,
            senderId,
            remId,
            'contact:remove',
            {
              remId,
              senderRendezvousId: senderId,
              timestamp: Number(msg.timestamp) || Date.now(),
            },
            WEEK_MS
          );
          return;
        }

        if (type === 'chat:clear') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const clearId = String(msg.clearId || `cclr-${senderId}-${Date.now()}`);
          if (!targetId || !senderId || targetId === senderId) return;
          deliverOrQueue(
            targetId,
            senderId,
            clearId,
            'chat:clear',
            {
              clearId,
              senderRendezvousId: senderId,
              timestamp: Number(msg.timestamp) || Date.now(),
            },
            WEEK_MS
          );
          return;
        }

        if (type === 'call:missed') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const callId = String(msg.callId || `cmiss-${senderId}-${Date.now()}`);
          if (!targetId || !senderId || targetId === senderId) return;
          deliverOrQueue(
            targetId,
            senderId,
            callId,
            'call:missed',
            {
              callId,
              senderRendezvousId: senderId,
              senderDisplayName: String(msg.senderDisplayName || 'Contact').slice(0, 48),
              mode: msg.mode === 'video' ? 'video' : 'voice',
              timestamp: Number(msg.timestamp) || Date.now(),
            },
            WEEK_MS
          );
          return;
        }

        if (type === 'msg:unsend') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const messageId = String(msg.messageId || '');
          if (!targetId || !senderId || !messageId) return;
          deliverOrQueue(
            targetId,
            senderId,
            `unsend-${messageId}`,
            'msg:unsend',
            {
              messageId,
              senderRendezvousId: senderId,
              timestamp: Number(msg.timestamp) || Date.now(),
            },
            WEEK_MS
          );
          return;
        }

        if (type === 'moment:send') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.senderRendezvousId || '');
          const momentId = String(msg.momentId || '');
          if (!targetId || !senderId || !momentId) return;
          deliverOrQueue(targetId, senderId, `moment-${momentId}-${targetId}`, 'moment:receive', msg, DAY_MS);
          return;
        }

        if (type === 'moment:seen') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          const momentId = String(msg.momentId || '');
          if (!targetId || !senderId || !momentId) return;
          deliverOrQueue(
            targetId,
            senderId,
            `mseen-${momentId}-${senderId}`,
            'moment:seen',
            {
              momentId,
              viewerRendezvousId: senderId,
              seenAt: Date.now(),
            },
            DAY_MS
          );
          return;
        }

        if (type === 'moment:react') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          const momentId = String(msg.momentId || '');
          const emoji = String(msg.emoji || '').slice(0, 8);
          if (!targetId || !senderId || !momentId || !emoji) return;
          deliverOrQueue(
            targetId,
            senderId,
            `mreact-${momentId}-${senderId}-${Date.now()}`,
            'moment:react',
            {
              momentId,
              reactorRendezvousId: senderId,
              emoji,
              reactedAt: Date.now(),
            },
            DAY_MS
          );
          return;
        }

        if (type === 'relay:receipt') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || '';
          const messageId = String(msg.messageId || '');
          if (!targetId || !senderId || !messageId) return;
          deliverOrQueue(
            targetId,
            senderId,
            `rcpt-${messageId}-${String(msg.status || '')}`,
            'relay:receipt',
            {
              messageId,
              fromRendezvousId: senderId,
              status: msg.status,
              custodyHeld: false,
            },
            DAY_MS
          );
          return;
        }

        if (type === 'signal:send') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.fromRendezvousId || '');
          if (!targetId || !senderId) return;
          const sigObj = (msg.signal || {}) as Record<string, unknown>;
          const callEvent = typeof sigObj.callEvent === 'string' ? sigObj.callEvent : '';
          const callId = typeof sigObj.callId === 'string' ? sigObj.callId : '';

          // If caller cancels or hangs up, remove any buffered invite for that callId so callee never gets a ghost ring
          if ((callEvent === 'hangup' || callEvent === 'decline') && callId) {
            const q = offlineQueues.get(targetId);
            if (q && q.length > 0) {
              const filtered = q.filter(
                (item) => !(item.packetType === 'signal:receive' && item.id.startsWith(`call-inv-${callId}`))
              );
              if (filtered.length === 0) offlineQueues.delete(targetId);
              else offlineQueues.set(targetId, filtered);
            }
          }

          const outFrame: Record<string, unknown> = {
            type: 'signal:receive',
            signalId: msg.signalId,
            fromRendezvousId: senderId,
            signal: sigObj,
            callMeta: msg.callMeta,
            ts: Date.now(),
          };

          const targetConns = activePeers.get(targetId);
          if (targetConns && targetConns.size > 0) {
            for (const tc of targetConns) {
              sendJson(tc.ws, outFrame);
            }
          } else if (callEvent === 'invite' && callId) {
            // Buffer incoming call invite briefly (35s) in case callee is waking up or switching Wi-Fi <-> 5G
            deliverOrQueue(targetId, senderId, `call-inv-${callId}`, 'signal:receive', outFrame, 35_000);
          }
          return;
        }

        if (type === 'call:media') {
          const targetId = String(msg.targetRendezvousId || '');
          const senderId = currentConn?.rendezvousId || String(msg.fromRendezvousId || '');
          if (!targetId || !senderId || !msg.frame) return;
          const targetConns = activePeers.get(targetId);
          if (targetConns && targetConns.size > 0) {
            const outFrame = {
              type: 'call:media',
              fromRendezvousId: senderId,
              frame: msg.frame,
            };
            for (const tc of targetConns) {
              sendJson(tc.ws, outFrame);
            }
          }
          return;
        }

        if (type === 'contacts:sync:put') {
          const syncKeyHash = String(msg.syncKeyHash || '').trim();
          const ciphertext = String(msg.ciphertext || '');
          const iv = String(msg.iv || '');
          if (!syncKeyHash || !ciphertext || !iv) return;
          encryptedContactBlobs.set(syncKeyHash, { ciphertext, iv, updatedAt: Date.now() });
          sendJson(ws, { type: 'contacts:sync:ack', ok: true, updatedAt: Date.now() });
          return;
        }

        if (type === 'contacts:sync:get') {
          const syncKeyHash = String(msg.syncKeyHash || '').trim();
          const blob = encryptedContactBlobs.get(syncKeyHash) || null;
          sendJson(ws, { type: 'contacts:sync:result', blob });
          return;
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      if (currentConn) {
        const rid = currentConn.rendezvousId;
        const set = activePeers.get(rid);
        set?.delete(currentConn);
        if (set && set.size === 0) {
          activePeers.delete(rid);
          broadcastPresence(rid, false);
        } else {
          const vis = hasVisiblePresence(rid);
          if (!vis.visible) broadcastPresence(rid, false);
        }
      }
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/ws')) {
        return next();
      }
      try {
        const rawHtml = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        // HMR is disabled; omit /@vite/client so no orphan vite-hmr WebSocket attempts fail in console
        const cleanHtml = transformed.replace(
          /<script\s+type="module"\s+src="\/@vite\/client"><\/script>\s*/g,
          ''
        );
        res.status(200).set({ 'Content-Type': 'text/html' }).end(cleanHtml);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Shush relay & app listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Shush server:', err);
  process.exit(1);
});

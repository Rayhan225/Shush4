/**
 * Lightweight XOR-Parity Erasure Coding for Shush Swarm Transfers.
 * Groups every K=4 data chunks into a parity block (4 data + 1 parity = 5 chunks).
 * If any 1 chunk in a 5-chunk group is lost or corrupted on spotty 4G/5G,
 * the receiver mathematically reconstructs the missing chunk without re-requesting.
 */

export const SWARM_GROUP_DATA_CHUNKS = 4;

export interface SwarmEncodedResult {
  chunks: string[];
  dataChunkCount: number;
  parityChunkCount: number;
}

function xorStrings(inputs: string[]): string {
  let maxLen = 0;
  for (const s of inputs) {
    if (s.length > maxLen) maxLen = s.length;
  }
  const acc = new Uint8Array(maxLen);
  for (const s of inputs) {
    for (let i = 0; i < s.length; i++) {
      acc[i] ^= s.charCodeAt(i) & 0xff;
    }
  }
  // Encode parity bytes as hex (2 ASCII chars per byte, safe for JSON & SHA-256)
  const hex = new Array<string>(maxLen);
  for (let i = 0; i < maxLen; i++) {
    hex[i] = acc[i].toString(16).padStart(2, '0');
  }
  return `P1:${inputs.map((s) => s.length).join(',')}:${hex.join('')}`;
}

function recoverFromParity(
  groupSlices: Array<string | null>,
  parityPayload: string
): string | null {
  if (!parityPayload.startsWith('P1:')) return null;
  const firstColon = parityPayload.indexOf(':', 3);
  if (firstColon < 0) return null;
  const lenList = parityPayload
    .slice(3, firstColon)
    .split(',')
    .map((n) => Number(n));
  const hexBody = parityPayload.slice(firstColon + 1);
  if (hexBody.length % 2 !== 0) return null;

  const missingIndices: number[] = [];
  for (let i = 0; i < groupSlices.length; i++) {
    if (groupSlices[i] === null) missingIndices.push(i);
  }
  if (missingIndices.length !== 1) return null;
  const missingIdx = missingIndices[0];
  const targetLen = lenList[missingIdx];
  if (!Number.isFinite(targetLen) || targetLen < 0) return null;

  const byteLen = hexBody.length / 2;
  const acc = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    acc[i] = parseInt(hexBody.slice(i * 2, i * 2 + 2), 16);
  }
  for (let g = 0; g < groupSlices.length; g++) {
    const s = groupSlices[g];
    if (!s) continue;
    for (let i = 0; i < s.length && i < byteLen; i++) {
      acc[i] ^= s.charCodeAt(i) & 0xff;
    }
  }
  const chars = new Array<string>(targetLen);
  for (let i = 0; i < targetLen; i++) {
    chars[i] = String.fromCharCode(acc[i]);
  }
  return chars.join('');
}

export function encodeSwarmParityChunks(
  ciphertext: string,
  chunkSizeChars: number
): SwarmEncodedResult {
  const dataChunks: string[] = [];
  for (let i = 0; i < ciphertext.length; i += chunkSizeChars) {
    dataChunks.push(ciphertext.slice(i, i + chunkSizeChars));
  }
  if (dataChunks.length < 2) {
    return {
      chunks: dataChunks,
      dataChunkCount: dataChunks.length,
      parityChunkCount: 0,
    };
  }
  const parityChunks: string[] = [];
  for (let i = 0; i < dataChunks.length; i += SWARM_GROUP_DATA_CHUNKS) {
    const group = dataChunks.slice(i, i + SWARM_GROUP_DATA_CHUNKS);
    parityChunks.push(xorStrings(group));
  }
  return {
    chunks: [...dataChunks, ...parityChunks],
    dataChunkCount: dataChunks.length,
    parityChunkCount: parityChunks.length,
  };
}

export function isParityChunkPayload(chunk: string): boolean {
  return chunk.startsWith('P1:');
}

export function assembleSwarmDataChunks(
  received: Array<string | null>,
  totalChunks: number
): string | null {
  // Legacy (non-parity) chunks
  if (totalChunks < 2 || received.every((c, idx) => c !== null && !isParityChunkPayload(c || '') && idx < totalChunks)) {
    // Check if any parity chunks exist at the tail
    const hasParity = received.some((c) => c !== null && isParityChunkPayload(c));
    if (!hasParity) {
      return received.every((c) => c !== null) ? (received as string[]).join('') : null;
    }
  }

  // Determine dataChunkCount vs parityChunkCount:
  // For D data chunks (D >= 2), P = ceil(D / 4), total = D + P.
  let dataCount = totalChunks;
  for (let d = 2; d <= totalChunks; d++) {
    const p = Math.ceil(d / SWARM_GROUP_DATA_CHUNKS);
    if (d + p === totalChunks) {
      dataCount = d;
      break;
    }
  }

  const dataParts = received.slice(0, dataCount);
  const parityParts = received.slice(dataCount);

  for (let g = 0; g * SWARM_GROUP_DATA_CHUNKS < dataCount; g++) {
    const start = g * SWARM_GROUP_DATA_CHUNKS;
    const end = Math.min(start + SWARM_GROUP_DATA_CHUNKS, dataCount);
    const group = dataParts.slice(start, end);
    const missingCount = group.filter((x) => x === null).length;
    if (missingCount === 0) continue;
    if (missingCount > 1) return null;
    const parity = parityParts[g];
    if (!parity) return null;
    const recovered = recoverFromParity(group, parity);
    if (recovered === null) return null;
    for (let j = 0; j < group.length; j++) {
      if (dataParts[start + j] === null) {
        dataParts[start + j] = recovered;
      }
    }
  }

  return dataParts.every((x) => x !== null) ? (dataParts as string[]).join('') : null;
}

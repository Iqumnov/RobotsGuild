export class PayloadTooLargeError extends Error {
  constructor() {
    super("PAYLOAD_TOO_LARGE");
    this.name = "PayloadTooLargeError";
  }
}

export async function readUtf8WithLimit(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<string> {
  if (!stream) return "";

  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new PayloadTooLargeError();
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

/**
 * Normalizes IPv6 client addresses to a /64 prefix so attackers cannot bypass
 * per-IP rate limiting by rotating interface identifiers inside the same subnet.
 */
export function normalizeClientIpForRateLimit(rawIp: string): string {
  const trimmed = rawIp.trim().toLowerCase();
  if (!trimmed || !trimmed.includes(":")) {
    return trimmed || "local";
  }

  // Handle IPv4-mapped IPv6 (e.g. ::ffff:192.0.2.1)
  if (trimmed.includes(".")) {
    return trimmed;
  }

  const [leftRaw, rightRaw] = trimmed.split("::");
  const left = leftRaw ? leftRaw.split(":").filter(Boolean) : [];
  const right = rightRaw ? rightRaw.split(":").filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array<string>(missing).fill("0"), ...right].slice(0, 8);
  const prefix = full.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
  return `${prefix}::/64`;
}


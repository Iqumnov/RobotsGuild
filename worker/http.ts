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
  } catch (err) {
    if (!(err instanceof PayloadTooLargeError)) {
      await reader.cancel().catch(() => undefined);
    }
    throw err;
  } finally {
    reader.releaseLock();
  }
}

export function parseContentLengthHeader(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Normalizes IPv6 client addresses to a /64 prefix so attackers cannot bypass
 * per-IP rate limiting by rotating interface identifiers inside the same subnet.
 */
export function normalizeClientIpForRateLimit(rawIp: string): string {
  const noZone = rawIp.trim().toLowerCase().split("%")[0] ?? "";
  if (!noZone || !noZone.includes(":")) {
    return noZone || "local";
  }

  // Handle dotted IPv4-mapped IPv6 (e.g. ::ffff:192.0.2.1)
  if (noZone.includes(".")) {
    return noZone;
  }

  const parts = noZone.split("::");
  if (parts.length > 2) {
    return noZone.slice(0, 64);
  }

  const [leftRaw, rightRaw] = parts;
  const left = leftRaw ? leftRaw.split(":").filter(Boolean) : [];
  const right = rightRaw ? rightRaw.split(":").filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array<string>(missing).fill("0"), ...right]
    .slice(0, 8)
    .map((group) => group.replace(/^0+(?=.)/, ""));

  // Preserve individual hex-form IPv4-mapped addresses (e.g. ::ffff:c000:0201)
  if (
    full[0] === "0" &&
    full[1] === "0" &&
    full[2] === "0" &&
    full[3] === "0" &&
    full[4] === "0" &&
    full[5] === "ffff"
  ) {
    return `::ffff:${full[6]}:${full[7]}`;
  }

  const prefix = full.slice(0, 4).join(":");
  return `${prefix}::/64`;
}


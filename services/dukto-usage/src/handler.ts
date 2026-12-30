import { buildStatements, purgeOlderThan24Months } from "./db.ts";
import type { WorkerEnv } from "./types.ts";
import { readReport, utcDay } from "./validate.ts";

export const MAX_BODY_BYTES = 2048;

function errorResponse(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

async function readBodyWithLimit(
  body: ReadableStream<Uint8Array> | null,
): Promise<{ bytes: Uint8Array } | { status: 400 | 413 }> {
  if (body === null) return { bytes: new Uint8Array() };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    // The connection ended in the middle of the body.
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  now: Date = new Date(),
): Promise<Response> {
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return errorResponse(404, "Not found");
  }
  if (pathname !== "/v1/daily") {
    return errorResponse(404, "Not found");
  }
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed");
  }

  // The address is used only as the key of this call: never written,
  // logged, or returned, and not even hashed.
  const header = request.headers.get("CF-Connecting-IP");
  const key = header === null || header === "" ? "unknown" : header;
  let allowed: boolean;
  try {
    allowed = (await env.RATE_LIMITER.limit({ key })).success;
  } catch {
    return errorResponse(503, "Service unavailable");
  }
  if (!allowed) {
    return errorResponse(429, "Too many requests");
  }

  const contentType = request.headers.get("Content-Type");
  const mediaType = contentType === null ? "" : contentType.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return errorResponse(415, "Unsupported media type");
  }

  const body = await readBodyWithLimit(request.body);
  if ("status" in body) {
    return errorResponse(
      body.status,
      body.status === 413 ? "Payload too large" : "Invalid request",
    );
  }

  const report = readReport(body.bytes);
  if (report === null) {
    return errorResponse(400, "Invalid request");
  }

  try {
    await env.DB.batch(buildStatements(env.DB, report, utcDay(now)));
  } catch {
    return errorResponse(503, "Service unavailable");
  }
  return new Response(null, { status: 204 });
}

/** A failure shows only as a failed run in the panel of Cloudflare, because there are no logs. */
export function handleScheduled(env: WorkerEnv, now: Date = new Date()): Promise<void> {
  return purgeOlderThan24Months(env.DB, now);
}

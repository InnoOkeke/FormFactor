import { NextResponse } from "next/server";

export interface StreamableResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Checks whether the client opted into NDJSON heartbeat streaming
 * (`Accept: application/x-ndjson`).
 *
 * Sending an immediate heartbeat byte + periodic 4-second heartbeats keeps
 * CloudFront / Amplify origin read connections alive up to Amplify's full
 * 60-second compute ceiling instead of tripping CloudFront's ~25-30s first-byte timeout.
 */
export function wantsNdjsonStream(request: Request): boolean {
  const accept = request.headers.get("accept") || "";
  return accept.includes("application/x-ndjson");
}

export async function respondJsonOrNdjson(
  request: Request,
  headers: Record<string, string>,
  work: () => Promise<StreamableResult>
): Promise<Response> {
  if (!wantsNdjsonStream(request)) {
    const res = await work();
    return NextResponse.json(res.body, { status: res.status, headers });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const pushLine = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
        } catch {
          closed = true;
        }
      };

      // Immediately flush byte 1 so CloudFront never hits an origin first-byte timeout
      pushLine({ type: "heartbeat", ts: Date.now() });
      const timer = setInterval(() => {
        pushLine({ type: "heartbeat", ts: Date.now() });
      }, 4_000);

      try {
        const result = await work();
        pushLine({ type: "result", status: result.status, body: result.body });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unexpected server error.";
        pushLine({
          type: "result",
          status: 500,
          body: { error: message },
        });
      } finally {
        clearInterval(timer);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // ignore
          }
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

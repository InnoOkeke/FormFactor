/**
 * Client helper that opts into NDJSON heartbeat streaming (`Accept: application/x-ndjson`)
 * so long-running AI planning & OpenCascade Lambda builds never hit CloudFront's ~25-30s
 * origin first-byte gateway timeout.
 */
export async function postStreamingJson(
  url: string,
  payload: unknown
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson, application/json",
    },
    body: JSON.stringify(payload),
  });

  const contentType = (res.headers.get("content-type") || "").toLowerCase();

  // Handle NDJSON heartbeat stream
  if (contentType.includes("application/x-ndjson") && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalStatus = res.status;
    let finalBody: Record<string, unknown> | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as {
            type?: string;
            status?: number;
            body?: Record<string, unknown>;
          };
          if (msg.type === "result" && msg.body) {
            finalStatus = typeof msg.status === "number" ? msg.status : 200;
            finalBody = msg.body;
          }
        } catch {
          // ignore malformed partial line
        }
      }
    }

    const tail = buffer.trim();
    if (!finalBody && tail) {
      try {
        const msg = JSON.parse(tail) as {
          type?: string;
          status?: number;
          body?: Record<string, unknown>;
        };
        if (msg.type === "result" && msg.body) {
          finalStatus = typeof msg.status === "number" ? msg.status : 200;
          finalBody = msg.body;
        }
      } catch {
        // ignore
      }
    }

    if (!finalBody) {
      throw new Error(
        "The cloud stream closed before returning a result. Please retry — the runtime is now warm."
      );
    }

    return {
      ok: finalStatus >= 200 && finalStatus < 300,
      status: finalStatus,
      data: finalBody,
    };
  }

  // Standard JSON or proxy error fallback (e.g. 401/429/502/504)
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data: parsed };
  } catch {
    if (
      res.status === 504 ||
      res.status === 502 ||
      text.toLowerCase().includes("gateway timeout")
    ) {
      throw new Error(
        "The request timed out at the cloud gateway. Please retry — the AI/CAD runtime is now warm."
      );
    }
    throw new Error(
      `Unexpected server response (HTTP ${res.status}): ${text.slice(0, 160)}`
    );
  }
}

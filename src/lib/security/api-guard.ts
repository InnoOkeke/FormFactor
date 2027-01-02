import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/amplify-server";
import {
  checkRateLimit,
  rateLimitHeaders,
  type RateLimitConfig,
} from "@/lib/security/rate-limit";

const REDACTED_KEYS = new Set([
  "password",
  "token",
  "secret",
  "authorization",
  "apikey",
  "cookie",
  "referenceImageBase64",
]);

function sanitizeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    out[k] = REDACTED_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : v;
  }
  return out;
}

export function logStructuredEvent(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown> = {}
) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    service: "formfactor",
    level,
    event,
    ...sanitizeMeta(meta),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export interface GuardSuccess {
  ok: true;
  requestId: string;
  userId: string;
  isGuest: boolean;
  headers: Record<string, string>;
}

export interface GuardOptions {
  allowGuest?: boolean;
  guestRateLimit?: RateLimitConfig;
}

function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "anonymous";
}

export interface GuardFailure {
  ok: false;
  requestId: string;
  response: NextResponse;
}

/**
 * Production fail-closed API guard:
 * 1. Generates/propagates correlation x-request-id.
 * 2. Requires a verified Amplify Gen 3 user session (fails closed with 401/503 if unauthenticated
 *    or if auth backend is misconfigured in production).
 * 3. Enforces per-user sliding-window rate limits with standard Retry-After headers.
 */
export async function guardApiRequest(
  request: Request,
  rateLimit: RateLimitConfig,
  options?: GuardOptions
): Promise<GuardSuccess | GuardFailure> {
  const requestId =
    request.headers.get("x-request-id") || crypto.randomUUID();
  const baseHeaders: Record<string, string> = { "X-Request-Id": requestId };

  const authState = await getServerSession();
  const allowLocalDevBypass =
    process.env.NODE_ENV !== "production" &&
    process.env.ALLOW_UNAUTHENTICATED_LOCAL_DEV === "true";

  if (!authState.configured && !allowLocalDevBypass && !options?.allowGuest) {
    logStructuredEvent("error", "auth.backend_unconfigured", {
      requestId,
      bucket: rateLimit.bucket,
    });
    return {
      ok: false,
      requestId,
      response: NextResponse.json(
        {
          error:
            "Authentication service is not configured for this environment.",
          requestId,
        },
        { status: 503, headers: baseHeaders }
      ),
    };
  }

  let userId = authState.user?.id ?? (allowLocalDevBypass ? "local-dev" : null);
  let isGuest = false;

  if (!userId && options?.allowGuest) {
    userId = `guest:${getClientIp(request)}`;
    isGuest = true;
  }

  if (!userId) {
    logStructuredEvent("warn", "auth.unauthorized_api_call", {
      requestId,
      bucket: rateLimit.bucket,
    });
    return {
      ok: false,
      requestId,
      response: NextResponse.json(
        { error: "Authentication required.", requestId },
        { status: 401, headers: baseHeaders }
      ),
    };
  }

  const effectiveLimit =
    isGuest && options?.guestRateLimit ? options.guestRateLimit : rateLimit;
  const rl = checkRateLimit(userId, effectiveLimit);
  const headers = { ...baseHeaders, ...rateLimitHeaders(rl) };
  if (!rl.allowed) {
    logStructuredEvent("warn", "rate_limit.exceeded", {
      requestId,
      userId,
      isGuest,
      bucket: effectiveLimit.bucket,
      retryAfterSeconds: rl.retryAfterSeconds,
    });
    return {
      ok: false,
      requestId,
      response: NextResponse.json(
        {
          error: isGuest
            ? `Guest playground limit reached. Sign in for higher limits or retry in ${rl.retryAfterSeconds}s.`
            : `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.`,
          requestId,
        },
        { status: 429, headers }
      ),
    };
  }

  return { ok: true, requestId, userId, isGuest, headers };
}

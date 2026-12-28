export interface RateLimitConfig {
  bucket: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

const MAX_TRACKED_KEYS = 5000;
const store = new Map<string, number[]>();

function pruneStore(now: number, maxWindowMs: number) {
  if (store.size <= MAX_TRACKED_KEYS) return;
  for (const [key, timestamps] of store.entries()) {
    const active = timestamps.filter((t) => now - t < maxWindowMs);
    if (active.length === 0) {
      store.delete(key);
    } else {
      store.set(key, active);
    }
  }
}

/**
 * Sliding-window per-identity rate limiter.
 * Protects Bedrock AI inference and OpenCascade CAD worker endpoints from abuse.
 */
export function checkRateLimit(
  identityKey: string,
  config: RateLimitConfig,
  now: number = Date.now()
): RateLimitResult {
  pruneStore(now, config.windowMs);

  const compositeKey = `${config.bucket}:${identityKey}`;
  const cutoff = now - config.windowMs;
  const recent = (store.get(compositeKey) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= config.limit) {
    const oldest = recent[0] ?? now;
    const resetAtMs = oldest + config.windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
    store.set(compositeKey, recent);
    return {
      allowed: false,
      limit: config.limit,
      remaining: 0,
      resetAtMs,
      retryAfterSeconds,
    };
  }

  recent.push(now);
  store.set(compositeKey, recent);
  const resetAtMs = recent[0] + config.windowMs;
  return {
    allowed: true,
    limit: config.limit,
    remaining: Math.max(0, config.limit - recent.length),
    resetAtMs,
    retryAfterSeconds: 0,
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAtMs / 1000)),
  };
  if (!result.allowed) {
    headers["Retry-After"] = String(result.retryAfterSeconds);
  }
  return headers;
}

export function resetRateLimitStoreForTests() {
  store.clear();
}

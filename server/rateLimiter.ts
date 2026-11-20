import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RateLimitTierConfig {
  tier: string;
  windowMs: number;
  max: number;
}

export interface RateLimitConfig {
  trustProxy: boolean | number;
  api: RateLimitTierConfig;
  adminSession: RateLimitTierConfig;
  templatePreview: RateLimitTierConfig;
  clientDelete: RateLimitTierConfig;
}

export interface RateLimitOverrides {
  trustProxy?: boolean | number;
  api?: Partial<Pick<RateLimitTierConfig, 'windowMs' | 'max'>>;
  adminSession?: Partial<Pick<RateLimitTierConfig, 'windowMs' | 'max'>>;
  templatePreview?: Partial<Pick<RateLimitTierConfig, 'windowMs' | 'max'>>;
  clientDelete?: Partial<Pick<RateLimitTierConfig, 'windowMs' | 'max'>>;
}

export interface RateLimitSafeEvent {
  tier: string;
  method: string;
  path: string;
  retryAfterSeconds: number;
}

interface BucketEntry {
  count: number;
  resetAtMs: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;

export function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

export function parseTrustProxyEnv(raw: string | undefined, fallback: boolean | number = 1): boolean | number {
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  if (normalized === 'true') {
    return true;
  }
  const hops = Number.parseInt(normalized, 10);
  if (Number.isFinite(hops) && hops > 0) {
    return hops;
  }
  return fallback;
}

export function resolveRateLimitConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: RateLimitOverrides = {}
): RateLimitConfig {
  return {
    trustProxy:
      overrides.trustProxy !== undefined
        ? overrides.trustProxy
        : parseTrustProxyEnv(env.RATE_LIMIT_TRUST_PROXY, 1),
    api: {
      tier: 'protected-api',
      windowMs:
        overrides.api?.windowMs ?? parsePositiveIntEnv(env.RATE_LIMIT_API_WINDOW_MS, 60_000),
      max: overrides.api?.max ?? parsePositiveIntEnv(env.RATE_LIMIT_API_MAX, 120),
    },
    adminSession: {
      tier: 'admin-session',
      windowMs:
        overrides.adminSession?.windowMs ??
        parsePositiveIntEnv(env.RATE_LIMIT_ADMIN_WINDOW_MS, 60_000),
      max: overrides.adminSession?.max ?? parsePositiveIntEnv(env.RATE_LIMIT_ADMIN_MAX, 30),
    },
    templatePreview: {
      tier: 'template-preview',
      windowMs:
        overrides.templatePreview?.windowMs ??
        parsePositiveIntEnv(env.RATE_LIMIT_PREVIEW_WINDOW_MS, 60_000),
      max: overrides.templatePreview?.max ?? parsePositiveIntEnv(env.RATE_LIMIT_PREVIEW_MAX, 20),
    },
    clientDelete: {
      tier: 'client-delete',
      windowMs:
        overrides.clientDelete?.windowMs ??
        parsePositiveIntEnv(env.RATE_LIMIT_DELETE_WINDOW_MS, 900_000),
      max: overrides.clientDelete?.max ?? parsePositiveIntEnv(env.RATE_LIMIT_DELETE_MAX, 15),
    },
  };
}

export interface RateLimitRequestLike {
  ip?: string;
  method?: string;
  path?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface RateLimitDecision {
  allowed: boolean;
  headers: Record<string, string>;
  retryAfterSeconds?: number;
  event?: RateLimitSafeEvent;
}

function resolveClientIp(req: RateLimitRequestLike): string {
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  const forwarded = req.headers?.['x-forwarded-for'];
  const forwardedStr = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof forwardedStr === 'string' && forwardedStr.trim()) {
    const firstHop = forwardedStr.split(',')[0]?.trim();
    if (firstHop) return firstHop;
  }
  const realIp = req.headers?.['x-real-ip'];
  const realIpStr = Array.isArray(realIp) ? realIp[0] : realIp;
  if (typeof realIpStr === 'string' && realIpStr.trim()) {
    return realIpStr.trim();
  }
  return (req.socket?.remoteAddress || 'unknown').trim() || 'unknown';
}

function getHashedClientBucketKey(tier: string, req: RateLimitRequestLike): string {
  const rawIp = resolveClientIp(req);
  // Hash client IP + tier so no raw IPs, tokens, or PII are retained in memory or diagnostics.
  return createHash('sha256').update(`${tier}:${rawIp}`).digest('hex');
}

export function createRateLimiterEngine(options: {
  config: RateLimitTierConfig;
  now?: () => number;
  maxBuckets?: number;
  onLimitExceeded?: (event: RateLimitSafeEvent) => void;
}) {
  const { config } = options;
  const getNow = options.now || (() => Date.now());
  const maxBuckets = options.maxBuckets ?? DEFAULT_MAX_BUCKETS;
  const buckets = new Map<string, BucketEntry>();
  let lastSweepAt = getNow();

  function sweepExpired(currentTime: number) {
    for (const [key, entry] of buckets.entries()) {
      if (currentTime >= entry.resetAtMs) {
        buckets.delete(key);
      }
    }
    lastSweepAt = currentTime;
  }

  return function evaluateRateLimit(req: RateLimitRequestLike): RateLimitDecision {
    const currentTime = getNow();

    if (currentTime - lastSweepAt >= config.windowMs || buckets.size >= maxBuckets) {
      sweepExpired(currentTime);
    }

    const bucketKey = getHashedClientBucketKey(config.tier, req);
    let entry = buckets.get(bucketKey);

    if (!entry || currentTime >= entry.resetAtMs) {
      if (!entry && buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      entry = {
        count: 0,
        resetAtMs: currentTime + config.windowMs,
      };
      buckets.set(bucketKey, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, config.max - entry.count);
    const resetAfterSeconds = Math.max(1, Math.ceil((entry.resetAtMs - currentTime) / 1000));
    const windowSeconds = Math.max(1, Math.ceil(config.windowMs / 1000));

    const headers: Record<string, string> = {
      'RateLimit-Policy': `${config.max};w=${windowSeconds}`,
      'RateLimit-Limit': String(config.max),
      'RateLimit-Remaining': String(remaining),
      'RateLimit-Reset': String(resetAfterSeconds),
    };

    if (entry.count > config.max) {
      const retryAfterSeconds = resetAfterSeconds;
      headers['Retry-After'] = String(retryAfterSeconds);

      const safePath =
        req.path || (typeof req.url === 'string' ? req.url.split('?')[0] : '/api/admin/session');
      const event: RateLimitSafeEvent = {
        tier: config.tier,
        method: req.method || 'GET',
        path: safePath || '/',
        retryAfterSeconds,
      };

      options.onLimitExceeded?.(event);

      return {
        allowed: false,
        headers,
        retryAfterSeconds,
        event,
      };
    }

    return {
      allowed: true,
      headers,
    };
  };
}

/**
 * Creates a fixed-window, in-memory Express rate limiter middleware.
 *
 * Deployment note: Because this store resides in process memory, each serverless/container
 * instance tracks limits independently and resets on cold starts.
 * Multi-instance global enforcement requires a shared external store (e.g., Redis/Memorystore).
 */
export function createRateLimiterMiddleware(options: {
  config: RateLimitTierConfig;
  now?: () => number;
  maxBuckets?: number;
  onLimitExceeded?: (event: RateLimitSafeEvent) => void;
}) {
  const evaluate = createRateLimiterEngine(options);

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const decision = evaluate(req);
    for (const [headerName, headerValue] of Object.entries(decision.headers)) {
      res.setHeader(headerName, headerValue);
    }

    if (!decision.allowed) {
      const retryAfterSeconds = decision.retryAfterSeconds ?? 1;
      res.status(429).json({
        error: 'Too many requests',
        code: 'RATE_LIMIT_EXCEEDED',
        tier: options.config.tier,
        message: `Too many requests. Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before trying again.`,
        retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

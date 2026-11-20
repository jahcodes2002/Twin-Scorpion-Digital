import type { DecodedIdToken } from 'firebase-admin/auth';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AuthTokenError,
  FirebaseConfigError,
  verifyAdminAuthorization,
  verifyBearerIdToken,
  type AdminVerificationResult,
} from '../../server/firebaseAdmin.ts';
import {
  createRateLimiterEngine,
  resolveRateLimitConfig,
  type RateLimitOverrides,
  type RateLimitSafeEvent,
} from '../../server/rateLimiter.ts';

export interface AdminSessionHandlerDeps {
  verifyToken?: (authHeader: string | undefined) => Promise<DecodedIdToken>;
  verifyAdmin?: (decoded: DecodedIdToken, rawIdToken?: string) => Promise<AdminVerificationResult>;
  rateLimit?: RateLimitOverrides;
  now?: () => number;
  onRateLimitExceeded?: (event: RateLimitSafeEvent) => void;
}

function getAuthorizationHeader(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (Array.isArray(header)) {
    return header[0];
  }
  return header;
}

function getRawBearerToken(authorizationHeader: string | undefined): string | undefined {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return undefined;
  }
  const token = authorizationHeader.slice('Bearer '.length).trim();
  return token || undefined;
}

function applyBaselineSecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function createAdminSessionHandler(deps: AdminSessionHandlerDeps = {}) {
  const verifyToken = deps.verifyToken || verifyBearerIdToken;
  const verifyAdmin = deps.verifyAdmin || verifyAdminAuthorization;
  const rateLimitConfig = resolveRateLimitConfig(process.env, deps.rateLimit);
  const evaluateRateLimit = createRateLimiterEngine({
    config: rateLimitConfig.adminSession,
    now: deps.now,
    onLimitExceeded:
      deps.onRateLimitExceeded ||
      ((event) => {
        console.warn(
          `[rate-limit] tier=${event.tier} method=${event.method} path=${event.path} retryAfterSeconds=${event.retryAfterSeconds}`
        );
      }),
  });

  return async function adminSessionHandler(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    applyBaselineSecurityHeaders(res);

    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, {
        authorized: false,
        valid: false,
        message: 'Method not allowed. Use GET.',
      });
      return;
    }

    const rateDecision = evaluateRateLimit({
      method,
      path: '/api/admin/session',
      url: req.url,
      headers: req.headers,
      socket: req.socket,
    });
    for (const [headerName, headerValue] of Object.entries(rateDecision.headers)) {
      res.setHeader(headerName, headerValue);
    }
    if (!rateDecision.allowed) {
      const retryAfterSeconds = rateDecision.retryAfterSeconds ?? 1;
      sendJson(res, 429, {
        authorized: false,
        valid: false,
        error: 'Too many requests',
        code: 'RATE_LIMIT_EXCEEDED',
        tier: rateLimitConfig.adminSession.tier,
        message: `Too many requests. Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before trying again.`,
        retryAfterSeconds,
      });
      return;
    }

    const authorizationHeader = getAuthorizationHeader(req);
    let decoded: DecodedIdToken;
    try {
      decoded = await verifyToken(authorizationHeader);
    } catch (err) {
      if (err instanceof FirebaseConfigError) {
        sendJson(res, 500, {
          authorized: false,
          valid: false,
          code: err.code,
          message: 'Server authentication configuration error.',
        });
        return;
      }
      const message =
        err instanceof AuthTokenError
          ? err.message
          : err instanceof Error && err.message
          ? err.message
          : 'Unauthorized: invalid Firebase ID token';
      sendJson(res, 401, {
        authorized: false,
        valid: false,
        message,
      });
      return;
    }

    if (decoded.email_verified !== true) {
      sendJson(res, 403, {
        authorized: false,
        valid: false,
        message: 'Forbidden: verified email address is required',
      });
      return;
    }

    const rawIdToken = getRawBearerToken(authorizationHeader);
    let adminResult: AdminVerificationResult;
    try {
      adminResult = await verifyAdmin(decoded, rawIdToken);
    } catch (err) {
      if (err instanceof FirebaseConfigError) {
        sendJson(res, 500, {
          authorized: false,
          valid: false,
          code: err.code,
          message: 'Server authentication configuration error.',
        });
        return;
      }
      sendJson(res, 403, {
        authorized: false,
        valid: false,
        message: 'Forbidden: administrator verification failed',
      });
      return;
    }

    if (!adminResult.isAdmin) {
      sendJson(res, 403, {
        authorized: false,
        valid: false,
        message: adminResult.reason || 'Forbidden: agency administrator access required',
      });
      return;
    }

    sendJson(res, 200, {
      authorized: true,
      uid: decoded.uid,
      email: decoded.email,
      source: adminResult.source,
    });
  };
}

const handler = createAdminSessionHandler();

export default handler;

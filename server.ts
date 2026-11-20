import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  FirebaseConfigError,
  getAdminFirestore,
  getFirebaseAdminContext,
  verifyAdminAuthorization,
  verifyBearerIdToken,
  type AdminVerificationResult,
} from './server/firebaseAdmin.ts';
import {
  createRateLimiterMiddleware,
  resolveRateLimitConfig,
  type RateLimitOverrides,
  type RateLimitSafeEvent,
} from './server/rateLimiter.ts';
import {
  agencySettingsInputSchema,
  clientInputSchema,
  invoiceInputSchema,
  projectInputSchema,
  SAFE_THUMBNAIL_URL_REGEX,
  subscriptionInputSchema,
  templateInputSchema,
  updateRequestInputSchema,
  VALID_ID_REGEX,
} from './src/shared/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

export const previewRequestSchema = z.object({
  templateName: z.string().trim().min(1).max(120),
  category: z.enum(['barbershops', 'restaurants', 'cleaning', 'auto_repair', 'salons', 'small_business']),
  businessName: z.string().trim().min(1).max(140),
  demoHeadline: z.string().trim().min(1).max(160),
  demoSubheadline: z.string().trim().min(1).max(300),
  primaryColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/),
  thumbnailUrl: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(SAFE_THUMBNAIL_URL_REGEX, 'Invalid thumbnail URL scheme'),
  features: z.array(z.string().trim().max(80)).max(10),
  domain: z.string().trim().max(180).optional().default(''),
});

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatZodError(err: z.ZodError) {
  return err.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

function buildPreviewHtml(data: z.infer<typeof previewRequestSchema>): string {
  const safeName = escapeHtml(data.businessName);
  const safeHeadline = escapeHtml(data.demoHeadline);
  const safeSubheadline = escapeHtml(data.demoSubheadline);
  const safeColor = escapeHtml(data.primaryColor);
  const safeThumb = escapeHtml(data.thumbnailUrl);
  const safeDomain = escapeHtml(
    data.domain || `${data.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '')}.com`
  );

  const ctaByCategory: Record<typeof data.category, string> = {
    barbershops: 'Book a Chair',
    restaurants: 'Reserve a Table',
    cleaning: 'Request Free Quote',
    auto_repair: 'Schedule Service',
    salons: 'Book Appointment',
    small_business: 'Schedule Consultation',
  };

  const secondaryNavByCategory: Record<typeof data.category, [string, string, string]> = {
    barbershops: ['Services', 'Barbers', 'Hours'],
    restaurants: ['Menu', 'Private Dining', 'Location'],
    cleaning: ['Packages', 'Checklist', 'Reviews'],
    auto_repair: ['Diagnostics', 'Warranty', 'Estimate'],
    salons: ['Treatments', 'Stylists', 'Gallery'],
    small_business: ['Services', 'Case Work', 'Contact'],
  };

  const navItems = secondaryNavByCategory[data.category];
  const ctaText = ctaByCategory[data.category];
  const featureCards = data.features
    .slice(0, 4)
    .map(
      (feat, idx) => `
      <div style="border:1px solid #e2e8f0;padding:20px;border-radius:10px;background:#ffffff;">
        <div style="font-size:12px;font-weight:600;color:${safeColor};margin-bottom:8px;">0${idx + 1}</div>
        <div style="font-size:15px;font-weight:600;color:#0f172a;margin-bottom:6px;">${escapeHtml(feat)}</div>
        <div style="font-size:13px;line-height:1.5;color:#475569;">Tailored digital experience engineered for ${safeName} customers on desktop and mobile.</div>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeName} — Preview</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.5; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 0 24px; }
  header { background: #ffffff; border-bottom: 1px solid #e2e8f0; }
  .nav { display: flex; align-items: center; justify-content: space-between; height: 68px; gap: 20px; }
  .brand { font-weight: 700; font-size: 17px; letter-spacing: -0.02em; color: #0f172a; white-space: nowrap; }
  .links { display: flex; gap: 24px; font-size: 14px; color: #475569; }
  .cta { background: ${safeColor}; color: #ffffff; border: none; padding: 10px 18px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .hero { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 40px; align-items: center; padding: 56px 0; }
  .hero h1 { font-size: 38px; line-height: 1.15; letter-spacing: -0.03em; margin-bottom: 16px; color: #0f172a; }
  .hero p { font-size: 16px; color: #475569; margin-bottom: 24px; max-width: 48ch; }
  .hero-img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 12px; border: 1px solid #e2e8f0; display: block; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding-bottom: 56px; }
  footer { border-top: 1px solid #e2e8f0; background: #ffffff; padding: 24px 0; font-size: 13px; color: #64748b; }
  @media (max-width: 720px) {
    .hero { grid-template-columns: 1fr; padding: 32px 0; }
    .hero h1 { font-size: 28px; }
    .links { display: none; }
    .grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <div class="brand">${safeName}</div>
      <div class="links">
        <span>${escapeHtml(navItems[0])}</span>
        <span>${escapeHtml(navItems[1])}</span>
        <span>${escapeHtml(navItems[2])}</span>
      </div>
      <button class="cta" type="button">${ctaText}</button>
    </div>
  </header>
  <main class="wrap">
    <section class="hero">
      <div>
        <h1>${safeHeadline}</h1>
        <p>${safeSubheadline}</p>
        <button class="cta" type="button">${ctaText}</button>
      </div>
      <img class="hero-img" src="${safeThumb}" alt="${safeName} preview" />
    </section>
    <section class="grid">${featureCards}</section>
  </main>
  <footer>
    <div class="wrap" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;">
      <span>${safeName} · ${safeDomain}</span>
      <span>${escapeHtml(data.templateName)} Template</span>
    </div>
  </footer>
</body>
</html>`;
}

export interface AdminFirestoreQuerySnapshot {
  size: number;
}

export interface AdminFirestoreDocSnapshot {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface AdminFirestoreDocRef {
  get: () => Promise<AdminFirestoreDocSnapshot>;
  set: (data: Record<string, unknown>) => Promise<unknown>;
  delete: () => Promise<unknown>;
}

export interface AdminFirestoreCollectionRef {
  doc: (id: string) => AdminFirestoreDocRef;
  where: (
    fieldPath: string,
    opStr: '==',
    value: string
  ) => {
    limit: (n: number) => {
      get: () => Promise<AdminFirestoreQuerySnapshot>;
    };
  };
}

export interface AdminClientDb {
  collection: (name: string) => AdminFirestoreCollectionRef;
}

export interface ServerErrorSafeEvent {
  code: 'INVALID_JSON' | 'PAYLOAD_TOO_LARGE' | 'INTERNAL_SERVER_ERROR';
  status: number;
  method: string;
  path: string;
}

export interface ServerDeps {
  verifyToken?: (authHeader: string | undefined) => Promise<DecodedIdToken>;
  verifyAdmin?: (decoded: DecodedIdToken, rawIdToken?: string) => Promise<AdminVerificationResult>;
  getAdminContext?: () => {
    projectId: string;
    firestoreDatabaseId: string;
    hasServiceAccount: boolean;
  };
  getAdminDb?: () => AdminClientDb | null;
  rateLimit?: RateLimitOverrides;
  now?: () => number;
  onRateLimitExceeded?: (event: RateLimitSafeEvent) => void;
  onServerError?: (event: ServerErrorSafeEvent) => void;
}

interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
  adminVerification?: AdminVerificationResult;
}

function getRawBearerToken(authorizationHeader: string | undefined): string | undefined {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return undefined;
  }
  const token = authorizationHeader.slice('Bearer '.length).trim();
  return token || undefined;
}

export function createExpressErrorHandler(
  onServerError: (event: ServerErrorSafeEvent) => void = (event) => {
    console.error(
      `[server-error] code=${event.code} status=${event.status} method=${event.method} path=${event.path}`
    );
  }
) {
  return function expressErrorHandler(
    err: unknown,
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    if (res.headersSent) {
      next(err);
      return;
    }

    const errRecord = (err && typeof err === 'object' ? err : {}) as {
      type?: string;
      status?: number;
      statusCode?: number;
    };
    const status = errRecord.status ?? errRecord.statusCode;

    if (
      errRecord.type === 'entity.parse.failed' ||
      (err instanceof SyntaxError && 'body' in err && status === 400)
    ) {
      onServerError({
        code: 'INVALID_JSON',
        status: 400,
        method: req.method,
        path: req.path,
      });
      res.status(400).json({
        error: 'Bad request',
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      });
      return;
    }

    if (errRecord.type === 'entity.too.large' || status === 413) {
      onServerError({
        code: 'PAYLOAD_TOO_LARGE',
        status: 413,
        method: req.method,
        path: req.path,
      });
      res.status(413).json({
        error: 'Payload too large',
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds the maximum allowed size.',
      });
      return;
    }

    onServerError({
      code: 'INTERNAL_SERVER_ERROR',
      status: 500,
      method: req.method,
      path: req.path,
    });
    res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    });
  };
}

export function createApp(deps: ServerDeps = {}) {
  const verifyToken = deps.verifyToken || verifyBearerIdToken;
  const verifyAdmin = deps.verifyAdmin || verifyAdminAuthorization;
  const getAdminContext = deps.getAdminContext || getFirebaseAdminContext;
  const getAdminDb = deps.getAdminDb || (() => getAdminFirestore() as unknown as AdminClientDb | null);
  const rateLimitConfig = resolveRateLimitConfig(process.env, deps.rateLimit);
  const logRateLimitExceeded =
    deps.onRateLimitExceeded ||
    ((event: RateLimitSafeEvent) => {
      console.warn(
        `[rate-limit] tier=${event.tier} method=${event.method} path=${event.path} retryAfterSeconds=${event.retryAfterSeconds}`
      );
    });
  const errorHandler = createExpressErrorHandler(deps.onServerError);

  const protectedApiLimiter = createRateLimiterMiddleware({
    config: rateLimitConfig.api,
    now: deps.now,
    onLimitExceeded: logRateLimitExceeded,
  });
  const adminSessionLimiter = createRateLimiterMiddleware({
    config: rateLimitConfig.adminSession,
    now: deps.now,
    onLimitExceeded: logRateLimitExceeded,
  });
  const templatePreviewLimiter = createRateLimiterMiddleware({
    config: rateLimitConfig.templatePreview,
    now: deps.now,
    onLimitExceeded: logRateLimitExceeded,
  });
  const clientDeleteLimiter = createRateLimiterMiddleware({
    config: rateLimitConfig.clientDelete,
    now: deps.now,
    onLimitExceeded: logRateLimitExceeded,
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', rateLimitConfig.trustProxy);

  // Baseline security headers run first so error and parser responses also receive them
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  async function requireAuthorizedAdmin(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) {
    let decoded: DecodedIdToken;
    try {
      decoded = await verifyToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof FirebaseConfigError) {
        res.status(500).json({
          authorized: false,
          valid: false,
          code: err.code,
          message: 'Server authentication configuration error.',
        });
        return;
      }
      res.status(401).json({
        authorized: false,
        valid: false,
        message: err instanceof Error ? err.message : 'Unauthorized: invalid Firebase ID token',
      });
      return;
    }

    if (decoded.email_verified !== true) {
      res.status(403).json({
        authorized: false,
        valid: false,
        message: 'Forbidden: verified email address is required',
      });
      return;
    }

    const rawIdToken = getRawBearerToken(req.headers.authorization);
    let adminResult: AdminVerificationResult;
    try {
      adminResult = await verifyAdmin(decoded, rawIdToken);
    } catch (err) {
      if (err instanceof FirebaseConfigError) {
        res.status(500).json({
          authorized: false,
          valid: false,
          code: err.code,
          message: 'Server authentication configuration error.',
        });
        return;
      }
      res.status(403).json({
        authorized: false,
        valid: false,
        message: 'Forbidden: administrator verification failed',
      });
      return;
    }

    if (!adminResult.isAdmin) {
      res.status(403).json({
        authorized: false,
        valid: false,
        message: adminResult.reason || 'Forbidden: agency administrator access required',
      });
      return;
    }

    req.firebaseUser = decoded;
    req.adminVerification = adminResult;
    next();
  }

  // Public health check (no protected data or credentials exposed)
  app.get('/api/health', (_req: Request, res: Response) => {
    const ctx = getAdminContext();
    res.json({
      status: 'ok',
      service: 'twin-scorpion-digital-backend',
      firebaseProjectId: ctx.projectId,
      adminFirestoreConfigured: ctx.hasServiceAccount,
      secondaryAdminVerification: ctx.hasServiceAccount ? 'admin-sdk' : 'firestore-rest-id-token',
      timestamp: new Date().toISOString(),
    });
  });

  // Strict server-side admin verification endpoint (strictly rate-limited before token verification)
  app.get(
    '/api/admin/session',
    adminSessionLimiter,
    requireAuthorizedAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        authorized: true,
        uid: req.firebaseUser?.uid,
        email: req.firebaseUser?.email,
        source: req.adminVerification?.source,
      });
    }
  );

  function createValidationRoute<T extends z.ZodTypeAny>(schema: T) {
    return (req: Request, res: Response) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          valid: false,
          errors: formatZodError(parsed.error),
          message: parsed.error.issues[0]?.message || 'Validation failed',
        });
        return;
      }
      res.json({ valid: true, data: parsed.data });
    };
  }

  app.post(
    '/api/validate/client',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(clientInputSchema)
  );
  app.post(
    '/api/validate/project',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(projectInputSchema)
  );
  app.post(
    '/api/validate/template',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(templateInputSchema)
  );
  app.post(
    '/api/validate/invoice',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    (req: Request, res: Response) => {
      const raw = req.body as Record<string, unknown>;
      const forbiddenKeys = ['cardNumber', 'card', 'cvv', 'cvc', 'pan', 'expiry', 'cardHolder'];
      if (raw && typeof raw === 'object' && forbiddenKeys.some((key) => key in raw)) {
        res.status(400).json({
          valid: false,
          message: 'Payment card details must never be transmitted or stored.',
        });
        return;
      }
      const parsed = invoiceInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          valid: false,
          errors: formatZodError(parsed.error),
          message: parsed.error.issues[0]?.message || 'Invoice validation failed',
        });
        return;
      }
      res.json({ valid: true, data: parsed.data });
    }
  );
  app.post(
    '/api/validate/subscription',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(subscriptionInputSchema)
  );
  app.post(
    '/api/validate/update-request',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(updateRequestInputSchema)
  );
  app.post(
    '/api/validate/settings',
    protectedApiLimiter,
    requireAuthorizedAdmin,
    createValidationRoute(agencySettingsInputSchema)
  );

  app.post(
    '/api/templates/generate-preview',
    templatePreviewLimiter,
    requireAuthorizedAdmin,
    (req: Request, res: Response) => {
      const parsed = previewRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          valid: false,
          errors: formatZodError(parsed.error),
          message: 'Invalid template preview parameters',
        });
        return;
      }
      const html = buildPreviewHtml(parsed.data);
      res.json({ html });
    }
  );

  app.delete(
    '/api/clients/:clientId',
    clientDeleteLimiter,
    requireAuthorizedAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
    const clientId = String(req.params.clientId || '').trim();
    if (!clientId || clientId.length > 128 || !VALID_ID_REGEX.test(clientId)) {
      res.status(400).json({
        deleted: false,
        message: 'Invalid clientId format.',
      });
      return;
    }

    const adminDb = getAdminDb();
    if (!adminDb) {
      res.status(503).json({
        deleted: false,
        message:
          'Permanent client deletion requires server-side Firebase Admin database credentials (FIREBASE_SERVICE_ACCOUNT_JSON or project-local ADC). Archive the client instead.',
      });
      return;
    }

    try {
      const clientRef = adminDb.collection('clients').doc(clientId);
      const clientSnap = await clientRef.get();
      if (!clientSnap.exists) {
        res.status(404).json({
          deleted: false,
          message: 'Client record not found.',
        });
        return;
      }

      const clientData = clientSnap.data() || {};
      const businessName =
        typeof clientData.businessName === 'string' && clientData.businessName.trim()
          ? clientData.businessName.trim()
          : clientId;

      const [projSnap, invSnap, subSnap] = await Promise.all([
        adminDb.collection('projects').where('clientId', '==', clientId).limit(1).get(),
        adminDb.collection('invoices').where('clientId', '==', clientId).limit(1).get(),
        adminDb.collection('subscriptions').where('clientId', '==', clientId).limit(1).get(),
      ]);

      const linkedCounts = {
        projects: projSnap.size,
        invoices: invSnap.size,
        subscriptions: subSnap.size,
      };

      if (linkedCounts.projects > 0 || linkedCounts.invoices > 0 || linkedCounts.subscriptions > 0) {
        res.status(409).json({
          deleted: false,
          linkedCounts,
          message:
            'Cannot permanently delete client because linked projects, invoices, or maintenance subscriptions exist. Archive the client instead.',
        });
        return;
      }

      await clientRef.delete();

      const actorUid = req.firebaseUser?.uid || 'admin';
      const actorEmail = req.firebaseUser?.email || 'admin@agency';
      const rawAuthorizedUids = Array.isArray(clientData.authorizedUids)
        ? (clientData.authorizedUids as unknown[]).filter(
            (u): u is string => typeof u === 'string' && u.length > 0 && u.length <= 128
          )
        : [];
      const authorizedUids = Array.from(new Set([actorUid, ...rawAuthorizedUids])).slice(0, 25);

      const logId = `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      await adminDb
        .collection('activityLogs')
        .doc(logId)
        .set({
          ownerId: actorUid,
          authorizedUids,
          actorEmail,
          action: 'deleted_client',
          entityType: 'client',
          entityId: clientId,
          summary: `Permanently deleted client ${businessName} (no linked records)`.slice(0, 300),
          createdAt: FieldValue.serverTimestamp(),
        });

      res.json({ deleted: true, clientId });
    } catch {
      res.status(500).json({
        deleted: false,
        message: 'Failed to permanently delete client.',
      });
    }
  });

  app.all('/api/*', protectedApiLimiter, (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Dedicated JSON parser & safe unexpected-error handler (never exposes stack traces or secrets)
  app.use(errorHandler);

  return app;
}

async function startServer() {
  const app = createApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const legacyImagesPath = path.resolve(__dirname, 'src', 'assets', 'images');
    app.use('/src/assets/images', express.static(legacyImagesPath));
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(createExpressErrorHandler());

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Twin Scorpion Digital server listening on http://0.0.0.0:${PORT}`);
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;

if (isEntrypoint) {
  void startServer();
}

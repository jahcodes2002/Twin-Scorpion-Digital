import type { DecodedIdToken } from 'firebase-admin/auth';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createAdminSessionHandler } from '../api/admin/session.ts';
import { createApp, type AdminClientDb, type ServerErrorSafeEvent } from '../server.ts';
import {
  AuthTokenError,
  FirebaseConfigError,
  parseServiceAccountFromEnv,
  verifyAdminAuthorization,
} from '../server/firebaseAdmin.ts';
import { resolveRateLimitConfig, type RateLimitSafeEvent } from '../server/rateLimiter.ts';
import {
  buildAuthorizedBackendHeaders,
  requestAdminBackendSession,
  type AuthLike,
} from '../src/services/backendAuth.ts';

function fakeToken(overrides: Partial<DecodedIdToken>): DecodedIdToken {
  return {
    aud: 'divine-bliss-5bcxw',
    auth_time: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { identities: {}, sign_in_provider: 'google.com' },
    iat: Math.floor(Date.now() / 1000),
    iss: 'https://securetoken.google.com/divine-bliss-5bcxw',
    sub: 'uid_test',
    uid: 'uid_test',
    email: 'edegraffenreid10@gmail.com',
    email_verified: true,
    ...overrides,
  };
}

const VALID_CLIENT_BODY = {
  businessName: 'Twin Scorpion Client',
  industry: 'Barbershops',
  contactPerson: 'Marcus Vance',
  email: 'marcus@example.com',
  phone: '512-555-0100',
  address: '100 Main St',
  domain: 'example.com',
  notes: 'Notes',
  status: 'active',
};

const VALID_PREVIEW_BODY = {
  templateName: 'Heritage',
  category: 'barbershops',
  businessName: 'Oak & Iron',
  demoHeadline: 'Craft',
  demoSubheadline: 'Sub',
  primaryColor: '#D4AF37',
  thumbnailUrl: '/images/template_barbershop_1794626291806.jpg',
  features: ['Booking'],
};

describe('Option A: Keyless Firestore REST Secondary-Admin Verification', () => {
  it('authorizes primary bootstrapped admin without Firestore REST lookup', async () => {
    let called = false;
    const result = await verifyAdminAuthorization(
      fakeToken({ uid: 'uid_primary', email: 'edegraffenreid10@gmail.com', email_verified: true }),
      'primary-raw-token',
      {
        fetchFn: (async () => {
          called = true;
          throw new Error('Should not be called for bootstrapped admin');
        }) as typeof fetch,
      }
    );
    assert.equal(result.isAdmin, true);
    assert.equal(result.source, 'bootstrapped');
    assert.equal(called, false);
  });

  it('authorizes active secondary admin by forwarding Bearer ID token to admins/{uid} from verified token', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization || '';
      return new Response(
        JSON.stringify({
          name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_partner_1',
          fields: {
            uid: { stringValue: 'uid_partner_1' },
            role: { stringValue: 'admin' },
            active: { booleanValue: true },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await verifyAdminAuthorization(
      fakeToken({ uid: 'uid_partner_1', email: 'partner@twinscorpiondigital.com', email_verified: true }),
      'verified-partner-jwt',
      {
        fetchFn,
        projectId: 'divine-bliss-5bcxw',
        firestoreDatabaseId: 'ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f',
      }
    );

    assert.equal(result.isAdmin, true);
    assert.equal(result.source, 'firestore-rest-admin');
    assert.equal(
      capturedUrl,
      'https://firestore.googleapis.com/v1/projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_partner_1'
    );
    assert.equal(capturedAuth, 'Bearer verified-partner-jwt');
  });

  it('fails closed for inactive admins, wrong roles, missing docs, malformed docs, unsafe UIDs, and REST errors', async () => {
    const cases: Array<{
      name: string;
      decoded?: Partial<DecodedIdToken>;
      rawToken?: string;
      fetchImpl: () => Promise<Response>;
    }> = [
      {
        name: 'inactive admin (active: false)',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_sec',
              fields: {
                uid: { stringValue: 'uid_sec' },
                role: { stringValue: 'admin' },
                active: { booleanValue: false },
              },
            }),
            { status: 200 }
          ),
      },
      {
        name: 'non-admin role',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              fields: {
                uid: { stringValue: 'uid_sec' },
                role: { stringValue: 'member' },
                active: { booleanValue: true },
              },
            }),
            { status: 200 }
          ),
      },
      {
        name: 'missing admin document (404)',
        fetchImpl: async () => new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 }),
      },
      {
        name: 'permission denied from Firestore REST (403)',
        fetchImpl: async () => new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 }),
      },
      {
        name: 'upstream Firestore REST server failure (500)',
        fetchImpl: async () => new Response('Internal error', { status: 500 }),
      },
      {
        name: 'network/fetch failure',
        fetchImpl: async () => {
          throw new Error('ECONNRESET');
        },
      },
      {
        name: 'malformed non-JSON response',
        fetchImpl: async () => new Response('not-json', { status: 200 }),
      },
      {
        name: 'malformed document missing fields',
        fetchImpl: async () => new Response(JSON.stringify({ name: 'admins/uid_sec' }), { status: 200 }),
      },
      {
        name: 'document UID mismatch',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              fields: {
                uid: { stringValue: 'uid_someone_else' },
                role: { stringValue: 'admin' },
                active: { booleanValue: true },
              },
            }),
            { status: 200 }
          ),
      },
      {
        name: 'document path mismatch',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_other',
              fields: {
                uid: { stringValue: 'uid_sec' },
                role: { stringValue: 'admin' },
                active: { booleanValue: true },
              },
            }),
            { status: 200 }
          ),
      },
      {
        name: 'active passed as string instead of boolean',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              fields: {
                uid: { stringValue: 'uid_sec' },
                role: { stringValue: 'admin' },
                active: { stringValue: 'true' },
              },
            }),
            { status: 200 }
          ),
      },
    ];

    for (const tc of cases) {
      const res = await verifyAdminAuthorization(
        fakeToken({
          uid: 'uid_sec',
          email: 'sec@twinscorpiondigital.com',
          email_verified: true,
          ...tc.decoded,
        }),
        tc.rawToken ?? 'raw-token',
        { fetchFn: tc.fetchImpl as typeof fetch }
      );
      assert.equal(res.isAdmin, false, `Expected fail-closed for case: ${tc.name}`);
      assert.equal(res.source, 'none');
    }

    // Unsafe UID path traversal is rejected before any fetch call
    let fetchCalledOnBadUid = false;
    const badUidRes = await verifyAdminAuthorization(
      fakeToken({ uid: '../other_collection/doc', email: 'sec@example.com', email_verified: true }),
      'raw-token',
      {
        fetchFn: (async () => {
          fetchCalledOnBadUid = true;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      }
    );
    assert.equal(badUidRes.isAdmin, false);
    assert.equal(fetchCalledOnBadUid, false);

    // Missing raw token is rejected before any fetch call
    let fetchCalledOnEmptyToken = false;
    const emptyTokenRes = await verifyAdminAuthorization(
      fakeToken({ uid: 'uid_sec', email: 'sec@example.com', email_verified: true }),
      '',
      {
        fetchFn: (async () => {
          fetchCalledOnEmptyToken = true;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      }
    );
    assert.equal(emptyTokenRes.isAdmin, false);
    assert.equal(fetchCalledOnEmptyToken, false);
  });
});

describe('Twin Scorpion Digital Backend Auth & Security Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let mockRestMode: 'normal' | 'rest-failure' = 'normal';
  let mockAdminDbEnabled = true;

  type MockCollections = Record<string, Map<string, Record<string, unknown>>>;
  let mockCollections: MockCollections = {
    clients: new Map(),
    projects: new Map(),
    invoices: new Map(),
    subscriptions: new Map(),
    activityLogs: new Map(),
  };

  function resetMockCollections() {
    mockCollections = {
      clients: new Map(),
      projects: new Map(),
      invoices: new Map(),
      subscriptions: new Map(),
      activityLogs: new Map(),
    };
  }

  const mockAdminDb: AdminClientDb = {
    collection: (name: string) => {
      if (!mockCollections[name]) {
        mockCollections[name] = new Map();
      }
      const store = mockCollections[name];
      return {
        doc: (id: string) => ({
          get: async () => {
            const data = store.get(id);
            return {
              exists: Boolean(data),
              data: () => data,
            };
          },
          set: async (data: Record<string, unknown>) => {
            store.set(id, data);
          },
          delete: async () => {
            store.delete(id);
          },
        }),
        where: (fieldPath: string, _opStr: '==', value: string) => ({
          limit: (n: number) => ({
            get: async () => {
              let count = 0;
              for (const docData of store.values()) {
                if (docData[fieldPath] === value) {
                  count += 1;
                  if (count >= n) break;
                }
              }
              return { size: count };
            },
          }),
        }),
      };
    },
  };

  before(async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (mockRestMode === 'rest-failure') {
        return new Response('Firestore unavailable', { status: 503 });
      }
      if (url.endsWith('/documents/admins/uid_partner_active')) {
        return new Response(
          JSON.stringify({
            name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_partner_active',
            fields: {
              uid: { stringValue: 'uid_partner_active' },
              role: { stringValue: 'admin' },
              active: { booleanValue: true },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/documents/admins/uid_partner_inactive')) {
        return new Response(
          JSON.stringify({
            name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_partner_inactive',
            fields: {
              uid: { stringValue: 'uid_partner_inactive' },
              role: { stringValue: 'admin' },
              active: { booleanValue: false },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = createApp({
      getAdminContext: () => ({
        projectId: 'divine-bliss-5bcxw',
        firestoreDatabaseId: 'ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f',
        hasServiceAccount: false,
      }),
      verifyToken: async (authHeader) => {
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          throw new Error('Missing Bearer authorization token');
        }
        const token = authHeader.slice('Bearer '.length).trim();
        if (token === 'valid-primary-admin') {
          return fakeToken({ uid: 'uid_primary', email: 'edegraffenreid10@gmail.com', email_verified: true });
        }
        if (token === 'valid-active-secondary-admin') {
          return fakeToken({
            uid: 'uid_partner_active',
            email: 'partner@twinscorpiondigital.com',
            email_verified: true,
          });
        }
        if (token === 'valid-inactive-secondary-admin') {
          return fakeToken({
            uid: 'uid_partner_inactive',
            email: 'paused@twinscorpiondigital.com',
            email_verified: true,
          });
        }
        if (token === 'valid-outsider') {
          return fakeToken({ uid: 'uid_outsider', email: 'outsider@example.com', email_verified: true });
        }
        if (token === 'unverified-primary-spoof') {
          return fakeToken({ uid: 'uid_spoof', email: 'edegraffenreid10@gmail.com', email_verified: false });
        }
        throw new Error('Invalid Firebase ID token');
      },
      verifyAdmin: (decoded, rawIdToken) =>
        verifyAdminAuthorization(decoded, rawIdToken, {
          fetchFn: mockFetch,
          projectId: 'divine-bliss-5bcxw',
          firestoreDatabaseId: 'ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f',
        }),
      getAdminDb: () => (mockAdminDbEnabled ? mockAdminDb : null),
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('allows public GET /api/health without leaking secrets', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.firebaseProjectId, 'divine-bliss-5bcxw');
    assert.equal(body.secondaryAdminVerification, 'firestore-rest-id-token');
    assert.equal('private_key' in body, false);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  it('rejects unauthenticated and invalid tokens consistently across all protected endpoints', async () => {
    const protectedPosts = ['/api/validate/client', '/api/validate/project', '/api/templates/generate-preview'];
    for (const endpoint of protectedPosts) {
      const noAuth = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(noAuth.status, 401, `${endpoint} should return 401 without token`);

      const badAuth = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer forged.jwt.token',
        },
        body: JSON.stringify({}),
      });
      assert.equal(badAuth.status, 401, `${endpoint} should return 401 with invalid token`);
    }

    assert.equal((await fetch(`${baseUrl}/api/admin/session`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/session`, {
          headers: { Authorization: 'Bearer forged.jwt.token' },
        })
      ).status,
      401
    );
  });

  it('rejects unverified email tokens even with bootstrapped admin email', async () => {
    const validateRes = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer unverified-primary-spoof',
      },
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(validateRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer unverified-primary-spoof' },
    });
    assert.equal(adminRes.status, 403);
  });

  it('enforces Option A secondary-admin checks consistently on /api/admin/session and all protected endpoints', async () => {
    // Active secondary admin succeeds across session, validation, and preview endpoints
    const partnerSession = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer valid-active-secondary-admin' },
    });
    assert.equal(partnerSession.status, 200);
    const partnerBody = (await partnerSession.json()) as { authorized: boolean; source: string };
    assert.equal(partnerBody.authorized, true);
    assert.equal(partnerBody.source, 'firestore-rest-admin');

    const partnerValidate = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-active-secondary-admin',
      },
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(partnerValidate.status, 200);

    const partnerPreview = await fetch(`${baseUrl}/api/templates/generate-preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-active-secondary-admin',
      },
      body: JSON.stringify(VALID_PREVIEW_BODY),
    });
    assert.equal(partnerPreview.status, 200);

    // Inactive admin and missing admin doc (outsider) are rejected with 403 on ALL protected routes
    for (const token of ['valid-inactive-secondary-admin', 'valid-outsider']) {
      const sessionRes = await fetch(`${baseUrl}/api/admin/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(sessionRes.status, 403, `${token} must get 403 on /api/admin/session`);

      const validateRes = await fetch(`${baseUrl}/api/validate/client`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(VALID_CLIENT_BODY),
      });
      assert.equal(validateRes.status, 403, `${token} must get 403 on /api/validate/client`);

      const previewRes = await fetch(`${baseUrl}/api/templates/generate-preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(VALID_PREVIEW_BODY),
      });
      assert.equal(previewRes.status, 403, `${token} must get 403 on /api/templates/generate-preview`);
    }

    // Firestore REST outage fails closed for secondary admin, while primary bootstrapped admin continues working
    mockRestMode = 'rest-failure';
    try {
      const secondaryOnOutage = await fetch(`${baseUrl}/api/admin/session`, {
        headers: { Authorization: 'Bearer valid-active-secondary-admin' },
      });
      assert.equal(secondaryOnOutage.status, 403);

      const validateOnOutage = await fetch(`${baseUrl}/api/validate/client`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-active-secondary-admin',
        },
        body: JSON.stringify(VALID_CLIENT_BODY),
      });
      assert.equal(validateOnOutage.status, 403);

      const primaryOnOutage = await fetch(`${baseUrl}/api/admin/session`, {
        headers: { Authorization: 'Bearer valid-primary-admin' },
      });
      assert.equal(primaryOnOutage.status, 200);
    } finally {
      mockRestMode = 'normal';
    }
  });

  it('validates client, project, invoice card exclusion, and XSS-safe template previews for authorized admins', async () => {
    const primaryHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-primary-admin',
    };

    const validClient = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: primaryHeaders,
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(validClient.status, 200);

    const cardInvoice = await fetch(`${baseUrl}/api/validate/invoice`, {
      method: 'POST',
      headers: primaryHeaders,
      body: JSON.stringify({ cardNumber: '4111', cvv: '123' }),
    });
    assert.equal(cardInvoice.status, 400);

    const xssThumb = await fetch(`${baseUrl}/api/templates/generate-preview`, {
      method: 'POST',
      headers: primaryHeaders,
      body: JSON.stringify({
        ...VALID_PREVIEW_BODY,
        businessName: '<script>alert(1)</script>',
        thumbnailUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(xssThumb.status, 400);

    const safePreview = await fetch(`${baseUrl}/api/templates/generate-preview`, {
      method: 'POST',
      headers: primaryHeaders,
      body: JSON.stringify({
        ...VALID_PREVIEW_BODY,
        businessName: '<script>alert(1)</script>',
      }),
    });
    assert.equal(safePreview.status, 200);
    const previewJson = (await safePreview.json()) as { html: string };
    assert.equal(previewJson.html.includes('<script>alert(1)</script>'), false);
    assert.equal(previewJson.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  });

  it('verifies firestore.rules invariants and blueprint coverage statically', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const blueprint = JSON.parse(fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8')) as {
      firestore: Record<string, unknown>;
    };

    assert.match(rules, /rules_version\s*=\s*'2';/);
    assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
    assert.match(rules, /request\.auth\.token\.email_verified == true/);
    assert.equal(/allow\s+(read|write)\s*:\s*if\s+true\s*;/.test(rules), false);

    // Every blueprint path has an explicit match block
    const expectedMatches = [
      'match /users/{userId}',
      'match /admins/{adminId}',
      'match /agencySettings/{settingId}',
      'match /clients/{clientId}',
      'match /templates/{templateId}',
      'match /projects/{projectId}',
      'match /invoices/{invoiceId}',
      'match /subscriptions/{subscriptionId}',
      'match /updateRequests/{requestId}',
      'match /activityLogs/{logId}',
    ];
    assert.equal(Object.keys(blueprint.firestore).length, expectedMatches.length);
    for (const m of expectedMatches) {
      assert.ok(rules.includes(m), `Missing rules block: ${m}`);
    }

    // Every agency collection allow-list rule must enforce active isAdmin() authorization
    // so deactivated/removed secondary admins cannot retain access via historical ownerId or authorizedUids.
    const adminListCollections = [
      'match /admins/{adminId}',
      'match /clients/{clientId}',
      'match /templates/{templateId}',
      'match /projects/{projectId}',
      'match /invoices/{invoiceId}',
      'match /subscriptions/{subscriptionId}',
      'match /updateRequests/{requestId}',
      'match /activityLogs/{logId}',
    ];
    for (const blockHeader of adminListCollections) {
      const idx = rules.indexOf(blockHeader);
      assert.ok(idx !== -1, `Missing rules block: ${blockHeader}`);
      const snippet = rules.slice(idx, idx + 450);
      assert.match(
        snippet,
        /allow list:\s*if isAdmin\(\)/,
        `${blockHeader} allow list must require isAdmin()`
      );
    }

    // Direct client SDK deletion on /clients/{clientId} must be denied in Firestore rules
    const clientsBlockMatch = rules.match(/match \/clients\/\{clientId\}\s*\{[\s\S]*?\n\s{4}\}/);
    assert.ok(clientsBlockMatch, 'Missing match /clients/{clientId} block');
    assert.match(clientsBlockMatch[0], /allow delete:\s*if false;/);

    // Ensure frontend src/ never imports firebase-admin, service account env, or direct client deletion
    const srcFiles = fs.readdirSync('src', { recursive: true }) as string[];
    for (const rel of srcFiles) {
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) continue;
      const content = fs.readFileSync(path.join('src', rel), 'utf8');
      assert.equal(content.includes('firebase-admin'), false, `src/${rel} must not import firebase-admin`);
      assert.equal(
        content.includes('FIREBASE_SERVICE_ACCOUNT'),
        false,
        `src/${rel} must not reference service account credentials`
      );
      assert.equal(
        /deleteDoc\s*\(\s*doc\s*\(\s*db\s*,\s*['"]clients['"]/.test(content),
        false,
        `src/${rel} must not call Client SDK deleteDoc on clients`
      );
      assert.equal(
        content.includes('Permanently Delete'),
        false,
        `src/${rel} must only expose client archival, not permanent deletion`
      );
    }

    // Ensure all 6 template images exist in public/images for production builds
    const expectedImages = [
      'template_auto_repair_1794626293408.jpg',
      'template_barbershop_1794626291806.jpg',
      'template_cleaning_1794626292991.jpg',
      'template_restaurant_1794626293889.jpg',
      'template_salon_1794626292954.jpg',
      'template_small_business_1794626293848.jpg',
    ];
    for (const img of expectedImages) {
      assert.ok(fs.existsSync(path.join('public', 'images', img)), `Missing production asset: ${img}`);
    }
  });

  it('verifies frontend backendAuth helpers across primary admin, secondary admin, missing auth, rejected auth, malformed payloads, and network failures', async () => {
    const endpoint = `${baseUrl}/api/admin/session`;

    // 1. Awaits authStateReady() before checking currentUser & succeeds for primary admin
    let stateReadyResolved = false;
    const delayedPrimaryAuth: AuthLike = {
      currentUser: null,
      authStateReady: async () => {
        await new Promise((r) => setTimeout(r, 15));
        stateReadyResolved = true;
        delayedPrimaryAuth.currentUser = {
          getIdToken: async () => 'valid-primary-admin',
        };
      },
    };
    const primaryResult = await requestAdminBackendSession({
      endpoint,
      getHeaders: () => buildAuthorizedBackendHeaders(delayedPrimaryAuth),
    });
    assert.equal(stateReadyResolved, true);
    assert.equal(primaryResult.authorized, true);
    assert.equal(primaryResult.source, 'bootstrapped');
    assert.equal(primaryResult.status, 200);

    // 2. Succeeds for active secondary admin via Option A Firestore REST check
    const secondaryAuth: AuthLike = {
      authStateReady: async () => {},
      currentUser: {
        getIdToken: async () => 'valid-active-secondary-admin',
      },
    };
    const secondaryResult = await requestAdminBackendSession({
      endpoint,
      getHeaders: () => buildAuthorizedBackendHeaders(secondaryAuth),
    });
    assert.equal(secondaryResult.authorized, true);
    assert.equal(secondaryResult.source, 'firestore-rest-admin');
    assert.equal(secondaryResult.status, 200);

    // 3. Missing authenticated user throws explicit error and never treats request as authorized
    const unauthInstance: AuthLike = {
      authStateReady: async () => {},
      currentUser: null,
    };
    await assert.rejects(
      () => buildAuthorizedBackendHeaders(unauthInstance),
      /Authentication required: no signed-in Firebase user/
    );
    let fetchCalledOnMissingAuth = false;
    const missingAuthSession = await requestAdminBackendSession({
      endpoint,
      getHeaders: () => buildAuthorizedBackendHeaders(unauthInstance),
      fetchFn: (async () => {
        fetchCalledOnMissingAuth = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(fetchCalledOnMissingAuth, false);
    assert.equal(missingAuthSession.authorized, false);
    assert.equal(missingAuthSession.errorType, 'unauthenticated');

    // Empty token also throws explicit error
    await assert.rejects(
      () =>
        buildAuthorizedBackendHeaders({
          authStateReady: async () => {},
          currentUser: { getIdToken: async () => '' },
        }),
      /Authentication required/
    );

    // 4. Rejected authorization: 401 invalid token, 403 inactive/non-admin/unverified
    for (const [token, expectedStatus, expectedType] of [
      ['forged-token', 401, 'unauthenticated'],
      ['valid-inactive-secondary-admin', 403, 'unauthorized'],
      ['valid-outsider', 403, 'unauthorized'],
      ['unverified-primary-spoof', 403, 'unauthorized'],
    ] as const) {
      const denied = await requestAdminBackendSession({
        endpoint,
        getHeaders: () =>
          buildAuthorizedBackendHeaders({
            authStateReady: async () => {},
            currentUser: { getIdToken: async () => token },
          }),
      });
      assert.equal(denied.authorized, false);
      assert.equal(denied.status, expectedStatus);
      assert.equal(denied.errorType, expectedType);
    }

    // 5. Fails closed when 200 payload omits authorized: true or returns malformed JSON
    const deceptive200 = await requestAdminBackendSession({
      endpoint,
      getHeaders: async () => ({ Authorization: 'Bearer valid-primary-admin' }),
      fetchFn: (async () =>
        new Response(JSON.stringify({ authorized: false, message: 'Denied' }), {
          status: 200,
        })) as typeof fetch,
    });
    assert.equal(deceptive200.authorized, false);

    const malformedJson = await requestAdminBackendSession({
      endpoint,
      getHeaders: async () => ({ Authorization: 'Bearer valid-primary-admin' }),
      fetchFn: (async () => new Response('<html>502</html>', { status: 502 })) as typeof fetch,
    });
    assert.equal(malformedJson.authorized, false);
    assert.equal(malformedJson.errorType, 'malformed');

    // 6. Handles network failure safely without throwing or authorizing
    const networkFail = await requestAdminBackendSession({
      endpoint,
      getHeaders: async () => ({ Authorization: 'Bearer valid-primary-admin' }),
      fetchFn: (async () => {
        throw new Error('Failed to fetch');
      }) as typeof fetch,
    });
    assert.equal(networkFail.authorized, false);
    assert.equal(networkFail.errorType, 'network');
  });

  it('protects DELETE /api/clients/:clientId across authorized admins, unauthorized callers, linked records, and fail-closed states', async () => {
    resetMockCollections();
    mockAdminDbEnabled = true;

    try {
      // Seed clients
      mockCollections.clients.set('cli_clean_primary', {
        businessName: 'Clean Primary Co',
        authorizedUids: ['uid_primary'],
      });
      mockCollections.clients.set('cli_clean_secondary', {
        businessName: 'Clean Secondary Co',
        authorizedUids: ['uid_partner_active'],
      });
      mockCollections.clients.set('cli_with_project', { businessName: 'Project Co' });
      mockCollections.clients.set('cli_with_invoice', { businessName: 'Invoice Co' });
      mockCollections.clients.set('cli_with_sub', { businessName: 'Sub Co' });

      // Seed linked records
      mockCollections.projects.set('proj_1', { clientId: 'cli_with_project' });
      mockCollections.invoices.set('inv_1', { clientId: 'cli_with_invoice' });
      mockCollections.subscriptions.set('sub_1', { clientId: 'cli_with_sub' });

      // 1. Unauthorized requests fail with 401/403 and never delete
      const noAuthRes = await fetch(`${baseUrl}/api/clients/cli_clean_primary`, {
        method: 'DELETE',
      });
      assert.equal(noAuthRes.status, 401);
      assert.equal(mockCollections.clients.has('cli_clean_primary'), true);

      const badTokenRes = await fetch(`${baseUrl}/api/clients/cli_clean_primary`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer forged.jwt.token' },
      });
      assert.equal(badTokenRes.status, 401);

      for (const forbiddenToken of [
        'unverified-primary-spoof',
        'valid-inactive-secondary-admin',
        'valid-outsider',
      ]) {
        const forbiddenRes = await fetch(`${baseUrl}/api/clients/cli_clean_primary`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${forbiddenToken}` },
        });
        assert.equal(forbiddenRes.status, 403, `${forbiddenToken} must receive 403`);
        assert.equal(mockCollections.clients.has('cli_clean_primary'), true);
      }

      // 2. Clients with linked projects, invoices, or subscriptions are rejected with 409 Conflict and preserved
      const linkedCases = [
        { id: 'cli_with_project', field: 'projects' as const },
        { id: 'cli_with_invoice', field: 'invoices' as const },
        { id: 'cli_with_sub', field: 'subscriptions' as const },
      ];
      for (const tc of linkedCases) {
        const conflictRes = await fetch(`${baseUrl}/api/clients/${tc.id}`, {
          method: 'DELETE',
          headers: { Authorization: 'Bearer valid-primary-admin' },
        });
        assert.equal(conflictRes.status, 409, `${tc.id} should be blocked with 409`);
        const body = (await conflictRes.json()) as {
          deleted: boolean;
          linkedCounts: Record<string, number>;
        };
        assert.equal(body.deleted, false);
        assert.equal(body.linkedCounts[tc.field], 1);
        assert.equal(mockCollections.clients.has(tc.id), true);
      }

      // 3. Invalid ID format -> 400; missing client -> 404
      const badIdRes = await fetch(`${baseUrl}/api/clients/${encodeURIComponent('../bad_id')}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-primary-admin' },
      });
      assert.equal(badIdRes.status, 400);

      const missingRes = await fetch(`${baseUrl}/api/clients/cli_does_not_exist`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-primary-admin' },
      });
      assert.equal(missingRes.status, 404);

      // 4. Fail closed (503) when Admin DB is unavailable without deleting
      mockAdminDbEnabled = false;
      const unavailableRes = await fetch(`${baseUrl}/api/clients/cli_clean_primary`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-primary-admin' },
      });
      assert.equal(unavailableRes.status, 503);
      assert.equal(mockCollections.clients.has('cli_clean_primary'), true);
      mockAdminDbEnabled = true;

      // 5. Authorized deletion succeeds for primary admin when no linked records exist and logs audit entry
      const primaryDelRes = await fetch(`${baseUrl}/api/clients/cli_clean_primary`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-primary-admin' },
      });
      assert.equal(primaryDelRes.status, 200);
      const primaryDelJson = (await primaryDelRes.json()) as { deleted: boolean; clientId: string };
      assert.equal(primaryDelJson.deleted, true);
      assert.equal(primaryDelJson.clientId, 'cli_clean_primary');
      assert.equal(mockCollections.clients.has('cli_clean_primary'), false);

      // 6. Authorized deletion succeeds for active secondary admin when no linked records exist
      const secondaryDelRes = await fetch(`${baseUrl}/api/clients/cli_clean_secondary`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-active-secondary-admin' },
      });
      assert.equal(secondaryDelRes.status, 200);
      assert.equal(mockCollections.clients.has('cli_clean_secondary'), false);

      const auditEntries = Array.from(mockCollections.activityLogs.values());
      assert.equal(auditEntries.length, 2);
      assert.ok(auditEntries.every((entry) => entry.action === 'deleted_client'));
    } finally {
      mockAdminDbEnabled = true;
      resetMockCollections();
    }
  });
});

describe('Express API Rate Limiting Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let currentTimeMs = 1_700_000_000_000;
  const recordedEvents: RateLimitSafeEvent[] = [];
  const clientStore = new Map<string, Record<string, unknown>>();

  before(async () => {
    const mockAdminDb: AdminClientDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async () => ({
            exists: name === 'clients' ? clientStore.has(id) : false,
            data: () => (name === 'clients' ? clientStore.get(id) : undefined),
          }),
          set: async () => {},
          delete: async () => {
            if (name === 'clients') {
              clientStore.delete(id);
            }
          },
        }),
        where: () => ({
          limit: () => ({
            get: async () => ({ size: 0 }),
          }),
        }),
      }),
    };

    const app = createApp({
      now: () => currentTimeMs,
      onRateLimitExceeded: (event) => {
        recordedEvents.push(event);
      },
      rateLimit: {
        trustProxy: 1,
        api: { windowMs: 10_000, max: 4 },
        adminSession: { windowMs: 10_000, max: 2 },
        templatePreview: { windowMs: 10_000, max: 2 },
        clientDelete: { windowMs: 30_000, max: 1 },
      },
      verifyToken: async (authHeader) => {
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          throw new Error('Missing Bearer authorization token');
        }
        const token = authHeader.slice('Bearer '.length).trim();
        if (token === 'valid-primary-admin') {
          return fakeToken({ uid: 'uid_primary', email: 'edegraffenreid10@gmail.com', email_verified: true });
        }
        throw new Error('Invalid Firebase ID token');
      },
      verifyAdmin: async (decoded) => {
        if (decoded.email === 'edegraffenreid10@gmail.com' && decoded.email_verified) {
          return { isAdmin: true, source: 'bootstrapped' };
        }
        return { isAdmin: false, source: 'none', reason: 'Not authorized' };
      },
      getAdminDb: () => mockAdminDb,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('resolves environment rate-limit defaults and falls back safely on invalid values', () => {
    const defaults = resolveRateLimitConfig({});
    assert.equal(defaults.trustProxy, 1);
    assert.equal(defaults.api.max, 120);
    assert.equal(defaults.adminSession.max, 30);
    assert.equal(defaults.templatePreview.max, 20);
    assert.equal(defaults.clientDelete.max, 15);
    assert.equal(defaults.clientDelete.windowMs, 900_000);

    const custom = resolveRateLimitConfig({
      RATE_LIMIT_TRUST_PROXY: '2',
      RATE_LIMIT_API_MAX: '200',
      RATE_LIMIT_ADMIN_MAX: '-5',
      RATE_LIMIT_PREVIEW_MAX: 'not-a-number',
      RATE_LIMIT_DELETE_MAX: '8',
      RATE_LIMIT_DELETE_WINDOW_MS: '60000',
    });
    assert.equal(custom.trustProxy, 2);
    assert.equal(custom.api.max, 200);
    assert.equal(custom.adminSession.max, 30);
    assert.equal(custom.templatePreview.max, 20);
    assert.equal(custom.clientDelete.max, 8);
    assert.equal(custom.clientDelete.windowMs, 60_000);
  });

  it('allows normal requests with standard RateLimit headers, enforces 429 on exceeded limits, and resets after window expires', async () => {
    currentTimeMs = 1_700_000_000_000;
    recordedEvents.length = 0;

    // General protected validation tier (max = 4)
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-primary-admin',
    };

    for (let i = 1; i <= 4; i += 1) {
      const res = await fetch(`${baseUrl}/api/validate/client`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(VALID_CLIENT_BODY),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('ratelimit-limit'), '4');
      assert.equal(res.headers.get('ratelimit-remaining'), String(4 - i));
      assert.equal(res.headers.get('ratelimit-policy'), '4;w=10');
      assert.ok(Number(res.headers.get('ratelimit-reset')) >= 1);
    }

    // 5th request exceeds general API limit -> HTTP 429
    const exceededApi = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(exceededApi.status, 429);
    assert.equal(exceededApi.headers.get('ratelimit-remaining'), '0');
    assert.ok(Number(exceededApi.headers.get('retry-after')) >= 1);
    const exceededJson = (await exceededApi.json()) as {
      error: string;
      code: string;
      tier: string;
      retryAfterSeconds: number;
    };
    assert.equal(exceededJson.code, 'RATE_LIMIT_EXCEEDED');
    assert.equal(exceededJson.tier, 'protected-api');
    assert.equal(exceededJson.retryAfterSeconds, 10);

    // Health endpoint must remain available even when API limits are exhausted
    for (let i = 0; i < 6; i += 1) {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
    }

    // Advance clock past windowMs (10_000ms) -> quota resets cleanly
    currentTimeMs += 10_001;
    const afterReset = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(afterReset.status, 200);
    assert.equal(afterReset.headers.get('ratelimit-limit'), '4');
    assert.equal(afterReset.headers.get('ratelimit-remaining'), '3');
  });

  it('enforces stricter independent limits on admin session, template preview, and client deletion without logging sensitive data', async () => {
    currentTimeMs = 1_700_001_000_000;
    recordedEvents.length = 0;
    clientStore.clear();
    clientStore.set('cli_rl_1', { businessName: 'Test Co' });

    const authHeader = { Authorization: 'Bearer valid-primary-admin' };

    // 1. Admin session tier (max = 2)
    assert.equal((await fetch(`${baseUrl}/api/admin/session`, { headers: authHeader })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/session`, { headers: authHeader })).status, 200);
    const adminBlocked = await fetch(`${baseUrl}/api/admin/session`, { headers: authHeader });
    assert.equal(adminBlocked.status, 429);
    assert.equal(((await adminBlocked.json()) as { tier: string }).tier, 'admin-session');

    // 2. Template preview tier (max = 2)
    const previewHeaders = {
      'Content-Type': 'application/json',
      ...authHeader,
    };
    for (let i = 0; i < 2; i += 1) {
      const okPreview = await fetch(`${baseUrl}/api/templates/generate-preview`, {
        method: 'POST',
        headers: previewHeaders,
        body: JSON.stringify(VALID_PREVIEW_BODY),
      });
      assert.equal(okPreview.status, 200);
    }
    const previewBlocked = await fetch(`${baseUrl}/api/templates/generate-preview`, {
      method: 'POST',
      headers: previewHeaders,
      body: JSON.stringify(VALID_PREVIEW_BODY),
    });
    assert.equal(previewBlocked.status, 429);
    assert.equal(((await previewBlocked.json()) as { tier: string }).tier, 'template-preview');

    // 3. Client delete tier (max = 1 per 30s)
    const firstDelete = await fetch(`${baseUrl}/api/clients/cli_rl_1`, {
      method: 'DELETE',
      headers: authHeader,
    });
    assert.equal(firstDelete.status, 200);

    const secondDelete = await fetch(`${baseUrl}/api/clients/cli_missing`, {
      method: 'DELETE',
      headers: authHeader,
    });
    assert.equal(secondDelete.status, 429);
    const deleteBlockedBody = (await secondDelete.json()) as { tier: string; retryAfterSeconds: number };
    assert.equal(deleteBlockedBody.tier, 'client-delete');
    assert.equal(deleteBlockedBody.retryAfterSeconds, 30);

    // 4. Advance 15s: 10s tiers (admin-session, template-preview) reset while 30s client-delete stays blocked
    currentTimeMs += 15_000;
    assert.equal((await fetch(`${baseUrl}/api/admin/session`, { headers: authHeader })).status, 200);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/clients/cli_missing`, {
          method: 'DELETE',
          headers: authHeader,
        })
      ).status,
      429
    );

    // Advance another 16s: 30s client-delete resets too (now returns 404 because cli_missing does not exist)
    currentTimeMs += 16_000;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/clients/cli_missing`, {
          method: 'DELETE',
          headers: authHeader,
        })
      ).status,
      404
    );

    // 5. Verify recorded rate-limit events never contain tokens, emails, passwords, or raw IPs
    assert.ok(recordedEvents.length >= 4);
    const serializedEvents = JSON.stringify(recordedEvents);
    assert.equal(serializedEvents.includes('valid-primary-admin'), false);
    assert.equal(serializedEvents.includes('Bearer'), false);
    assert.equal(serializedEvents.includes('edegraffenreid10@gmail.com'), false);
    assert.equal(serializedEvents.includes('127.0.0.1'), false);
  });
});

describe('Express JSON Error Handling & Brand Metadata Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let throwOnHealth = false;
  const serverErrors: ServerErrorSafeEvent[] = [];

  before(async () => {
    const app = createApp({
      onServerError: (event) => {
        serverErrors.push(event);
      },
      getAdminContext: () => {
        if (throwOnHealth) {
          throw new Error('SECRET_CREDENTIAL=sk_live_leak_test at /app/server.ts:99');
        }
        return {
          projectId: 'divine-bliss-5bcxw',
          firestoreDatabaseId: 'ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f',
          hasServiceAccount: false,
        };
      },
      verifyToken: async (authHeader) => {
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          throw new Error('Missing Bearer authorization token');
        }
        const token = authHeader.slice('Bearer '.length).trim();
        if (token === 'valid-primary-admin') {
          return fakeToken({ uid: 'uid_primary', email: 'edegraffenreid10@gmail.com', email_verified: true });
        }
        throw new Error('Invalid Firebase ID token');
      },
      verifyAdmin: async (decoded) => {
        if (decoded.email === 'edegraffenreid10@gmail.com' && decoded.email_verified) {
          return { isAdmin: true, source: 'bootstrapped' };
        }
        return { isAdmin: false, source: 'none', reason: 'Not authorized' };
      },
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('returns consistent HTTP 400 JSON without HTML or stack traces on malformed JSON bodies', async () => {
    serverErrors.length = 0;

    const malformedRes = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-primary-admin',
      },
      body: '{"businessName": "Broken JSON"',
    });

    assert.equal(malformedRes.status, 400);
    assert.match(malformedRes.headers.get('content-type') || '', /application\/json/);
    assert.equal(malformedRes.headers.get('x-content-type-options'), 'nosniff');

    const bodyText = await malformedRes.text();
    assert.equal(bodyText.includes('<!DOCTYPE'), false);
    assert.equal(bodyText.includes('SyntaxError'), false);
    assert.equal(bodyText.includes('/app/'), false);

    const parsed = JSON.parse(bodyText) as { error: string; code: string; message: string };
    assert.deepEqual(parsed, {
      error: 'Bad request',
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body.',
    });

    assert.equal(serverErrors.length, 1);
    assert.deepEqual(serverErrors[0], {
      code: 'INVALID_JSON',
      status: 400,
      method: 'POST',
      path: '/api/validate/client',
    });

    // Oversized JSON payload (>256kb) returns HTTP 413 JSON cleanly
    const oversizedBody = JSON.stringify({ businessName: 'A'.repeat(300_000) });
    const tooLargeRes = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-primary-admin',
      },
      body: oversizedBody,
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeJson = (await tooLargeRes.json()) as { code: string };
    assert.equal(tooLargeJson.code, 'PAYLOAD_TOO_LARGE');

    // Valid auth & rate limit headers still work normally after parser errors
    const validRes = await fetch(`${baseUrl}/api/validate/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-primary-admin',
      },
      body: JSON.stringify(VALID_CLIENT_BODY),
    });
    assert.equal(validRes.status, 200);
    assert.ok(validRes.headers.get('ratelimit-limit'));
  });

  it('handles unexpected server errors safely without exposing stack traces, secrets, or internal paths', async () => {
    serverErrors.length = 0;
    throwOnHealth = true;

    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 500);
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

      const rawText = await res.text();
      assert.equal(rawText.includes('SECRET_CREDENTIAL'), false);
      assert.equal(rawText.includes('sk_live_leak_test'), false);
      assert.equal(rawText.includes('/app/server.ts'), false);
      assert.equal(rawText.includes('<!DOCTYPE'), false);

      const parsed = JSON.parse(rawText) as { error: string; code: string; message: string };
      assert.deepEqual(parsed, {
        error: 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred.',
      });

      assert.equal(serverErrors.length, 1);
      assert.deepEqual(serverErrors[0], {
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        method: 'GET',
        path: '/api/health',
      });
    } finally {
      throwOnHealth = false;
    }
  });

  it('keeps metadata.json aligned with Twin Scorpion Digital branding and required fields', () => {
    const metadata = JSON.parse(fs.readFileSync(path.resolve('metadata.json'), 'utf8')) as {
      name: string;
      description: string;
      requestFramePermissions: unknown[];
      majorCapabilities: unknown[];
    };
    const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');

    assert.equal(metadata.name.includes('Twin Scorpion Digital'), true);
    assert.equal(metadata.name.includes('Meridian Digital'), false);
    assert.equal(indexHtml.includes(`<title>${metadata.name}</title>`), true);
    assert.equal(Array.isArray(metadata.requestFramePermissions), true);
    assert.equal(Array.isArray(metadata.majorCapabilities), true);
    assert.equal(
      metadata.majorCapabilities.includes('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'),
      true
    );
  });

  it('targets the named application Firestore database in emulator rules tests and keeps CI read-only', () => {
    const appletConfig = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8')) as {
      projectId: string;
      firestoreDatabaseId: string;
    };
    const firebaseJson = JSON.parse(fs.readFileSync(path.resolve('firebase.json'), 'utf8')) as {
      firestore?: { database?: string; rules?: string };
    };
    const rulesTestSource = fs.readFileSync(path.resolve('firestore.rules.test.ts'), 'utf8');
    const workflowYaml = fs.readFileSync(
      path.resolve('.github', 'workflows', 'firestore-rules-test.yml'),
      'utf8'
    );

    assert.equal(firebaseJson.firestore?.database, appletConfig.firestoreDatabaseId);
    assert.equal(firebaseJson.firestore?.rules, 'firestore.rules');

    // Must NOT rely on @firebase/rules-unit-testing v6 compat methods hardcoded to (default)
    assert.equal(rulesTestSource.includes('ctx.firestore('), false);
    assert.equal(rulesTestSource.includes('testEnv.clearFirestore('), false);

    // Must explicitly target appletConfig.firestoreDatabaseId with modular SDK & Admin SDK + emulator guard
    assert.equal(rulesTestSource.includes('getFirestore(app, DATABASE_ID)'), true);
    assert.equal(rulesTestSource.includes('getAdminFirestore(adminApp, DATABASE_ID)'), true);
    assert.equal(rulesTestSource.includes('connectFirestoreEmulator('), true);
    assert.equal(rulesTestSource.includes('FIRESTORE_EMULATOR_HOST'), true);

    // CI workflow must remain read-only and never deploy rules
    assert.match(workflowYaml, /permissions:\s*\n\s*contents:\s*read/);
    assert.equal(/\bfirebase\s+deploy\b/i.test(workflowYaml), false);
  });
});

describe('Vercel Serverless /api/admin/session & Config Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let currentTimeMs = 1_750_000_000_000;
  let simulateConfigError = false;

  before(async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/documents/admins/uid_vercel_partner')) {
        return new Response(
          JSON.stringify({
            name: 'projects/divine-bliss-5bcxw/databases/ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f/documents/admins/uid_vercel_partner',
            fields: {
              uid: { stringValue: 'uid_vercel_partner' },
              role: { stringValue: 'admin' },
              active: { booleanValue: true },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }) as typeof fetch;

    const handler = createAdminSessionHandler({
      now: () => currentTimeMs,
      rateLimit: {
        adminSession: { windowMs: 60_000, max: 20 },
      },
      verifyToken: async (authHeader) => {
        if (simulateConfigError) {
          throw new FirebaseConfigError('Invalid FIREBASE_SERVICE_ACCOUNT_JSON configuration.');
        }
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          throw new AuthTokenError('Missing Bearer authorization token');
        }
        const token = authHeader.slice('Bearer '.length).trim();
        if (token === 'vercel-primary-admin') {
          return fakeToken({
            uid: 'uid_primary',
            email: 'edegraffenreid10@gmail.com',
            email_verified: true,
          });
        }
        if (token === 'vercel-secondary-admin') {
          return fakeToken({
            uid: 'uid_vercel_partner',
            email: 'partner@twinscorpiondigital.com',
            email_verified: true,
          });
        }
        if (token === 'vercel-unverified-admin') {
          return fakeToken({
            uid: 'uid_unverified',
            email: 'edegraffenreid10@gmail.com',
            email_verified: false,
          });
        }
        if (token === 'vercel-outsider') {
          return fakeToken({
            uid: 'uid_outsider',
            email: 'outsider@example.com',
            email_verified: true,
          });
        }
        throw new AuthTokenError('Unauthorized: invalid Firebase ID token');
      },
      verifyAdmin: (decoded, rawIdToken) =>
        verifyAdminAuthorization(decoded, rawIdToken, {
          fetchFn: mockFetch,
          projectId: 'divine-bliss-5bcxw',
          firestoreDatabaseId: 'ai-studio-ad68904e-8043-4116-bccb-d07e1fede38f',
        }),
    });

    server = http.createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('enforces 401, 403, 405, 500 config errors, and 200 authorized JSON on Vercel api/admin/session', async () => {
    // 405 for non-GET
    const postRes = await fetch(`${baseUrl}/api/admin/session`, { method: 'POST' });
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get('allow'), 'GET');
    assert.equal(postRes.headers.get('cache-control'), 'no-store');
    assert.equal(postRes.headers.get('x-content-type-options'), 'nosniff');

    // 401 for missing and invalid tokens
    const missingRes = await fetch(`${baseUrl}/api/admin/session`);
    assert.equal(missingRes.status, 401);
    const missingBody = (await missingRes.json()) as { authorized: boolean; valid: boolean };
    assert.equal(missingBody.authorized, false);
    assert.equal(missingBody.valid, false);

    const invalidRes = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer forged.jwt' },
    });
    assert.equal(invalidRes.status, 401);

    // 403 for unverified email and non-admin users
    for (const token of ['vercel-unverified-admin', 'vercel-outsider']) {
      const forbiddenRes = await fetch(`${baseUrl}/api/admin/session`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(forbiddenRes.status, 403);
      const body = (await forbiddenRes.json()) as { authorized: boolean };
      assert.equal(body.authorized, false);
    }

    // 200 with exact schema for primary bootstrapped admin (via frontend helper too)
    const primarySession = await requestAdminBackendSession({
      endpoint: `${baseUrl}/api/admin/session`,
      getHeaders: () =>
        buildAuthorizedBackendHeaders({
          authStateReady: async () => {},
          currentUser: { getIdToken: async () => 'vercel-primary-admin' },
        }),
    });
    assert.equal(primarySession.authorized, true);
    assert.equal(primarySession.status, 200);
    assert.equal(primarySession.uid, 'uid_primary');
    assert.equal(primarySession.email, 'edegraffenreid10@gmail.com');
    assert.equal(primarySession.source, 'bootstrapped');

    // 200 for active secondary admin via Option A Firestore REST
    const secondaryRes = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer vercel-secondary-admin' },
    });
    assert.equal(secondaryRes.status, 200);
    assert.equal(secondaryRes.headers.get('cache-control'), 'no-store');
    const secondaryBody = (await secondaryRes.json()) as {
      authorized: boolean;
      uid: string;
      email: string;
      source: string;
    };
    assert.deepEqual(secondaryBody, {
      authorized: true,
      uid: 'uid_vercel_partner',
      email: 'partner@twinscorpiondigital.com',
      source: 'firestore-rest-admin',
    });

    // 500 safe JSON when Firebase Admin server configuration is invalid
    simulateConfigError = true;
    try {
      const cfgErrRes = await fetch(`${baseUrl}/api/admin/session`, {
        headers: { Authorization: 'Bearer vercel-primary-admin' },
      });
      assert.equal(cfgErrRes.status, 500);
      const raw = await cfgErrRes.text();
      assert.equal(raw.includes('FIREBASE_SERVICE_ACCOUNT_JSON'), false);
      const cfgBody = JSON.parse(raw) as {
        authorized: boolean;
        valid: boolean;
        code: string;
        message: string;
      };
      assert.deepEqual(cfgBody, {
        authorized: false,
        valid: false,
        code: 'SERVER_CONFIG_ERROR',
        message: 'Server authentication configuration error.',
      });
    } finally {
      simulateConfigError = false;
    }
  });

  it('parses Firebase service account env vars safely and rejects malformed or partial configs', () => {
    assert.equal(parseServiceAccountFromEnv({}), null);

    const parsedJson = parseServiceAccountFromEnv({
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'divine-bliss-5bcxw',
        client_email: 'admin@divine-bliss-5bcxw.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\\nLINE2\\n-----END PRIVATE KEY-----',
      }),
    });
    assert.equal(parsedJson?.projectId, 'divine-bliss-5bcxw');
    assert.equal(parsedJson?.clientEmail, 'admin@divine-bliss-5bcxw.iam.gserviceaccount.com');
    assert.equal(
      parsedJson?.privateKey,
      '-----BEGIN PRIVATE KEY-----\nLINE2\n-----END PRIVATE KEY-----'
    );

    const parsedSplit = parseServiceAccountFromEnv({
      FIREBASE_PROJECT_ID: 'divine-bliss-5bcxw',
      FIREBASE_CLIENT_EMAIL: 'admin@divine-bliss-5bcxw.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----',
    });
    assert.equal(parsedSplit?.clientEmail, 'admin@divine-bliss-5bcxw.iam.gserviceaccount.com');
    assert.equal(parsedSplit?.privateKey.includes('\nABC\n'), true);

    assert.throws(
      () =>
        parseServiceAccountFromEnv({
          FIREBASE_SERVICE_ACCOUNT_JSON: '{not-valid-json-secret-value}',
        }),
      (err: unknown) =>
        err instanceof FirebaseConfigError && !err.message.includes('not-valid-json-secret-value')
    );

    assert.throws(
      () =>
        parseServiceAccountFromEnv({
          FIREBASE_CLIENT_EMAIL: 'admin@example.com',
        }),
      FirebaseConfigError
    );
  });

  it('configures vercel.json so /api/* is never rewritten to index.html and bundles firebase-applet-config.json', () => {
    const vercelConfig = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8')) as {
      outputDirectory?: string;
      functions?: Record<string, { includeFiles?: string }>;
      rewrites?: Array<{ source: string; destination: string }>;
    };

    assert.equal(vercelConfig.outputDirectory, 'dist');
    assert.equal(
      vercelConfig.functions?.['api/**/*.ts']?.includeFiles,
      'firebase-applet-config.json'
    );
    assert.ok(Array.isArray(vercelConfig.rewrites) && vercelConfig.rewrites.length >= 2);

    const spaRewrite = vercelConfig.rewrites.find((r) => r.destination === '/index.html');
    assert.ok(spaRewrite, 'Missing SPA fallback rewrite to /index.html');

    const spaRegex = new RegExp(`^${spaRewrite.source}$`);
    assert.equal(spaRegex.test('/api'), false, 'SPA rewrite must not match /api');
    assert.equal(
      spaRegex.test('/api/admin/session'),
      false,
      'SPA rewrite must not match /api/admin/session'
    );
    assert.equal(
      spaRegex.test('/api/validate/client'),
      false,
      'SPA rewrite must not match /api/validate/client'
    );
    assert.equal(spaRegex.test('/'), true, 'SPA rewrite should match /');
    assert.equal(spaRegex.test('/clients'), true, 'SPA rewrite should match /clients');

    const apiRewrite = vercelConfig.rewrites.find((r) => r.destination === '/api');
    assert.ok(apiRewrite, 'Missing API catch-all rewrite to /api');
    const apiRegex = new RegExp(`^${apiRewrite.source}$`);
    assert.equal(
      apiRegex.test('/api/admin/session'),
      false,
      'API catch-all rewrite must not shadow dedicated /api/admin/session function'
    );
    assert.equal(apiRegex.test('/api/health'), true);
    assert.equal(apiRegex.test('/api/validate/client'), true);
  });
});



import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VALID_ID_REGEX } from '../src/shared/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BOOTSTRAPPED_ADMIN_EMAIL = 'edegraffenreid10@gmail.com';
const FIRESTORE_REST_TIMEOUT_MS = 5000;

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadAppletConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

let cachedApp: App | null = null;
let cachedHasServiceAccount = false;

export function getFirebaseAdminContext(): {
  app: App;
  projectId: string;
  firestoreDatabaseId: string;
  hasServiceAccount: boolean;
} {
  const config = loadAppletConfig();
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || config.projectId;
  const firestoreDatabaseId = config.firestoreDatabaseId || '(default)';

  if (!cachedApp) {
    if (getApps().length > 0) {
      cachedApp = getApps()[0]!;
      cachedHasServiceAccount = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
    } else {
      const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
      if (saJson) {
        const parsed = JSON.parse(saJson) as Record<string, string>;
        cachedApp = initializeApp({
          credential: cert(parsed),
          projectId: parsed.project_id || projectId,
        });
        cachedHasServiceAccount = true;
      } else {
        cachedApp = initializeApp({ projectId });
        cachedHasServiceAccount = false;
      }
    }
  }

  return {
    app: cachedApp,
    projectId,
    firestoreDatabaseId,
    hasServiceAccount: cachedHasServiceAccount,
  };
}

export function getAdminFirestore(): Firestore | null {
  const { app, firestoreDatabaseId, hasServiceAccount } = getFirebaseAdminContext();
  if (!hasServiceAccount) return null;
  return getFirestore(app, firestoreDatabaseId);
}

export function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    throw new Error('Missing Bearer authorization token');
  }
  const idToken = authorizationHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw new Error('Empty Bearer authorization token');
  }
  return idToken;
}

export async function verifyBearerIdToken(
  authorizationHeader: string | undefined
): Promise<DecodedIdToken> {
  const idToken = extractBearerToken(authorizationHeader);
  const { app, hasServiceAccount } = getFirebaseAdminContext();
  // When a service account is configured, checkRevoked verifies revocation status with Firebase Auth backend.
  // Without a service account, verifyIdToken validates signature, issuer, audience, and expiry via Google public x509 certs.
  return getAuth(app).verifyIdToken(idToken, hasServiceAccount);
}

export type AdminVerificationSource =
  | 'bootstrapped'
  | 'firestore-admin'
  | 'firestore-rest-admin'
  | 'custom-claim'
  | 'none';

export interface AdminVerificationResult {
  isAdmin: boolean;
  source: AdminVerificationSource;
  reason?: string;
}

export interface AdminVerificationOptions {
  fetchFn?: typeof fetch;
  projectId?: string;
  firestoreDatabaseId?: string;
}

interface FirestoreRestValue {
  stringValue?: unknown;
  booleanValue?: unknown;
}

interface FirestoreRestDocument {
  name?: unknown;
  fields?: Record<string, FirestoreRestValue | undefined>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAdminDocumentFields(
  fields: Record<string, unknown>,
  expectedUid: string,
  source: 'firestore-admin' | 'firestore-rest-admin',
  restFormat: boolean
): AdminVerificationResult {
  if (restFormat) {
    const restFields = fields as Record<string, FirestoreRestValue | undefined>;
    if (restFields.uid !== undefined) {
      if (!isPlainObject(restFields.uid) || restFields.uid.stringValue !== expectedUid) {
        return { isAdmin: false, source: 'none', reason: 'Administrator document UID mismatch' };
      }
    }
    if (!isPlainObject(restFields.role) || typeof restFields.role.stringValue !== 'string') {
      return { isAdmin: false, source: 'none', reason: 'Malformed administrator role field' };
    }
    if (!isPlainObject(restFields.active) || typeof restFields.active.booleanValue !== 'boolean') {
      return { isAdmin: false, source: 'none', reason: 'Malformed administrator active field' };
    }
    if (restFields.role.stringValue !== 'admin') {
      return { isAdmin: false, source: 'none', reason: 'User does not hold admin role' };
    }
    if (restFields.active.booleanValue !== true) {
      return { isAdmin: false, source: 'none', reason: 'Administrator account is inactive' };
    }
    return { isAdmin: true, source };
  }

  if (fields.uid !== undefined && fields.uid !== expectedUid) {
    return { isAdmin: false, source: 'none', reason: 'Administrator document UID mismatch' };
  }
  if (typeof fields.role !== 'string' || typeof fields.active !== 'boolean') {
    return { isAdmin: false, source: 'none', reason: 'Malformed administrator record' };
  }
  if (fields.role !== 'admin') {
    return { isAdmin: false, source: 'none', reason: 'User does not hold admin role' };
  }
  if (fields.active !== true) {
    return { isAdmin: false, source: 'none', reason: 'Administrator account is inactive' };
  }
  return { isAdmin: true, source };
}

async function verifySecondaryAdminViaFirestoreRest(
  decoded: DecodedIdToken,
  rawIdToken: string | undefined,
  options: AdminVerificationOptions = {}
): Promise<AdminVerificationResult> {
  if (!rawIdToken || !rawIdToken.trim()) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Missing verified Bearer token for administrator lookup',
    };
  }

  if (
    typeof decoded.uid !== 'string' ||
    decoded.uid.length < 1 ||
    decoded.uid.length > 128 ||
    !VALID_ID_REGEX.test(decoded.uid)
  ) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Invalid administrator UID',
    };
  }

  const ctx = getFirebaseAdminContext();
  const projectId = options.projectId || ctx.projectId;
  const firestoreDatabaseId = options.firestoreDatabaseId || ctx.firestoreDatabaseId;
  const fetchImpl = options.fetchFn || fetch;

  // Path uses ONLY the UID from the verified Firebase ID token.
  const documentUrl =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
    `/databases/${encodeURIComponent(firestoreDatabaseId)}` +
    `/documents/admins/${encodeURIComponent(decoded.uid)}`;

  let response: Response;
  try {
    response = await fetchImpl(documentUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${rawIdToken.trim()}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FIRESTORE_REST_TIMEOUT_MS),
    });
  } catch {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Administrator verification request to Firestore failed',
    };
  }

  if (response.status === 404) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'User is not on the authorized admin list',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Insufficient permissions to verify administrator record',
    };
  }

  if (!response.ok) {
    return {
      isAdmin: false,
      source: 'none',
      reason: `Administrator verification failed with status ${response.status}`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Malformed Firestore administrator response',
    };
  }

  if (!isPlainObject(payload)) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Malformed Firestore administrator document',
    };
  }

  const docPayload = payload as FirestoreRestDocument;
  if (
    typeof docPayload.name === 'string' &&
    !docPayload.name.endsWith(`/documents/admins/${decoded.uid}`)
  ) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Administrator document path mismatch',
    };
  }

  if (!isPlainObject(docPayload.fields)) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Malformed Firestore administrator fields',
    };
  }

  return validateAdminDocumentFields(docPayload.fields, decoded.uid, 'firestore-rest-admin', true);
}

export async function verifyAdminAuthorization(
  decoded: DecodedIdToken,
  rawIdToken?: string,
  options?: AdminVerificationOptions
): Promise<AdminVerificationResult> {
  if (decoded.email_verified !== true) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Email address is not verified',
    };
  }

  if (decoded.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
    return { isAdmin: true, source: 'bootstrapped' };
  }

  if (decoded.admin === true) {
    return { isAdmin: true, source: 'custom-claim' };
  }

  if (
    typeof decoded.uid !== 'string' ||
    decoded.uid.length < 1 ||
    decoded.uid.length > 128 ||
    !VALID_ID_REGEX.test(decoded.uid)
  ) {
    return {
      isAdmin: false,
      source: 'none',
      reason: 'Invalid administrator UID',
    };
  }

  const adminDb = getAdminFirestore();
  if (!adminDb) {
    return verifySecondaryAdminViaFirestoreRest(decoded, rawIdToken, options);
  }

  try {
    const snap = await adminDb.doc(`admins/${decoded.uid}`).get();
    if (!snap.exists) {
      return { isAdmin: false, source: 'none', reason: 'User is not on the authorized admin list' };
    }
    const data = snap.data();
    if (!isPlainObject(data)) {
      return { isAdmin: false, source: 'none', reason: 'Malformed administrator record' };
    }
    return validateAdminDocumentFields(data, decoded.uid, 'firestore-admin', false);
  } catch (err) {
    return {
      isAdmin: false,
      source: 'none',
      reason: err instanceof Error ? err.message : 'Admin lookup failed',
    };
  }
}

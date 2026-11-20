import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VALID_ID_REGEX } from '../src/shared/validation.ts';

const __dirname =
  typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();

export const BOOTSTRAPPED_ADMIN_EMAIL = 'edegraffenreid10@gmail.com';
const FIRESTORE_REST_TIMEOUT_MS = 5000;
const REMIX_PLACEHOLDER_PROJECT_ID = 'remixed-project-id';

const FIREBASE_CONFIG_ERROR_CODES = new Set([
  'app/invalid-credential',
  'app/no-app',
  'app/invalid-app-name',
  'auth/invalid-credential',
  'auth/insufficient-permission',
]);

export class FirebaseConfigError extends Error {
  readonly code = 'SERVER_CONFIG_ERROR';

  constructor(message = 'Server authentication configuration error.') {
    super(message);
    this.name = 'FirebaseConfigError';
  }
}

export class AuthTokenError extends Error {
  readonly code = 'INVALID_AUTH_TOKEN';

  constructor(message = 'Unauthorized: invalid Firebase ID token') {
    super(message);
    this.name = 'AuthTokenError';
  }
}

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

export interface ParsedServiceAccount {
  projectId?: string;
  clientEmail: string;
  privateKey: string;
}

function normalizePrivateKey(rawKey: string): string {
  return rawKey.replace(/\\n/g, '\n').trim();
}

export function parseServiceAccountFromEnv(
  env: NodeJS.ProcessEnv = process.env
): ParsedServiceAccount | null {
  const saJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (saJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(saJson);
    } catch {
      throw new FirebaseConfigError('Invalid FIREBASE_SERVICE_ACCOUNT_JSON configuration.');
    }

    if (!isPlainObject(parsed)) {
      throw new FirebaseConfigError('Invalid FIREBASE_SERVICE_ACCOUNT_JSON configuration.');
    }

    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email.trim()
        : typeof parsed.clientEmail === 'string'
        ? parsed.clientEmail.trim()
        : '';
    const rawPrivateKey =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
        ? parsed.privateKey
        : '';
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id.trim()
        : typeof parsed.projectId === 'string'
        ? parsed.projectId.trim()
        : undefined;

    const privateKey = normalizePrivateKey(rawPrivateKey);
    if (!clientEmail || !privateKey) {
      throw new FirebaseConfigError(
        'FIREBASE_SERVICE_ACCOUNT_JSON is missing required service account fields.'
      );
    }

    return { projectId, clientEmail, privateKey };
  }

  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const rawPrivateKey = env.FIREBASE_PRIVATE_KEY?.trim() || '';
  if (clientEmail || rawPrivateKey) {
    if (!clientEmail || !rawPrivateKey) {
      throw new FirebaseConfigError(
        'Incomplete Firebase service account environment configuration.'
      );
    }
    return {
      projectId: env.FIREBASE_PROJECT_ID?.trim() || undefined,
      clientEmail,
      privateKey: normalizePrivateKey(rawPrivateKey),
    };
  }

  return null;
}

function loadAppletConfig(): Partial<FirebaseAppletConfig> {
  const candidates = [
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
    path.resolve(__dirname, '..', '..', 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];

  for (const configPath of candidates) {
    if (!fs.existsSync(configPath)) continue;
    let parsed: unknown;
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      parsed = JSON.parse(raw);
    } catch {
      throw new FirebaseConfigError('Invalid firebase-applet-config.json configuration.');
    }
    if (!isPlainObject(parsed)) {
      throw new FirebaseConfigError('Invalid firebase-applet-config.json configuration.');
    }
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : undefined,
      firestoreDatabaseId:
        typeof parsed.firestoreDatabaseId === 'string'
          ? parsed.firestoreDatabaseId.trim()
          : undefined,
    };
  }

  return {};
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
  const serviceAccount = parseServiceAccountFromEnv(process.env);

  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    serviceAccount?.projectId ||
    config.projectId ||
    '';
  const firestoreDatabaseId =
    process.env.FIRESTORE_DATABASE_ID?.trim() ||
    process.env.FIREBASE_DATABASE_ID?.trim() ||
    config.firestoreDatabaseId ||
    '(default)';

  if (!projectId || projectId === REMIX_PLACEHOLDER_PROJECT_ID) {
    throw new FirebaseConfigError('Firebase project ID is not configured.');
  }

  if (!cachedApp) {
    if (getApps().length > 0) {
      cachedApp = getApps()[0]!;
      cachedHasServiceAccount = Boolean(serviceAccount);
    } else if (serviceAccount) {
      try {
        cachedApp = initializeApp({
          credential: cert({
            projectId: serviceAccount.projectId || projectId,
            clientEmail: serviceAccount.clientEmail,
            privateKey: serviceAccount.privateKey,
          }),
          projectId: serviceAccount.projectId || projectId,
        });
        cachedHasServiceAccount = true;
      } catch {
        throw new FirebaseConfigError('Failed to initialize Firebase Admin credentials.');
      }
    } else {
      try {
        cachedApp = initializeApp({ projectId });
        cachedHasServiceAccount = false;
      } catch {
        throw new FirebaseConfigError('Failed to initialize Firebase Admin application.');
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
    throw new AuthTokenError('Missing Bearer authorization token');
  }
  const idToken = authorizationHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw new AuthTokenError('Empty Bearer authorization token');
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
  try {
    return await getAuth(app).verifyIdToken(idToken, hasServiceAccount);
  } catch (err) {
    if (err instanceof FirebaseConfigError || err instanceof AuthTokenError) {
      throw err;
    }
    const firebaseCode =
      err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : '';
    if (FIREBASE_CONFIG_ERROR_CODES.has(firebaseCode)) {
      throw new FirebaseConfigError('Server authentication configuration error.');
    }
    throw new AuthTokenError('Unauthorized: invalid Firebase ID token');
  }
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

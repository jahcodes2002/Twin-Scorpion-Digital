import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  terminate,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp, type App as AdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, type Firestore as AdminFirestore } from 'firebase-admin/firestore';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

const appletConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
  firestoreDatabaseId: string;
};

const PROJECT_ID = process.env.GCLOUD_PROJECT || appletConfig.projectId;
const DATABASE_ID = appletConfig.firestoreDatabaseId;
const PRIMARY_EMAIL = 'edegraffenreid10@gmail.com';
const PRIMARY_UID = 'uid_primary_admin';
const SECONDARY_UID = 'uid_secondary_admin';
const PAUSED_ADMIN_UID = 'uid_paused_admin';
const REMOVED_ADMIN_UID = 'uid_removed_admin';
const OUTSIDER_UID = 'uid_outsider_user';

interface EmulatorEndpoint {
  host: string;
  port: number;
}

interface ClientContextHandle {
  app: FirebaseApp;
  db: Firestore;
}

interface MockAuthUser {
  uid: string;
  email: string;
  email_verified: boolean;
}

let emulatorEndpoint: EmulatorEndpoint;
let adminApp: AdminApp;
let adminDb: AdminFirestore;
let defaultAdminDb: AdminFirestore;
let seedApp: FirebaseApp;
let seedDb: Firestore;
let contextCounter = 0;
const activeClientContexts: ClientContextHandle[] = [];

function normalizeEmulatorHost(rawHost: string): string {
  const unbracketed = rawHost.replace(/^\[|\]$/g, '');
  if (unbracketed === '0.0.0.0') return '127.0.0.1';
  if (unbracketed === '::') return '::1';
  return unbracketed;
}

function parseHostAndPort(hostAndPort: string, envName: string): EmulatorEndpoint {
  let parsed: URL;
  try {
    parsed = new URL(`http://${hostAndPort}`);
  } catch {
    throw new Error(`Invalid ${envName} value "${hostAndPort}" (expected host:port).`);
  }
  const port = Number(parsed.port);
  if (!parsed.hostname || !Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid port in ${envName}="${hostAndPort}".`);
  }
  return {
    host: normalizeEmulatorHost(parsed.hostname),
    port,
  };
}

async function resolveFirestoreEmulatorEndpoint(): Promise<EmulatorEndpoint> {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    const endpoint = parseHostAndPort(process.env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST');
    process.env.FIRESTORE_EMULATOR_HOST = `${endpoint.host}:${endpoint.port}`;
    return endpoint;
  }

  if (process.env.FIREBASE_EMULATOR_HUB) {
    const hub = parseHostAndPort(process.env.FIREBASE_EMULATOR_HUB, 'FIREBASE_EMULATOR_HUB');
    const res = await fetch(`http://${hub.host}:${hub.port}/emulators`);
    if (!res.ok) {
      throw new Error(`Failed to query Firebase Emulator Hub (${res.status}).`);
    }
    const data = (await res.json()) as { firestore?: { host?: string; port?: number } };
    if (data.firestore?.host && data.firestore?.port) {
      const endpoint = {
        host: normalizeEmulatorHost(data.firestore.host),
        port: data.firestore.port,
      };
      process.env.FIRESTORE_EMULATOR_HOST = `${endpoint.host}:${endpoint.port}`;
      return endpoint;
    }
  }

  throw new Error(
    'FIRESTORE_EMULATOR_HOST is not set. Run this suite inside `firebase emulators:exec` so tests never touch production Firestore.'
  );
}

async function loadFirestoreRules(endpoint: EmulatorEndpoint, rulesContent: string): Promise<void> {
  const url = `http://${endpoint.host}:${endpoint.port}/emulator/v1/projects/${encodeURIComponent(PROJECT_ID)}:securityRules`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rules: {
        files: [{ name: 'firestore.rules', content: rulesContent }],
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to load firestore.rules into emulator (${res.status}): ${await res.text()}`);
  }
}

function createNamedFirestoreClient(auth?: MockAuthUser): Firestore {
  contextCounter += 1;
  const app = initializeApp(
    { projectId: PROJECT_ID },
    `rules-client-${DATABASE_ID}-${contextCounter}`
  );
  const db = getFirestore(app, DATABASE_ID);
  if (auth) {
    connectFirestoreEmulator(db, emulatorEndpoint.host, emulatorEndpoint.port, {
      mockUserToken: {
        sub: auth.uid,
        user_id: auth.uid,
        email: auth.email,
        email_verified: auth.email_verified,
        firebase: {
          sign_in_provider: 'google.com',
          identities: { 'google.com': [auth.uid] },
        },
      },
    });
  } else {
    connectFirestoreEmulator(db, emulatorEndpoint.host, emulatorEndpoint.port);
  }
  activeClientContexts.push({ app, db });
  return db;
}

async function clearNamedFirestoreDatabase(): Promise<void> {
  const clearUrl = `http://${emulatorEndpoint.host}:${emulatorEndpoint.port}/emulator/v1/projects/${encodeURIComponent(
    PROJECT_ID
  )}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;
  const res = await fetch(clearUrl, { method: 'DELETE' });
  if (!res.ok) {
    const collections = await adminDb.listCollections();
    await Promise.all(collections.map((colRef) => adminDb.recursiveDelete(colRef)));
  }
}

function validClientPayload(ownerId: string, authorizedUids?: string[]) {
  return {
    ownerId,
    ...(authorizedUids ? { authorizedUids } : {}),
    businessName: 'Oak & Iron Barbershop',
    industry: 'Barbershops',
    contactPerson: 'Marcus Vance',
    email: 'marcus@oakandiron.com',
    phone: '(512) 555-0142',
    address: '812 S Congress Ave',
    domain: 'oakandiron.com',
    notes: 'Priority booking launch',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validProjectPayload(ownerId: string, clientId: string, authorizedUids?: string[]) {
  return {
    ownerId,
    ...(authorizedUids ? { authorizedUids } : {}),
    clientId,
    clientName: 'Oak & Iron Barbershop',
    title: 'Storefront Redesign',
    websiteType: 'Booking Storefront',
    deadline: '2026-12-15',
    status: 'development',
    budget: 3500,
    progress: 50,
    templateId: '',
    templateName: '',
    liveUrl: 'https://staging.oakandiron.com',
    notes: 'Initial build',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

describe('Twin Scorpion Digital Firestore Security Rules', () => {
  before(async () => {
    assert.ok(DATABASE_ID && DATABASE_ID !== '(default)', 'Named Firestore database ID must be configured');
    emulatorEndpoint = await resolveFirestoreEmulatorEndpoint();

    await loadFirestoreRules(emulatorEndpoint, fs.readFileSync('firestore.rules', 'utf8'));

    adminApp = initializeAdminApp({ projectId: PROJECT_ID }, 'rules-test-admin');
    adminDb = getAdminFirestore(adminApp, DATABASE_ID);
    defaultAdminDb = getAdminFirestore(adminApp, '(default)');

    seedApp = initializeApp({ projectId: PROJECT_ID }, 'rules-test-seed');
    seedDb = getFirestore(seedApp, DATABASE_ID);
    connectFirestoreEmulator(seedDb, emulatorEndpoint.host, emulatorEndpoint.port, {
      mockUserToken: 'owner',
    });
  });

  afterEach(async () => {
    const contexts = activeClientContexts.splice(0, activeClientContexts.length);
    await Promise.all(
      contexts.map(async ({ app, db }) => {
        await terminate(db);
        await deleteApp(app);
      })
    );
  });

  after(async () => {
    if (seedDb) await terminate(seedDb);
    if (seedApp) await deleteApp(seedApp);
    if (adminDb) await adminDb.terminate();
    if (defaultAdminDb) await defaultAdminDb.terminate();
    if (adminApp) await deleteAdminApp(adminApp);
  });

  beforeEach(async () => {
    await clearNamedFirestoreDatabase();

    await setDoc(doc(seedDb, 'admins', SECONDARY_UID), {
      uid: SECONDARY_UID,
      email: 'partner@twinscorpiondigital.com',
      displayName: 'Partner Admin',
      role: 'admin',
      active: true,
      addedBy: PRIMARY_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(seedDb, 'admins', PAUSED_ADMIN_UID), {
      uid: PAUSED_ADMIN_UID,
      email: 'paused@twinscorpiondigital.com',
      displayName: 'Paused Admin',
      role: 'admin',
      active: false,
      addedBy: PRIMARY_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(seedDb, 'clients', 'cli_existing'), {
      ...validClientPayload(PRIMARY_UID, [PRIMARY_UID, SECONDARY_UID]),
    });
    await setDoc(doc(seedDb, 'projects', 'prj_existing'), {
      ...validProjectPayload(PRIMARY_UID, 'cli_existing', [PRIMARY_UID, SECONDARY_UID]),
    });

    // Seed historical records owned by PAUSED_ADMIN_UID and REMOVED_ADMIN_UID across all agency collections
    for (const [suffix, histUid] of [
      ['paused', PAUSED_ADMIN_UID],
      ['removed', REMOVED_ADMIN_UID],
    ] as const) {
      const authList = [PRIMARY_UID, histUid];
      await setDoc(doc(seedDb, 'clients', `cli_${suffix}`), validClientPayload(histUid, authList));
      await setDoc(
        doc(seedDb, 'projects', `prj_${suffix}`),
        validProjectPayload(histUid, `cli_${suffix}`, authList)
      );
      await setDoc(doc(seedDb, 'templates', `tpl_${suffix}`), {
        ownerId: histUid,
        authorizedUids: authList,
        name: `Template ${suffix}`,
        category: 'barbershops',
        description: 'Historical template',
        thumbnailUrl: '/images/template_barbershop_1794626291806.jpg',
        demoHeadline: 'Craft',
        demoSubheadline: 'Subheadline',
        primaryColor: '#D4AF37',
        features: ['Booking'],
        isBuiltIn: false,
        usageCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(seedDb, 'invoices', `inv_${suffix}`), {
        ownerId: histUid,
        authorizedUids: authList,
        clientId: `cli_${suffix}`,
        clientName: 'Oak & Iron Barbershop',
        projectId: `prj_${suffix}`,
        invoiceNumber: `INV-${suffix}`,
        category: 'website_sale',
        description: 'Historical invoice',
        amount: 1500,
        status: 'paid',
        dueDate: '2026-12-01',
        paidDate: '2026-11-01',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(seedDb, 'subscriptions', `sub_${suffix}`), {
        ownerId: histUid,
        authorizedUids: authList,
        clientId: `cli_${suffix}`,
        clientName: 'Oak & Iron Barbershop',
        planName: 'Care Plan',
        monthlyAmount: 199,
        renewalDate: '2026-12-01',
        status: 'active',
        updateRequestsCount: 0,
        lastUpdateNote: 'Initial setup',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(seedDb, 'subscriptions', `sub_${suffix}`, 'updateRequests', `req_${suffix}`), {
        ownerId: histUid,
        authorizedUids: authList,
        subscriptionId: `sub_${suffix}`,
        title: 'Update hours',
        details: 'Holiday hours update',
        priority: 'normal',
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(seedDb, 'activityLogs', `log_${suffix}`), {
        ownerId: histUid,
        authorizedUids: authList,
        actorEmail: `${suffix}@twinscorpiondigital.com`,
        action: 'created_client',
        entityType: 'client',
        entityId: `cli_${suffix}`,
        summary: 'Historical audit entry',
        createdAt: serverTimestamp(),
      });
    }
  });

  it('targets the exact named application database rather than (default)', async () => {
    const adminClient = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: true,
    });

    const seedInternal = seedDb as unknown as { _databaseId?: { projectId?: string; database?: string } };
    const clientInternal = adminClient as unknown as { _databaseId?: { projectId?: string; database?: string } };
    assert.equal(seedInternal._databaseId?.projectId, PROJECT_ID);
    assert.equal(seedInternal._databaseId?.database, DATABASE_ID);
    assert.equal(clientInternal._databaseId?.projectId, PROJECT_ID);
    assert.equal(clientInternal._databaseId?.database, DATABASE_ID);

    // Seeded data must reside in the named database and NOT in (default)
    const namedSnap = await adminDb.doc('clients/cli_existing').get();
    const defaultSnap = await defaultAdminDb.doc('clients/cli_existing').get();
    assert.equal(namedSnap.exists, true);
    assert.equal(defaultSnap.exists, false);

    // Client query hits the exact named database
    const clientSnap = await assertSucceeds(getDoc(doc(adminClient, 'clients', 'cli_existing')));
    assert.equal(clientSnap.exists(), true);
  });

  it('denies all unauthenticated reads and writes', async () => {
    const anonDb = createNamedFirestoreClient();
    await assertFails(getDoc(doc(anonDb, 'clients', 'cli_existing')));
    await assertFails(getDocs(collection(anonDb, 'clients')));
    await assertFails(setDoc(doc(anonDb, 'clients', 'cli_new'), validClientPayload('anon')));
  });

  it('denies unverified users even when using the primary admin email', async () => {
    const spoofedDb = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: false,
    });
    await assertFails(getDoc(doc(spoofedDb, 'clients', 'cli_existing')));
    await assertFails(getDocs(collection(spoofedDb, 'clients')));
    await assertFails(setDoc(doc(spoofedDb, 'clients', 'cli_spoof'), validClientPayload(PRIMARY_UID)));
  });

  it('denies non-admin verified users from accessing agency records or escalating privileges', async () => {
    const outsiderDb = createNamedFirestoreClient({
      uid: OUTSIDER_UID,
      email: 'outsider@example.com',
      email_verified: true,
    });
    await assertFails(getDoc(doc(outsiderDb, 'clients', 'cli_existing')));
    await assertFails(getDocs(collection(outsiderDb, 'clients')));
    await assertFails(
      setDoc(doc(outsiderDb, 'clients', 'cli_hack'), validClientPayload(OUTSIDER_UID, [OUTSIDER_UID]))
    );
    await assertFails(
      setDoc(doc(outsiderDb, 'admins', OUTSIDER_UID), {
        uid: OUTSIDER_UID,
        email: 'outsider@example.com',
        displayName: 'Hacker',
        role: 'admin',
        active: true,
        addedBy: OUTSIDER_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('allows bootstrapped primary admin full client and project CRUD', async () => {
    const primaryDb = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: true,
    });

    await assertSucceeds(getDocs(collection(primaryDb, 'clients')));
    await assertSucceeds(
      setDoc(
        doc(primaryDb, 'clients', 'cli_new'),
        validClientPayload(PRIMARY_UID, [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(
      updateDoc(doc(primaryDb, 'clients', 'cli_new'), {
        status: 'archived',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(
        doc(primaryDb, 'projects', 'prj_new'),
        validProjectPayload(PRIMARY_UID, 'cli_new', [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(deleteDoc(doc(primaryDb, 'projects', 'prj_new')));
    await assertFails(deleteDoc(doc(primaryDb, 'clients', 'cli_new')));
  });

  it('enforces client and project ownership immutability and referential integrity', async () => {
    const primaryDb = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: true,
    });

    // Cannot create client claiming another ownerId
    await assertFails(
      setDoc(doc(primaryDb, 'clients', 'cli_forged_owner'), validClientPayload(OUTSIDER_UID))
    );

    // Cannot mutate ownerId on existing client or project
    await assertFails(
      updateDoc(doc(primaryDb, 'clients', 'cli_existing'), {
        ownerId: OUTSIDER_UID,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(primaryDb, 'projects', 'prj_existing'), {
        ownerId: OUTSIDER_UID,
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot create or reassign project to non-existent clientId
    await assertFails(
      setDoc(doc(primaryDb, 'projects', 'prj_orphan'), validProjectPayload(PRIMARY_UID, 'cli_missing'))
    );
    await assertFails(
      updateDoc(doc(primaryDb, 'projects', 'prj_existing'), {
        clientId: 'cli_missing',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('supports authorized secondary active admins via scoped list queries while blocking paused admins', async () => {
    const partnerDb = createNamedFirestoreClient({
      uid: SECONDARY_UID,
      email: 'partner@twinscorpiondigital.com',
      email_verified: true,
    });

    // Unfiltered list is blocked for non-bootstrapped email (Pillar 8 enforcement)
    await assertFails(getDocs(collection(partnerDb, 'clients')));

    // Scoped authorizedUids list query succeeds
    await assertSucceeds(
      getDocs(query(collection(partnerDb, 'clients'), where('authorizedUids', 'array-contains', SECONDARY_UID)))
    );
    await assertSucceeds(
      getDocs(query(collection(partnerDb, 'projects'), where('authorizedUids', 'array-contains', SECONDARY_UID)))
    );

    // Secondary active admin can read/create/update agency docs
    await assertSucceeds(getDoc(doc(partnerDb, 'clients', 'cli_existing')));
    await assertSucceeds(
      setDoc(
        doc(partnerDb, 'clients', 'cli_partner_created'),
        validClientPayload(SECONDARY_UID, [PRIMARY_UID, SECONDARY_UID])
      )
    );

    // Paused admin is immediately denied across all collections, including historical ownerId/authorizedUids records
    const pausedDb = createNamedFirestoreClient({
      uid: PAUSED_ADMIN_UID,
      email: 'paused@twinscorpiondigital.com',
      email_verified: true,
    });
    await assertFails(getDoc(doc(pausedDb, 'clients', 'cli_existing')));
    await assertFails(getDoc(doc(pausedDb, 'clients', 'cli_paused')));
    await assertFails(
      setDoc(doc(pausedDb, 'clients', 'cli_paused_write'), validClientPayload(PAUSED_ADMIN_UID))
    );
    await assertFails(getDocs(query(collection(pausedDb, 'admins'), where('uid', '==', PAUSED_ADMIN_UID))));

    const affectedTopCollections = [
      { col: 'clients', docId: 'cli_paused' },
      { col: 'templates', docId: 'tpl_paused' },
      { col: 'projects', docId: 'prj_paused' },
      { col: 'invoices', docId: 'inv_paused' },
      { col: 'subscriptions', docId: 'sub_paused' },
      { col: 'activityLogs', docId: 'log_paused' },
    ] as const;

    for (const item of affectedTopCollections) {
      await assertFails(getDoc(doc(pausedDb, item.col, item.docId)));
      await assertFails(getDocs(query(collection(pausedDb, item.col), where('ownerId', '==', PAUSED_ADMIN_UID))));
      await assertFails(
        getDocs(query(collection(pausedDb, item.col), where('authorizedUids', 'array-contains', PAUSED_ADMIN_UID)))
      );
    }
    await assertFails(
      getDocs(
        query(
          collection(pausedDb, 'subscriptions', 'sub_paused', 'updateRequests'),
          where('ownerId', '==', PAUSED_ADMIN_UID)
        )
      )
    );
    await assertFails(
      getDocs(
        query(
          collection(pausedDb, 'subscriptions', 'sub_paused', 'updateRequests'),
          where('authorizedUids', 'array-contains', PAUSED_ADMIN_UID)
        )
      )
    );

    // Removed secondary admin (no /admins/{uid} document) is denied even on historical ownerId/authorizedUids records
    const removedDb = createNamedFirestoreClient({
      uid: REMOVED_ADMIN_UID,
      email: 'removed@twinscorpiondigital.com',
      email_verified: true,
    });
    for (const [col, docId] of [
      ['clients', 'cli_removed'],
      ['templates', 'tpl_removed'],
      ['projects', 'prj_removed'],
      ['invoices', 'inv_removed'],
      ['subscriptions', 'sub_removed'],
      ['activityLogs', 'log_removed'],
    ] as const) {
      await assertFails(getDoc(doc(removedDb, col, docId)));
      await assertFails(getDocs(query(collection(removedDb, col), where('ownerId', '==', REMOVED_ADMIN_UID))));
      await assertFails(
        getDocs(query(collection(removedDb, col), where('authorizedUids', 'array-contains', REMOVED_ADMIN_UID)))
      );
    }
    await assertFails(
      getDocs(
        query(
          collection(removedDb, 'subscriptions', 'sub_removed', 'updateRequests'),
          where('ownerId', '==', REMOVED_ADMIN_UID)
        )
      )
    );
  });

  it('revokes historical ownerId list and read access immediately when an active secondary admin is deactivated or removed', async () => {
    const primaryDb = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: true,
    });
    const partnerDb = createNamedFirestoreClient({
      uid: SECONDARY_UID,
      email: 'partner@twinscorpiondigital.com',
      email_verified: true,
    });

    // While active, secondary admin creates records with ownerId == SECONDARY_UID and can query them
    await assertSucceeds(
      setDoc(
        doc(partnerDb, 'clients', 'cli_owned_by_partner'),
        validClientPayload(SECONDARY_UID, [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(
      setDoc(
        doc(partnerDb, 'projects', 'prj_owned_by_partner'),
        validProjectPayload(SECONDARY_UID, 'cli_owned_by_partner', [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(
      getDocs(query(collection(partnerDb, 'clients'), where('ownerId', '==', SECONDARY_UID)))
    );

    // Primary admin deactivates secondary admin (historical ownerId & authorizedUids remain untouched)
    await assertSucceeds(
      updateDoc(doc(primaryDb, 'admins', SECONDARY_UID), {
        active: false,
        updatedAt: serverTimestamp(),
      })
    );

    // Deactivated secondary admin immediately loses access via ownerId and authorizedUids
    await assertFails(getDoc(doc(partnerDb, 'clients', 'cli_owned_by_partner')));
    await assertFails(
      getDocs(query(collection(partnerDb, 'clients'), where('ownerId', '==', SECONDARY_UID)))
    );
    await assertFails(
      getDocs(query(collection(partnerDb, 'projects'), where('ownerId', '==', SECONDARY_UID)))
    );
    await assertFails(
      getDocs(query(collection(partnerDb, 'clients'), where('authorizedUids', 'array-contains', SECONDARY_UID)))
    );

    // Primary admin retains full access to those historical records
    await assertSucceeds(getDocs(collection(primaryDb, 'clients')));
    await assertSucceeds(getDoc(doc(primaryDb, 'clients', 'cli_owned_by_partner')));

    // Primary admin removes secondary admin document completely; access stays revoked
    await assertSucceeds(deleteDoc(doc(primaryDb, 'admins', SECONDARY_UID)));
    await assertFails(
      getDocs(query(collection(partnerDb, 'clients'), where('ownerId', '==', SECONDARY_UID)))
    );
  });

  it('blocks shadow ghost fields and payment card fields on invoices', async () => {
    const primaryDb = createNamedFirestoreClient({
      uid: PRIMARY_UID,
      email: PRIMARY_EMAIL,
      email_verified: true,
    });

    await assertFails(
      setDoc(doc(primaryDb, 'clients', 'cli_ghost'), {
        ...validClientPayload(PRIMARY_UID),
        isVerified: true,
      })
    );

    await assertFails(
      setDoc(doc(primaryDb, 'invoices', 'inv_card'), {
        ownerId: PRIMARY_UID,
        clientId: 'cli_existing',
        clientName: 'Oak & Iron Barbershop',
        projectId: 'prj_existing',
        invoiceNumber: 'INV-9001',
        category: 'website_sale',
        description: 'Build invoice',
        amount: 2500,
        status: 'pending',
        dueDate: '2026-12-01',
        paidDate: '',
        cardNumber: '4111111111111111',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });
});

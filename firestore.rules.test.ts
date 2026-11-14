import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import fs from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';

const appletConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
  firestoreDatabaseId: string;
};
const PROJECT_ID = process.env.GCLOUD_PROJECT || appletConfig.projectId;
const PRIMARY_EMAIL = 'edegraffenreid10@gmail.com';
const PRIMARY_UID = 'uid_primary_admin';
const SECONDARY_UID = 'uid_secondary_admin';
const PAUSED_ADMIN_UID = 'uid_paused_admin';
const REMOVED_ADMIN_UID = 'uid_removed_admin';
const OUTSIDER_UID = 'uid_outsider_user';

let testEnv: RulesTestEnvironment;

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
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
      },
    });
  });

  after(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'admins', SECONDARY_UID), {
        uid: SECONDARY_UID,
        email: 'partner@twinscorpiondigital.com',
        displayName: 'Partner Admin',
        role: 'admin',
        active: true,
        addedBy: PRIMARY_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'admins', PAUSED_ADMIN_UID), {
        uid: PAUSED_ADMIN_UID,
        email: 'paused@twinscorpiondigital.com',
        displayName: 'Paused Admin',
        role: 'admin',
        active: false,
        addedBy: PRIMARY_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'clients', 'cli_existing'), {
        ...validClientPayload(PRIMARY_UID, [PRIMARY_UID, SECONDARY_UID]),
      });
      await setDoc(doc(db, 'projects', 'prj_existing'), {
        ...validProjectPayload(PRIMARY_UID, 'cli_existing', [PRIMARY_UID, SECONDARY_UID]),
      });
      // Seed historical records owned by PAUSED_ADMIN_UID and REMOVED_ADMIN_UID across all agency collections
      for (const [suffix, histUid] of [
        ['paused', PAUSED_ADMIN_UID],
        ['removed', REMOVED_ADMIN_UID],
      ] as const) {
        const authList = [PRIMARY_UID, histUid];
        await setDoc(doc(db, 'clients', `cli_${suffix}`), validClientPayload(histUid, authList));
        await setDoc(
          doc(db, 'projects', `prj_${suffix}`),
          validProjectPayload(histUid, `cli_${suffix}`, authList)
        );
        await setDoc(doc(db, 'templates', `tpl_${suffix}`), {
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
        await setDoc(doc(db, 'invoices', `inv_${suffix}`), {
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
        await setDoc(doc(db, 'subscriptions', `sub_${suffix}`), {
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
        await setDoc(doc(db, 'subscriptions', `sub_${suffix}`, 'updateRequests', `req_${suffix}`), {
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
        await setDoc(doc(db, 'activityLogs', `log_${suffix}`), {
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
  });

  it('denies all unauthenticated reads and writes', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonDb, 'clients', 'cli_existing')));
    await assertFails(getDocs(collection(anonDb, 'clients')));
    await assertFails(setDoc(doc(anonDb, 'clients', 'cli_new'), validClientPayload('anon')));
  });

  it('denies unverified users even when using the primary admin email', async () => {
    const spoofedDb = testEnv
      .authenticatedContext(PRIMARY_UID, { email: PRIMARY_EMAIL, email_verified: false })
      .firestore();
    await assertFails(getDoc(doc(spoofedDb, 'clients', 'cli_existing')));
    await assertFails(getDocs(collection(spoofedDb, 'clients')));
    await assertFails(setDoc(doc(spoofedDb, 'clients', 'cli_spoof'), validClientPayload(PRIMARY_UID)));
  });

  it('denies non-admin verified users from accessing agency records or escalating privileges', async () => {
    const outsiderDb = testEnv
      .authenticatedContext(OUTSIDER_UID, { email: 'outsider@example.com', email_verified: true })
      .firestore();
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
    const adminDb = testEnv
      .authenticatedContext(PRIMARY_UID, { email: PRIMARY_EMAIL, email_verified: true })
      .firestore();

    await assertSucceeds(getDocs(collection(adminDb, 'clients')));
    await assertSucceeds(
      setDoc(
        doc(adminDb, 'clients', 'cli_new'),
        validClientPayload(PRIMARY_UID, [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, 'clients', 'cli_new'), {
        status: 'archived',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(
        doc(adminDb, 'projects', 'prj_new'),
        validProjectPayload(PRIMARY_UID, 'cli_new', [PRIMARY_UID, SECONDARY_UID])
      )
    );
    await assertSucceeds(deleteDoc(doc(adminDb, 'projects', 'prj_new')));
    await assertFails(deleteDoc(doc(adminDb, 'clients', 'cli_new')));
  });

  it('enforces client and project ownership immutability and referential integrity', async () => {
    const adminDb = testEnv
      .authenticatedContext(PRIMARY_UID, { email: PRIMARY_EMAIL, email_verified: true })
      .firestore();

    // Cannot create client claiming another ownerId
    await assertFails(
      setDoc(doc(adminDb, 'clients', 'cli_forged_owner'), validClientPayload(OUTSIDER_UID))
    );

    // Cannot mutate ownerId on existing client or project
    await assertFails(
      updateDoc(doc(adminDb, 'clients', 'cli_existing'), {
        ownerId: OUTSIDER_UID,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'projects', 'prj_existing'), {
        ownerId: OUTSIDER_UID,
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot create or reassign project to non-existent clientId
    await assertFails(
      setDoc(doc(adminDb, 'projects', 'prj_orphan'), validProjectPayload(PRIMARY_UID, 'cli_missing'))
    );
    await assertFails(
      updateDoc(doc(adminDb, 'projects', 'prj_existing'), {
        clientId: 'cli_missing',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('supports authorized secondary active admins via scoped list queries while blocking paused admins', async () => {
    const partnerDb = testEnv
      .authenticatedContext(SECONDARY_UID, {
        email: 'partner@twinscorpiondigital.com',
        email_verified: true,
      })
      .firestore();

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
    const pausedDb = testEnv
      .authenticatedContext(PAUSED_ADMIN_UID, {
        email: 'paused@twinscorpiondigital.com',
        email_verified: true,
      })
      .firestore();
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
    const removedDb = testEnv
      .authenticatedContext(REMOVED_ADMIN_UID, {
        email: 'removed@twinscorpiondigital.com',
        email_verified: true,
      })
      .firestore();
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
    const primaryDb = testEnv
      .authenticatedContext(PRIMARY_UID, { email: PRIMARY_EMAIL, email_verified: true })
      .firestore();
    const partnerDb = testEnv
      .authenticatedContext(SECONDARY_UID, {
        email: 'partner@twinscorpiondigital.com',
        email_verified: true,
      })
      .firestore();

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
    const adminDb = testEnv
      .authenticatedContext(PRIMARY_UID, { email: PRIMARY_EMAIL, email_verified: true })
      .firestore();

    await assertFails(
      setDoc(doc(adminDb, 'clients', 'cli_ghost'), {
        ...validClientPayload(PRIMARY_UID),
        isVerified: true,
      })
    );

    await assertFails(
      setDoc(doc(adminDb, 'invoices', 'inv_card'), {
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

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { BUILT_IN_TEMPLATES } from '../data/builtInTemplates.ts';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  buildAuthorizedBackendHeaders,
  requestAdminBackendSession,
  type AdminBackendSessionResult,
} from './backendAuth.ts';
import {
  agencySettingsInputSchema,
  clientInputSchema,
  invoiceInputSchema,
  projectInputSchema,
  subscriptionInputSchema,
  templateInputSchema,
  updateRequestInputSchema,
  VALID_ID_REGEX,
  type AgencySettingsInput,
  type ClientInput,
  type ClientRecord,
  type InvoiceInput,
  type ProjectInput,
  type SubscriptionInput,
  type TemplateInput,
  type UpdateRequestInput,
} from '../shared/validation.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'edegraffenreid10@gmail.com';

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function normalizeAuthorizedUids(ownerId: string, authorizedUids?: string[]): string[] {
  return Array.from(new Set([ownerId, ...(authorizedUids || [])]))
    .filter((uid) => typeof uid === 'string' && uid.length > 0 && uid.length <= 128)
    .slice(0, 25);
}

export async function getAuthorizedBackendHeaders(): Promise<Record<string, string>> {
  return buildAuthorizedBackendHeaders(auth);
}

export async function verifyAdminBackendSession(): Promise<AdminBackendSessionResult> {
  return requestAdminBackendSession({
    getHeaders: getAuthorizedBackendHeaders,
  });
}

async function validateWithBackend<T>(endpoint: string, payload: T): Promise<T> {
  const headers = await getAuthorizedBackendHeaders();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as { valid?: boolean; data?: T; message?: string };
  if (!res.ok || !body.valid || !body.data) {
    throw new Error(body.message || 'Server validation failed');
  }
  return body.data;
}

export async function logActivity(params: {
  ownerId: string;
  authorizedUids?: string[];
  actorEmail: string;
  action: string;
  entityType: 'client' | 'project' | 'template' | 'invoice' | 'subscription' | 'settings' | 'auth';
  entityId: string;
  summary: string;
}): Promise<void> {
  const id = generateId('log');
  const path = `activityLogs/${id}`;
  try {
    await setDoc(doc(db, 'activityLogs', id), {
      ownerId: params.ownerId,
      authorizedUids: normalizeAuthorizedUids(params.ownerId, params.authorizedUids),
      actorEmail: params.actorEmail,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: params.summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function commitBatchedAuthorizedUidUpdates(
  refs: ReturnType<typeof doc>[],
  authorizedUids: string[]
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + CHUNK_SIZE)) {
      batch.update(ref, {
        authorizedUids,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

export async function syncAuthorizedUidsToAgencyDocs(authorizedUids: string[]): Promise<void> {
  const cleanUids = Array.from(new Set(authorizedUids)).slice(0, 25);
  const refsToUpdate: ReturnType<typeof doc>[] = [];

  const settingsRef = doc(db, 'agencySettings', 'default');
  const settingsSnap = await getDoc(settingsRef);
  if (settingsSnap.exists()) {
    refsToUpdate.push(settingsRef);
  }

  const collections = ['clients', 'templates', 'projects', 'invoices', 'subscriptions'] as const;
  for (const colName of collections) {
    const snap = await getDocs(collection(db, colName));
    for (const d of snap.docs) {
      const existing = d.data().authorizedUids as string[] | undefined;
      const same =
        Array.isArray(existing) &&
        existing.length === cleanUids.length &&
        cleanUids.every((u, idx) => existing[idx] === u);
      if (!same) {
        refsToUpdate.push(d.ref);
      }
      if (colName === 'subscriptions') {
        const reqSnap = await getDocs(collection(db, 'subscriptions', d.id, 'updateRequests'));
        for (const reqDoc of reqSnap.docs) {
          const reqExisting = reqDoc.data().authorizedUids as string[] | undefined;
          const reqSame =
            Array.isArray(reqExisting) &&
            reqExisting.length === cleanUids.length &&
            cleanUids.every((u, idx) => reqExisting[idx] === u);
          if (!reqSame) {
            refsToUpdate.push(reqDoc.ref);
          }
        }
      }
    }
  }

  if (refsToUpdate.length > 0) {
    await commitBatchedAuthorizedUidUpdates(refsToUpdate, cleanUids);
  }
}

export async function ensureAdminAndBootstrap(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}): Promise<{ isAuthorizedAdmin: boolean }> {
  const { uid, email, displayName, photoURL } = params;
  const isBootstrapped = isBootstrappedAdminEmail(email);

  let hasAdminDoc = false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    if (adminSnap.exists()) {
      const data = adminSnap.data();
      hasAdminDoc = data.role === 'admin' && data.active === true;
    }
  } catch {
    hasAdminDoc = false;
  }

  const isAuthorizedAdmin = isBootstrapped || hasAdminDoc;

  // Ensure /users/{uid} exists
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        email,
        displayName: displayName || email.split('@')[0],
        role: isAuthorizedAdmin ? 'admin' : 'member',
        photoURL: photoURL || '',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: displayName || userSnap.data().displayName || 'Agency Admin',
        photoURL: photoURL || '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  if (!isAuthorizedAdmin) {
    return { isAuthorizedAdmin: false };
  }

  // Ensure bootstrapped admin has an entry in /admins/{uid}
  if (isBootstrapped && !hasAdminDoc) {
    try {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        email,
        displayName: displayName || 'Primary Administrator',
        role: 'admin',
        active: true,
        addedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `admins/${uid}`);
    }
  }

  // Collect active admin UIDs when bootstrapped admin signs in
  let activeAdminUids = [uid];
  if (isBootstrapped) {
    try {
      const adminDocs = await getDocs(collection(db, 'admins'));
      const activeFromDb = adminDocs.docs
        .map((d) => d.data() as { uid?: string; active?: boolean; role?: string })
        .filter((a) => a.active === true && a.role === 'admin' && a.uid)
        .map((a) => a.uid!);
      activeAdminUids = normalizeAuthorizedUids(uid, activeFromDb);
    } catch {
      activeAdminUids = [uid];
    }
  }

  // Seed default agencySettings/default if missing
  try {
    const settingsRef = doc(db, 'agencySettings', 'default');
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        ownerId: uid,
        authorizedUids: activeAdminUids,
        agencyName: 'Twin Scorpion Digital',
        tagline: 'Web systems for modern small businesses.',
        supportEmail: email,
        phone: '(512) 555-0194',
        website: 'https://twinscorpiondigital.com',
        address: '408 Congress Ave, Suite 320, Austin, TX',
        accentColor: '#D4AF37',
        defaultCurrency: 'USD',
        invoicePrefix: 'INV-',
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingSettings = settingsSnap.data();
      if (
        existingSettings.agencyName === 'Meridian Digital' &&
        existingSettings.accentColor === '#10B981'
      ) {
        await updateDoc(settingsRef, {
          agencyName: 'Twin Scorpion Digital',
          website: 'https://twinscorpiondigital.com',
          accentColor: '#D4AF37',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agencySettings/default');
  }

  // Seed built-in templates if empty or migrate legacy /src/assets/images paths
  try {
    const templateQuery = isBootstrapped
      ? query(collection(db, 'templates'))
      : query(collection(db, 'templates'), where('authorizedUids', 'array-contains', uid));
    const existingTemplates = await getDocs(templateQuery);
    if (existingTemplates.empty && isBootstrapped) {
      const batch = writeBatch(db);
      for (const tpl of BUILT_IN_TEMPLATES) {
        const ref = doc(db, 'templates', tpl.id);
        batch.set(ref, {
          ownerId: uid,
          authorizedUids: activeAdminUids,
          name: tpl.name,
          category: tpl.category,
          description: tpl.description,
          thumbnailUrl: tpl.thumbnailUrl,
          demoHeadline: tpl.demoHeadline,
          demoSubheadline: tpl.demoSubheadline,
          primaryColor: tpl.primaryColor,
          features: tpl.features,
          isBuiltIn: true,
          usageCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } else if (!existingTemplates.empty && isBootstrapped) {
      const legacyTemplates = existingTemplates.docs.filter((d) =>
        String(d.data().thumbnailUrl || '').startsWith('/src/assets/images/')
      );
      if (legacyTemplates.length > 0) {
        const batch = writeBatch(db);
        for (const d of legacyTemplates) {
          const url = String(d.data().thumbnailUrl).replace('/src/assets/images/', '/images/');
          batch.update(d.ref, { thumbnailUrl: url, updatedAt: serverTimestamp() });
        }
        await batch.commit();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'templates');
  }

  // Sync authorizedUids across agency records when primary admin signs in
  if (isBootstrapped) {
    try {
      await syncAuthorizedUidsToAgencyDocs(activeAdminUids);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'authorizedUids_sync');
    }
  }

  return { isAuthorizedAdmin: true };
}

export async function createClient(
  ownerId: string,
  actorEmail: string,
  raw: ClientInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = clientInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/client', local);
  const id = generateId('cli');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'clients', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'created_client',
    entityType: 'client',
    entityId: id,
    summary: `Added client ${validated.businessName} (${validated.industry})`,
  });
  return id;
}

export async function updateClient(
  ownerId: string,
  actorEmail: string,
  clientId: string,
  raw: ClientInput,
  authorizedUids?: string[]
): Promise<void> {
  const local = clientInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/client', local);
  try {
    await updateDoc(doc(db, 'clients', clientId), {
      ...validated,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${clientId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'updated_client',
    entityType: 'client',
    entityId: clientId,
    summary: `Updated client profile for ${validated.businessName}`,
  });
}

export async function archiveClient(
  ownerId: string,
  actorEmail: string,
  client: ClientRecord,
  authorizedUids?: string[]
): Promise<void> {
  try {
    await updateDoc(doc(db, 'clients', client.id), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${client.id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'archived_client',
    entityType: 'client',
    entityId: client.id,
    summary: `Archived client ${client.businessName} (historical records preserved)`,
  });
}

export async function hasLinkedClientRecords(
  clientId: string,
  ownerId: string,
  actorEmail: string
): Promise<{ projects: number; invoices: number; subscriptions: number }> {
  const isPrimary = isBootstrappedAdminEmail(actorEmail);
  const buildCheckQuery = (colName: 'projects' | 'invoices' | 'subscriptions') =>
    isPrimary
      ? query(collection(db, colName), where('clientId', '==', clientId), limit(1))
      : query(
          collection(db, colName),
          where('clientId', '==', clientId),
          where('authorizedUids', 'array-contains', ownerId),
          limit(1)
        );

  const [projSnap, invSnap, subSnap] = await Promise.all([
    getDocs(buildCheckQuery('projects')),
    getDocs(buildCheckQuery('invoices')),
    getDocs(buildCheckQuery('subscriptions')),
  ]);

  return {
    projects: projSnap.size,
    invoices: invSnap.size,
    subscriptions: subSnap.size,
  };
}

export async function createProject(
  ownerId: string,
  actorEmail: string,
  raw: ProjectInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = projectInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/project', local);
  const id = generateId('prj');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'projects', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (validated.templateId) {
      await updateDoc(doc(db, 'templates', validated.templateId), {
        usageCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `projects/${id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'created_project',
    entityType: 'project',
    entityId: id,
    summary: `Created project "${validated.title}" for ${validated.clientName}`,
  });
  return id;
}

export async function updateProject(
  ownerId: string,
  actorEmail: string,
  projectId: string,
  raw: ProjectInput,
  authorizedUids?: string[]
): Promise<void> {
  const local = projectInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/project', local);
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      ...validated,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'updated_project',
    entityType: 'project',
    entityId: projectId,
    summary: `Updated "${validated.title}" (${validated.status} · ${validated.progress}%)`,
  });
}

export async function assignTemplateToProject(params: {
  ownerId: string;
  authorizedUids?: string[];
  actorEmail: string;
  projectId: string;
  projectTitle: string;
  templateId: string;
  templateName: string;
}): Promise<void> {
  const { ownerId, authorizedUids, actorEmail, projectId, projectTitle, templateId, templateName } = params;
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      templateId,
      templateName,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'templates', templateId), {
      usageCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'assigned_template',
    entityType: 'template',
    entityId: templateId,
    summary: `Assigned "${templateName}" template to ${projectTitle}`,
  });
}

export async function deleteProject(
  ownerId: string,
  actorEmail: string,
  projectId: string,
  title: string,
  authorizedUids?: string[]
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'deleted_project',
    entityType: 'project',
    entityId: projectId,
    summary: `Deleted project "${title}"`,
  });
}

export async function createCustomTemplate(
  ownerId: string,
  actorEmail: string,
  raw: TemplateInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = templateInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/template', local);
  const id = generateId('tpl');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'templates', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      isBuiltIn: false,
      usageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `templates/${id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'created_template',
    entityType: 'template',
    entityId: id,
    summary: `Added custom template "${validated.name}"`,
  });
  return id;
}

export async function createInvoice(
  ownerId: string,
  actorEmail: string,
  raw: InvoiceInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = invoiceInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/invoice', local);
  const id = generateId('inv');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'invoices', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `invoices/${id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'created_invoice',
    entityType: 'invoice',
    entityId: id,
    summary: `Issued ${validated.invoiceNumber} ($${validated.amount.toLocaleString()}) to ${validated.clientName}`,
  });
  return id;
}

export async function updateInvoice(
  ownerId: string,
  actorEmail: string,
  invoiceId: string,
  raw: InvoiceInput,
  authorizedUids?: string[]
): Promise<void> {
  const local = invoiceInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/invoice', local);
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      ...validated,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `invoices/${invoiceId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'updated_invoice',
    entityType: 'invoice',
    entityId: invoiceId,
    summary: `Updated ${validated.invoiceNumber} status to ${validated.status}`,
  });
}

export async function deleteInvoice(
  ownerId: string,
  actorEmail: string,
  invoiceId: string,
  invoiceNumber: string,
  authorizedUids?: string[]
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'invoices', invoiceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `invoices/${invoiceId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'deleted_invoice',
    entityType: 'invoice',
    entityId: invoiceId,
    summary: `Deleted invoice ${invoiceNumber}`,
  });
}

export async function createSubscription(
  ownerId: string,
  actorEmail: string,
  raw: SubscriptionInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = subscriptionInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/subscription', local);
  const id = generateId('sub');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'subscriptions', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `subscriptions/${id}`);
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'created_subscription',
    entityType: 'subscription',
    entityId: id,
    summary: `Started "${validated.planName}" ($${validated.monthlyAmount}/mo) for ${validated.clientName}`,
  });
  return id;
}

export async function updateSubscription(
  ownerId: string,
  actorEmail: string,
  subscriptionId: string,
  raw: SubscriptionInput,
  authorizedUids?: string[]
): Promise<void> {
  const local = subscriptionInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/subscription', local);
  try {
    await updateDoc(doc(db, 'subscriptions', subscriptionId), {
      ...validated,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `subscriptions/${subscriptionId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'updated_subscription',
    entityType: 'subscription',
    entityId: subscriptionId,
    summary: `Updated "${validated.planName}" for ${validated.clientName} (${validated.status})`,
  });
}

export async function deleteSubscription(
  ownerId: string,
  actorEmail: string,
  subscriptionId: string,
  clientName: string,
  authorizedUids?: string[]
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'subscriptions', subscriptionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `subscriptions/${subscriptionId}`);
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'deleted_subscription',
    entityType: 'subscription',
    entityId: subscriptionId,
    summary: `Removed maintenance plan for ${clientName}`,
  });
}

export async function createUpdateRequest(
  ownerId: string,
  actorEmail: string,
  raw: UpdateRequestInput,
  authorizedUids?: string[]
): Promise<string> {
  const local = updateRequestInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/update-request', local);
  const id = generateId('req');
  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  try {
    await setDoc(doc(db, 'subscriptions', validated.subscriptionId, 'updateRequests', id), {
      ...validated,
      ownerId,
      authorizedUids: allowedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'subscriptions', validated.subscriptionId), {
      updateRequestsCount: increment(1),
      lastUpdateNote: validated.title.slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `subscriptions/${validated.subscriptionId}/updateRequests/${id}`
    );
  }
  await logActivity({
    ownerId,
    authorizedUids: allowedUids,
    actorEmail,
    action: 'logged_update_request',
    entityType: 'subscription',
    entityId: validated.subscriptionId,
    summary: `Logged maintenance request: "${validated.title}"`,
  });
  return id;
}

export async function updateUpdateRequestStatus(params: {
  ownerId: string;
  authorizedUids?: string[];
  actorEmail: string;
  subscriptionId: string;
  requestId: string;
  title: string;
  details: string;
  priority: 'low' | 'normal' | 'urgent';
  status: 'open' | 'in_progress' | 'completed';
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'subscriptions', params.subscriptionId, 'updateRequests', params.requestId), {
      title: params.title,
      details: params.details,
      priority: params.priority,
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `subscriptions/${params.subscriptionId}/updateRequests/${params.requestId}`
    );
  }
  await logActivity({
    ownerId: params.ownerId,
    authorizedUids: params.authorizedUids,
    actorEmail: params.actorEmail,
    action: 'updated_maintenance_request',
    entityType: 'subscription',
    entityId: params.subscriptionId,
    summary: `Marked request "${params.title}" as ${params.status}`,
  });
}

export async function saveAgencySettings(
  ownerId: string,
  actorEmail: string,
  raw: AgencySettingsInput,
  authorizedUids?: string[]
): Promise<void> {
  const local = agencySettingsInputSchema.parse(raw);
  const validated = await validateWithBackend('/api/validate/settings', local);
  try {
    const ref = doc(db, 'agencySettings', 'default');
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        ...validated,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...validated,
        ownerId,
        authorizedUids: normalizeAuthorizedUids(ownerId, authorizedUids),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agencySettings/default');
  }
  await logActivity({
    ownerId,
    authorizedUids,
    actorEmail,
    action: 'updated_settings',
    entityType: 'settings',
    entityId: 'default',
    summary: `Updated agency profile (${validated.agencyName})`,
  });
}

export async function addAuthorizedAdmin(params: {
  actorUid: string;
  actorEmail: string;
  targetUid: string;
  targetEmail: string;
  targetName: string;
  currentAuthorizedUids?: string[];
}): Promise<void> {
  const { actorUid, actorEmail, targetUid, targetEmail, targetName, currentAuthorizedUids } = params;
  const cleanUid = targetUid.trim();
  const cleanEmail = targetEmail.trim();
  const cleanName = targetName.trim();

  if (!cleanUid || cleanUid.length > 128 || !VALID_ID_REGEX.test(cleanUid)) {
    throw new Error('Firebase Auth UID must be 1–128 characters using letters, numbers, underscores, or hyphens.');
  }
  if (cleanEmail.length < 3 || cleanEmail.length > 200 || !cleanEmail.includes('@')) {
    throw new Error('Provide a valid verified administrator email address.');
  }
  if (cleanName.length < 1 || cleanName.length > 120) {
    throw new Error('Display name must be between 1 and 120 characters.');
  }

  const nextUids = normalizeAuthorizedUids(actorUid, [...(currentAuthorizedUids || []), cleanUid]);

  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      email: cleanEmail,
      displayName: cleanName,
      role: 'admin',
      active: true,
      addedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (isBootstrappedAdminEmail(actorEmail)) {
      await syncAuthorizedUidsToAgencyDocs(nextUids);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${cleanUid}`);
  }
  await logActivity({
    ownerId: actorUid,
    authorizedUids: nextUids,
    actorEmail,
    action: 'added_admin',
    entityType: 'auth',
    entityId: cleanUid,
    summary: `Granted agency admin access to ${cleanEmail}`,
  });
}

export async function toggleAdminActive(params: {
  actorUid: string;
  actorEmail: string;
  adminId: string;
  displayName: string;
  email: string;
  active: boolean;
  currentAuthorizedUids?: string[];
}): Promise<void> {
  const baseUids = (params.currentAuthorizedUids || [params.actorUid]).filter(
    (u) => u !== params.adminId
  );
  const nextUids = params.active
    ? normalizeAuthorizedUids(params.actorUid, [...baseUids, params.adminId])
    : normalizeAuthorizedUids(params.actorUid, baseUids);

  try {
    await updateDoc(doc(db, 'admins', params.adminId), {
      displayName: params.displayName,
      email: params.email,
      active: params.active,
      updatedAt: serverTimestamp(),
    });
    if (isBootstrappedAdminEmail(params.actorEmail)) {
      await syncAuthorizedUidsToAgencyDocs(nextUids);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `admins/${params.adminId}`);
  }
  await logActivity({
    ownerId: params.actorUid,
    authorizedUids: nextUids,
    actorEmail: params.actorEmail,
    action: params.active ? 'activated_admin' : 'suspended_admin',
    entityType: 'auth',
    entityId: params.adminId,
    summary: `${params.active ? 'Activated' : 'Suspended'} admin access for ${params.email}`,
  });
}

export async function seedSampleWorkspace(
  ownerId: string,
  actorEmail: string,
  authorizedUids?: string[]
): Promise<void> {
  const isPrimary = isBootstrappedAdminEmail(actorEmail);
  const checkQ = isPrimary
    ? query(collection(db, 'clients'), limit(1))
    : query(collection(db, 'clients'), where('authorizedUids', 'array-contains', ownerId), limit(1));
  const existingClients = await getDocs(checkQ);
  if (!existingClients.empty) {
    return;
  }

  const allowedUids = normalizeAuthorizedUids(ownerId, authorizedUids);
  const c1 = 'cli_cut_and_hone';
  const c2 = 'cli_bistro_verve';
  const c3 = 'cli_brightpath_clean';
  const c4 = 'cli_apex_motors';

  const batch = writeBatch(db);
  batch.set(doc(db, 'clients', c1), {
    ownerId,
    authorizedUids: allowedUids,
    businessName: 'The Cut & Hone Barbershop',
    industry: 'Barbershops',
    contactPerson: 'Marcus Vance',
    email: 'marcus@cutandhone.com',
    phone: '(512) 555-0142',
    address: '812 South Congress Ave, Austin, TX',
    domain: 'cutandhone.com',
    notes: 'Migrating from Wix to custom booking storefront with 6 barber profiles.',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'clients', c2), {
    ownerId,
    authorizedUids: allowedUids,
    businessName: 'Bistro Verve',
    industry: 'Restaurants',
    contactPerson: 'Elena Rostova',
    email: 'elena@bistroverve.com',
    phone: '(512) 555-0188',
    address: '1405 East 6th St, Austin, TX',
    domain: 'bistroverve.com',
    notes: 'Seasonal dinner menu updates every first Tuesday of the month.',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'clients', c3), {
    ownerId,
    authorizedUids: allowedUids,
    businessName: 'BrightPath Home Care',
    industry: 'Cleaning Companies',
    contactPerson: 'Devon Carter',
    email: 'devon@brightpathclean.co',
    phone: '(512) 555-0119',
    address: '2901 Burnet Rd, Austin, TX',
    domain: 'brightpathclean.co',
    notes: 'Needs instant quote calculator for residential 2-5 bedroom packages.',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'clients', c4), {
    ownerId,
    authorizedUids: allowedUids,
    businessName: 'Apex European Auto',
    industry: 'Auto Repair',
    contactPerson: 'Tomasz Kowalski',
    email: 'service@apexeuropean.com',
    phone: '(512) 555-0167',
    address: '5410 North Lamar Blvd, Austin, TX',
    domain: 'apexeuropean.com',
    notes: 'Prospective redesign for diagnostic bay booking.',
    status: 'lead',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();

    const depBatch = writeBatch(db);
    depBatch.set(doc(db, 'projects', 'prj_cut_hone_v2'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c1,
      clientName: 'The Cut & Hone Barbershop',
      title: 'Cut & Hone Booking Platform',
      websiteType: 'Local Service + Booking',
      deadline: '2026-12-05',
      status: 'development',
      budget: 3400,
      progress: 72,
      templateId: 'tpl_barbershop_heritage',
      templateName: 'Heritage & Blade',
      liveUrl: 'https://staging.cutandhone.com',
      notes: 'Chair calendar integration and SMS reminders QA.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    depBatch.set(doc(db, 'projects', 'prj_bistro_launch'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c2,
      clientName: 'Bistro Verve',
      title: 'Bistro Verve Flagship Website',
      websiteType: 'Hospitality & Reservations',
      deadline: '2026-10-20',
      status: 'completed',
      budget: 4800,
      progress: 100,
      templateId: 'tpl_restaurant_bistro',
      templateName: 'Table & Ember',
      liveUrl: 'https://bistroverve.com',
      notes: 'Launched on custom domain with live menu CMS.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    depBatch.set(doc(db, 'projects', 'prj_brightpath_web'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c3,
      clientName: 'BrightPath Home Care',
      title: 'Residential Quote Funnel',
      websiteType: 'Lead Generation Funnel',
      deadline: '2026-11-28',
      status: 'review',
      budget: 2900,
      progress: 90,
      templateId: 'tpl_cleaning_pristine',
      templateName: 'Lumen Clean Co.',
      liveUrl: 'https://preview.brightpathclean.co',
      notes: 'Client reviewing mobile quote calculator copy.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    depBatch.set(doc(db, 'invoices', 'inv_1041'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c2,
      clientName: 'Bistro Verve',
      projectId: 'prj_bistro_launch',
      invoiceNumber: 'INV-1041',
      category: 'website_sale',
      description: 'Flagship website build final milestone',
      amount: 4800,
      status: 'paid',
      dueDate: '2026-10-20',
      paidDate: '2026-10-19',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    depBatch.set(doc(db, 'invoices', 'inv_1042'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c1,
      clientName: 'The Cut & Hone Barbershop',
      projectId: 'prj_cut_hone_v2',
      invoiceNumber: 'INV-1042',
      category: 'website_sale',
      description: '50% build deposit — Cut & Hone Booking Platform',
      amount: 1700,
      status: 'paid',
      dueDate: '2026-11-01',
      paidDate: '2026-11-01',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    depBatch.set(doc(db, 'invoices', 'inv_1043'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c3,
      clientName: 'BrightPath Home Care',
      projectId: 'prj_brightpath_web',
      invoiceNumber: 'INV-1043',
      category: 'website_sale',
      description: 'Final launch invoice — Residential Quote Funnel',
      amount: 1450,
      status: 'pending',
      dueDate: '2026-11-25',
      paidDate: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    depBatch.set(doc(db, 'subscriptions', 'sub_bistro_care'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c2,
      clientName: 'Bistro Verve',
      planName: 'Priority Care & Menu Updates',
      monthlyAmount: 249,
      renewalDate: '2026-12-01',
      status: 'active',
      updateRequestsCount: 1,
      lastUpdateNote: 'Update winter wine pairing list',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    depBatch.set(doc(db, 'subscriptions', 'sub_cut_care'), {
      ownerId,
      authorizedUids: allowedUids,
      clientId: c1,
      clientName: 'The Cut & Hone Barbershop',
      planName: 'Essential Hosting & Security',
      monthlyAmount: 149,
      renewalDate: '2026-12-05',
      status: 'active',
      updateRequestsCount: 0,
      lastUpdateNote: 'SSL & automated daily backups active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await depBatch.commit();

    await setDoc(doc(db, 'subscriptions', 'sub_bistro_care', 'updateRequests', 'req_wine_menu'), {
      ownerId,
      authorizedUids: allowedUids,
      subscriptionId: 'sub_bistro_care',
      title: 'Update winter wine pairing list',
      details: 'Swap autumn tasting flights for the 4 new Piedmont reds on the Dinner Menu page.',
      priority: 'normal',
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await logActivity({
      ownerId,
      authorizedUids: allowedUids,
      actorEmail,
      action: 'seeded_workspace',
      entityType: 'settings',
      entityId: 'workspace',
      summary: 'Initialized sample agency clients, projects, invoices, and maintenance plans',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sample_workspace');
  }
}

import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { Menu, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AuthGate } from './components/AuthGate.tsx';
import { ClientsView } from './components/ClientsView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { MaintenanceView } from './components/MaintenanceView.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { RevenueView } from './components/RevenueView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { Sidebar, type NavSection } from './components/Sidebar.tsx';
import { TemplatesView } from './components/TemplatesView.tsx';
import { auth, db, handleFirestoreError, OperationType } from './lib/firebase.ts';
import {
  addAuthorizedAdmin,
  archiveClient,
  assignTemplateToProject,
  createClient,
  createCustomTemplate,
  createInvoice,
  createProject,
  createSubscription,
  createUpdateRequest,
  deleteInvoice,
  deleteProject,
  deleteSubscription,
  ensureAdminAndBootstrap,
  isBootstrappedAdminEmail,
  saveAgencySettings,
  seedSampleWorkspace,
  toggleAdminActive,
  updateClient,
  updateInvoice,
  updateProject,
  updateSubscription,
  updateUpdateRequestStatus,
  verifyAdminBackendSession,
} from './services/firestoreService.ts';
import type {
  ActivityLogRecord,
  AdminRecord,
  AgencySettingsRecord,
  ClientRecord,
  InvoiceRecord,
  ProjectRecord,
  SubscriptionRecord,
  TemplateRecord,
} from './shared/validation.ts';

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Overview',
  clients: 'Clients',
  projects: 'Projects',
  templates: 'Template Library',
  revenue: 'Revenue & Invoices',
  maintenance: 'Maintenance Plans',
  settings: 'Settings',
};

function getTimestampMillis(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts) {
    const fn = (ts as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') return fn.call(ts);
  }
  return 0;
}

function sortByCreatedAt<T extends { createdAt?: unknown }>(items: T[], dir: 'asc' | 'desc'): T[] {
  return [...items].sort((a, b) => {
    const diff = getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt);
    return dir === 'asc' ? diff : -diff;
  });
}

export default function App() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  const [authCheckError, setAuthCheckError] = useState<string | null>(null);

  const [section, setSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Real-time Firestore collections
  const [settings, setSettings] = useState<AgencySettingsRecord | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);

  // Cross-view quick-creation triggers
  const [openClientCreate, setOpenClientCreate] = useState(false);
  const [openProjectCreate, setOpenProjectCreate] = useState(false);
  const [preselectedClient, setPreselectedClient] = useState<ClientRecord | null>(null);
  const [preselectedTemplate, setPreselectedTemplate] = useState<TemplateRecord | null>(null);

  const agencyName = settings?.agencyName || 'Twin Scorpion Digital';
  const accentColor = settings?.accentColor || '#D4AF37';
  const currency = settings?.defaultCurrency || 'USD';
  const invoicePrefix = settings?.invoicePrefix || 'INV-';
  const isPrimaryAdmin = isBootstrappedAdminEmail(authUser?.email);

  const authorizedUids = useMemo(() => {
    const uidSet = new Set<string>();
    if (authUser?.uid) uidSet.add(authUser.uid);
    for (const uid of settings?.authorizedUids || []) {
      if (uid) uidSet.add(uid);
    }
    for (const admin of admins) {
      if (admin.active && admin.uid) uidSet.add(admin.uid);
    }
    return Array.from(uidSet).slice(0, 25);
  }, [authUser?.uid, settings?.authorizedUids, admins]);

  useEffect(() => {
    document.title = `${agencyName} — Agency Operations`;
  }, [agencyName]);

  useEffect(() => {
    let isActive = true;
    let checkSeq = 0;

    function clearWorkspaceData() {
      setSettings(null);
      setClients([]);
      setProjects([]);
      setTemplates([]);
      setInvoices([]);
      setSubscriptions([]);
      setActivityLogs([]);
      setAdmins([]);
    }

    const unsub = onAuthStateChanged(auth, async (user) => {
      const currentSeq = ++checkSeq;
      if (!isActive) return;

      setAuthUser(user);
      setIsAuthorizedAdmin(false);
      setAuthCheckError(null);

      if (!user) {
        clearWorkspaceData();
        setAuthReady(true);
        return;
      }

      if (!user.emailVerified) {
        clearWorkspaceData();
        setAuthReady(true);
        return;
      }

      setAuthReady(false);

      try {
        const res = await ensureAdminAndBootstrap({
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || 'Agency Admin',
          photoURL: user.photoURL || '',
        });

        if (!isActive || currentSeq !== checkSeq) return;

        if (!res.isAuthorizedAdmin) {
          clearWorkspaceData();
          setIsAuthorizedAdmin(false);
          return;
        }

        const backendSession = await verifyAdminBackendSession();
        if (!isActive || currentSeq !== checkSeq) return;

        if (backendSession.authorized !== true) {
          clearWorkspaceData();
          setIsAuthorizedAdmin(false);
          if (backendSession.errorType !== 'unauthorized') {
            setAuthCheckError(
              backendSession.reason || 'Backend administrator session verification failed.'
            );
          }
          return;
        }

        setIsAuthorizedAdmin(true);
      } catch (err) {
        if (!isActive || currentSeq !== checkSeq) return;
        clearWorkspaceData();
        setAuthCheckError(err instanceof Error ? err.message : 'Authorization failed.');
        setIsAuthorizedAdmin(false);
      } finally {
        if (isActive && currentSeq === checkSeq) {
          setAuthReady(true);
        }
      }
    });

    return () => {
      isActive = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !authUser || !isAuthorizedAdmin) return;

    const uid = authUser.uid;
    const primary = isBootstrappedAdminEmail(authUser.email);

    const unsubSettings = onSnapshot(
      doc(db, 'agencySettings', 'default'),
      (snap) => {
        if (snap.exists()) {
          setSettings({ id: snap.id, ...(snap.data() as Omit<AgencySettingsRecord, 'id'>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'agencySettings/default')
    );

    const clientsQ = primary
      ? query(collection(db, 'clients'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'clients'), where('authorizedUids', 'array-contains', uid));

    const unsubClients = onSnapshot(
      clientsQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ClientRecord, 'id'>),
        }));
        setClients(primary ? docs : sortByCreatedAt(docs, 'desc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'clients')
    );

    const projectsQ = primary
      ? query(collection(db, 'projects'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'projects'), where('authorizedUids', 'array-contains', uid));

    const unsubProjects = onSnapshot(
      projectsQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ProjectRecord, 'id'>),
        }));
        setProjects(primary ? docs : sortByCreatedAt(docs, 'desc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'projects')
    );

    const templatesQ = primary
      ? query(collection(db, 'templates'), orderBy('createdAt', 'asc'))
      : query(collection(db, 'templates'), where('authorizedUids', 'array-contains', uid));

    const unsubTemplates = onSnapshot(
      templatesQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TemplateRecord, 'id'>),
        }));
        setTemplates(primary ? docs : sortByCreatedAt(docs, 'asc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'templates')
    );

    const invoicesQ = primary
      ? query(collection(db, 'invoices'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'invoices'), where('authorizedUids', 'array-contains', uid));

    const unsubInvoices = onSnapshot(
      invoicesQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<InvoiceRecord, 'id'>),
        }));
        setInvoices(primary ? docs : sortByCreatedAt(docs, 'desc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'invoices')
    );

    const subsQ = primary
      ? query(collection(db, 'subscriptions'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'subscriptions'), where('authorizedUids', 'array-contains', uid));

    const unsubSubs = onSnapshot(
      subsQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SubscriptionRecord, 'id'>),
        }));
        setSubscriptions(primary ? docs : sortByCreatedAt(docs, 'desc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'subscriptions')
    );

    const logsQ = primary
      ? query(collection(db, 'activityLogs'), orderBy('createdAt', 'desc'), limit(25))
      : query(collection(db, 'activityLogs'), where('authorizedUids', 'array-contains', uid));

    const unsubLogs = onSnapshot(
      logsQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ActivityLogRecord, 'id'>),
        }));
        setActivityLogs(primary ? docs : sortByCreatedAt(docs, 'desc').slice(0, 25));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activityLogs')
    );

    const adminsQ = primary
      ? query(collection(db, 'admins'), orderBy('createdAt', 'asc'))
      : query(collection(db, 'admins'), where('uid', '==', uid));

    const unsubAdmins = onSnapshot(
      adminsQ,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AdminRecord, 'id'>),
        }));
        setAdmins(primary ? docs : sortByCreatedAt(docs, 'asc'));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    return () => {
      unsubSettings();
      unsubClients();
      unsubProjects();
      unsubTemplates();
      unsubInvoices();
      unsubSubs();
      unsubLogs();
      unsubAdmins();
    };
  }, [authReady, authUser, isAuthorizedAdmin]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#08080A] text-slate-300 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-400">Initializing agency workspace...</div>
      </div>
    );
  }

  if (authCheckError) {
    return (
      <div className="min-h-screen bg-[#08080A] text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#121216] border border-white/10 rounded-xl p-6 space-y-4">
          <h1 className="text-base font-semibold text-white">Authentication Error</h1>
          <p className="text-xs text-red-300 leading-relaxed">{authCheckError}</p>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-white/[0.08] text-white cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <AuthGate mode="signin" agencyName={agencyName} />;
  }

  if (!isAuthorizedAdmin) {
    return (
      <AuthGate
        mode="unauthorized"
        userEmail={authUser.email}
        userUid={authUser.uid}
        unverifiedEmail={!authUser.emailVerified}
        agencyName={agencyName}
      />
    );
  }

  const actorEmail = authUser.email || 'admin@agency';
  const ownerId = authUser.uid;

  return (
    <div
      className="min-h-screen bg-[#08080A] text-slate-100 flex"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 80% 35% at 60% -10%, rgba(212, 175, 55, 0.08), transparent)',
      }}
    >
      <Sidebar
        activeSection={section}
        onSelect={setSection}
        agencyName={agencyName}
        accentColor={accentColor}
        userEmail={actorEmail}
        userName={authUser.displayName || 'Administrator'}
        onSignOut={() => void signOut(auth)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar */}
        <header className="h-16 px-4 sm:px-8 border-b border-white/[0.08] bg-[#08080A]/90 backdrop-blur-xs sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline truncate">{agencyName}</span>
              <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-white truncate">{SECTION_TITLES[section]}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {section === 'overview' && (
              <button
                type="button"
                onClick={() => {
                  setSection('clients');
                  setOpenClientCreate(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                style={{ backgroundColor: accentColor }}
              >
                <Plus className="w-3.5 h-3.5" />
                New Client
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {section === 'overview' && (
            <DashboardView
              clients={clients}
              projects={projects}
              invoices={invoices}
              subscriptions={subscriptions}
              activityLogs={activityLogs}
              currency={currency}
              accentColor={accentColor}
              onNavigate={setSection}
              onOpenNewClient={() => {
                setSection('clients');
                setOpenClientCreate(true);
              }}
              onOpenNewProject={() => {
                setPreselectedClient(null);
                setPreselectedTemplate(null);
                setSection('projects');
                setOpenProjectCreate(true);
              }}
              onSeedSampleWorkspace={() => seedSampleWorkspace(ownerId, actorEmail, authorizedUids)}
            />
          )}

          {section === 'clients' && (
            <ClientsView
              clients={clients}
              projects={projects}
              invoices={invoices}
              subscriptions={subscriptions}
              accentColor={accentColor}
              onCreateClient={async (input) => {
                await createClient(ownerId, actorEmail, input, authorizedUids);
              }}
              onUpdateClient={async (id, input) => {
                await updateClient(ownerId, actorEmail, id, input, authorizedUids);
              }}
              onArchiveClient={async (client) => {
                await archiveClient(ownerId, actorEmail, client, authorizedUids);
              }}
              onStartProjectForClient={(client) => {
                setPreselectedClient(client);
                setPreselectedTemplate(null);
                setSection('projects');
                setOpenProjectCreate(true);
              }}
              externalCreateOpen={openClientCreate}
              onCloseExternalCreate={() => setOpenClientCreate(false)}
            />
          )}

          {section === 'projects' && (
            <ProjectsView
              projects={projects}
              clients={clients}
              templates={templates}
              currency={currency}
              accentColor={accentColor}
              onCreateProject={async (input) => {
                await createProject(ownerId, actorEmail, input, authorizedUids);
              }}
              onUpdateProject={async (id, input) => {
                await updateProject(ownerId, actorEmail, id, input, authorizedUids);
              }}
              onDeleteProject={async (id, title) => {
                await deleteProject(ownerId, actorEmail, id, title, authorizedUids);
              }}
              preselectedClient={preselectedClient}
              preselectedTemplate={preselectedTemplate}
              externalCreateOpen={openProjectCreate}
              onCloseExternalCreate={() => {
                setOpenProjectCreate(false);
                setPreselectedClient(null);
                setPreselectedTemplate(null);
              }}
            />
          )}

          {section === 'templates' && (
            <TemplatesView
              templates={templates}
              clients={clients}
              projects={projects}
              accentColor={accentColor}
              onAssignToExistingProject={async (project, template) => {
                await assignTemplateToProject({
                  ownerId,
                  authorizedUids,
                  actorEmail,
                  projectId: project.id,
                  projectTitle: project.title,
                  templateId: template.id,
                  templateName: template.name,
                });
              }}
              onStartNewProjectWithTemplate={(template) => {
                setPreselectedTemplate(template);
                setPreselectedClient(null);
                setSection('projects');
                setOpenProjectCreate(true);
              }}
              onCreateCustomTemplate={async (input) => {
                await createCustomTemplate(ownerId, actorEmail, input, authorizedUids);
              }}
            />
          )}

          {section === 'revenue' && (
            <RevenueView
              invoices={invoices}
              clients={clients}
              projects={projects}
              subscriptions={subscriptions}
              currency={currency}
              invoicePrefix={invoicePrefix}
              accentColor={accentColor}
              onCreateInvoice={async (input) => {
                await createInvoice(ownerId, actorEmail, input, authorizedUids);
              }}
              onUpdateInvoice={async (id, input) => {
                await updateInvoice(ownerId, actorEmail, id, input, authorizedUids);
              }}
              onDeleteInvoice={async (id, num) => {
                await deleteInvoice(ownerId, actorEmail, id, num, authorizedUids);
              }}
            />
          )}

          {section === 'maintenance' && (
            <MaintenanceView
              subscriptions={subscriptions}
              clients={clients}
              currency={currency}
              accentColor={accentColor}
              currentUserUid={ownerId}
              isPrimaryAdmin={isPrimaryAdmin}
              onCreateSubscription={async (input) => {
                await createSubscription(ownerId, actorEmail, input, authorizedUids);
              }}
              onUpdateSubscription={async (id, input) => {
                await updateSubscription(ownerId, actorEmail, id, input, authorizedUids);
              }}
              onDeleteSubscription={async (id, clientName) => {
                await deleteSubscription(ownerId, actorEmail, id, clientName, authorizedUids);
              }}
              onCreateUpdateRequest={async (input) => {
                await createUpdateRequest(ownerId, actorEmail, input, authorizedUids);
              }}
              onUpdateRequestStatus={async (params) => {
                await updateUpdateRequestStatus({
                  ownerId,
                  authorizedUids,
                  actorEmail,
                  ...params,
                });
              }}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              settings={settings}
              admins={admins}
              currentUser={{
                uid: authUser.uid,
                email: actorEmail,
                displayName: authUser.displayName || 'Administrator',
              }}
              onSaveSettings={(input) => saveAgencySettings(ownerId, actorEmail, input, authorizedUids)}
              onAddAdmin={(params) =>
                addAuthorizedAdmin({
                  actorUid: ownerId,
                  actorEmail,
                  currentAuthorizedUids: authorizedUids,
                  ...params,
                })
              }
              onToggleAdmin={(admin) =>
                toggleAdminActive({
                  actorUid: ownerId,
                  actorEmail,
                  adminId: admin.id,
                  displayName: admin.displayName,
                  email: admin.email,
                  active: !admin.active,
                  currentAuthorizedUids: authorizedUids,
                })
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}

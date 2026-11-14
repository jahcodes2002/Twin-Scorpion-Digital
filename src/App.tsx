import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Menu, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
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
  assignTemplateToProject,
  createClient,
  createCustomTemplate,
  createInvoice,
  createProject,
  createSubscription,
  createUpdateRequest,
  deleteClient,
  deleteInvoice,
  deleteProject,
  deleteSubscription,
  ensureAdminAndBootstrap,
  saveAgencySettings,
  seedSampleWorkspace,
  toggleAdminActive,
  updateClient,
  updateInvoice,
  updateProject,
  updateSubscription,
  updateUpdateRequestStatus,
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

  useEffect(() => {
    document.title = `${agencyName} — Agency Operations`;
  }, [agencyName]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthCheckError(null);
      if (!user) {
        setIsAuthorizedAdmin(false);
        setAuthReady(true);
        return;
      }

      try {
        const res = await ensureAdminAndBootstrap({
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || 'Agency Admin',
          photoURL: user.photoURL || '',
        });
        setIsAuthorizedAdmin(res.isAuthorizedAdmin);
      } catch (err) {
        setAuthCheckError(err instanceof Error ? err.message : 'Authorization failed.');
        setIsAuthorizedAdmin(false);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !authUser || !isAuthorizedAdmin) return;

    const unsubSettings = onSnapshot(
      doc(db, 'agencySettings', 'default'),
      (snap) => {
        if (snap.exists()) {
          setSettings({ id: snap.id, ...(snap.data() as Omit<AgencySettingsRecord, 'id'>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'agencySettings/default')
    );

    const unsubClients = onSnapshot(
      query(collection(db, 'clients'), orderBy('createdAt', 'desc')),
      (snap) => {
        setClients(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'clients')
    );

    const unsubProjects = onSnapshot(
      query(collection(db, 'projects'), orderBy('createdAt', 'desc')),
      (snap) => {
        setProjects(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'projects')
    );

    const unsubTemplates = onSnapshot(
      query(collection(db, 'templates'), orderBy('createdAt', 'asc')),
      (snap) => {
        setTemplates(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TemplateRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'templates')
    );

    const unsubInvoices = onSnapshot(
      query(collection(db, 'invoices'), orderBy('createdAt', 'desc')),
      (snap) => {
        setInvoices(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'invoices')
    );

    const unsubSubs = onSnapshot(
      query(collection(db, 'subscriptions'), orderBy('createdAt', 'desc')),
      (snap) => {
        setSubscriptions(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'subscriptions')
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'activityLogs'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => {
        setActivityLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLogRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activityLogs')
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), orderBy('createdAt', 'asc')),
      (snap) => {
        setAdmins(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminRecord, 'id'>) }))
        );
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
    return <AuthGate mode="unauthorized" userEmail={authUser.email} agencyName={agencyName} />;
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
              onSeedSampleWorkspace={() => seedSampleWorkspace(ownerId, actorEmail)}
            />
          )}

          {section === 'clients' && (
            <ClientsView
              clients={clients}
              accentColor={accentColor}
              onCreateClient={async (input) => {
                await createClient(ownerId, actorEmail, input);
              }}
              onUpdateClient={async (id, input) => {
                await updateClient(ownerId, actorEmail, id, input);
              }}
              onDeleteClient={async (id, name) => {
                await deleteClient(ownerId, actorEmail, id, name);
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
                await createProject(ownerId, actorEmail, input);
              }}
              onUpdateProject={async (id, input) => {
                await updateProject(ownerId, actorEmail, id, input);
              }}
              onDeleteProject={async (id, title) => {
                await deleteProject(ownerId, actorEmail, id, title);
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
                await createCustomTemplate(ownerId, actorEmail, input);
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
                await createInvoice(ownerId, actorEmail, input);
              }}
              onUpdateInvoice={async (id, input) => {
                await updateInvoice(ownerId, actorEmail, id, input);
              }}
              onDeleteInvoice={async (id, num) => {
                await deleteInvoice(ownerId, actorEmail, id, num);
              }}
            />
          )}

          {section === 'maintenance' && (
            <MaintenanceView
              subscriptions={subscriptions}
              clients={clients}
              currency={currency}
              accentColor={accentColor}
              onCreateSubscription={async (input) => {
                await createSubscription(ownerId, actorEmail, input);
              }}
              onUpdateSubscription={async (id, input) => {
                await updateSubscription(ownerId, actorEmail, id, input);
              }}
              onDeleteSubscription={async (id, clientName) => {
                await deleteSubscription(ownerId, actorEmail, id, clientName);
              }}
              onCreateUpdateRequest={async (input) => {
                await createUpdateRequest(ownerId, actorEmail, input);
              }}
              onUpdateRequestStatus={async (params) => {
                await updateUpdateRequestStatus({
                  ownerId,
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
              onSaveSettings={(input) => saveAgencySettings(ownerId, actorEmail, input)}
              onAddAdmin={(params) =>
                addAuthorizedAdmin({
                  actorUid: ownerId,
                  actorEmail,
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
                })
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}

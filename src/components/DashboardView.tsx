import { ArrowRight, Database, Plus } from 'lucide-react';
import { useState } from 'react';
import { formatCurrency, formatTimestamp } from '../lib/format.ts';
import type {
  ActivityLogRecord,
  ClientRecord,
  CurrencyCode,
  InvoiceRecord,
  ProjectRecord,
  SubscriptionRecord,
} from '../shared/validation.ts';
import type { NavSection } from './Sidebar.tsx';
import { StatusText } from './StatusText.tsx';

interface DashboardViewProps {
  clients: ClientRecord[];
  projects: ProjectRecord[];
  invoices: InvoiceRecord[];
  subscriptions: SubscriptionRecord[];
  activityLogs: ActivityLogRecord[];
  currency: CurrencyCode;
  accentColor: string;
  onNavigate: (section: NavSection) => void;
  onOpenNewClient: () => void;
  onOpenNewProject: () => void;
  onSeedSampleWorkspace: () => Promise<void>;
}

export function DashboardView({
  clients,
  projects,
  invoices,
  subscriptions,
  activityLogs,
  currency,
  accentColor,
  onNavigate,
  onOpenNewClient,
  onOpenNewProject,
  onSeedSampleWorkspace,
}: DashboardViewProps) {
  const [seeding, setSeeding] = useState(false);

  const activeProjects = projects.filter(
    (p) => p.status !== 'completed' && p.status !== 'on_hold'
  );
  const completedProjects = projects.filter((p) => p.status === 'completed');
  const mrr = subscriptions
    .filter((s) => s.status === 'active')
    .reduce((sum, s) => sum + (s.monthlyAmount || 0), 0);
  const pendingPayments = invoices
    .filter((i) => i.status === 'pending' || i.status === 'overdue')
    .reduce((sum, i) => sum + (i.amount || 0), 0);

  async function handleSeed() {
    setSeeding(true);
    try {
      await onSeedSampleWorkspace();
    } finally {
      setSeeding(false);
    }
  }

  return (
    <div className="space-y-8">
      {clients.length === 0 && (
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">Workspace Ready</h2>
            <p className="text-sm text-slate-400 mt-1">
              Your Firestore database and industry templates are connected. Add your first client or load sample agency records to explore the workflow.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeed}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              {seeding ? 'Loading Records...' : 'Load Sample Portfolio'}
            </button>
            <button
              type="button"
              onClick={onOpenNewClient}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: accentColor }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add First Client
            </button>
          </div>
        </div>
      )}

      {/* KPI Summary Strip */}
      <section aria-label="Agency key performance indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
            <div className="text-xs font-medium text-slate-400">Total Clients</div>
            <div className="text-2xl font-semibold text-white font-mono tabular-nums mt-2">
              {clients.length}
            </div>
            <div className="text-xs text-slate-500 mt-2">
              {clients.filter((c) => c.status === 'active').length} active accounts
            </div>
          </div>

          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
            <div className="text-xs font-medium text-slate-400">Active Projects</div>
            <div className="text-2xl font-semibold text-white font-mono tabular-nums mt-2">
              {activeProjects.length}
            </div>
            <div className="text-xs text-slate-500 mt-2">
              {projects.filter((p) => p.status === 'review').length} awaiting client review
            </div>
          </div>

          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
            <div className="text-xs font-medium text-slate-400">Completed Websites</div>
            <div className="text-2xl font-semibold text-white font-mono tabular-nums mt-2">
              {completedProjects.length}
            </div>
            <div className="text-xs text-slate-500 mt-2">
              Launched to production
            </div>
          </div>

          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
            <div className="text-xs font-medium text-slate-400">Monthly Recurring Revenue</div>
            <div className="text-2xl font-semibold text-[#D4AF37] font-mono tabular-nums mt-2">
              {formatCurrency(mrr, currency)}
            </div>
            <div className="text-xs text-slate-500 mt-2">
              {subscriptions.filter((s) => s.status === 'active').length} active retainers
            </div>
          </div>

          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
            <div className="text-xs font-medium text-slate-400">Pending Payments</div>
            <div className="text-2xl font-semibold text-amber-400 font-mono tabular-nums mt-2">
              {formatCurrency(pendingPayments, currency)}
            </div>
            <div className="text-xs text-slate-500 mt-2">
              {invoices.filter((i) => i.status === 'pending' || i.status === 'overdue').length} open invoices
            </div>
          </div>
        </div>
      </section>

      {/* Active Pipeline & Recent Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Active Project Pipeline</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Current website builds, progress, and target launch dates
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onOpenNewProject}
                className="text-xs font-medium text-slate-200 hover:text-white px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] transition-colors cursor-pointer whitespace-nowrap"
              >
                + Project
              </button>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#D4AF37] hover:text-[#E2C15A] cursor-pointer whitespace-nowrap"
              >
                View All
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              No projects created yet. Create a client first, then launch a website build.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                    <th className="py-3 px-6">Project</th>
                    <th className="py-3 px-4">Template</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Deadline</th>
                    <th className="py-3 px-6 text-right">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-sm">
                  {projects.slice(0, 6).map((project) => (
                    <tr key={project.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3.5 px-6">
                        <div className="font-medium text-slate-100">{project.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">{project.clientName}</div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-300">
                        {project.templateName || 'Custom Build'}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusText status={project.status} />
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-300">
                        {project.deadline}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <div className="inline-flex items-center gap-2.5">
                          <div className="w-20 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, Math.max(0, project.progress))}%`,
                                backgroundColor: accentColor,
                              }}
                            />
                          </div>
                          <span className="text-xs font-mono tabular-nums text-slate-300 w-8 text-right">
                            {project.progress}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Recent Activity</h2>
              <p className="text-xs text-slate-400 mt-0.5">Real-time Firestore audit trail</p>
            </div>
          </div>

          {activityLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Activity logs will appear here as you create and update agency records.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {activityLogs.slice(0, 8).map((log) => (
                <div key={log.id} className="px-6 py-3.5">
                  <div className="text-sm text-slate-200 leading-snug">{log.summary}</div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
                    <span className="capitalize">{log.entityType}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatTimestamp(log.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

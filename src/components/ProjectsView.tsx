import { ExternalLink, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { formatCurrency } from '../lib/format.ts';
import {
  PROJECT_STATUSES,
  projectInputSchema,
  type ClientRecord,
  type CurrencyCode,
  type ProjectInput,
  type ProjectRecord,
  type ProjectStatus,
  type TemplateRecord,
} from '../shared/validation.ts';
import { Modal } from './Modal.tsx';
import { StatusText } from './StatusText.tsx';

interface ProjectsViewProps {
  projects: ProjectRecord[];
  clients: ClientRecord[];
  templates: TemplateRecord[];
  currency: CurrencyCode;
  accentColor: string;
  onCreateProject: (input: ProjectInput) => Promise<void>;
  onUpdateProject: (id: string, input: ProjectInput) => Promise<void>;
  onDeleteProject: (id: string, title: string) => Promise<void>;
  preselectedClient: ClientRecord | null;
  preselectedTemplate: TemplateRecord | null;
  externalCreateOpen: boolean;
  onCloseExternalCreate: () => void;
}

function getDefaultDeadline(): string {
  const d = new Date(Date.now() + 21 * 86400000);
  return d.toISOString().slice(0, 10);
}

export function ProjectsView({
  projects,
  clients,
  templates,
  currency,
  accentColor,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  preselectedClient,
  preselectedTemplate,
  externalCreateOpen,
  onCloseExternalCreate,
}: ProjectsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [localModalOpen, setLocalModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState<ProjectInput>({
    clientId: '',
    clientName: '',
    title: '',
    websiteType: 'Small Business Storefront',
    deadline: getDefaultDeadline(),
    status: 'discovery',
    budget: 2500,
    progress: 15,
    templateId: '',
    templateName: '',
    liveUrl: '',
    notes: '',
  });

  const isModalOpen = localModalOpen || externalCreateOpen;

  useEffect(() => {
    if (externalCreateOpen) {
      const client = preselectedClient || clients[0];
      const tpl = preselectedTemplate;
      setEditingProject(null);
      setFormError(null);
      setForm({
        clientId: client?.id || '',
        clientName: client?.businessName || '',
        title: client ? `${client.businessName} Website` : '',
        websiteType: tpl ? tpl.category.replace(/_/g, ' ') : 'Small Business Storefront',
        deadline: getDefaultDeadline(),
        status: 'discovery',
        budget: 2800,
        progress: 10,
        templateId: tpl?.id || '',
        templateName: tpl?.name || '',
        liveUrl: '',
        notes: '',
      });
    }
  }, [externalCreateOpen, preselectedClient, preselectedTemplate, clients]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.websiteType.toLowerCase().includes(q) ||
        p.templateName.toLowerCase().includes(q)
      );
    });
  }, [projects, search, statusFilter]);

  function openNewModal() {
    const firstClient = clients[0];
    setEditingProject(null);
    setFormError(null);
    setForm({
      clientId: firstClient?.id || '',
      clientName: firstClient?.businessName || '',
      title: '',
      websiteType: 'Small Business Storefront',
      deadline: getDefaultDeadline(),
      status: 'discovery',
      budget: 2500,
      progress: 15,
      templateId: '',
      templateName: '',
      liveUrl: '',
      notes: '',
    });
    setLocalModalOpen(true);
  }

  function openEditModal(project: ProjectRecord) {
    setEditingProject(project);
    setFormError(null);
    setForm({
      clientId: project.clientId,
      clientName: project.clientName,
      title: project.title,
      websiteType: project.websiteType,
      deadline: project.deadline,
      status: project.status,
      budget: project.budget,
      progress: project.progress,
      templateId: project.templateId,
      templateName: project.templateName,
      liveUrl: project.liveUrl,
      notes: project.notes,
    });
    setLocalModalOpen(true);
  }

  function closeModal() {
    setLocalModalOpen(false);
    setEditingProject(null);
    setFormError(null);
    if (externalCreateOpen) onCloseExternalCreate();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!form.clientId) {
      setFormError('Select a client before creating a project.');
      return;
    }

    const parsed = projectInputSchema.safeParse({
      ...form,
      budget: Number(form.budget),
      progress: Number(form.progress),
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Check project fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingProject) {
        await onUpdateProject(editingProject.id, parsed.data);
      } else {
        await onCreateProject(parsed.data);
      }
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save project.');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteError(null);
    setSubmitting(true);
    try {
      await onDeleteProject(deleteTarget.id, deleteTarget.title);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete project.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects, clients, templates..."
              className="w-full pl-10 pr-4 py-2 bg-[#121216] border border-white/[0.08] rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]/70"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#121216] border border-white/[0.08] rounded-lg overflow-x-auto">
            {(['all', ...PROJECT_STATUSES] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {status.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openNewModal}
          disabled={clients.length === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accentColor }}
        >
          <Plus className="w-4 h-4" />
          New Project
        </button>
      </div>

      <div className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden">
        {filteredProjects.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-base font-semibold text-white">
              {clients.length === 0
                ? 'Add a client before creating projects'
                : projects.length === 0
                ? 'No projects yet'
                : 'No matching projects'}
            </h3>
            <p className="text-sm text-slate-400 mt-1.5 max-w-md mx-auto">
              {clients.length === 0
                ? 'Every website project links directly to an existing small-business client in Firestore.'
                : 'Track deliverables, deadlines, budgets, progress, and assigned templates.'}
            </p>
            {clients.length > 0 && projects.length === 0 && (
              <button
                type="button"
                onClick={openNewModal}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
                style={{ backgroundColor: accentColor }}
              >
                <Plus className="w-4 h-4" />
                Create First Project
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="py-3.5 px-6">Project &amp; Client</th>
                  <th className="py-3.5 px-4">Template</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Deadline</th>
                  <th className="py-3.5 px-4 text-right">Budget</th>
                  <th className="py-3.5 px-4">Progress</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {filteredProjects.map((project) => (
                  <tr key={project.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-4 px-6">
                      <div className="font-medium text-white flex items-center gap-2">
                        <span>{project.title}</span>
                        {project.liveUrl && (
                          <a
                            href={project.liveUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${project.title} URL`}
                            className="text-slate-400 hover:text-[#D4AF37]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {project.clientName} · {project.websiteType}
                      </div>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-300">
                      {project.templateName || 'Unassigned'}
                    </td>
                    <td className="py-4 px-4">
                      <StatusText status={project.status} />
                    </td>
                    <td className="py-4 px-4 font-mono text-xs tabular-nums text-slate-300">
                      {project.deadline}
                    </td>
                    <td className="py-4 px-4 text-right font-mono text-xs tabular-nums text-slate-200">
                      {formatCurrency(project.budget, currency)}
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-20 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(0, project.progress))}%`,
                              backgroundColor: accentColor,
                            }}
                          />
                        </div>
                        <span className="text-xs font-mono tabular-nums text-slate-300">
                          {project.progress}%
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(project)}
                          aria-label={`Edit ${project.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(project);
                          }}
                          aria-label={`Delete ${project.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Project Modal */}
      <Modal
        open={isModalOpen}
        title={editingProject ? `Edit ${editingProject.title}` : 'Create Website Project'}
        subtitle="Link a client, assign a starter template, and track build milestones"
        maxWidthClass="max-w-2xl"
        onClose={closeModal}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Client *
              </label>
              <select
                required
                value={form.clientId}
                onChange={(e) => {
                  const chosen = clients.find((c) => c.id === e.target.value);
                  setForm({
                    ...form,
                    clientId: e.target.value,
                    clientName: chosen?.businessName || '',
                  });
                }}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              >
                <option value="">Select client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.businessName}{c.status === 'archived' ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Project Title *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Storefront Redesign"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Website Type *
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={form.websiteType}
                onChange={(e) => setForm({ ...form, websiteType: e.target.value })}
                placeholder="e.g. Booking Storefront"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Assigned Template
              </label>
              <select
                value={form.templateId}
                onChange={(e) => {
                  const tpl = templates.find((t) => t.id === e.target.value);
                  setForm({
                    ...form,
                    templateId: e.target.value,
                    templateName: tpl?.name || '',
                  });
                }}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              >
                <option value="">Custom / None</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.category.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Target Deadline *
              </label>
              <input
                type="date"
                required
                value={form.deadline}
                onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Project Status
              </label>
              <select
                value={form.status}
                onChange={(e) => {
                  const nextStatus = e.target.value as ProjectStatus;
                  setForm({
                    ...form,
                    status: nextStatus,
                    progress: nextStatus === 'completed' ? 100 : form.progress,
                  });
                }}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              >
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Budget ({currency}) *
              </label>
              <input
                type="number"
                min={0}
                max={10000000}
                required
                value={form.budget}
                onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Progress ({form.progress}%)
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={form.progress}
                onChange={(e) => setForm({ ...form, progress: Number(e.target.value) })}
                className="w-full mt-2 accent-[#D4AF37]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Staging or Live URL
              </label>
              <input
                type="text"
                maxLength={300}
                value={form.liveUrl}
                onChange={(e) => setForm({ ...form, liveUrl: e.target.value })}
                placeholder="https://staging.clientdomain.com"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Project Notes
            </label>
            <textarea
              rows={3}
              maxLength={2000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Milestones, domain DNS transfer status, copywriting deliverables..."
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
            />
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-white/[0.06] hover:bg-white/[0.1] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accentColor }}
            >
              {submitting ? 'Saving...' : editingProject ? 'Save Project' : 'Create Project'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Project"
        subtitle="Confirm permanent removal"
        maxWidthClass="max-w-md"
        onClose={() => {
          setDeleteError(null);
          setDeleteTarget(null);
        }}
      >
        {deleteError && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
            {deleteError}
          </div>
        )}
        <p className="text-sm text-slate-300 leading-relaxed">
          Delete project <strong className="text-white">{deleteTarget?.title}</strong>?
        </p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => {
              setDeleteError(null);
              setDeleteTarget(null);
            }}
            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 bg-white/[0.06] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={confirmDelete}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-red-500 hover:bg-red-400 text-white cursor-pointer"
          >
            {submitting ? 'Deleting...' : 'Delete Project'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

import { Eye, FolderCheck, Layers, Monitor, Plus, Smartphone } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  TEMPLATE_CATEGORIES,
  templateInputSchema,
  type ClientRecord,
  type ProjectRecord,
  type TemplateCategory,
  type TemplateInput,
  type TemplateRecord,
} from '../shared/validation.ts';
import { getAuthorizedBackendHeaders } from '../services/firestoreService.ts';
import { Modal } from './Modal.tsx';

interface TemplatesViewProps {
  templates: TemplateRecord[];
  clients: ClientRecord[];
  projects: ProjectRecord[];
  accentColor: string;
  onAssignToExistingProject: (project: ProjectRecord, template: TemplateRecord) => Promise<void>;
  onStartNewProjectWithTemplate: (template: TemplateRecord) => void;
  onCreateCustomTemplate: (input: TemplateInput) => Promise<void>;
}

const CATEGORY_LABELS: Record<'all' | TemplateCategory, string> = {
  all: 'All Categories',
  barbershops: 'Barbershops',
  restaurants: 'Restaurants',
  cleaning: 'Cleaning',
  auto_repair: 'Auto Repair',
  salons: 'Salons',
  small_business: 'Small Business',
};

export function TemplatesView({
  templates,
  clients,
  projects,
  accentColor,
  onAssignToExistingProject,
  onStartNewProjectWithTemplate,
  onCreateCustomTemplate,
}: TemplatesViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  // Live Preview Modal state
  const [previewTemplate, setPreviewTemplate] = useState<TemplateRecord | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [previewBusinessName, setPreviewBusinessName] = useState('');

  // Assign Template Modal state
  const [assignTemplate, setAssignTemplate] = useState<TemplateRecord | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  // Add Custom Template Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [featuresText, setFeaturesText] = useState('Online Booking, Mobile-First Layout, Local SEO Schema');
  const [form, setForm] = useState<Omit<TemplateInput, 'features'>>({
    name: '',
    category: 'small_business',
    description: '',
    thumbnailUrl: '/images/template_small_business_1794626293848.jpg',
    demoHeadline: '',
    demoSubheadline: '',
    primaryColor: '#D4AF37',
  });

  const filteredTemplates = useMemo(() => {
    if (categoryFilter === 'all') return templates;
    return templates.filter((t) => t.category === categoryFilter);
  }, [templates, categoryFilter]);

  async function loadPreview(tpl: TemplateRecord, businessNameOverride?: string) {
    setPreviewTemplate(tpl);
    const bName = businessNameOverride || clients[0]?.businessName || tpl.name;
    setPreviewBusinessName(bName);
    setPreviewLoading(true);
    try {
      const headers = await getAuthorizedBackendHeaders();
      const res = await fetch('/api/templates/generate-preview', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          templateName: tpl.name,
          category: tpl.category,
          businessName: bName,
          demoHeadline: tpl.demoHeadline,
          demoSubheadline: tpl.demoSubheadline,
          primaryColor: tpl.primaryColor,
          thumbnailUrl: tpl.thumbnailUrl,
          features: tpl.features,
          domain: clients.find((c) => c.businessName === bName)?.domain || '',
        }),
      });
      const json = (await res.json()) as { html?: string; message?: string };
      if (!res.ok) {
        setPreviewHtml(
          `<div style="font-family:sans-serif;padding:24px;color:#b91c1c;">${json.message || 'Unable to render preview.'}</div>`
        );
      } else {
        setPreviewHtml(json.html || '');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to render preview.';
      setPreviewHtml(
        `<div style="font-family:sans-serif;padding:24px;color:#b91c1c;">${message}</div>`
      );
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleAssignExisting() {
    if (!assignTemplate || !selectedProjectId) return;
    const targetProject = projects.find((p) => p.id === selectedProjectId);
    if (!targetProject) return;
    setAssignBusy(true);
    try {
      await onAssignToExistingProject(targetProject, assignTemplate);
      setAssignTemplate(null);
      setSelectedProjectId('');
    } finally {
      setAssignBusy(false);
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const features = featuresText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    const parsed = templateInputSchema.safeParse({
      ...form,
      features,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Check template fields.');
      return;
    }

    setCreating(true);
    try {
      await onCreateCustomTemplate(parsed.data);
      setCreateOpen(false);
      setForm({
        name: '',
        category: 'small_business',
        description: '',
        thumbnailUrl: '/images/template_small_business_1794626293848.jpg',
        demoHeadline: '',
        demoSubheadline: '',
        primaryColor: '#D4AF37',
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#121216] border border-white/[0.08] rounded-lg overflow-x-auto">
          {(['all', ...TEMPLATE_CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-white/[0.1] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accentColor }}
        >
          <Plus className="w-4 h-4" />
          Add Template
        </button>
      </div>

      {/* Template Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {filteredTemplates.map((tpl) => {
          const imgBroken = failedImages[tpl.id];
          return (
            <article
              key={tpl.id}
              className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col justify-between"
            >
              <div>
                <div className="aspect-[4/3] bg-[#08080A] relative overflow-hidden border-b border-white/[0.06]">
                  {!imgBroken ? (
                    <img
                      src={tpl.thumbnailUrl}
                      alt={`${tpl.name} template preview`}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedImages((prev) => ({ ...prev, [tpl.id]: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full flex flex-col items-center justify-center p-6 text-center"
                      style={{
                        background: `linear-gradient(135deg, #121216 0%, ${tpl.primaryColor}33 100%)`,
                      }}
                    >
                      <Layers className="w-8 h-8 text-slate-300 mb-2" />
                      <div className="text-sm font-medium text-white">{tpl.name}</div>
                    </div>
                  )}
                </div>

                <div className="p-5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-1.5">
                    <span>{CATEGORY_LABELS[tpl.category]}</span>
                    <span className="font-mono tabular-nums">{tpl.usageCount} assigned</span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{tpl.name}</h3>
                  <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
                    {tpl.description}
                  </p>

                  {tpl.features.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-white/[0.06] text-xs text-slate-300 leading-relaxed">
                      {tpl.features.slice(0, 3).join(' · ')}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 pb-5 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void loadPreview(tpl)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssignTemplate(tpl);
                    setSelectedProjectId(projects[0]?.id || '');
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: accentColor }}
                >
                  <FolderCheck className="w-3.5 h-3.5" />
                  Assign
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {/* Live Preview Modal */}
      <Modal
        open={Boolean(previewTemplate)}
        title={previewTemplate ? `Live Preview — ${previewTemplate.name}` : 'Template Preview'}
        subtitle="Generated on the Node.js backend for responsive desktop & mobile inspection"
        maxWidthClass="max-w-5xl"
        onClose={() => setPreviewTemplate(null)}
      >
        {previewTemplate && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-400 whitespace-nowrap">Preview as:</label>
                <input
                  type="text"
                  value={previewBusinessName}
                  onChange={(e) => setPreviewBusinessName(e.target.value)}
                  className="px-3 py-1.5 bg-[#08080A] border border-white/10 rounded-lg text-xs text-white focus:outline-none focus:border-[#D4AF37]/70"
                />
                <button
                  type="button"
                  onClick={() => void loadPreview(previewTemplate, previewBusinessName)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.08] hover:bg-white/[0.12] text-white cursor-pointer whitespace-nowrap"
                >
                  Render
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#08080A] border border-white/[0.08] rounded-lg self-start">
                <button
                  type="button"
                  onClick={() => setPreviewViewport('desktop')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    previewViewport === 'desktop' ? 'bg-white/[0.1] text-white' : 'text-slate-400'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewViewport('mobile')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    previewViewport === 'mobile' ? 'bg-white/[0.1] text-white' : 'text-slate-400'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Mobile
                </button>
              </div>
            </div>

            <div className="bg-[#08080A] border border-white/10 rounded-xl p-4 flex justify-center overflow-hidden">
              {previewLoading ? (
                <div className="h-[520px] flex items-center justify-center text-sm text-slate-400">
                  Generating preview HTML...
                </div>
              ) : (
                <iframe
                  title="Template Live Preview"
                  srcDoc={previewHtml}
                  sandbox="allow-same-origin"
                  className={`bg-white rounded-lg border border-white/10 h-[520px] transition-all ${
                    previewViewport === 'mobile' ? 'w-[390px]' : 'w-full'
                  }`}
                />
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Assign Template Modal */}
      <Modal
        open={Boolean(assignTemplate)}
        title={assignTemplate ? `Assign "${assignTemplate.name}"` : 'Assign Template'}
        subtitle="Attach this template to an existing project or launch a new website project"
        maxWidthClass="max-w-lg"
        onClose={() => setAssignTemplate(null)}
      >
        {assignTemplate && (
          <div className="space-y-5">
            {projects.length > 0 ? (
              <div className="space-y-3">
                <label className="block text-xs font-medium text-slate-300">
                  Assign to an existing project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} — {p.clientName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={assignBusy || !selectedProjectId}
                  onClick={handleAssignExisting}
                  className="w-full py-2.5 rounded-lg text-xs font-semibold text-slate-950 disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: accentColor }}
                >
                  {assignBusy ? 'Assigning...' : 'Assign to Selected Project'}
                </button>
              </div>
            ) : (
              <p className="text-sm text-slate-400">
                No existing projects found yet. Start a new project pre-loaded with this template.
              </p>
            )}

            <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-3">
              <span className="text-xs text-slate-400">Or start fresh:</span>
              <button
                type="button"
                disabled={clients.length === 0}
                onClick={() => {
                  const tpl = assignTemplate;
                  setAssignTemplate(null);
                  onStartNewProjectWithTemplate(tpl);
                }}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-white disabled:opacity-40 cursor-pointer"
              >
                {clients.length === 0 ? 'Add a Client First' : 'Create New Project with Template'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Custom Template Modal */}
      <Modal
        open={createOpen}
        title="Add Custom Template"
        subtitle="Save a reusable vertical starter template to your agency catalog"
        maxWidthClass="max-w-xl"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateTemplate} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Template Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Velvet & Shears"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Category *
              </label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as TemplateCategory })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                {TEMPLATE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Description *
            </label>
            <textarea
              rows={2}
              required
              maxLength={600}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Hero Demo Headline *
            </label>
            <input
              type="text"
              required
              maxLength={160}
              value={form.demoHeadline}
              onChange={(e) => setForm({ ...form, demoHeadline: e.target.value })}
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Hero Demo Subheadline *
            </label>
            <input
              type="text"
              required
              maxLength={300}
              value={form.demoSubheadline}
              onChange={(e) => setForm({ ...form, demoSubheadline: e.target.value })}
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Primary Brand Color
              </label>
              <input
                type="color"
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="w-full h-10 p-1 bg-[#08080A] border border-white/10 rounded-lg cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Features (comma separated)
              </label>
              <input
                type="text"
                value={featuresText}
                onChange={(e) => setFeaturesText(e.target.value)}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
              style={{ backgroundColor: accentColor }}
            >
              {creating ? 'Saving...' : 'Create Template'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

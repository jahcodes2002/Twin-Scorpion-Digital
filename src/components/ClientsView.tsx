import { Archive, FolderPlus, Pencil, Plus, Search } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  CLIENT_STATUSES,
  clientInputSchema,
  type ClientInput,
  type ClientRecord,
  type ClientStatus,
  type InvoiceRecord,
  type ProjectRecord,
  type SubscriptionRecord,
} from '../shared/validation.ts';
import { Modal } from './Modal.tsx';
import { StatusText } from './StatusText.tsx';

interface ClientsViewProps {
  clients: ClientRecord[];
  projects: ProjectRecord[];
  invoices: InvoiceRecord[];
  subscriptions: SubscriptionRecord[];
  accentColor: string;
  onCreateClient: (input: ClientInput) => Promise<void>;
  onUpdateClient: (id: string, input: ClientInput) => Promise<void>;
  onArchiveClient: (client: ClientRecord) => Promise<void>;
  onStartProjectForClient: (client: ClientRecord) => void;
  externalCreateOpen: boolean;
  onCloseExternalCreate: () => void;
}

const EMPTY_FORM: ClientInput = {
  businessName: '',
  industry: 'Barbershops',
  contactPerson: '',
  email: '',
  phone: '',
  address: '',
  domain: '',
  notes: '',
  status: 'active',
};

const INDUSTRY_SUGGESTIONS = [
  'Barbershops',
  'Restaurants',
  'Cleaning Companies',
  'Auto Repair',
  'Salons & Spas',
  'Local Retail & Services',
  'Contractors & Trades',
  'Health & Wellness',
];

export function ClientsView({
  clients,
  projects,
  invoices,
  subscriptions,
  accentColor,
  onCreateClient,
  onUpdateClient,
  onArchiveClient,
  onStartProjectForClient,
  externalCreateOpen,
  onCloseExternalCreate,
}: ClientsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ClientStatus>('all');
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [localModalOpen, setLocalModalOpen] = useState(false);
  const [form, setForm] = useState<ClientInput>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<ClientRecord | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const isModalOpen = localModalOpen || externalCreateOpen;

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.businessName.toLowerCase().includes(q) ||
        c.contactPerson.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.domain.toLowerCase().includes(q)
      );
    });
  }, [clients, search, statusFilter]);

  function openAddModal() {
    setEditingClient(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setLocalModalOpen(true);
  }

  function openEditModal(client: ClientRecord) {
    setEditingClient(client);
    setForm({
      businessName: client.businessName,
      industry: client.industry,
      contactPerson: client.contactPerson,
      email: client.email,
      phone: client.phone,
      address: client.address,
      domain: client.domain,
      notes: client.notes,
      status: client.status,
    });
    setFormError(null);
    setLocalModalOpen(true);
  }

  function closeModal() {
    setLocalModalOpen(false);
    setEditingClient(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    if (externalCreateOpen) onCloseExternalCreate();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = clientInputSchema.safeParse(form);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Please check form fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingClient) {
        await onUpdateClient(editingClient.id, parsed.data);
      } else {
        await onCreateClient(parsed.data);
      }
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save client.');
    } finally {
      setSubmitting(false);
    }
  }

  const linkedCounts = useMemo(() => {
    if (!archiveTarget) return { projects: 0, invoices: 0, subscriptions: 0, total: 0 };
    const pCount = projects.filter((p) => p.clientId === archiveTarget.id).length;
    const iCount = invoices.filter((i) => i.clientId === archiveTarget.id).length;
    const sCount = subscriptions.filter((s) => s.clientId === archiveTarget.id).length;
    return {
      projects: pCount,
      invoices: iCount,
      subscriptions: sCount,
      total: pCount + iCount + sCount,
    };
  }, [archiveTarget, projects, invoices, subscriptions]);

  async function confirmArchive() {
    if (!archiveTarget) return;
    setArchiveError(null);
    setSubmitting(true);
    try {
      await onArchiveClient(archiveTarget);
      setArchiveTarget(null);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Unable to archive client.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search business, contact, domain..."
              className="w-full pl-10 pr-4 py-2 bg-[#121216] border border-white/[0.08] rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]/70"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#121216] border border-white/[0.08] rounded-lg overflow-x-auto">
            {(['all', ...CLIENT_STATUSES] as const).map((status) => (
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
                {status}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accentColor }}
        >
          <Plus className="w-4 h-4" />
          Add Client
        </button>
      </div>

      {/* Clients Table */}
      <div className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden">
        {filteredClients.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-base font-semibold text-white">
              {clients.length === 0 ? 'No clients added yet' : 'No matching clients'}
            </h3>
            <p className="text-sm text-slate-400 mt-1.5 max-w-md mx-auto">
              {clients.length === 0
                ? 'Store small business contacts, domains, industry verticals, and account notes in Cloud Firestore.'
                : 'Try adjusting your search query or status filter.'}
            </p>
            {clients.length === 0 && (
              <button
                type="button"
                onClick={openAddModal}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
                style={{ backgroundColor: accentColor }}
              >
                <Plus className="w-4 h-4" />
                Add First Client
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="py-3.5 px-6">Business</th>
                  <th className="py-3.5 px-4">Contact</th>
                  <th className="py-3.5 px-4">Domain</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {filteredClients.map((client) => (
                  <tr key={client.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-4 px-6">
                      <div className="font-medium text-white">{client.businessName}</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {client.industry}
                        {client.address ? ` · ${client.address}` : ''}
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="text-slate-200">{client.contactPerson}</div>
                      <div className="text-xs text-slate-400 font-mono mt-0.5">
                        {client.email}
                        {client.phone ? ` · ${client.phone}` : ''}
                      </div>
                    </td>
                    <td className="py-4 px-4 font-mono text-xs text-slate-300">
                      {client.domain || '—'}
                    </td>
                    <td className="py-4 px-4">
                      <StatusText status={client.status} />
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onStartProjectForClient(client)}
                          title="Create website project for this client"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-200 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          New Project
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(client)}
                          aria-label={`Edit ${client.businessName}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {client.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => {
                              setArchiveError(null);
                              setArchiveTarget(client);
                            }}
                            title="Archive client"
                            aria-label={`Archive ${client.businessName}`}
                            className="p-1.5 rounded-md text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Client Modal */}
      <Modal
        open={isModalOpen}
        title={editingClient ? `Edit ${editingClient.businessName}` : 'Add New Client'}
        subtitle="Validated on frontend and Node.js backend before saving to Firestore"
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
                Business Name *
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                placeholder="e.g. Oak & Iron Barbershop"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Industry *
              </label>
              <input
                type="text"
                required
                list="industry-options"
                maxLength={80}
                value={form.industry}
                onChange={(e) => setForm({ ...form, industry: e.target.value })}
                placeholder="e.g. Barbershops"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
              <datalist id="industry-options">
                {INDUSTRY_SUGGESTIONS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Contact Person *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.contactPerson}
                onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                placeholder="Full name"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Email Address *
              </label>
              <input
                type="email"
                required
                maxLength={200}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="owner@business.com"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Phone
              </label>
              <input
                type="text"
                maxLength={40}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="(512) 555-0140"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Website Domain
              </label>
              <input
                type="text"
                maxLength={180}
                value={form.domain}
                onChange={(e) => setForm({ ...form, domain: e.target.value })}
                placeholder="example.com"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Business Address
              </label>
              <input
                type="text"
                maxLength={240}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Street address, city, state"
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Account Status
              </label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ClientStatus })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-[#D4AF37]/70"
              >
                {CLIENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Notes
            </label>
            <textarea
              rows={3}
              maxLength={2000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Goals, brand preferences, existing hosting details..."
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
              {submitting ? 'Saving...' : editingClient ? 'Save Changes' : 'Create Client'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Safe Archive Confirmation Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        title="Archive Client"
        subtitle="Archiving preserves financial invoices, projects, and subscription history."
        maxWidthClass="max-w-md"
        onClose={() => {
          setArchiveError(null);
          setArchiveTarget(null);
        }}
      >
        {archiveError && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
            {archiveError}
          </div>
        )}
        <p className="text-sm text-slate-300 leading-relaxed">
          Archive <strong className="text-white">{archiveTarget?.businessName}</strong>? You can restore this client later by editing its status.
        </p>

        <div className="mt-4 p-3.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-slate-300 leading-relaxed">
          {linkedCounts.total > 0 ? (
            <>
              Preserves <strong>{linkedCounts.projects}</strong> project(s),{' '}
              <strong>{linkedCounts.invoices}</strong> invoice(s), and{' '}
              <strong>{linkedCounts.subscriptions}</strong> maintenance plan(s).
            </>
          ) : (
            'All client profile details and historical records will be preserved safely.'
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => {
              setArchiveError(null);
              setArchiveTarget(null);
            }}
            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 bg-white/[0.06] hover:bg-white/[0.1] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={confirmArchive}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
            style={{ backgroundColor: accentColor }}
          >
            <Archive className="w-3.5 h-3.5" />
            {submitting ? 'Archiving...' : 'Archive Client'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

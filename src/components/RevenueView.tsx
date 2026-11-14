import { Check, Pencil, Plus, Shield, Trash2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { formatCurrency } from '../lib/format.ts';
import {
  INVOICE_CATEGORIES,
  INVOICE_STATUSES,
  invoiceInputSchema,
  type ClientRecord,
  type CurrencyCode,
  type InvoiceCategory,
  type InvoiceInput,
  type InvoiceRecord,
  type InvoiceStatus,
  type ProjectRecord,
  type SubscriptionRecord,
} from '../shared/validation.ts';
import { Modal } from './Modal.tsx';
import { StatusText } from './StatusText.tsx';

interface RevenueViewProps {
  invoices: InvoiceRecord[];
  clients: ClientRecord[];
  projects: ProjectRecord[];
  subscriptions: SubscriptionRecord[];
  currency: CurrencyCode;
  invoicePrefix: string;
  accentColor: string;
  onCreateInvoice: (input: InvoiceInput) => Promise<void>;
  onUpdateInvoice: (id: string, input: InvoiceInput) => Promise<void>;
  onDeleteInvoice: (id: string, invoiceNumber: string) => Promise<void>;
}

const CATEGORY_LABELS: Record<InvoiceCategory, string> = {
  website_sale: 'Website Sale',
  maintenance: 'Maintenance',
  addon: 'Add-on',
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function RevenueView({
  invoices,
  clients,
  projects,
  subscriptions,
  currency,
  invoicePrefix,
  accentColor,
  onCreateInvoice,
  onUpdateInvoice,
  onDeleteInvoice,
}: RevenueViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | InvoiceCategory>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InvoiceRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState<InvoiceInput>({
    clientId: '',
    clientName: '',
    projectId: '',
    invoiceNumber: '',
    category: 'website_sale',
    description: '',
    amount: 1500,
    status: 'pending',
    dueDate: todayIso(),
    paidDate: '',
  });

  const stats = useMemo(() => {
    const collected = invoices
      .filter((i) => i.status === 'paid')
      .reduce((sum, i) => sum + i.amount, 0);
    const pending = invoices
      .filter((i) => i.status === 'pending')
      .reduce((sum, i) => sum + i.amount, 0);
    const overdue = invoices
      .filter((i) => i.status === 'overdue')
      .reduce((sum, i) => sum + i.amount, 0);
    const mrr = subscriptions
      .filter((s) => s.status === 'active')
      .reduce((sum, s) => sum + s.monthlyAmount, 0);

    const byMonthMap = new Map<string, { paid: number; pending: number }>();
    for (const inv of invoices) {
      const monthKey = (inv.paidDate || inv.dueDate).slice(0, 7);
      const entry = byMonthMap.get(monthKey) || { paid: 0, pending: 0 };
      if (inv.status === 'paid') entry.paid += inv.amount;
      else if (inv.status === 'pending' || inv.status === 'overdue') entry.pending += inv.amount;
      byMonthMap.set(monthKey, entry);
    }

    const monthlySummaries = Array.from(byMonthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6);

    const maxMonthTotal = Math.max(
      1,
      ...monthlySummaries.map(([, val]) => val.paid + val.pending)
    );

    return { collected, pending, overdue, mrr, monthlySummaries, maxMonthTotal };
  }, [invoices, subscriptions]);

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && inv.category !== categoryFilter) return false;
      return true;
    });
  }, [invoices, statusFilter, categoryFilter]);

  function openNewModal() {
    const firstClient = clients[0];
    const nextNum = `${invoicePrefix}${1040 + invoices.length + 1}`;
    setEditing(null);
    setFormError(null);
    setForm({
      clientId: firstClient?.id || '',
      clientName: firstClient?.businessName || '',
      projectId: '',
      invoiceNumber: nextNum,
      category: 'website_sale',
      description: '',
      amount: 1500,
      status: 'pending',
      dueDate: todayIso(),
      paidDate: '',
    });
    setModalOpen(true);
  }

  function openEditModal(inv: InvoiceRecord) {
    setEditing(inv);
    setFormError(null);
    setForm({
      clientId: inv.clientId,
      clientName: inv.clientName,
      projectId: inv.projectId,
      invoiceNumber: inv.invoiceNumber,
      category: inv.category,
      description: inv.description,
      amount: inv.amount,
      status: inv.status,
      dueDate: inv.dueDate,
      paidDate: inv.paidDate,
    });
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = invoiceInputSchema.safeParse({
      ...form,
      amount: Number(form.amount),
      paidDate: form.status === 'paid' && !form.paidDate ? todayIso() : form.paidDate,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Please check invoice fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        await onUpdateInvoice(editing.id, parsed.data);
      } else {
        await onCreateInvoice(parsed.data);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      setSubmitting(false);
    }
  }

  async function markPaid(inv: InvoiceRecord) {
    await onUpdateInvoice(inv.id, {
      clientId: inv.clientId,
      clientName: inv.clientName,
      projectId: inv.projectId,
      invoiceNumber: inv.invoiceNumber,
      category: inv.category,
      description: inv.description,
      amount: inv.amount,
      status: 'paid',
      dueDate: inv.dueDate,
      paidDate: todayIso(),
    });
  }

  return (
    <div className="space-y-6">
      {/* Revenue KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Collected Revenue</div>
          <div className="text-2xl font-semibold text-[#D4AF37] font-mono tabular-nums mt-2">
            {formatCurrency(stats.collected, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">Paid invoices</div>
        </div>
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Monthly Recurring (MRR)</div>
          <div className="text-2xl font-semibold text-white font-mono tabular-nums mt-2">
            {formatCurrency(stats.mrr, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">Active maintenance plans</div>
        </div>
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Pending Invoices</div>
          <div className="text-2xl font-semibold text-amber-400 font-mono tabular-nums mt-2">
            {formatCurrency(stats.pending, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">Awaiting settlement</div>
        </div>
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Overdue Balance</div>
          <div className="text-2xl font-semibold text-red-400 font-mono tabular-nums mt-2">
            {formatCurrency(stats.overdue, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">Requires follow-up</div>
        </div>
      </div>

      {/* Monthly Summary Breakdown */}
      {stats.monthlySummaries.length > 0 && (
        <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-white">Monthly Billing Summary</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Paid vs. open invoice volume grouped by month
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#D4AF37] inline-block" />
                Paid
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500/80 inline-block" />
                Open
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 items-end">
            {stats.monthlySummaries.map(([month, val]) => {
              const paidPct = Math.round((val.paid / stats.maxMonthTotal) * 100);
              const pendingPct = Math.round((val.pending / stats.maxMonthTotal) * 100);
              return (
                <div key={month} className="space-y-2">
                  <div className="h-28 bg-[#08080A] border border-white/[0.06] rounded-lg p-2 flex flex-col justify-end gap-1">
                    {val.pending > 0 && (
                      <div
                        className="w-full rounded-xs bg-amber-500/80"
                        style={{ height: `${Math.max(8, pendingPct)}%` }}
                        title={`Open: ${formatCurrency(val.pending, currency)}`}
                      />
                    )}
                    {val.paid > 0 && (
                      <div
                        className="w-full rounded-xs bg-[#D4AF37]"
                        style={{ height: `${Math.max(8, paidPct)}%` }}
                        title={`Paid: ${formatCurrency(val.paid, currency)}`}
                      />
                    )}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-300">{month}</div>
                  <div className="text-xs font-mono tabular-nums text-slate-500">
                    {formatCurrency(val.paid + val.pending, currency)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Invoice Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#121216] border border-white/[0.08] rounded-lg overflow-x-auto">
            {(['all', ...INVOICE_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap ${
                  statusFilter === st ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | InvoiceCategory)}
            className="px-3 py-2 bg-[#121216] border border-white/[0.08] rounded-lg text-xs text-slate-200"
          >
            <option value="all">All Categories</option>
            {INVOICE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={clients.length === 0}
          onClick={openNewModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accentColor }}
        >
          <Plus className="w-4 h-4" />
          New Invoice
        </button>
      </div>

      {/* Invoices Table */}
      <div className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden">
        {filteredInvoices.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-base font-semibold text-white">No invoices found</h3>
            <p className="text-sm text-slate-400 mt-1.5">
              Issue invoices for website builds, monthly retainers, and feature add-ons.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="py-3.5 px-6">Invoice</th>
                  <th className="py-3.5 px-4">Client</th>
                  <th className="py-3.5 px-4">Category</th>
                  <th className="py-3.5 px-4">Due Date</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Amount</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {filteredInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-white/[0.02]">
                    <td className="py-4 px-6">
                      <div className="font-mono text-xs font-semibold text-white">{inv.invoiceNumber}</div>
                      <div className="text-xs text-slate-400 mt-0.5">{inv.description}</div>
                    </td>
                    <td className="py-4 px-4 text-slate-200">{inv.clientName}</td>
                    <td className="py-4 px-4 text-xs text-slate-300">{CATEGORY_LABELS[inv.category]}</td>
                    <td className="py-4 px-4 font-mono text-xs tabular-nums text-slate-300">{inv.dueDate}</td>
                    <td className="py-4 px-4">
                      <StatusText status={inv.status} />
                    </td>
                    <td className="py-4 px-4 text-right font-mono text-xs tabular-nums text-white font-medium">
                      {formatCurrency(inv.amount, currency)}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {inv.status !== 'paid' && inv.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => void markPaid(inv)}
                            title="Mark Paid"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#D4AF37] bg-[#D4AF37]/10 hover:bg-[#D4AF37]/20 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Paid
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(inv)}
                          aria-label={`Edit ${inv.invoiceNumber}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(inv);
                          }}
                          aria-label={`Delete ${inv.invoiceNumber}`}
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
        <div className="px-6 py-3 border-t border-white/[0.06] bg-[#0C0C0F] flex items-center gap-2 text-xs text-slate-500">
          <Shield className="w-3.5 h-3.5 shrink-0" />
          <span>Invoice ledger records billing amounts and statuses only. Payment card details are never collected or stored.</span>
        </div>
      </div>

      {/* Invoice Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Edit ${editing.invoiceNumber}` : 'Create Invoice'}
        subtitle="Record website sales, maintenance billing, and add-on invoices"
        maxWidthClass="max-w-xl"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Client *</label>
              <select
                required
                value={form.clientId}
                onChange={(e) => {
                  const cli = clients.find((c) => c.id === e.target.value);
                  setForm({ ...form, clientId: e.target.value, clientName: cli?.businessName || '' });
                }}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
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
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Linked Project</label>
              <select
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                <option value="">None</option>
                {projects
                  .filter((p) => !form.clientId || p.clientId === form.clientId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.title}</option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Invoice Number *</label>
              <input
                type="text"
                required
                maxLength={40}
                value={form.invoiceNumber}
                onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as InvoiceCategory })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                {INVOICE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Amount ({currency}) *</label>
              <input
                type="number"
                required
                min={0}
                max={10000000}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as InvoiceStatus })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                {INVOICE_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Due Date *</label>
              <input
                type="date"
                required
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Paid Date</label>
              <input
                type="date"
                value={form.paidDate}
                onChange={(e) => setForm({ ...form, paidDate: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Description *</label>
            <input
              type="text"
              required
              maxLength={300}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="e.g. Website launch milestone payment"
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
            />
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
              style={{ backgroundColor: accentColor }}
            >
              {submitting ? 'Saving...' : editing ? 'Save Invoice' : 'Issue Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Invoice"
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
        <p className="text-sm text-slate-300">
          Remove invoice <strong className="text-white font-mono">{deleteTarget?.invoiceNumber}</strong>?
        </p>
        <div className="mt-6 flex justify-end gap-3">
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
            onClick={async () => {
              if (!deleteTarget) return;
              setDeleteError(null);
              setSubmitting(true);
              try {
                await onDeleteInvoice(deleteTarget.id, deleteTarget.invoiceNumber);
                setDeleteTarget(null);
              } catch (err) {
                setDeleteError(err instanceof Error ? err.message : 'Unable to delete invoice.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-red-500 text-white cursor-pointer"
          >
            {submitting ? 'Deleting...' : 'Delete Invoice'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { MessageSquarePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import { formatCurrency } from '../lib/format.ts';
import {
  SUBSCRIPTION_STATUSES,
  subscriptionInputSchema,
  UPDATE_PRIORITIES,
  UPDATE_STATUSES,
  updateRequestInputSchema,
  type ClientRecord,
  type CurrencyCode,
  type SubscriptionInput,
  type SubscriptionRecord,
  type SubscriptionStatus,
  type UpdatePriority,
  type UpdateRequestInput,
  type UpdateRequestRecord,
  type UpdateStatus,
} from '../shared/validation.ts';
import { Modal } from './Modal.tsx';
import { StatusText } from './StatusText.tsx';

interface MaintenanceViewProps {
  subscriptions: SubscriptionRecord[];
  clients: ClientRecord[];
  currency: CurrencyCode;
  accentColor: string;
  currentUserUid: string;
  isPrimaryAdmin: boolean;
  onCreateSubscription: (input: SubscriptionInput) => Promise<void>;
  onUpdateSubscription: (id: string, input: SubscriptionInput) => Promise<void>;
  onDeleteSubscription: (id: string, clientName: string) => Promise<void>;
  onCreateUpdateRequest: (input: UpdateRequestInput) => Promise<void>;
  onUpdateRequestStatus: (params: {
    subscriptionId: string;
    requestId: string;
    title: string;
    details: string;
    priority: UpdatePriority;
    status: UpdateStatus;
  }) => Promise<void>;
}

function nextMonthIso(): string {
  const d = new Date(Date.now() + 30 * 86400000);
  return d.toISOString().slice(0, 10);
}

export function MaintenanceView({
  subscriptions,
  clients,
  currency,
  accentColor,
  currentUserUid,
  isPrimaryAdmin,
  onCreateSubscription,
  onUpdateSubscription,
  onDeleteSubscription,
  onCreateUpdateRequest,
  onUpdateRequestStatus,
}: MaintenanceViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SubscriptionRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SubscriptionRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState<SubscriptionInput>({
    clientId: '',
    clientName: '',
    planName: 'Care & Hosting Retainer',
    monthlyAmount: 149,
    renewalDate: nextMonthIso(),
    status: 'active',
    updateRequestsCount: 0,
    lastUpdateNote: '',
  });

  // Update Requests Subcollection Modal state
  const [activeSub, setActiveSub] = useState<SubscriptionRecord | null>(null);
  const [requests, setRequests] = useState<UpdateRequestRecord[]>([]);
  const [reqTitle, setReqTitle] = useState('');
  const [reqDetails, setReqDetails] = useState('');
  const [reqPriority, setReqPriority] = useState<UpdatePriority>('normal');
  const [reqError, setReqError] = useState<string | null>(null);
  const [reqBusy, setReqBusy] = useState(false);

  useEffect(() => {
    if (!activeSub) {
      setRequests([]);
      return;
    }
    const path = `subscriptions/${activeSub.id}/updateRequests`;
    const q = isPrimaryAdmin
      ? query(collection(db, 'subscriptions', activeSub.id, 'updateRequests'), orderBy('createdAt', 'desc'))
      : query(
          collection(db, 'subscriptions', activeSub.id, 'updateRequests'),
          where('authorizedUids', 'array-contains', currentUserUid)
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UpdateRequestRecord, 'id'>),
        }));
        if (!isPrimaryAdmin) {
          docs.sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        }
        setRequests(docs);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return () => unsub();
  }, [activeSub, currentUserUid, isPrimaryAdmin]);

  const summary = useMemo(() => {
    const activePlans = subscriptions.filter((s) => s.status === 'active');
    const mrr = activePlans.reduce((sum, s) => sum + s.monthlyAmount, 0);
    const totalRequests = subscriptions.reduce((sum, s) => sum + (s.updateRequestsCount || 0), 0);
    return { activeCount: activePlans.length, mrr, totalRequests };
  }, [subscriptions]);

  function openNewModal() {
    const firstClient = clients[0];
    setEditing(null);
    setFormError(null);
    setForm({
      clientId: firstClient?.id || '',
      clientName: firstClient?.businessName || '',
      planName: 'Care & Hosting Retainer',
      monthlyAmount: 149,
      renewalDate: nextMonthIso(),
      status: 'active',
      updateRequestsCount: 0,
      lastUpdateNote: '',
    });
    setModalOpen(true);
  }

  function openEditModal(sub: SubscriptionRecord) {
    setEditing(sub);
    setFormError(null);
    setForm({
      clientId: sub.clientId,
      clientName: sub.clientName,
      planName: sub.planName,
      monthlyAmount: sub.monthlyAmount,
      renewalDate: sub.renewalDate,
      status: sub.status,
      updateRequestsCount: sub.updateRequestsCount,
      lastUpdateNote: sub.lastUpdateNote,
    });
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = subscriptionInputSchema.safeParse({
      ...form,
      monthlyAmount: Number(form.monthlyAmount),
      updateRequestsCount: Number(form.updateRequestsCount),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Check subscription fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        await onUpdateSubscription(editing.id, parsed.data);
      } else {
        await onCreateSubscription(parsed.data);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save subscription.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSub) return;
    setReqError(null);

    const parsed = updateRequestInputSchema.safeParse({
      subscriptionId: activeSub.id,
      title: reqTitle,
      details: reqDetails,
      priority: reqPriority,
      status: 'open',
    });

    if (!parsed.success) {
      setReqError(parsed.error.issues[0]?.message || 'Check update request fields.');
      return;
    }

    setReqBusy(true);
    try {
      await onCreateUpdateRequest(parsed.data);
      setReqTitle('');
      setReqDetails('');
      setReqPriority('normal');
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Unable to log update request.');
    } finally {
      setReqBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="grid grid-cols-3 gap-4 flex-1 max-w-2xl">
          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">Active Plans</div>
            <div className="text-xl font-semibold text-white font-mono tabular-nums mt-1">
              {summary.activeCount}
            </div>
          </div>
          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">Monthly Retainers</div>
            <div className="text-xl font-semibold text-[#D4AF37] font-mono tabular-nums mt-1">
              {formatCurrency(summary.mrr, currency)}
            </div>
          </div>
          <div className="bg-[#121216] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">Logged Updates</div>
            <div className="text-xl font-semibold text-white font-mono tabular-nums mt-1">
              {summary.totalRequests}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={clients.length === 0}
          onClick={openNewModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
          style={{ backgroundColor: accentColor }}
        >
          <Plus className="w-4 h-4" />
          Add Care Plan
        </button>
      </div>

      {/* Subscriptions Table */}
      <div className="bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden">
        {subscriptions.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-base font-semibold text-white">No maintenance plans yet</h3>
            <p className="text-sm text-slate-400 mt-1.5">
              Track monthly hosting, SSL monitoring, renewal dates, and client content update requests.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="py-3.5 px-6">Client &amp; Plan</th>
                  <th className="py-3.5 px-4">Monthly</th>
                  <th className="py-3.5 px-4">Renewal Date</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Latest Update</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {subscriptions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-white/[0.02]">
                    <td className="py-4 px-6">
                      <div className="font-medium text-white">{sub.clientName}</div>
                      <div className="text-xs text-slate-400 mt-0.5">{sub.planName}</div>
                    </td>
                    <td className="py-4 px-4 font-mono text-xs tabular-nums text-[#D4AF37] font-medium">
                      {formatCurrency(sub.monthlyAmount, currency)}/mo
                    </td>
                    <td className="py-4 px-4 font-mono text-xs tabular-nums text-slate-300">
                      {sub.renewalDate}
                    </td>
                    <td className="py-4 px-4">
                      <StatusText status={sub.status} />
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-400 max-w-xs truncate">
                      {sub.lastUpdateNote || 'No update notes'}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveSub(sub)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          Updates ({sub.updateRequestsCount || 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(sub)}
                          aria-label={`Edit ${sub.planName}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(sub);
                          }}
                          aria-label={`Delete ${sub.planName}`}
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

      {/* Subscription Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Edit Care Plan — ${editing.clientName}` : 'Create Maintenance Plan'}
        maxWidthClass="max-w-lg"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
              {formError}
            </div>
          )}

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
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Plan Name *</label>
            <input
              type="text"
              required
              maxLength={100}
              value={form.planName}
              onChange={(e) => setForm({ ...form, planName: e.target.value })}
              className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Monthly ({currency})</label>
              <input
                type="number"
                required
                min={0}
                value={form.monthlyAmount}
                onChange={(e) => setForm({ ...form, monthlyAmount: Number(e.target.value) })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Renewal Date</label>
              <input
                type="date"
                required
                value={form.renewalDate}
                onChange={(e) => setForm({ ...form, renewalDate: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as SubscriptionStatus })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                {SUBSCRIPTION_STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Maintenance Note</label>
            <input
              type="text"
              maxLength={500}
              value={form.lastUpdateNote}
              onChange={(e) => setForm({ ...form, lastUpdateNote: e.target.value })}
              placeholder="Included hours, SSL status, hosting notes..."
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
              {submitting ? 'Saving...' : editing ? 'Save Plan' : 'Create Plan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Update Requests Subcollection Modal */}
      <Modal
        open={Boolean(activeSub)}
        title={activeSub ? `Update Requests — ${activeSub.clientName}` : 'Update Requests'}
        subtitle={activeSub ? activeSub.planName : undefined}
        maxWidthClass="max-w-2xl"
        onClose={() => setActiveSub(null)}
      >
        {activeSub && (
          <div className="space-y-6">
            <form onSubmit={handleAddRequest} className="bg-[#08080A] border border-white/[0.08] rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-white">Log New Update Request</div>
              {reqError && (
                <div className="text-xs text-red-400">{reqError}</div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={reqTitle}
                  onChange={(e) => setReqTitle(e.target.value)}
                  placeholder="Request title (e.g. Update holiday hours)"
                  className="sm:col-span-2 px-3 py-2 bg-[#121216] border border-white/10 rounded-lg text-xs text-white"
                />
                <select
                  value={reqPriority}
                  onChange={(e) => setReqPriority(e.target.value as UpdatePriority)}
                  className="px-3 py-2 bg-[#121216] border border-white/10 rounded-lg text-xs text-white"
                >
                  {UPDATE_PRIORITIES.map((p) => (
                    <option key={p} value={p}>{p} priority</option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                required
                maxLength={1500}
                value={reqDetails}
                onChange={(e) => setReqDetails(e.target.value)}
                placeholder="Describe requested content, photo, or layout changes..."
                className="w-full px-3 py-2 bg-[#121216] border border-white/10 rounded-lg text-xs text-white"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={reqBusy}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
                  style={{ backgroundColor: accentColor }}
                >
                  {reqBusy ? 'Logging...' : 'Log Request'}
                </button>
              </div>
            </form>

            <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden">
              {requests.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No update requests logged for this plan yet.
                </div>
              ) : (
                requests.map((req) => (
                  <div key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">{req.title}</div>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">{req.details}</p>
                      <div className="flex items-center gap-3 mt-2">
                        <StatusText status={req.priority} />
                        <StatusText status={req.status} />
                      </div>
                    </div>
                    <select
                      value={req.status}
                      onChange={(e) =>
                        void onUpdateRequestStatus({
                          subscriptionId: activeSub.id,
                          requestId: req.id,
                          title: req.title,
                          details: req.details,
                          priority: req.priority,
                          status: e.target.value as UpdateStatus,
                        })
                      }
                      className="px-2.5 py-1.5 bg-[#08080A] border border-white/10 rounded-lg text-xs text-slate-200 shrink-0"
                    >
                      {UPDATE_STATUSES.map((st) => (
                        <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Maintenance Plan"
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
          Remove maintenance plan for <strong className="text-white">{deleteTarget?.clientName}</strong>?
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
                await onDeleteSubscription(deleteTarget.id, deleteTarget.clientName);
                setDeleteTarget(null);
              } catch (err) {
                setDeleteError(err instanceof Error ? err.message : 'Unable to delete maintenance plan.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-red-500 text-white cursor-pointer"
          >
            {submitting ? 'Deleting...' : 'Delete Plan'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

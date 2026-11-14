import { CheckCircle2, ShieldCheck, UserPlus } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  agencySettingsInputSchema,
  CURRENCIES,
  type AdminRecord,
  type AgencySettingsInput,
  type AgencySettingsRecord,
  type CurrencyCode,
} from '../shared/validation.ts';
import { StatusText } from './StatusText.tsx';

interface SettingsViewProps {
  settings: AgencySettingsRecord | null;
  admins: AdminRecord[];
  currentUser: {
    uid: string;
    email: string;
    displayName: string;
  };
  onSaveSettings: (input: AgencySettingsInput) => Promise<void>;
  onAddAdmin: (params: { targetUid: string; targetEmail: string; targetName: string }) => Promise<void>;
  onToggleAdmin: (admin: AdminRecord) => Promise<void>;
}

const ACCENT_PRESETS = ['#D4AF37', '#F59E0B', '#10B981', '#38BDF8', '#F43F5E'];

export function SettingsView({
  settings,
  admins,
  currentUser,
  onSaveSettings,
  onAddAdmin,
  onToggleAdmin,
}: SettingsViewProps) {
  const [form, setForm] = useState<AgencySettingsInput>({
    agencyName: settings?.agencyName || 'Twin Scorpion Digital',
    tagline: settings?.tagline || 'Web systems for modern small businesses.',
    supportEmail: settings?.supportEmail || currentUser.email,
    phone: settings?.phone || '',
    website: settings?.website || '',
    address: settings?.address || '',
    accentColor: settings?.accentColor || '#D4AF37',
    defaultCurrency: settings?.defaultCurrency || 'USD',
    invoicePrefix: settings?.invoicePrefix || 'INV-',
  });

  useEffect(() => {
    if (settings) {
      setForm({
        agencyName: settings.agencyName,
        tagline: settings.tagline,
        supportEmail: settings.supportEmail,
        phone: settings.phone,
        website: settings.website,
        address: settings.address,
        accentColor: settings.accentColor,
        defaultCurrency: settings.defaultCurrency,
        invoicePrefix: settings.invoicePrefix,
      });
    }
  }, [settings]);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [newUid, setNewUid] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSavedNotice(false);

    const parsed = agencySettingsInputSchema.safeParse(form);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Check settings fields.');
      return;
    }

    setSaving(true);
    try {
      await onSaveSettings(parsed.data);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddAdmin(e: React.FormEvent) {
    e.preventDefault();
    setAdminError(null);
    if (!newUid.trim() || !newEmail.trim() || !newName.trim()) {
      setAdminError('Provide the user’s Firebase UID, verified email, and display name.');
      return;
    }

    setAdminBusy(true);
    try {
      await onAddAdmin({
        targetUid: newUid.trim(),
        targetEmail: newEmail.trim(),
        targetName: newName.trim(),
      });
      setNewUid('');
      setNewEmail('');
      setNewName('');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to add administrator.');
    } finally {
      setAdminBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
      {/* Agency Profile & Branding */}
      <section className="xl:col-span-2 bg-[#121216] border border-white/[0.08] rounded-xl p-6">
        <div className="pb-4 mb-6 border-b border-white/[0.08]">
          <h2 className="text-base font-semibold text-white">Agency Profile &amp; Branding</h2>
          <p className="text-xs text-slate-400 mt-1">
            Customize your agency identity, sidebar branding, currency, and invoice numbering.
          </p>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Agency Name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.agencyName}
                onChange={(e) => setForm({ ...form, agencyName: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Tagline</label>
              <input
                type="text"
                maxLength={200}
                value={form.tagline}
                onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Support Email</label>
              <input
                type="email"
                maxLength={200}
                value={form.supportEmail}
                onChange={(e) => setForm({ ...form, supportEmail: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Phone</label>
              <input
                type="text"
                maxLength={40}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Agency Website</label>
              <input
                type="text"
                maxLength={200}
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Business Address</label>
              <input
                type="text"
                maxLength={240}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Currency</label>
              <select
                value={form.defaultCurrency}
                onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value as CurrencyCode })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Invoice Prefix</label>
              <input
                type="text"
                required
                maxLength={12}
                value={form.invoicePrefix}
                onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                className="w-full px-3.5 py-2 bg-[#08080A] border border-white/10 rounded-lg text-sm text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">Brand Accent Color</label>
            <div className="flex flex-wrap items-center gap-3">
              {ACCENT_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setForm({ ...form, accentColor: hex })}
                  aria-label={`Select accent color ${hex}`}
                  className={`w-8 h-8 rounded-lg border-2 cursor-pointer transition-transform ${
                    form.accentColor.toLowerCase() === hex.toLowerCase()
                      ? 'border-white scale-105'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                type="color"
                value={form.accentColor}
                onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
                className="w-9 h-8 p-0.5 bg-[#08080A] border border-white/10 rounded-lg cursor-pointer"
              />
              <span className="text-xs font-mono text-slate-400">{form.accentColor}</span>
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-4">
            <div className="text-xs text-[#D4AF37] flex items-center gap-1.5">
              {savedNotice && (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Agency settings saved to Firestore</span>
                </>
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
              style={{ backgroundColor: form.accentColor }}
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </section>

      {/* Account & Authorized Administrators */}
      <div className="space-y-6">
        <section className="bg-[#121216] border border-white/[0.08] rounded-xl p-6">
          <div className="flex items-center gap-2 text-[#D4AF37] text-xs font-medium mb-2">
            <ShieldCheck className="w-4 h-4" />
            <span>Authenticated Session</span>
          </div>
          <div className="text-sm font-semibold text-white">{currentUser.displayName}</div>
          <div className="text-xs font-mono text-slate-400 mt-1 break-all">{currentUser.email}</div>
          <div className="mt-3 pt-3 border-t border-white/[0.06] text-xs text-slate-500 font-mono break-all">
            UID: {currentUser.uid}
          </div>
        </section>

        <section className="bg-[#121216] border border-white/[0.08] rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Authorized Administrators</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Only verified accounts listed here may access agency data.
            </p>
          </div>

          <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-lg overflow-hidden">
            {admins.map((admin) => (
              <div key={admin.id} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{admin.displayName}</div>
                  <div className="text-xs font-mono text-slate-400 truncate">{admin.email}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <StatusText status={admin.active ? 'active' : 'paused'} />
                  {admin.uid !== currentUser.uid && (
                    <button
                      type="button"
                      onClick={() => void onToggleAdmin(admin)}
                      className="text-xs px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 cursor-pointer"
                    >
                      {admin.active ? 'Pause' : 'Enable'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddAdmin} className="pt-2 space-y-2.5">
            <div className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              <span>Authorize Additional Admin</span>
            </div>
            {adminError && <div className="text-xs text-red-400">{adminError}</div>}
            <input
              type="text"
              placeholder="Firebase Auth UID"
              value={newUid}
              onChange={(e) => setNewUid(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#08080A] border border-white/10 rounded-lg text-xs text-white font-mono"
            />
            <input
              type="email"
              placeholder="Admin Google email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#08080A] border border-white/10 rounded-lg text-xs text-white"
            />
            <input
              type="text"
              placeholder="Display name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#08080A] border border-white/10 rounded-lg text-xs text-white"
            />
            <button
              type="submit"
              disabled={adminBusy}
              className="w-full py-2 rounded-lg text-xs font-medium bg-white/[0.08] hover:bg-white/[0.12] text-white cursor-pointer"
            >
              {adminBusy ? 'Authorizing...' : 'Add Admin'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

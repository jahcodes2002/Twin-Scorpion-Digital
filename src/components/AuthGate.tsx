import { LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { useState } from 'react';
import { auth, googleProvider } from '../lib/firebase.ts';

interface AuthGateProps {
  mode: 'signin' | 'unauthorized';
  userEmail?: string | null;
  userUid?: string | null;
  unverifiedEmail?: boolean;
  agencyName: string;
}

export function AuthGate({
  mode,
  userEmail,
  userUid,
  unverifiedEmail,
  agencyName,
}: AuthGateProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogleSignIn() {
    setBusy(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut(auth);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="min-h-screen bg-[#08080A] text-slate-100 flex items-center justify-center p-6"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 70% 45% at 50% 0%, rgba(212, 175, 55, 0.1), transparent)',
      }}
    >
      <div className="w-full max-w-md bg-[#121216] border border-[#D4AF37]/20 rounded-xl p-8">
        <div className="mb-8">
          <div className="text-xs font-mono text-[#D4AF37] tracking-wide mb-2">
            Agency Operations Console
          </div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{agencyName}</h1>
          <p className="text-sm text-slate-400 mt-2 leading-relaxed">
            {mode === 'signin'
              ? 'Sign in with an authorized administrator Google account to manage clients, website builds, templates, and recurring maintenance.'
              : unverifiedEmail
              ? 'Your account email is not verified. Firestore security rules require a verified email address.'
              : 'Your Google account is authenticated, but it is not on the authorized administrator list for this agency workspace.'}
          </p>
        </div>

        {mode === 'unauthorized' && (
          <div className="mb-6 p-4 rounded-lg bg-red-500/10 border border-red-500/20 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="text-sm min-w-0">
              <div className="font-medium text-red-300">Access Restricted</div>
              <div className="text-slate-300 mt-1 break-all">
                Signed in as <span className="font-mono text-xs">{userEmail || 'unknown'}</span>. Contact the primary administrator to grant access.
              </div>
              {userUid && (
                <div className="text-slate-400 mt-2 text-xs font-mono break-all">
                  UID: {userUid}
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="mb-6 p-3.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300">
            {error}
          </div>
        )}

        {mode === 'signin' ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg bg-[#D4AF37] hover:bg-[#E2C15A] disabled:opacity-60 text-black font-semibold text-sm transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            {busy ? 'Authenticating...' : 'Sign in with Google'}
          </button>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-100 font-medium text-sm transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Switch Account
            </button>
          </div>
        )}

        <div className="mt-6 pt-5 border-t border-white/[0.06] text-xs text-slate-500 flex items-center justify-between">
          <span>Firebase Auth &amp; Cloud Firestore</span>
          <span>Admin Access Only</span>
        </div>
      </div>
    </div>
  );
}

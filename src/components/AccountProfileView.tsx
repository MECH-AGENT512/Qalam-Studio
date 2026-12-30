import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  GraduationCap,
  KeyRound,
  LogOut,
  MailCheck,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import {
  getNativeBackendUrl,
  isNativeCapacitor,
  setNativeBackendUrl,
} from '../lib/apiBase';
import { useAuthEntitlement } from '../hooks/useAuthEntitlement';
import {
  COUNTRIES_PAYMENT_CATALOG,
  EDUCATION_LEVELS,
  getCountryPaymentConfig,
} from '../lib/plans';
import type { EducationLevel } from '../types';

interface AccountProfileViewProps {
  onOpenPlans: () => void;
  onOpenAdmin: () => void;
}

export const AccountProfileView: React.FC<AccountProfileViewProps> = ({
  onOpenPlans,
  onOpenAdmin,
}) => {
  const {
    user,
    authReady,
    isAdmin,
    profile,
    privateBilling,
    entitlement,
    effectivePlan,
    allowedTools,
    isSuspended,
    myPayments,
    authError,
    clearAuthError,
    loginWithGoogle,
    loginWithEmail,
    resetPassword,
    registerWithEmail,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    saveProfileAndBilling,
  } = useAuthEntitlement();

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fullName, setFullName] = useState('');
  const [country, setCountry] = useState('Pakistan');
  const [educationLevel, setEducationLevel] = useState<EducationLevel>('Undergraduate');
  const [institution, setInstitution] = useState('');
  const [address, setAddress] = useState('');
  const [preferredPaymentMethod, setPreferredPaymentMethod] = useState(
    COUNTRIES_PAYMENT_CATALOG[0].methods[0].label
  );
  const [paymentAccountHint, setPaymentAccountHint] = useState('');

  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [serverUrlInput, setServerUrlInput] = useState(() => getNativeBackendUrl());
  const nativeAndroid = isNativeCapacitor();

  const countryConfig = useMemo(() => getCountryPaymentConfig(country), [country]);

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName || '');
      setCountry(profile.country || 'Pakistan');
      setEducationLevel(profile.educationLevel || 'Undergraduate');
      setInstitution(profile.institution || '');
    }
    if (privateBilling) {
      setAddress(privateBilling.address || '');
      setPreferredPaymentMethod(
        privateBilling.preferredPaymentMethod || countryConfig.methods[0]?.label || ''
      );
      setPaymentAccountHint(privateBilling.paymentAccountHint || '');
    }
  }, [profile, privateBilling]);

  const handleCountryChange = (nextCountry: string) => {
    setCountry(nextCountry);
    const nextCfg = getCountryPaymentConfig(nextCountry);
    if (nextCfg.methods.length > 0) {
      setPreferredPaymentMethod(nextCfg.methods[0].label);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError();
    setBusy(true);
    try {
      if (authMode === 'login') {
        await loginWithEmail(email, password);
      } else {
        if (!fullName.trim() || !institution.trim() || !address.trim()) {
          throw new Error('Please fill in your name, address, and university/school/job.');
        }
        await registerWithEmail(email, password, {
          fullName: fullName.trim(),
          country,
          educationLevel,
          institution: institution.trim(),
          address: address.trim(),
          preferredPaymentMethod,
          paymentAccountHint: paymentAccountHint.trim(),
        });
        setStatusMessage(
          'Account created! A verification link has been sent to your email. Verify your inbox, then tap Check Verification Status below.'
        );
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };
  
  const handleForgotPassword = async () => {
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError();
    if (!email.trim()) {
      setLocalError('Pehle upar apna email likho, phir Forgot password dabao.');
      return;
    }
    setBusy(true);
    try {
      await resetPassword(email);
      setStatusMessage('Password reset link tumhare email par bhej diya gaya hai. Inbox check karo.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Reset email nahi bheja gaya.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError();
    setBusy(true);
    try {
      await loginWithGoogle(
        authMode === 'register' && fullName.trim()
          ? {
              fullName: fullName.trim(),
              country,
              educationLevel,
              institution: institution.trim() || 'Independent / University',
              address: address.trim() || 'Pending street address',
              preferredPaymentMethod,
              paymentAccountHint: paymentAccountHint.trim(),
            }
          : undefined
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await saveProfileAndBilling({
        fullName: fullName.trim(),
        country,
        educationLevel,
        institution: institution.trim(),
        address: address.trim(),
        preferredPaymentMethod,
        paymentAccountHint: paymentAccountHint.trim(),
      });
      setStatusMessage('Profile and payment preferences saved securely.');
      setTimeout(() => setStatusMessage(null), 4000);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
        Loading account session...
      </div>
    );
  }

  // Signed-in but awaiting email verification
  if (user && !user.emailVerified) {
    return (
      <div className="max-w-xl mx-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
          <MailCheck className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Verify your email address
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            We sent a verification link to <span className="font-semibold text-slate-900 dark:text-slate-100">{user.email}</span>. Open your inbox, click the verification link, and return here to activate your profile and plans.
          </p>
        </div>

        {(localError || authError) && (
          <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
            {localError || authError}
          </div>
        )}
        {statusMessage && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {statusMessage}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setLocalError(null);
              try {
                const verified = await refreshVerificationStatus();
                if (!verified) {
                  setLocalError('Email is not verified yet. Please click the link sent to your email.');
                }
              } finally {
                setBusy(false);
              }
            }}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Check Verification Status</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await resendVerificationEmail();
                setStatusMessage('Verification email resent.');
              } catch (err) {
                setLocalError(err instanceof Error ? err.message : 'Could not resend email.');
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Resend Email
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Signed out -> Login or Create Account
  if (!user) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {authMode === 'login' ? 'Sign In to Qalam Studio' : 'Create Your Qalam Account'}
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Sync your student profile, purchase plans with country-local payments, and unlock Gemini AI tools.
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setLocalError(null);
                }}
                className={`px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  authMode === 'login'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setLocalError(null);
                }}
                className={`px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  authMode === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create Account
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 min-h-[48px] rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100 transition-colors cursor-pointer"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>Continue with Google Account</span>
          </button>

          <div className="relative flex items-center justify-center">
            <div className="w-full border-t border-slate-200 dark:border-slate-800" />
            <span className="px-3 bg-white dark:bg-slate-900 text-xs text-slate-400 shrink-0">
              or with email &amp; password
            </span>
          </div>

          <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@university.edu"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            
            {authMode === 'login' && (
  <button
    type="button"
    onClick={handleForgotPassword}
    className="text-xs font-medium text-blue-600 hover:underline"
  >
    Forgot password?
  </button>
)}

            {authMode === 'register' && (
              <div className="pt-2 space-y-4 border-t border-slate-100 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Ayesha Khan"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Country (sets payment methods)
                    </label>
                    <select
                      value={country}
                      onChange={(e) => handleCountryChange(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {COUNTRIES_PAYMENT_CATALOG.map((c) => (
                        <option key={c.code} value={c.country}>
                          {c.country} ({c.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Education Level
                    </label>
                    <select
                      value={educationLevel}
                      onChange={(e) => setEducationLevel(e.target.value as EducationLevel)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {EDUCATION_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      University / School / Job Title
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={140}
                      value={institution}
                      onChange={(e) => setInstitution(e.target.value)}
                      placeholder="e.g. NUST / FAST / Software Engineer"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Street Address &amp; City
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={240}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, sector, city"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Preferred Payment Method ({country})
                    </label>
                    <select
                      value={preferredPaymentMethod}
                      onChange={(e) => setPreferredPaymentMethod(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {countryConfig.methods.map((m) => (
                        <option key={m.id} value={m.label}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Wallet / Card / Bank Hint (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={paymentAccountHint}
                      onChange={(e) => setPaymentAccountHint(e.target.value)}
                      placeholder="e.g. Easypaisa 03XX / Visa ending 4242"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}

            {(localError || authError) && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                {localError || authError}
              </div>
            )}
            
                        {statusMessage && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                {statusMessage}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>
                {busy
                  ? 'Please wait...'
                  : authMode === 'login'
                    ? 'Sign In with Email'
                    : 'Create Account & Save Profile'}
              </span>
            </button>
          </form>
        </section>
      </div>
    );
  }

  // Signed In & Verified -> Active Plan Summary + Profile Editor + Payment Receipts
  return (
    <div className="space-y-6">
      {/* Top Active Membership Banner */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              {isAdmin ? <ShieldCheck className="w-6 h-6" /> : <UserIcon className="w-6 h-6" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                  {profile?.fullName || user.displayName || user.email}
                </h1>
                {isAdmin && (
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                    · Administrator
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                {user.email} · {effectivePlan.name} ({isSuspended ? 'Suspended' : 'Active'}) ·{' '}
                <span className="font-mono-tabular">{allowedTools.size}/12 AI Tools</span>
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Gemini Access: {effectivePlan.geminiAccessLabel} · Monthly Quota:{' '}
                <span className="font-mono-tabular">
                  {entitlement?.aiMonthlyLimit ?? effectivePlan.aiMonthlyLimit}
                </span>{' '}
                lectures/mo
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Admin Controls</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenPlans}
              className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Plans &amp; Upgrade</span>
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Complete Profile & Billing Preferences Form */}
        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="lg:col-span-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-blue-600" />
              <span>Student / Professional Profile &amp; Payment Preferences</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Your address and payment hint are stored in an owner-only private vault.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Verified Email
              </label>
              <input
                type="email"
                disabled
                value={user.email || ''}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/50 text-sm text-slate-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Education Level
              </label>
              <select
                value={educationLevel}
                onChange={(e) => setEducationLevel(e.target.value as EducationLevel)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {EDUCATION_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                University / School / Workplace
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="e.g. NUST Islamabad / Software Engineer"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Country
              </label>
              <select
                value={country}
                onChange={(e) => handleCountryChange(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {COUNTRIES_PAYMENT_CATALOG.map((c) => (
                  <option key={c.code} value={c.country}>
                    {c.country} ({c.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Address
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="text"
                  required
                  maxLength={240}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, area, city"
                  className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Preferred Payment Method ({country})
              </label>
              <select
                value={preferredPaymentMethod}
                onChange={(e) => setPreferredPaymentMethod(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {countryConfig.methods.map((m) => (
                  <option key={m.id} value={m.label}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Account / Wallet Hint
              </label>
              <div className="relative">
                <CreditCard className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="text"
                  maxLength={120}
                  value={paymentAccountHint}
                  onChange={(e) => setPaymentAccountHint(e.target.value)}
                  placeholder="e.g. Easypaisa 0300 / Bank last 4"
                  className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {localError && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
              {localError}
            </div>
          )}
          {statusMessage && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {busy ? 'Saving...' : 'Save Profile & Billing Info'}
          </button>
        </form>

        {/* Right: User's Payment Submissions */}
        <section className="lg:col-span-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Payment Receipts &amp; Approvals
            </h2>
            <button
              type="button"
              onClick={onOpenPlans}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Upgrade Plan →
            </button>
          </div>

          {myPayments.length === 0 ? (
            <div className="py-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              No plan payments submitted yet. Pick Student, Research, or Pro Qalam Studio in Plans to pay using your country&apos;s local method.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myPayments.map((pay) => (
                <div key={pay.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 capitalize">
                      {pay.planId} Plan · {pay.amountDisplay}
                    </span>
                    <span
                      className={`text-xs font-semibold capitalize ${
                        pay.status === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : pay.status === 'rejected'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {pay.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {pay.country} · {pay.paymentMethod}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    Ref: {pay.transactionRef}
                  </div>
                  {pay.adminNote && (
                    <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 rounded-lg p-2 mt-1">
                      Admin Note: {pay.adminNote}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {nativeAndroid && (
        <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Android App Backend Server URL
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Used by the standalone Android APK for AI notes, Gemini tools, and Supabase sync. Leave default unless you host your own server.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="url"
              value={serverUrlInput}
              onChange={(e) => setServerUrlInput(e.target.value)}
              placeholder="https://your-backend.example.com"
              className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                setNativeBackendUrl(serverUrlInput);
                setStatusMessage('Backend server URL updated.');
                setTimeout(() => setStatusMessage(null), 2500);
              }}
              className="px-4 py-2 min-h-[42px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              Save Server URL
            </button>
          </div>
        </section>
      )}
    </div>
  );
};

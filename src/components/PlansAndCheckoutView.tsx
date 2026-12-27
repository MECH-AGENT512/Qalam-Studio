import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Globe2,
  Lock,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { copyTextSafe } from '../lib/apiBase';
import { useAuthEntitlement } from '../hooks/useAuthEntitlement';
import {
  ALL_TOOL_CATALOG,
  COUNTRIES_PAYMENT_CATALOG,
  formatPlanPriceForCountry,
  getCountryPaymentConfig,
  PLANS,
} from '../lib/plans';
import type { PaidPlanId } from '../types';

interface PlansAndCheckoutViewProps {
  onOpenAccount: () => void;
}

export const PlansAndCheckoutView: React.FC<PlansAndCheckoutViewProps> = ({ onOpenAccount }) => {
  const {
    user,
    profile,
    privateBilling,
    entitlement,
    payoutSettings,
    submitCountryPayment,
  } = useAuthEntitlement();

  const [selectedCountry, setSelectedCountry] = useState<string>(profile?.country || 'Pakistan');
  const [checkoutPlanId, setCheckoutPlanId] = useState<PaidPlanId | null>(null);
  const [selectedMethodId, setSelectedMethodId] = useState<string>('');
  const [transactionRef, setTransactionRef] = useState('');
  const [payerAccountHint, setPayerAccountHint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.country) setSelectedCountry(profile.country);
  }, [profile?.country]);

  useEffect(() => {
    if (privateBilling?.paymentAccountHint) {
      setPayerAccountHint(privateBilling.paymentAccountHint);
    }
  }, [privateBilling?.paymentAccountHint]);

  const countryCfg = useMemo(
    () => getCountryPaymentConfig(selectedCountry),
    [selectedCountry]
  );

  useEffect(() => {
    if (countryCfg.methods.length > 0) {
      setSelectedMethodId(countryCfg.methods[0].id);
    }
  }, [countryCfg]);

  const selectedMethod =
    countryCfg.methods.find((m) => m.id === selectedMethodId) || countryCfg.methods[0];

  const destinationInstruction = useMemo(() => {
    if (!selectedMethod) return '';
    if (selectedMethod.settlementRoute === 'pk_wallet') {
      return `${payoutSettings.pkMobileWallet} · Title: ${payoutSettings.accountTitle}`;
    }
    if (selectedMethod.settlementRoute === 'pk_raast') {
      return `Raast: ${payoutSettings.pkRaastId} · IBAN: ${payoutSettings.ibanOrAccount}`;
    }
    if (selectedMethod.settlementRoute === 'intl_handle') {
      return `${payoutSettings.intlHandle} · SWIFT: ${payoutSettings.swiftOrRouting}`;
    }
    return `${payoutSettings.bankName} · IBAN: ${payoutSettings.ibanOrAccount} (${payoutSettings.swiftOrRouting})`;
  }, [selectedMethod, payoutSettings]);

  const copyValue = async (key: string, val: string) => {
    const ok = await copyTextSafe(val);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutPlanId || !selectedMethod) return;
    if (!user || !user.emailVerified) {
      onOpenAccount();
      return;
    }
    if (transactionRef.trim().length < 3) {
      setCheckoutError('Please enter a valid transaction reference / TID from your payment receipt.');
      return;
    }

    setSubmitting(true);
    setCheckoutError(null);
    setCheckoutSuccess(null);
    try {
      const price = formatPlanPriceForCountry(checkoutPlanId, selectedCountry);
      await submitCountryPayment({
        planId: checkoutPlanId,
        country: selectedCountry,
        paymentMethod: selectedMethod.label,
        currency: price.currency,
        amountDisplay: price.amountDisplay,
        transactionRef: transactionRef.trim(),
        payerAccountHint: payerAccountHint.trim() || 'Provided on transfer',
        destinationBankLabel: destinationInstruction.slice(0, 160),
      });
      setTransactionRef('');
      setCheckoutSuccess(
        'Payment submitted for Admin verification. Your plan upgrades automatically as soon as Admin confirms bank settlement.'
      );
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Failed to submit payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const activePlanId = entitlement?.planId || 'free';

  return (
    <div className="space-y-8">
      {/* Header + Country Currency Selector */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Purchase Plans &amp; Gemini AI Access Matrix
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Compare Free, Student, Research, and Pro Qalam Studio across Gemini AI models, lecture quotas, and all 12 tools. Pay using any local method in your country directly to our verified settlement bank.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Globe2 className="w-4 h-4 text-blue-600" />
          <select
            aria-label="Select payment country"
            value={selectedCountry}
            onChange={(e) => setSelectedCountry(e.target.value)}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100"
          >
            {COUNTRIES_PAYMENT_CATALOG.map((c) => (
              <option key={c.code} value={c.country}>
                {c.country} ({c.currency})
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* 4 Purchase Plan Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {PLANS.map((plan) => {
          const price = formatPlanPriceForCountry(plan.id, selectedCountry);
          const isCurrent = user?.emailVerified && activePlanId === plan.id;
          const isPro = plan.id === 'pro';

          return (
            <div
              key={plan.id}
              className={`rounded-3xl border p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-sm ${
                isPro
                  ? 'bg-slate-900 text-slate-100 border-blue-500/60'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold">{plan.name}</h2>
                    {isCurrent && (
                      <span className="text-xs font-semibold text-emerald-500">Current</span>
                    )}
                  </div>
                  <p
                    className={`mt-1 text-xs leading-relaxed ${
                      isPro ? 'text-slate-300' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {plan.tagline}
                  </p>
                </div>

                <div>
                  <div className="text-2xl sm:text-3xl font-bold font-mono-tabular">
                    {price.amountDisplay}
                  </div>
                  <div
                    className={`mt-1 text-xs ${
                      isPro ? 'text-blue-300' : 'text-blue-600 dark:text-blue-400'
                    } font-medium`}
                  >
                    {plan.geminiAccessLabel}
                  </div>
                </div>

                <ul className="space-y-2 text-xs leading-relaxed">
                  {plan.highlights.map((hl, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isPro ? 'text-blue-400' : 'text-blue-600 dark:text-blue-400'
                        }`}
                      />
                      <span className={isPro ? 'text-slate-200' : 'text-slate-700 dark:text-slate-300'}>
                        {hl}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {plan.id === 'free' ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!user) onOpenAccount();
                  }}
                  className="w-full py-2.5 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {user ? (isCurrent ? 'Active Free Plan' : 'Included Free Tier') : 'Sign Up Free'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutPlanId(plan.id as PaidPlanId);
                    setCheckoutError(null);
                    setCheckoutSuccess(null);
                  }}
                  className={`w-full py-2.5 px-4 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                    isPro
                      ? 'bg-blue-600 hover:bg-blue-500 text-white'
                      : 'bg-slate-900 dark:bg-blue-600 hover:opacity-90 text-white'
                  }`}
                >
                  {isCurrent ? 'Renew / Switch Payment' : `Select ${plan.name}`}
                </button>
              )}
            </div>
          );
        })}
      </section>

      {/* Country-Specific Bank Settlement Checkout Panel */}
      {checkoutPlanId && (
        <section className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-blue-600/40 p-5 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                Country-Local Payment Checkout · {selectedCountry}
              </div>
              <h2 className="mt-0.5 text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                Pay for {PLANS.find((p) => p.id === checkoutPlanId)?.name} (
                {formatPlanPriceForCountry(checkoutPlanId, selectedCountry).amountDisplay})
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Choose any supported payment rail in {selectedCountry}. All funds settle directly into Qalam Studio&apos;s verified Admin bank account.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCheckoutPlanId(null)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              aria-label="Close checkout"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!user || !user.emailVerified ? (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                Sign in with a verified account first so your plan upgrade attaches directly to your profile.
              </div>
              <button
                type="button"
                onClick={onOpenAccount}
                className="px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                Sign In / Create Account
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Country Payment Methods + Bank Settlement Details */}
              <div className="lg:col-span-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    1. Choose {selectedCountry} Payment Method
                  </label>
                  <div className="space-y-2">
                    {countryCfg.methods.map((method) => {
                      const active = selectedMethod?.id === method.id;
                      return (
                        <button
                          key={method.id}
                          type="button"
                          onClick={() => setSelectedMethodId(method.id)}
                          className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {method.label}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {method.instructions}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Admin Receiving Bank / Wallet Card */}
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    <span>2. Send Payment to Receiving Bank Account</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                    <div>
                      <span className="font-medium text-slate-800 dark:text-slate-200">Account Title:</span>{' '}
                      {payoutSettings.accountTitle}
                    </div>
                    <div>
                      <span className="font-medium text-slate-800 dark:text-slate-200">Bank:</span>{' '}
                      {payoutSettings.bankName}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular break-all">
                        <strong className="font-sans text-slate-800 dark:text-slate-200">IBAN / Acc:</strong>{' '}
                        {payoutSettings.ibanOrAccount}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyValue('iban', payoutSettings.ibanOrAccount)}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedKey === 'iban' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    {selectedMethod?.settlementRoute === 'pk_wallet' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular">
                          <strong className="font-sans text-slate-800 dark:text-slate-200">PK Wallet:</strong>{' '}
                          {payoutSettings.pkMobileWallet}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyValue('pkWallet', payoutSettings.pkMobileWallet)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedKey === 'pkWallet' ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                    {selectedMethod?.settlementRoute === 'pk_raast' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular">
                          <strong className="font-sans text-slate-800 dark:text-slate-200">Raast ID:</strong>{' '}
                          {payoutSettings.pkRaastId}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyValue('raast', payoutSettings.pkRaastId)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedKey === 'raast' ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                    <div>
                      <span className="font-medium text-slate-800 dark:text-slate-200">SWIFT / Routing:</span>{' '}
                      <span className="font-mono-tabular">{payoutSettings.swiftOrRouting}</span>
                    </div>
                    <div>
                      <span className="font-medium text-slate-800 dark:text-slate-200">Global Remittance / Card Handle:</span>{' '}
                      {payoutSettings.intlHandle}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Transaction Reference Submission */}
              <form onSubmit={(e) => void handleSubmitPayment(e)} className="lg:col-span-6 space-y-4">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  3. Confirm Payment Reference
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Transaction ID / TID / Bank Reference
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={transactionRef}
                    onChange={(e) => setTransactionRef(e.target.value)}
                    placeholder="e.g. TID-8492019481 or SWIFT/UPI Ref"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Your Sender Account / Wallet Name or Number
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={payerAccountHint}
                    onChange={(e) => setPayerAccountHint(e.target.value)}
                    placeholder="e.g. Easypaisa 0300-XXXXXXX / Wise John D."
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                {checkoutError && (
                  <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                    {checkoutError}
                  </div>
                )}
                {checkoutSuccess && (
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{checkoutSuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>{submitting ? 'Submitting Receipt...' : 'Submit Payment for Approval'}</span>
                </button>
              </form>
            </div>
          )}
        </section>
      )}

      {/* Gemini API Key AI Access & 12-Tool Comparison Table */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-blue-600" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Gemini API Key AI Access &amp; 12-Tool Feature Matrix
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-3 pr-4 font-semibold">Capability / Tool</th>
                {PLANS.map((p) => (
                  <th key={p.id} className="py-3 px-3 font-semibold whitespace-nowrap">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                  Gemini API Model Tier
                </td>
                {PLANS.map((p) => (
                  <td key={p.id} className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">
                    {p.geminiModelTier}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                  AI Lecture Analyses / Month
                </td>
                {PLANS.map((p) => (
                  <td key={p.id} className="py-3 px-3 font-mono-tabular font-semibold">
                    {p.aiMonthlyLimit >= 1000 ? 'Unlimited (1000+)' : `${p.aiMonthlyLimit}/mo`}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                  Live Google Search Grounding
                </td>
                {PLANS.map((p) => (
                  <td key={p.id} className="py-3 px-3">
                    {p.liveSearchGrounding ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                  Unlocked AI Tools Count
                </td>
                {PLANS.map((p) => (
                  <td key={p.id} className="py-3 px-3 font-mono-tabular font-semibold">
                    {p.includedTools.length} / 12
                  </td>
                ))}
              </tr>
              {ALL_TOOL_CATALOG.map((tool) => (
                <tr key={tool.id}>
                  <td className="py-2.5 pr-4 text-slate-800 dark:text-slate-200">
                    <span className="font-mono-tabular text-xs text-slate-400 mr-2">
                      {tool.number}
                    </span>
                    {tool.name}
                  </td>
                  {PLANS.map((p) => {
                    const hasTool = p.includedTools.includes(tool.id);
                    return (
                      <td key={p.id} className="py-2.5 px-3">
                        {hasTool ? (
                          <Check className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-slate-300 dark:text-slate-700" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Search,
  ShieldCheck,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useAuthEntitlement } from '../hooks/useAuthEntitlement';
import { ALL_TOOL_CATALOG, getPlanDefinition, PLANS } from '../lib/plans';
import type { PaymentSubmission, PlanId, ToolId } from '../types';

type AdminSection = 'payments' | 'users' | 'bank';

export const AdminDashboardView: React.FC = () => {
  const {
    isAdmin,
    adminUsers,
    adminEntitlements,
    adminPayments,
    payoutSettings,
    adminReviewPayment,
    adminUpdateEntitlement,
    adminSavePayoutSettings,
  } = useAuthEntitlement();

  const [section, setSection] = useState<AdminSection>('payments');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Selected user permission editor draft
  const [editPlanId, setEditPlanId] = useState<PlanId>('free');
  const [editStatus, setEditStatus] = useState<'active' | 'suspended'>('active');
  const [editLimit, setEditLimit] = useState<number>(5);
  const [editCustomKey, setEditCustomKey] = useState<boolean>(false);
  const [editOverrides, setEditOverrides] = useState<ToolId[]>([]);
  const [editBlocked, setEditBlocked] = useState<ToolId[]>([]);

  // Bank settlement form state
  const [bankForm, setBankForm] = useState({
    accountTitle: payoutSettings.accountTitle,
    bankName: payoutSettings.bankName,
    ibanOrAccount: payoutSettings.ibanOrAccount,
    swiftOrRouting: payoutSettings.swiftOrRouting,
    pkMobileWallet: payoutSettings.pkMobileWallet,
    pkRaastId: payoutSettings.pkRaastId,
    intlHandle: payoutSettings.intlHandle,
    supportEmail: payoutSettings.supportEmail,
  });

  useEffect(() => {
    setBankForm({
      accountTitle: payoutSettings.accountTitle,
      bankName: payoutSettings.bankName,
      ibanOrAccount: payoutSettings.ibanOrAccount,
      swiftOrRouting: payoutSettings.swiftOrRouting,
      pkMobileWallet: payoutSettings.pkMobileWallet,
      pkRaastId: payoutSettings.pkRaastId,
      intlHandle: payoutSettings.intlHandle,
      supportEmail: payoutSettings.supportEmail,
    });
  }, [payoutSettings]);

  const selectedEntitlement = selectedUid ? adminEntitlements[selectedUid] : undefined;

  useEffect(() => {
    if (!selectedUid) return;
    const ent = adminEntitlements[selectedUid];
    setEditPlanId(ent?.planId || 'free');
    setEditStatus(ent?.accessStatus || 'active');
    setEditLimit(ent?.aiMonthlyLimit ?? getPlanDefinition(ent?.planId).aiMonthlyLimit);
    setEditCustomKey(Boolean(ent?.customApiKeyAllowed));
    setEditOverrides(ent?.toolOverrides || []);
    setEditBlocked(ent?.blockedTools || []);
  }, [selectedUid, adminEntitlements]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return adminUsers;
    return adminUsers.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.country.toLowerCase().includes(q) ||
        u.institution.toLowerCase().includes(q)
    );
  }, [adminUsers, searchQuery]);

  if (!isAdmin) {
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
        Administrator access is restricted to verified account enggsubhan51214@gmail.com.
      </div>
    );
  }

  const pendingPaymentsCount = adminPayments.filter((p) => p.status === 'pending').length;

  const handleReview = async (payment: PaymentSubmission, decision: 'approved' | 'rejected') => {
    setBusyId(payment.id);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await adminReviewPayment(payment, decision, adminNotes[payment.id] || '');
      setFeedback(
        decision === 'approved'
          ? `Approved ${payment.userName}'s ${payment.planId} payment and upgraded access.`
          : `Rejected payment ${payment.transactionRef}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleToolAccess = (toolId: ToolId) => {
    const baseIncluded = getPlanDefinition(editPlanId).includedTools.includes(toolId);
    const currentlyAllowed =
      (baseIncluded || editOverrides.includes(toolId)) && !editBlocked.includes(toolId);

    if (currentlyAllowed) {
      // Turn OFF
      setEditOverrides((prev) => prev.filter((id) => id !== toolId));
      if (baseIncluded) {
        setEditBlocked((prev) => Array.from(new Set([...prev, toolId])));
      }
    } else {
      // Turn ON
      setEditBlocked((prev) => prev.filter((id) => id !== toolId));
      if (!baseIncluded) {
        setEditOverrides((prev) => Array.from(new Set([...prev, toolId])));
      }
    }
  };

  const handleSaveUserEntitlement = async () => {
    if (!selectedUid) return;
    setBusyId(selectedUid);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await adminUpdateEntitlement(selectedUid, {
        planId: editPlanId,
        accessStatus: editStatus,
        toolOverrides: editOverrides,
        blockedTools: editBlocked,
        aiMonthlyLimit: editLimit,
        customApiKeyAllowed: editCustomKey,
      });
      setFeedback('Updated user plan & 12-tool access permissions.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update user permissions.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveBankSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('bank');
    setErrorMsg(null);
    setFeedback(null);
    try {
      await adminSavePayoutSettings(bankForm);
      setFeedback('Bank settlement details updated for all country checkouts.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save bank settings.');
    } finally {
      setBusyId(null);
    }
  };

  const selectedUserObj = adminUsers.find((u) => u.uid === selectedUid) || null;

  return (
    <div className="space-y-6">
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
              Admin Control Center
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verified Admin: enggsubhan51214@gmail.com · {adminUsers.length} Registered Users ·{' '}
              {pendingPaymentsCount} Pending Approvals
            </p>
          </div>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start md:self-auto">
          <button
            type="button"
            onClick={() => setSection('payments')}
            className={`flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
              section === 'payments'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>Payments ({pendingPaymentsCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('users')}
            className={`flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
              section === 'users'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Users &amp; 12 Tools</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('bank')}
            className={`flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
              section === 'bank'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Bank Payout</span>
          </button>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* 1. Country Payment Approvals */}
      {section === 'payments' && (
        <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Incoming Country-Specific Plan Payments
          </h2>

          {adminPayments.length === 0 ? (
            <div className="py-10 text-center text-xs sm:text-sm text-slate-500">
              No payment submissions yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {adminPayments.map((pay) => (
                <div key={pay.id} className="py-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {pay.userName} ({pay.userEmail})
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        Plan: <strong className="capitalize">{pay.planId}</strong> ·{' '}
                        <strong>{pay.amountDisplay}</strong> · {pay.country} ({pay.paymentMethod})
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
                        TID/Ref: {pay.transactionRef} · Sender: {pay.payerAccountHint}
                      </div>
                    </div>

                    <span
                      className={`text-xs font-semibold capitalize self-start ${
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

                  {pay.status === 'pending' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <input
                        type="text"
                        maxLength={300}
                        value={adminNotes[pay.id] || ''}
                        onChange={(e) =>
                          setAdminNotes((prev) => ({ ...prev, [pay.id]: e.target.value }))
                        }
                        placeholder="Optional approval/rejection note for user..."
                        className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={busyId === pay.id}
                        onClick={() => void handleReview(pay, 'approved')}
                        className="flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve &amp; Upgrade</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === pay.id}
                        onClick={() => void handleReview(pay, 'rejected')}
                        className="flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 2. Users & Individual 12-Tool Access Control */}
      {section === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search user by name, email, country..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
              {filteredUsers.map((u) => {
                const ent = adminEntitlements[u.uid];
                const isSelected = selectedUid === u.uid;
                return (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => setSelectedUid(u.uid)}
                    className={`w-full py-3 px-2.5 text-left rounded-xl transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {u.fullName}
                      </span>
                      <span className="text-xs font-mono-tabular capitalize text-blue-600 dark:text-blue-400 shrink-0">
                        {ent?.planId || 'free'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {u.email}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {u.country} · {u.educationLevel} · {u.institution}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="lg:col-span-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-5">
            {!selectedUserObj ? (
              <div className="py-12 text-center text-xs sm:text-sm text-slate-500">
                Select a user on the left to assign their plan, Gemini monthly quota, and individual access to any of the 12 AI tools.
              </div>
            ) : (
              <>
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {selectedUserObj.fullName} ({selectedUserObj.email})
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedUserObj.educationLevel} · {selectedUserObj.institution} ·{' '}
                    {selectedUserObj.country}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Assigned Plan
                    </label>
                    <select
                      value={editPlanId}
                      onChange={(e) => {
                        const nextPlan = e.target.value as PlanId;
                        setEditPlanId(nextPlan);
                        const planDef = getPlanDefinition(nextPlan);
                        setEditLimit(planDef.aiMonthlyLimit);
                        setEditCustomKey(planDef.customApiKeySupport);
                      }}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                    >
                      {PLANS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Account Status
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as 'active' | 'suspended')}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      AI Monthly Limit
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={editLimit}
                      onChange={(e) => setEditLimit(Number(e.target.value) || 0)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCustomKey}
                    onChange={(e) => setEditCustomKey(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Allow Priority Gemini API &amp; Live Web Grounding Access</span>
                </label>

                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Individual 12 AI Tools Permissions (Plan defaults + Admin overrides)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ALL_TOOL_CATALOG.map((tool) => {
                      const inPlan = getPlanDefinition(editPlanId).includedTools.includes(tool.id);
                      const isAllowed =
                        (inPlan || editOverrides.includes(tool.id)) &&
                        !editBlocked.includes(tool.id);
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => toggleToolAccess(tool.id)}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 min-h-[42px] rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            isAllowed
                              ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400'
                          }`}
                        >
                          <span className="truncate font-medium">
                            {tool.number}. {tool.name}
                          </span>
                          <span
                            className={`font-semibold shrink-0 ${
                              isAllowed ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                            }`}
                          >
                            {isAllowed ? 'Allowed' : 'Locked'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-slate-500">
                    Last updated by: {selectedEntitlement?.grantedBy || 'self-signup'}
                  </span>
                  <button
                    type="button"
                    disabled={busyId === selectedUserObj.uid}
                    onClick={() => void handleSaveUserEntitlement()}
                    className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    {busyId === selectedUserObj.uid ? 'Saving...' : 'Apply Permissions'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* 3. Admin Receiving Bank & Country Wallet Config */}
      {section === 'bank' && (
        <form
          onSubmit={(e) => void handleSaveBankSettings(e)}
          className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-5 max-w-3xl"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Receiving Bank &amp; Settlement Configuration
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              These destination details appear automatically to users when paying from any country so all transfers land in your bank account.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Bank Account Title
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={bankForm.accountTitle}
                onChange={(e) => setBankForm((p) => ({ ...p, accountTitle: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Bank Name
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={bankForm.bankName}
                onChange={(e) => setBankForm((p) => ({ ...p, bankName: e.target.value }))}
                placeholder="e.g. Meezan Bank / HBL / Wise USD"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                IBAN or Bank Account Number
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={bankForm.ibanOrAccount}
                onChange={(e) => setBankForm((p) => ({ ...p, ibanOrAccount: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                SWIFT / BIC / Routing Code
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={bankForm.swiftOrRouting}
                onChange={(e) => setBankForm((p) => ({ ...p, swiftOrRouting: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Pakistan Mobile Wallet (Easypaisa / JazzCash)
              </label>
              <input
                type="text"
                maxLength={80}
                value={bankForm.pkMobileWallet}
                onChange={(e) => setBankForm((p) => ({ ...p, pkMobileWallet: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Pakistan Raast ID / Phone
              </label>
              <input
                type="text"
                maxLength={80}
                value={bankForm.pkRaastId}
                onChange={(e) => setBankForm((p) => ({ ...p, pkRaastId: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                International Payment Handle (Wise / Payoneer / Card Link)
              </label>
              <input
                type="text"
                maxLength={120}
                value={bankForm.intlHandle}
                onChange={(e) => setBankForm((p) => ({ ...p, intlHandle: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Support &amp; Receipts Email
              </label>
              <input
                type="email"
                required
                maxLength={160}
                value={bankForm.supportEmail}
                onChange={(e) => setBankForm((p) => ({ ...p, supportEmail: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busyId === 'bank'}
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {busyId === 'bank' ? 'Saving...' : 'Save Bank Settlement Details'}
          </button>
        </form>
      )}
    </div>
  );
};

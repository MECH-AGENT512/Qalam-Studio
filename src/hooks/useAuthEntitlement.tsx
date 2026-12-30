import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  ALL_TOOL_CATALOG,
  DEFAULT_PAYOUT_SETTINGS,
  getPlanDefinition,
  resolveEffectiveTools,
} from '../lib/plans';
import {
  syncPaymentToSupabase,
  syncUserToSupabase,
  updateSupabasePaymentStatus,
} from '../lib/supabaseApi';
import type {
  EducationLevel,
  PaidPlanId,
  PaymentSubmission,
  PayoutPublicSettings,
  PlanDefinition,
  PlanId,
  ToolId,
  UserEntitlement,
  UserPrivateBilling,
  UserProfile,
} from '../types';

export interface ProfileDraftInput {
  fullName: string;
  country: string;
  educationLevel: EducationLevel;
  institution: string;
  address: string;
  preferredPaymentMethod: string;
  paymentAccountHint: string;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  profile: UserProfile | null;
  privateBilling: UserPrivateBilling | null;
  entitlement: UserEntitlement | null;
  effectivePlan: PlanDefinition;
  allowedTools: Set<ToolId>;
  isSuspended: boolean;
  payoutSettings: PayoutPublicSettings;
  myPayments: PaymentSubmission[];
  adminUsers: UserProfile[];
  adminEntitlements: Record<string, UserEntitlement>;
  adminPayments: PaymentSubmission[];
  authError: string | null;
  clearAuthError: () => void;
  loginWithGoogle: (draft?: Partial<ProfileDraftInput>) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, draft: ProfileDraftInput) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  logout: () => Promise<void>;
  saveProfileAndBilling: (draft: ProfileDraftInput) => Promise<void>;
  submitCountryPayment: (payload: {
    planId: PaidPlanId;
    country: string;
    paymentMethod: string;
    currency: string;
    amountDisplay: string;
    transactionRef: string;
    payerAccountHint: string;
    destinationBankLabel: string;
  }) => Promise<void>;
  adminReviewPayment: (
    payment: PaymentSubmission,
    decision: 'approved' | 'rejected',
    adminNote: string
  ) => Promise<void>;
  adminUpdateEntitlement: (
    targetUid: string,
    updates: {
      planId: PlanId;
      accessStatus: 'active' | 'suspended';
      toolOverrides: ToolId[];
      blockedTools: ToolId[];
      aiMonthlyLimit: number;
      customApiKeyAllowed: boolean;
    }
  ) => Promise<void>;
  adminSavePayoutSettings: (settings: Omit<PayoutPublicSettings, 'updatedAt'>) => Promise<void>;
  getAuthHeaders: () => Promise<Record<string, string>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PENDING_PROFILE_STORAGE_KEY = 'qalam_pending_profile_draft';

function clamp(val: string, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function formatAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Authentication Console. Please enable Email/Password provider or use Google Sign-In.';
  }
  if (msg.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Please switch to Sign In.';
  }
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
    return 'Invalid email or password.';
  }
  if (msg.includes('auth/weak-password')) {
    return 'Password must be at least 6 characters long.';
  }
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed before completing.';
  }
  if (
    msg.includes('auth/popup-blocked') ||
    msg.includes('auth/operation-not-supported-in-this-environment') ||
    msg.includes('auth/unauthorized-domain')
  ) {
    return 'Google popup sign-in is blocked inside this mobile WebView. Please use Email & Password Sign-In / Create Account below.';
  }
  if (msg.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  return msg;
}

function makePaymentId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `pay_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateBilling, setPrivateBilling] = useState<UserPrivateBilling | null>(null);
  const [entitlement, setEntitlement] = useState<UserEntitlement | null>(null);
  const [payoutSettings, setPayoutSettings] = useState<PayoutPublicSettings>(DEFAULT_PAYOUT_SETTINGS);
  const [myPayments, setMyPayments] = useState<PaymentSubmission[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [adminEntitlements, setAdminEntitlements] = useState<Record<string, UserEntitlement>>({});
  const [adminPayments, setAdminPayments] = useState<PaymentSubmission[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAdminDoc, setIsAdminDoc] = useState(false);

  const activeUnsubsRef = useRef<Unsubscribe[]>([]);
  const pendingDraftRef = useRef<Partial<ProfileDraftInput> | null>(null);

  const cleanupListeners = useCallback(() => {
    for (const unsub of activeUnsubsRef.current) {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
    }
    activeUnsubsRef.current = [];
  }, []);

  const isPrimaryAdmin = Boolean(
    user && user.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL
  );
  const isAdmin = isPrimaryAdmin || isAdminDoc;

  const bootstrapUserRecords = useCallback(
    async (firebaseUser: User, overrideDraft?: Partial<ProfileDraftInput>) => {
      if (!firebaseUser.emailVerified) return;

      let storedDraft: Partial<ProfileDraftInput> | null = overrideDraft || pendingDraftRef.current;
      if (!storedDraft) {
        try {
          const raw = sessionStorage.getItem(PENDING_PROFILE_STORAGE_KEY);
          if (raw) storedDraft = JSON.parse(raw) as Partial<ProfileDraftInput>;
        } catch {
          // ignore
        }
      }

      const userRef = doc(db, 'users', firebaseUser.uid);
      let existingUserSnap;
      try {
        existingUserSnap = await getDoc(userRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
      }

      const email = clamp(firebaseUser.email || '', 160);
      const isCreatorAdmin = email.toLowerCase() === ADMIN_EMAIL;

      if (!existingUserSnap.exists()) {
        const fullName = clamp(
          storedDraft?.fullName || firebaseUser.displayName || email.split('@')[0] || 'Qalam Member',
          120
        );
        const country = clamp(storedDraft?.country || 'Pakistan', 80);
        const educationLevel: EducationLevel = storedDraft?.educationLevel || 'Undergraduate';
        const institution = clamp(storedDraft?.institution || 'Independent / University', 140);
        const address = clamp(storedDraft?.address || 'Pending street address', 240);
        const preferredPaymentMethod = clamp(
          storedDraft?.preferredPaymentMethod || 'Raast / IBFT Bank Transfer (HBL, Meezan, UBL, Alfalah)',
          80
        );
        const paymentAccountHint = clamp(storedDraft?.paymentAccountHint || '', 120);

        const batch = writeBatch(db);
        batch.set(userRef, {
          uid: firebaseUser.uid,
          fullName,
          email,
          country,
          educationLevel,
          institution,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'billing'), {
          uid: firebaseUser.uid,
          address,
          preferredPaymentMethod,
          paymentAccountHint,
          updatedAt: serverTimestamp(),
        });

        const entRef = doc(db, 'entitlements', firebaseUser.uid);
        if (isCreatorAdmin) {
          batch.set(entRef, {
            uid: firebaseUser.uid,
            planId: 'pro',
            accessStatus: 'active',
            toolOverrides: ALL_TOOL_CATALOG.map((t) => t.id),
            blockedTools: [],
            aiMonthlyLimit: 1000,
            customApiKeyAllowed: true,
            grantedBy: ADMIN_EMAIL,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(entRef, {
            uid: firebaseUser.uid,
            planId: 'free',
            accessStatus: 'active',
            toolOverrides: [],
            blockedTools: [],
            aiMonthlyLimit: 5,
            customApiKeyAllowed: false,
            grantedBy: 'self-signup',
            updatedAt: serverTimestamp(),
          });
        }

        try {
          await batch.commit();
          pendingDraftRef.current = null;
          sessionStorage.removeItem(PENDING_PROFILE_STORAGE_KEY);
          void syncUserToSupabase({
            id: firebaseUser.uid,
            name: fullName,
            email,
            plan: isCreatorAdmin ? 'Pro' : 'Free',
            country,
            education_level: educationLevel,
            institution,
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
        }
      } else {
        // Ensure entitlement exists for legacy profiles
        const existingData = existingUserSnap.data() as Partial<UserProfile>;
        const entRef = doc(db, 'entitlements', firebaseUser.uid);
        try {
          const entSnap = await getDoc(entRef);
          const resolvedPlan = entSnap.exists()
            ? ((entSnap.data() as { planId?: string }).planId || 'free')
            : isCreatorAdmin
              ? 'pro'
              : 'free';
          if (!entSnap.exists()) {
            await setDoc(entRef, {
              uid: firebaseUser.uid,
              planId: isCreatorAdmin ? 'pro' : 'free',
              accessStatus: 'active',
              toolOverrides: isCreatorAdmin ? ALL_TOOL_CATALOG.map((t) => t.id) : [],
              blockedTools: [],
              aiMonthlyLimit: isCreatorAdmin ? 1000 : 5,
              customApiKeyAllowed: isCreatorAdmin,
              grantedBy: isCreatorAdmin ? ADMIN_EMAIL : 'self-signup',
              updatedAt: serverTimestamp(),
            });
          }
          void syncUserToSupabase({
            id: firebaseUser.uid,
            name: existingData.fullName || firebaseUser.displayName || email.split('@')[0] || 'Qalam Member',
            email,
            plan: resolvedPlan,
            country: existingData.country || 'Pakistan',
            education_level: existingData.educationLevel || 'Undergraduate',
            institution: existingData.institution || '',
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `entitlements/${firebaseUser.uid}`);
        }
      }
    },
    []
  );

  useEffect(() => {
     if (auth) { getRedirectResult(auth).catch(() => {}); }
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      cleanupListeners();
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setProfile(null);
        setPrivateBilling(null);
        setEntitlement(null);
        setMyPayments([]);
        setAdminUsers([]);
        setAdminEntitlements({});
        setAdminPayments([]);
        setIsAdminDoc(false);
        return;
      }

      // Public payout instructions are readable for any signed-in user
      const payoutUnsub = onSnapshot(
        doc(db, 'settings', 'payoutPublic'),
        (snap) => {
          if (snap.exists()) {
            setPayoutSettings(snap.data() as PayoutPublicSettings);
          } else {
            setPayoutSettings(DEFAULT_PAYOUT_SETTINGS);
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, 'settings/payoutPublic');
        }
      );
      activeUnsubsRef.current.push(payoutUnsub);

      if (!nextUser.emailVerified) {
        return;
      }

      void bootstrapUserRecords(nextUser);

      const userUnsub = onSnapshot(
        doc(db, 'users', nextUser.uid),
        (snap) => {
          setProfile(snap.exists() ? (snap.data() as UserProfile) : null);
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, `users/${nextUser.uid}`);
        }
      );

      const billingUnsub = onSnapshot(
        doc(db, 'users', nextUser.uid, 'private', 'billing'),
        (snap) => {
          setPrivateBilling(snap.exists() ? (snap.data() as UserPrivateBilling) : null);
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, `users/${nextUser.uid}/private/billing`);
        }
      );

      const entUnsub = onSnapshot(
        doc(db, 'entitlements', nextUser.uid),
        (snap) => {
          setEntitlement(snap.exists() ? (snap.data() as UserEntitlement) : null);
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, `entitlements/${nextUser.uid}`);
        }
      );

      const myPayQuery = query(
        collection(db, 'payments'),
        where('userId', '==', nextUser.uid),
        orderBy('createdAt', 'desc')
      );
      const myPayUnsub = onSnapshot(
        myPayQuery,
        (snap) => {
          setMyPayments(snap.docs.map((d) => d.data() as PaymentSubmission));
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'payments');
        }
      );

      const adminDocUnsub = onSnapshot(
        doc(db, 'admins', nextUser.uid),
        (snap) => {
          setIsAdminDoc(snap.exists());
        },
        () => {
          // Non-admins may not have an admin record; ignore safely
          setIsAdminDoc(false);
        }
      );

      activeUnsubsRef.current.push(userUnsub, billingUnsub, entUnsub, myPayUnsub, adminDocUnsub);
    });

    return () => {
      unsubAuth();
      cleanupListeners();
    };
  }, [bootstrapUserRecords, cleanupListeners]);

  // Attach admin-only collection listeners strictly when verified admin is active
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !isAdmin) {
      setAdminUsers([]);
      setAdminEntitlements({});
      setAdminPayments([]);
      return;
    }

    const usersUnsub = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        setAdminUsers(snap.docs.map((d) => d.data() as UserProfile));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'users');
      }
    );

    const entsUnsub = onSnapshot(
      collection(db, 'entitlements'),
      (snap) => {
        const next: Record<string, UserEntitlement> = {};
        for (const d of snap.docs) {
          next[d.id] = d.data() as UserEntitlement;
        }
        setAdminEntitlements(next);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'entitlements');
      }
    );

    const paysUnsub = onSnapshot(
      query(collection(db, 'payments'), orderBy('createdAt', 'desc')),
      (snap) => {
        setAdminPayments(snap.docs.map((d) => d.data() as PaymentSubmission));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'payments');
      }
    );

    return () => {
      usersUnsub();
      entsUnsub();
      paysUnsub();
    };
  }, [authReady, isAdmin, user]);

  const loginWithGoogle = async (draft?: Partial<ProfileDraftInput>) => {
    setAuthError(null);
    if (draft) pendingDraftRef.current = draft;
    try {
            if (/Android|iPhone|iPad/i.test(navigator.userAgent)) { await signInWithRedirect(auth, googleProvider); return; }
      const cred = await signInWithPopup(auth, googleProvider);
      await bootstrapUserRecords(cred.user, draft);
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (cred.user.emailVerified) {
        await bootstrapUserRecords(cred.user);
      }
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };
  
  const resetPassword = async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };

  const registerWithEmail = async (email: string, password: string, draft: ProfileDraftInput) => {
    setAuthError(null);
    pendingDraftRef.current = draft;
    try {
      sessionStorage.setItem(PENDING_PROFILE_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (draft.fullName.trim()) {
        await updateProfile(cred.user, { displayName: clamp(draft.fullName, 120) });
      }
      await sendEmailVerification(cred.user);
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    setAuthError(null);
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };

  const refreshVerificationStatus = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const refreshed = auth.currentUser;
    setUser(refreshed);
    if (refreshed.emailVerified) {
      await bootstrapUserRecords(refreshed);
      return true;
    }
    return false;
  };

  const logout = async () => {
    cleanupListeners();
    await signOut(auth);
  };

  const saveProfileAndBilling = async (draft: ProfileDraftInput) => {
    if (!user || !user.emailVerified) {
      throw new Error('Please verify your email address before saving your profile.');
    }

    const userRef = doc(db, 'users', user.uid);
    const billingRef = doc(db, 'users', user.uid, 'private', 'billing');
    const batch = writeBatch(db);

    const payloadUser = {
      fullName: clamp(draft.fullName, 120) || 'Qalam User',
      country: clamp(draft.country, 80) || 'Pakistan',
      educationLevel: draft.educationLevel,
      institution: clamp(draft.institution, 140) || 'Independent',
      updatedAt: serverTimestamp(),
    };

    if (profile) {
      batch.update(userRef, payloadUser);
    } else {
      batch.set(userRef, {
        uid: user.uid,
        email: clamp(user.email || '', 160),
        ...payloadUser,
        createdAt: serverTimestamp(),
      });
    }

    const payloadBilling = {
      uid: user.uid,
      address: clamp(draft.address, 240) || 'Not specified',
      preferredPaymentMethod: clamp(draft.preferredPaymentMethod, 80) || 'Bank Transfer',
      paymentAccountHint: clamp(draft.paymentAccountHint, 120),
      updatedAt: serverTimestamp(),
    };

    if (privateBilling) {
      batch.update(billingRef, {
        address: payloadBilling.address,
        preferredPaymentMethod: payloadBilling.preferredPaymentMethod,
        paymentAccountHint: payloadBilling.paymentAccountHint,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(billingRef, payloadBilling);
    }

    try {
      await batch.commit();
      void syncUserToSupabase({
        id: user.uid,
        name: payloadUser.fullName,
        email: clamp(user.email || '', 160),
        plan: entitlement?.planId || (isAdmin ? 'Pro' : 'Free'),
        country: payloadUser.country,
        education_level: payloadUser.educationLevel,
        institution: payloadUser.institution,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }
  };

  const submitCountryPayment: AuthContextValue['submitCountryPayment'] = async (payload) => {
    if (!user || !user.emailVerified) {
      throw new Error('Please sign in with a verified email before submitting a payment.');
    }
    const paymentId = makePaymentId();
    const path = `payments/${paymentId}`;
    const userEmail = clamp(user.email || '', 160);
    const userName = clamp(profile?.fullName || user.displayName || 'Qalam Member', 120);
    try {
      await setDoc(doc(db, 'payments', paymentId), {
        id: paymentId,
        userId: user.uid,
        userEmail,
        userName,
        planId: payload.planId,
        country: clamp(payload.country, 80),
        paymentMethod: clamp(payload.paymentMethod, 80),
        currency: clamp(payload.currency, 12),
        amountDisplay: clamp(payload.amountDisplay, 40),
        transactionRef: clamp(payload.transactionRef, 120),
        payerAccountHint: clamp(payload.payerAccountHint, 120),
        destinationBankLabel: clamp(payload.destinationBankLabel, 160),
        status: 'pending',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      void syncPaymentToSupabase({
        id: paymentId,
        user_email: userEmail,
        user_name: userName,
        plan_name: payload.planId.toUpperCase(),
        tid: clamp(payload.transactionRef, 120),
        sender_number: clamp(payload.payerAccountHint, 120),
        status: 'Pending',
        country: clamp(payload.country, 80),
        payment_method: clamp(payload.paymentMethod, 80),
        amount_display: clamp(payload.amountDisplay, 40),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const adminReviewPayment: AuthContextValue['adminReviewPayment'] = async (
    payment,
    decision,
    adminNote
  ) => {
    if (!isAdmin) {
      throw new Error('Only the administrator can review payments.');
    }
    const batch = writeBatch(db);
    const payRef = doc(db, 'payments', payment.id);
    batch.update(payRef, {
      status: decision,
      adminNote: clamp(adminNote, 300),
      updatedAt: serverTimestamp(),
    });

    if (decision === 'approved') {
      const targetPlan = getPlanDefinition(payment.planId);
      const existingEnt = adminEntitlements[payment.userId];
      const entRef = doc(db, 'entitlements', payment.userId);
      const entPayload = {
        uid: payment.userId,
        planId: targetPlan.id,
        accessStatus: 'active' as const,
        toolOverrides: existingEnt?.toolOverrides || [],
        blockedTools: existingEnt?.blockedTools || [],
        aiMonthlyLimit: targetPlan.aiMonthlyLimit,
        customApiKeyAllowed: targetPlan.customApiKeySupport,
        grantedBy: clamp(user?.email || ADMIN_EMAIL, 160),
        updatedAt: serverTimestamp(),
      };
      if (existingEnt) {
        batch.update(entRef, {
          planId: entPayload.planId,
          accessStatus: entPayload.accessStatus,
          aiMonthlyLimit: entPayload.aiMonthlyLimit,
          customApiKeyAllowed: entPayload.customApiKeyAllowed,
          grantedBy: entPayload.grantedBy,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(entRef, entPayload);
      }
    }

    try {
      await batch.commit();
      const headers = await getAuthHeaders();
      void updateSupabasePaymentStatus(
        payment.id,
        decision === 'approved' ? 'Approved' : 'Rejected',
        clamp(adminNote, 300),
        headers
      );
      if (decision === 'approved') {
        void syncUserToSupabase({
          id: payment.userId,
          name: payment.userName,
          email: payment.userEmail,
          plan: payment.planId,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
    }
  };

  const adminUpdateEntitlement: AuthContextValue['adminUpdateEntitlement'] = async (
    targetUid,
    updates
  ) => {
    if (!isAdmin) {
      throw new Error('Only the administrator can update user permissions.');
    }
    const entRef = doc(db, 'entitlements', targetUid);
    const existingEnt = adminEntitlements[targetUid];
    const cleanOverrides = Array.from(new Set(updates.toolOverrides)).slice(0, 12);
    const cleanBlocked = Array.from(new Set(updates.blockedTools)).slice(0, 12);
    const limitNum = Math.max(0, Math.min(10000, Math.round(updates.aiMonthlyLimit)));

    try {
      if (existingEnt) {
        await updateDoc(entRef, {
          planId: updates.planId,
          accessStatus: updates.accessStatus,
          toolOverrides: cleanOverrides,
          blockedTools: cleanBlocked,
          aiMonthlyLimit: limitNum,
          customApiKeyAllowed: updates.customApiKeyAllowed,
          grantedBy: clamp(user?.email || ADMIN_EMAIL, 160),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(entRef, {
          uid: targetUid,
          planId: updates.planId,
          accessStatus: updates.accessStatus,
          toolOverrides: cleanOverrides,
          blockedTools: cleanBlocked,
          aiMonthlyLimit: limitNum,
          customApiKeyAllowed: updates.customApiKeyAllowed,
          grantedBy: clamp(user?.email || ADMIN_EMAIL, 160),
          updatedAt: serverTimestamp(),
        });
      }
      const targetUser = adminUsers.find((u) => u.uid === targetUid);
      if (targetUser) {
        void syncUserToSupabase({
          id: targetUid,
          name: targetUser.fullName,
          email: targetUser.email,
          plan: updates.planId,
          country: targetUser.country,
          education_level: targetUser.educationLevel,
          institution: targetUser.institution,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `entitlements/${targetUid}`);
    }
  };

  const adminSavePayoutSettings: AuthContextValue['adminSavePayoutSettings'] = async (settings) => {
    if (!isAdmin) {
      throw new Error('Only the administrator can update payout bank details.');
    }
    try {
      await setDoc(doc(db, 'settings', 'payoutPublic'), {
        accountTitle: clamp(settings.accountTitle, 120),
        bankName: clamp(settings.bankName, 120),
        ibanOrAccount: clamp(settings.ibanOrAccount, 80),
        swiftOrRouting: clamp(settings.swiftOrRouting, 40),
        pkMobileWallet: clamp(settings.pkMobileWallet, 80),
        pkRaastId: clamp(settings.pkRaastId, 80),
        intlHandle: clamp(settings.intlHandle, 120),
        supportEmail: clamp(settings.supportEmail || ADMIN_EMAIL, 160),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/payoutPublic');
    }
  };

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (!auth.currentUser) return {};
    try {
      const token = await auth.currentUser.getIdToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
      return {};
    }
  }, []);

  const { allowedTools, isSuspended, plan: effectivePlan } = useMemo(
    () => resolveEffectiveTools(entitlement, isAdmin),
    [entitlement, isAdmin]
  );

  const value: AuthContextValue = {
    user,
    authReady,
    isAdmin,
    profile,
    privateBilling,
    entitlement,
    effectivePlan,
    allowedTools,
    isSuspended,
    payoutSettings,
    myPayments,
    adminUsers,
    adminEntitlements,
    adminPayments,
    authError,
    clearAuthError: () => setAuthError(null),
    loginWithGoogle,
    loginWithEmail,
    resetPassword,
    registerWithEmail,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    saveProfileAndBilling,
    submitCountryPayment,
    adminReviewPayment,
    adminUpdateEntitlement,
    adminSavePayoutSettings,
    getAuthHeaders,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuthEntitlement() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthEntitlement must be used inside AuthProvider');
  }
  return ctx;
}

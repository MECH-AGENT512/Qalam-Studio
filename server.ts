import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
let rasterQuotaCooldownUntil = 0;
let searchQuotaCooldownUntil = 0;

function getSupabaseServer(): { client: SupabaseClient | null; bucket: string; configured: boolean } {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_ANON_KEY || '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'qalam-lectures').trim();
  if (!url || !key) {
    return { client: null, bucket, configured: false };
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { client, bucket, configured: true };
}

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`;
  return (
    msg.includes('PGRST205') ||
    msg.includes('42P01') ||
    msg.includes('does not exist') ||
    msg.includes('Could not find the table')
  );
}

const ADMIN_EMAIL = 'enggsubhan51214@gmail.com';
const PLAN_INCLUDED_TOOLS: Record<string, string[]> = {
  free: ['doc-summarizer', 'translator', 'flashcards'],
  student: [
    'image-to-writing',
    'assignment-pdf',
    'doc-summarizer',
    'translator',
    'voice-brief',
    'flashcards',
    'code-architect',
    'pitch-builder',
  ],
  research: [
    'image-to-writing',
    'writing-to-image',
    'research-newspaper',
    'assignment-pdf',
    'doc-summarizer',
    'translator',
    'voice-brief',
    'flashcards',
    'code-architect',
    'pitch-builder',
  ],
  pro: [
    'image-to-writing',
    'writing-to-image',
    '3d-concept',
    'research-newspaper',
    'assignment-pdf',
    'doc-summarizer',
    'translator',
    'voice-brief',
    'flashcards',
    'code-architect',
    'pitch-builder',
    'pro-drafter',
  ],
};

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseAppletConfig | null = null;
function getFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    cachedFirebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    return cachedFirebaseConfig;
  } catch {
    return null;
  }
}

interface VerifiedEntitlementContext {
  authenticated: boolean;
  uid?: string;
  email?: string;
  isAdmin: boolean;
  planId: string;
  accessStatus: 'active' | 'suspended';
  allowedTools: Set<string>;
}

// =========================================================================
// HARDENED SERVER-SIDE AUTH, SESSIONS, ENTITLEMENTS & PAYOUT SETTINGS
// =========================================================================
const ENV_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
if (!ENV_SESSION_SECRET) {
  console.warn(
    '[Qalam Studio] WARNING: SESSION_SECRET env var is not set. Using ephemeral random secret — user sessions will reset on server restart. Set SESSION_SECRET in your host environment.'
  );
}
const SESSION_SECRET = ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface AuthAccount {
  id: string;
  email: string;
  name: string;
  passwordHash: string; // `${saltHex}:${scryptHex}`
  planId: 'free' | 'student' | 'research' | 'pro';
  country: string;
  educationLevel: string;
  institution: string;
  paymentMethod: string;
  accessStatus: 'active' | 'suspended';
  toolOverrides: string[];
  blockedTools: string[];
  createdAt: number;
  updatedAt: number;
}

interface PayoutSettings {
  accountTitle: string;
  bankName: string;
  ibanOrAccount: string;
  supportEmail: string;
}

interface PaymentRecord {
  id: string;
  user_email: string;
  user_name: string;
  plan_name: string;
  plan_id: 'student' | 'research' | 'pro';
  tid: string;
  sender_number: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  country: string;
  payment_method: string;
  amount_display: string;
  admin_note: string;
  receipt_image?: string;
  created_at: string;
  updated_at: string;
}

interface UserCloudBackup {
  updatedAt: string;
  subjects: Array<Record<string, unknown>>;
  lectures: Array<Record<string, unknown>>;
}

const DEFAULT_PAYOUT_CONFIG: PayoutSettings = {
  accountTitle: 'Engr. Subhan (Qalam Studio Admin)',
  bankName: 'Configure Bank Name in Admin Console',
  ibanOrAccount: 'PK00-XXXX-0000-0000-0000',
  supportEmail: ADMIN_EMAIL,
};

const authAccounts = new Map<string, AuthAccount>();
const localPayments = new Map<string, PaymentRecord>();
const userCloudBackups = new Map<string, UserCloudBackup>();
const loginFailBuckets = new Map<string, { count: number; resetAt: number }>();
let claimedAdminPasswordHash: string | null = null;
let currentPayoutSettings: PayoutSettings = { ...DEFAULT_PAYOUT_CONFIG };

// Keep Supabase as the primary durable backend store.
// In-memory Maps serve strictly as a hot cache / temporary fallback when Supabase is unreachable.
function schedulePersistServerState(): void {
  // No-op for local JSON file — durable persistence now lives in Supabase tables
  // (users, payments, subjects, lectures, app_settings).
}

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`;
  return msg.includes('PGRST204') || msg.includes('42703') || /column .* does not exist/i.test(msg);
}

function mapSupabaseRowToAuthAccount(row: Record<string, unknown>): AuthAccount | null {
  const email = String(row.email || '').trim().toLowerCase();
  if (!email) return null;
  const createdTs = row.created_at ? Date.parse(String(row.created_at)) || Date.now() : Date.now();
  const updatedTs = row.updated_at ? Date.parse(String(row.updated_at)) || Date.now() : Date.now();
  return {
    id: String(row.id || `usr_${crypto.randomBytes(6).toString('hex')}`),
    email,
    name: String(row.name || email.split('@')[0]),
    passwordHash: String(row.password_hash || ''),
    planId: normalizePlanId(row.plan),
    country: String(row.country || 'Pakistan'),
    educationLevel: String(row.education_level || 'Undergraduate'),
    institution: String(row.institution || ''),
    paymentMethod: String(row.payment_method || ''),
    accessStatus: String(row.access_status || 'active') === 'suspended' ? 'suspended' : 'active',
    toolOverrides: Array.isArray(row.tool_overrides)
      ? row.tool_overrides.map((x) => String(x)).filter((x) => PLAN_INCLUDED_TOOLS.pro.includes(x))
      : [],
    blockedTools: Array.isArray(row.blocked_tools)
      ? row.blocked_tools.map((x) => String(x)).filter((x) => PLAN_INCLUDED_TOOLS.pro.includes(x))
      : [],
    createdAt: createdTs,
    updatedAt: updatedTs,
  };
}

async function loadAppSettingFromSupabase<T = Record<string, unknown>>(key: string): Promise<T | null> {
  const { client, configured } = getSupabaseServer();
  if (!configured || !client) return null;
  try {
    const { data, error } = await client
      .from('app_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();
    if (error || !data || !data.value) return null;
    return data.value as T;
  } catch {
    return null;
  }
}

async function saveAppSettingToSupabase(key: string, value: Record<string, unknown>): Promise<boolean> {
  const { client, configured } = getSupabaseServer();
  if (!configured || !client) return false;
  try {
    const { error } = await client
      .from('app_settings')
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) {
      console.warn(`[Qalam Studio] Failed to save app_settings.${key} to Supabase:`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[Qalam Studio] Supabase unreachable while saving app_settings.${key}:`, getErrorMessage(err));
    return false;
  }
}

async function loadPayoutSettingsFromSupabase(): Promise<PayoutSettings> {
  const val = await loadAppSettingFromSupabase<Partial<PayoutSettings>>('payout_settings');
  if (val && typeof val === 'object') {
    currentPayoutSettings = {
      accountTitle: String(val.accountTitle || DEFAULT_PAYOUT_CONFIG.accountTitle).slice(0, 120),
      bankName: String(val.bankName || DEFAULT_PAYOUT_CONFIG.bankName).slice(0, 120),
      ibanOrAccount: String(val.ibanOrAccount || DEFAULT_PAYOUT_CONFIG.ibanOrAccount).slice(0, 80),
      supportEmail: ADMIN_EMAIL,
    };
  }
  return currentPayoutSettings;
}

async function savePayoutSettingsToSupabase(settings: PayoutSettings): Promise<boolean> {
  currentPayoutSettings = { ...settings, supportEmail: ADMIN_EMAIL };
  return saveAppSettingToSupabase('payout_settings', {
    accountTitle: currentPayoutSettings.accountTitle,
    bankName: currentPayoutSettings.bankName,
    ibanOrAccount: currentPayoutSettings.ibanOrAccount,
    supportEmail: ADMIN_EMAIL,
  });
}

async function loadAdminHashFromSupabase(): Promise<string | null> {
  const val = await loadAppSettingFromSupabase<{ passwordHash?: string }>('admin_credentials');
  if (val && typeof val.passwordHash === 'string' && val.passwordHash) {
    claimedAdminPasswordHash = val.passwordHash;
  }
  return claimedAdminPasswordHash;
}

async function saveAdminHashToSupabase(hash: string): Promise<boolean> {
  claimedAdminPasswordHash = hash;
  return saveAppSettingToSupabase('admin_credentials', {
    email: ADMIN_EMAIL,
    passwordHash: hash,
    updatedAt: new Date().toISOString(),
  });
}

async function loadAuthAccountFromSupabase(email: string): Promise<AuthAccount | null> {
  const cleanEmail = email.trim().toLowerCase();
  const { client, configured } = getSupabaseServer();
  if (configured && client) {
    try {
      const { data, error } = await client
        .from('users')
        .select('*')
        .eq('email', cleanEmail)
        .maybeSingle();
      if (!error && data) {
        const mapped = mapSupabaseRowToAuthAccount(data as Record<string, unknown>);
        if (mapped) {
          const existingMem = authAccounts.get(cleanEmail);
          // Preserve cached passwordHash only if Supabase row hasn't run migration yet
          if (!mapped.passwordHash && existingMem?.passwordHash) {
            mapped.passwordHash = existingMem.passwordHash;
          }
          authAccounts.set(cleanEmail, mapped);
          return mapped;
        }
      }
    } catch {
      // fallback cleanly to memory cache below
    }
  }
  return authAccounts.get(cleanEmail) || null;
}

async function saveAuthAccountToSupabase(acct: AuthAccount): Promise<boolean> {
  authAccounts.set(acct.email.toLowerCase(), acct);
  const { client, configured } = getSupabaseServer();
  if (!configured || !client) return false;
  const fullPayload = {
    id: acct.id,
    name: acct.name,
    email: acct.email.toLowerCase(),
    plan: planLabel(acct.planId),
    country: acct.country,
    education_level: acct.educationLevel,
    institution: acct.institution,
    payment_method: acct.paymentMethod,
    password_hash: acct.passwordHash,
    access_status: acct.accessStatus,
    tool_overrides: acct.toolOverrides,
    blocked_tools: acct.blockedTools,
    updated_at: new Date().toISOString(),
  };
  try {
    let { error } = await client.from('users').upsert(fullPayload, { onConflict: 'email' });
    if (error && isMissingColumnError(error)) {
      console.warn('[Qalam Studio] Run updated supabase-schema.sql to enable full user auth persistence columns.');
      const legacyPayload = {
        id: acct.id,
        name: acct.name,
        email: acct.email.toLowerCase(),
        plan: planLabel(acct.planId),
        country: acct.country,
        education_level: acct.educationLevel,
        institution: acct.institution,
        updated_at: new Date().toISOString(),
      };
      ({ error } = await client.from('users').upsert(legacyPayload, { onConflict: 'email' }));
    }
    if (error) {
      console.warn('[Qalam Studio] Failed to save user to Supabase:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[Qalam Studio] Supabase unreachable while saving user:', getErrorMessage(err));
    return false;
  }
}

async function hydrateServerStateFromSupabase(): Promise<void> {
  const { configured } = getSupabaseServer();
  if (!configured) {
    console.warn('[Qalam Studio] SUPABASE_URL / SUPABASE_ANON_KEY not set. Accounts will use temporary memory only until configured.');
    return;
  }
  try {
    await Promise.all([loadPayoutSettingsFromSupabase(), loadAdminHashFromSupabase()]);
  } catch (err) {
    console.warn('[Qalam Studio] Initial Supabase hydration skipped:', getErrorMessage(err));
  }
}

void hydrateServerStateFromSupabase();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function verifyAdminEnvPasscode(input: string): boolean {
  const configured = (process.env.ADMIN_PASSCODE || '').trim();
  if (!configured) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAdminConfigured(): boolean {
  return Boolean((process.env.ADMIN_PASSCODE || '').trim() || claimedAdminPasswordHash);
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const bucket = loginFailBuckets.get(key);
  if (!bucket || now > bucket.resetAt) return true;
  return bucket.count < 10;
}

function recordAuthFailure(key: string): void {
  const now = Date.now();
  const bucket = loginFailBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    loginFailBuckets.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
  } else {
    bucket.count += 1;
  }
}

function clearAuthFailure(key: string): void {
  loginFailBuckets.delete(key);
}

function signSessionToken(payload: { uid: string; email: string; isAdmin: boolean }): string {
  const body = Buffer.from(
    JSON.stringify({
      uid: payload.uid,
      email: payload.email.toLowerCase(),
      isAdmin: payload.isAdmin,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `qs.${body}.${sig}`;
}

function verifySessionToken(token: string): { uid: string; email: string; isAdmin: boolean } | null {
  if (!token.startsWith('qs.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      isAdmin?: boolean;
      exp?: number;
    };
    if (!parsed.uid || !parsed.email || !parsed.exp || Date.now() > parsed.exp) return null;
    return { uid: parsed.uid, email: parsed.email.toLowerCase(), isAdmin: Boolean(parsed.isAdmin) };
  } catch {
    return null;
  }
}

function normalizePlanId(raw: unknown): 'free' | 'student' | 'research' | 'pro' {
  const s = String(raw || 'free').trim().toLowerCase();
  if (s.includes('pro')) return 'pro';
  if (s.includes('research')) return 'research';
  if (s.includes('student')) return 'student';
  return 'free';
}

function planLabel(planId: string): 'Free' | 'Student' | 'Research' | 'Pro' {
  if (planId === 'pro') return 'Pro';
  if (planId === 'research') return 'Research';
  if (planId === 'student') return 'Student';
  return 'Free';
}

function resolveAccountAllowedTools(acct: AuthAccount | null, isAdmin: boolean): string[] {
  if (isAdmin) return [...PLAN_INCLUDED_TOOLS.pro];
  if (!acct) return [...PLAN_INCLUDED_TOOLS.free];
  if (acct.accessStatus === 'suspended') return [];
  const allowed = new Set<string>(PLAN_INCLUDED_TOOLS[acct.planId] || PLAN_INCLUDED_TOOLS.free);
  for (const t of acct.toolOverrides || []) allowed.add(t);
  for (const b of acct.blockedTools || []) allowed.delete(b);
  return [...allowed];
}

function toSafeUserDto(acct: AuthAccount) {
  return {
    id: acct.id,
    email: acct.email,
    name: acct.name,
    planId: acct.planId,
    planLabel: planLabel(acct.planId),
    country: acct.country,
    educationLevel: acct.educationLevel,
    institution: acct.institution,
    paymentMethod: acct.paymentMethod,
    accessStatus: acct.accessStatus,
    toolOverrides: acct.toolOverrides,
    blockedTools: acct.blockedTools,
    allowedTools: resolveAccountAllowedTools(acct, false),
    isAdmin: false,
    updatedAt: acct.updatedAt,
  };
}

function parseFirestoreStringArray(field: unknown): string[] {
  const arr = (field as { arrayValue?: { values?: { stringValue?: string }[] } })?.arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => v?.stringValue).filter((s): s is string => typeof s === 'string');
}

async function verifyCallerEntitlement(req: express.Request): Promise<
  | { ok: true; ctx: VerifiedEntitlementContext }
  | { ok: false; status: number; error: string }
> {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: true,
      ctx: {
        authenticated: false,
        isAdmin: false,
        planId: 'free',
        accessStatus: 'active',
        allowedTools: new Set(PLAN_INCLUDED_TOOLS.free),
      },
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  // 1. Check server-signed Qalam Studio session token
  if (token.startsWith('qs.')) {
    const verified = verifySessionToken(token);
    if (!verified) {
      return { ok: false, status: 401, error: 'Session expired or invalid. Please sign in again.' };
    }
    if (verified.isAdmin && verified.email === ADMIN_EMAIL) {
      return {
        ok: true,
        ctx: {
          authenticated: true,
          uid: verified.uid,
          email: verified.email,
          isAdmin: true,
          planId: 'pro',
          accessStatus: 'active',
          allowedTools: new Set(PLAN_INCLUDED_TOOLS.pro),
        },
      };
    }
    const acct = authAccounts.get(verified.email) || null;
    if (acct && acct.accessStatus === 'suspended') {
      return { ok: false, status: 403, error: 'Your account access has been suspended by Admin.' };
    }
    const allowed = resolveAccountAllowedTools(acct, false);
    return {
      ok: true,
      ctx: {
        authenticated: true,
        uid: acct?.id || verified.uid,
        email: verified.email,
        isAdmin: false,
        planId: acct?.planId || 'free',
        accessStatus: acct?.accessStatus || 'active',
        allowedTools: new Set(allowed),
      },
    };
  }

  // 2. Fallback: Firebase ID token verification (keeps React web app working)
  const idToken = token;
  const cfg = getFirebaseConfig();
  if (!idToken || !cfg?.apiKey) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) {
      return { ok: false, status: 401, error: 'Session expired or invalid. Please sign in again.' };
    }
    const lookupJson = (await lookupRes.json()) as {
      users?: { localId?: string; email?: string; emailVerified?: boolean }[];
    };
    const fbUser = lookupJson.users?.[0];
    if (!fbUser?.localId) {
      return { ok: false, status: 401, error: 'Unable to verify account session.' };
    }

    const email = (fbUser.email || '').toLowerCase();
    const isAdmin = Boolean(fbUser.emailVerified && email === ADMIN_EMAIL);
    if (isAdmin) {
      return {
        ok: true,
        ctx: {
          authenticated: true,
          uid: fbUser.localId,
          email,
          isAdmin: true,
          planId: 'pro',
          accessStatus: 'active',
          allowedTools: new Set(PLAN_INCLUDED_TOOLS.pro),
        },
      };
    }

    const dbId = cfg.firestoreDatabaseId || '(default)';
    const entUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents/entitlements/${encodeURIComponent(fbUser.localId)}`;
    const entRes = await fetch(entUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });

    if (!entRes.ok) {
      // Fallback to Free tier if entitlement doc has not been created yet
      return {
        ok: true,
        ctx: {
          authenticated: true,
          uid: fbUser.localId,
          email,
          isAdmin: false,
          planId: 'free',
          accessStatus: 'active',
          allowedTools: new Set(PLAN_INCLUDED_TOOLS.free),
        },
      };
    }

    const entDoc = (await entRes.json()) as { fields?: Record<string, unknown> };
    const fields = entDoc.fields || {};
    const planId =
      ((fields.planId as { stringValue?: string })?.stringValue || 'free').toLowerCase();
    const accessStatus =
      (fields.accessStatus as { stringValue?: string })?.stringValue === 'suspended'
        ? 'suspended'
        : 'active';

    if (accessStatus === 'suspended') {
      return {
        ok: false,
        status: 403,
        error: 'Your account access has been suspended by the administrator.',
      };
    }

    const baseTools = PLAN_INCLUDED_TOOLS[planId] || PLAN_INCLUDED_TOOLS.free;
    const allowed = new Set(baseTools);
    for (const extra of parseFirestoreStringArray(fields.toolOverrides)) {
      allowed.add(extra);
    }
    for (const blocked of parseFirestoreStringArray(fields.blockedTools)) {
      allowed.delete(blocked);
    }

    return {
      ok: true,
      ctx: {
        authenticated: true,
        uid: fbUser.localId,
        email,
        isAdmin: false,
        planId,
        accessStatus,
        allowedTools: allowed,
      },
    };
  } catch {
    return { ok: false, status: 401, error: 'Failed to verify authentication token.' };
  }
}

function getAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function isRetryableError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('high demand')
  );
}

function isQuotaOrNotFoundError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('404') ||
    msg.includes('NOT_FOUND')
  );
}

function formatCleanError(err: unknown): string {
  const raw = getErrorMessage(err);
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return 'Gemini API quota temporarily reached for this key. Please wait a moment and retry, or check billing/quota in Settings > Secrets.';
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return 'Gemini API key is invalid or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.';
  }
  if (raw.includes('timed out') || raw.includes('DEADLINE_EXCEEDED')) {
    return 'The AI request took too long to respond. Please retry in a moment.';
  }
  return raw;
}

function shouldFallbackModel(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('404') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('timed out') ||
    msg.includes('DEADLINE_EXCEEDED')
  );
}

function safeParseJson<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const objMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[1]) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isRetryableError(err)) {
        const delayMs = 700 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    config?: Record<string, unknown>;
    primaryModel?: string;
    timeoutMs?: number;
  }
) {
  const primary = params.primaryModel || 'gemini-4-hydrogen';
  const primaryTimeout = params.timeoutMs ?? 18000;
  const primaryConfig: Record<string, unknown> = { ...(params.config || {}) };
  if (
    (primary === 'gemini-4-hydrogen' || primary === 'gemini-4-neon') &&
    !('thinkingConfig' in primaryConfig)
  ) {
    primaryConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }

  try {
    return await withRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            model: primary,
            contents: params.contents as never,
            config: primaryConfig as never,
          }),
          primaryTimeout,
          primary
        ),
      2
    );
  } catch (err) {
    if (shouldFallbackModel(err) && primary !== 'gemini-3.5-flash-lite') {
      const fallbackConfig = params.config ? { ...params.config } : undefined;
      if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
        delete fallbackConfig.thinkingConfig;
      }
      return await withRetry(
        () =>
          withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: params.contents as never,
              config: fallbackConfig as never,
            }),
            Math.max(25000, primaryTimeout),
            'gemini-3.5-flash-lite'
          ),
        2
      );
    }
    throw err;
  }
}

async function generateVectorSvgDiagram(
  ai: GoogleGenAI,
  prompt: string,
  aspectRatio = '4:3'
): Promise<string | null> {
  try {
    const dims =
      aspectRatio === '16:9'
        ? { w: 960, h: 540 }
        : aspectRatio === '3:4'
          ? { w: 600, h: 800 }
          : aspectRatio === '1:1'
            ? { w: 720, h: 720 }
            : { w: 800, h: 600 };

    const resp = await generateWithFallback(ai, {
      timeoutMs: 18000,
      contents: `Create a crisp, publication-grade technical/educational SVG illustration or diagram for: "${prompt}".
Requirements:
- Output ONLY raw valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.w} ${dims.h}" width="${dims.w}" height="${dims.h}">...</svg> with NO markdown fences and NO extra text.
- Use a clean light background (#F8FAFC), crisp dark slate typography (#0F172A), cobalt blue (#2563EB) and cyan (#0284C7) accents, labeled boxes/nodes/arrows/curves/axes as appropriate for the subject.
- Ensure all text fits comfortably inside the viewBox with zero clipping.`,
    });
    const raw = (resp.text ?? '').trim();
    const match = raw.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) return null;
    const svgBase64 = Buffer.from(match[0], 'utf-8').toString('base64');
    return `data:image/svg+xml;base64,${svgBase64}`;
  } catch (err) {
    console.warn('Vector SVG fallback failed:', getErrorMessage(err));
    return null;
  }
}

async function generateDiagramImage(
  ai: GoogleGenAI,
  prompt: string,
  aspectRatio = '4:3'
): Promise<string | null> {
  if (Date.now() > rasterQuotaCooldownUntil) {
    try {
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite-image',
          contents: {
            parts: [
              {
                text: `Clean high-resolution educational technical illustration or diagram on a crisp light studio background, clear labels, sharp geometric lines, academic publication quality: ${prompt}`,
              },
            ],
          },
          config: {
            imageConfig: {
              aspectRatio: aspectRatio as '1:1' | '3:4' | '4:3' | '9:16' | '16:9',
            },
          },
        })
      );
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          return `data:${mime};base64,${part.inlineData.data}`;
        }
      }
    } catch (err) {
      if (isQuotaOrNotFoundError(err)) {
        rasterQuotaCooldownUntil = Date.now() + 15 * 60 * 1000;
      }
    }
  }
  return generateVectorSvgDiagram(ai, prompt, aspectRatio);
}

function extractGroundingCitations(response: unknown): { title: string; uri: string }[] {
  const r = response as {
    candidates?: {
      groundingMetadata?: {
        groundingChunks?: { web?: { uri?: string; title?: string } }[];
      };
    }[];
  };
  const chunks = r.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const citations: { title: string; uri: string }[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title || uri;
    if (uri && title && !seen.has(uri)) {
      seen.add(uri);
      citations.push({ title, uri });
    }
  }
  return citations;
}

async function startServer() {
  const app = express();

  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    const allowedOrigin =
      origin === 'https://qalamstudio.netlify.app' ||
      origin === 'https://localhost' ||
      origin === 'http://localhost' ||
      origin === 'capacitor://localhost' ||
      /^https?:\/\/localhost(:\d+)?$/i.test(origin) ||
      /^https:\/\/[a-z0-9.-]+\.run\.app$/i.test(origin);

    if (allowedOrigin && origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else if (!origin) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, x-mime-type, x-language-mode, x-lecture-id, x-media-kind'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '45mb' }));

  app.get('/api/health', (_req, res) => {
    const supa = getSupabaseServer();
    res.json({ ok: true, timestamp: Date.now(), supabaseConfigured: supa.configured });
  });

  app.get('/favicon.ico', (_req, res) => {
    const iconPath = path.resolve(process.cwd(), 'public/pwa-192x192.png');
    if (fs.existsSync(iconPath)) {
      res.sendFile(iconPath);
      return;
    }
    res.status(204).end();
  });

  app.get('/privacy.html', (_req, res) => {
    const privacyPath = path.resolve(process.cwd(), 'public/privacy.html');
    if (fs.existsSync(privacyPath)) {
      res.type('html').sendFile(privacyPath);
      return;
    }
    res.status(404).send('Privacy policy not found.');
  });

  // =========================================================================
  // AUTH, ACCOUNTS, PUBLIC PAYOUT DETAILS & ADMIN SECURITY CONSOLE
  // =========================================================================
  app.get('/api/auth/status', async (_req, res) => {
    await loadAdminHashFromSupabase();
    res.json({
      adminConfigured: isAdminConfigured(),
      adminEnvLocked: Boolean((process.env.ADMIN_PASSCODE || '').trim()),
      adminEmail: ADMIN_EMAIL,
      supabaseConfigured: getSupabaseServer().configured,
    });
  });

  app.post('/api/auth/admin-claim', async (req, res) => {
    await loadAdminHashFromSupabase();
    if (isAdminConfigured()) {
      res.status(409).json({
        error: 'Admin password is already configured. Please use Sign In instead.',
      });
      return;
    }
    const email = String((req.body ?? {}).email || '').trim().toLowerCase();
    const password = String((req.body ?? {}).password || '');
    if (email !== ADMIN_EMAIL) {
      res.status(403).json({ error: `Admin setup is restricted to ${ADMIN_EMAIL}.` });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Choose an admin password of at least 8 characters.' });
      return;
    }
    const hash = hashPassword(password);
    await saveAdminHashToSupabase(hash);
    const token = signSessionToken({ uid: 'admin_primary', email: ADMIN_EMAIL, isAdmin: true });
    res.json({
      ok: true,
      token,
      user: {
        id: 'admin_primary',
        email: ADMIN_EMAIL,
        name: 'Engr. Subhan (Admin)',
        planId: 'pro',
        planLabel: 'Pro',
        country: 'Pakistan',
        educationLevel: 'Educator / Faculty',
        institution: 'Qalam Studio Admin',
        paymentMethod: 'Bank Transfer',
        accessStatus: 'active',
        allowedTools: [...PLAN_INCLUDED_TOOLS.pro],
        isAdmin: true,
      },
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local');
    if (!checkRateLimit(`reg:${ip}`)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = String(body.name || '').trim().slice(0, 120);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const password = String(body.password || '');
    const country = String(body.country || 'Pakistan').trim().slice(0, 80);
    const educationLevel = String(body.educationLevel || 'Undergraduate').trim().slice(0, 80);
    const institution = String(body.institution || '').trim().slice(0, 160);
    const paymentMethod = String(body.paymentMethod || '').trim().slice(0, 80);

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (email === ADMIN_EMAIL) {
      res.status(403).json({ error: 'This email is reserved for Admin login. Switch to Sign In.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const existingAcct = await loadAuthAccountFromSupabase(email);
    if (existingAcct && existingAcct.passwordHash) {
      res.status(409).json({ error: 'An account with this email already exists. Please Sign In.' });
      return;
    }

    const now = Date.now();
    // Preserve plan & overrides if Admin already pre-approved this email in Supabase
    const initialPlan: 'free' | 'student' | 'research' | 'pro' = existingAcct?.planId || 'free';
    const acct: AuthAccount = {
      id: existingAcct?.id || `usr_${crypto.randomBytes(6).toString('hex')}`,
      email,
      name,
      passwordHash: hashPassword(password),
      planId: initialPlan,
      country,
      educationLevel,
      institution,
      paymentMethod,
      accessStatus: existingAcct?.accessStatus || 'active',
      toolOverrides: existingAcct?.toolOverrides || [],
      blockedTools: existingAcct?.blockedTools || [],
      createdAt: existingAcct?.createdAt || now,
      updatedAt: now,
    };
    await saveAuthAccountToSupabase(acct);

    const token = signSessionToken({ uid: acct.id, email: acct.email, isAdmin: false });
    res.json({ ok: true, token, user: toSafeUserDto(acct) });
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const password = String(body.password || '');
    const rlKey = `login:${ip}:${email}`;
    if (!checkRateLimit(rlKey)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again in 10 minutes.' });
      return;
    }

    // Admin authentication (strictly server-verified via env passcode or Supabase-persisted scrypt hash)
    if (email === ADMIN_EMAIL) {
      await loadAdminHashFromSupabase();
      if (!isAdminConfigured()) {
        res.status(409).json({
          error: 'Admin password has not been set yet. Complete First-Run Admin Setup below.',
          needsAdminClaim: true,
        });
        return;
      }
      const envOk = verifyAdminEnvPasscode(password);
      const hashOk =
        !((process.env.ADMIN_PASSCODE || '').trim()) &&
        claimedAdminPasswordHash
          ? verifyPassword(password, claimedAdminPasswordHash)
          : false;
      if (!envOk && !hashOk) {
        recordAuthFailure(rlKey);
        res.status(401).json({ error: 'Incorrect admin password.' });
        return;
      }
      clearAuthFailure(rlKey);
      const token = signSessionToken({ uid: 'admin_primary', email: ADMIN_EMAIL, isAdmin: true });
      res.json({
        ok: true,
        token,
        user: {
          id: 'admin_primary',
          email: ADMIN_EMAIL,
          name: 'Engr. Subhan (Admin)',
          planId: 'pro',
          planLabel: 'Pro',
          country: 'Pakistan',
          educationLevel: 'Educator / Faculty',
          institution: 'Qalam Studio Admin',
          paymentMethod: 'Bank Transfer',
          accessStatus: 'active',
          allowedTools: [...PLAN_INCLUDED_TOOLS.pro],
          isAdmin: true,
        },
      });
      return;
    }

    const acct = await loadAuthAccountFromSupabase(email);
    if (!acct || !acct.passwordHash || !verifyPassword(password, acct.passwordHash)) {
      recordAuthFailure(rlKey);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (acct.accessStatus === 'suspended') {
      res.status(403).json({ error: 'Your account has been suspended by Admin.' });
      return;
    }
    clearAuthFailure(rlKey);

    const token = signSessionToken({ uid: acct.id, email: acct.email, isAdmin: false });
    res.json({ ok: true, token, user: toSafeUserDto(acct) });
  });

  app.get('/api/auth/me', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }
    if (authCheck.ctx.isAdmin) {
      res.json({
        ok: true,
        user: {
          id: 'admin_primary',
          email: ADMIN_EMAIL,
          name: 'Engr. Subhan (Admin)',
          planId: 'pro',
          planLabel: 'Pro',
          country: 'Pakistan',
          educationLevel: 'Educator / Faculty',
          institution: 'Qalam Studio Admin',
          paymentMethod: 'Bank Transfer',
          accessStatus: 'active',
          allowedTools: [...PLAN_INCLUDED_TOOLS.pro],
          isAdmin: true,
        },
      });
      return;
    }
    const acct = await loadAuthAccountFromSupabase(authCheck.ctx.email);
    if (acct) {
      res.json({ ok: true, user: toSafeUserDto(acct) });
      return;
    }
    res.json({
      ok: true,
      user: {
        id: authCheck.ctx.uid || 'user',
        email: authCheck.ctx.email,
        name: authCheck.ctx.email.split('@')[0],
        planId: authCheck.ctx.planId,
        planLabel: planLabel(authCheck.ctx.planId),
        accessStatus: authCheck.ctx.accessStatus,
        allowedTools: [...authCheck.ctx.allowedTools],
        isAdmin: false,
      },
    });
  });

  app.get('/api/payout-settings', async (_req, res) => {
    const settings = await loadPayoutSettingsFromSupabase();
    res.json({ ok: true, settings });
  });

  app.get('/api/admin/overview', async (req, res) => {
    await loadPayoutSettingsFromSupabase();
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.isAdmin) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const usersByEmail = new Map<string, Record<string, unknown>>();
    for (const acct of authAccounts.values()) {
      usersByEmail.set(acct.email, toSafeUserDto(acct));
    }

    const paymentsById = new Map<string, Record<string, unknown>>();
    for (const p of localPayments.values()) {
      paymentsById.set(p.id, { ...p });
    }

    const { client, configured } = getSupabaseServer();
    if (configured && client) {
      try {
        const [{ data: dbUsers }, { data: dbPayments }] = await Promise.all([
          client.from('users').select('*').order('updated_at', { ascending: false }).limit(200),
          client.from('payments').select('*').order('created_at', { ascending: false }).limit(200),
        ]);
        for (const u of dbUsers || []) {
          const email = String(u.email || '').toLowerCase();
          if (!email) continue;
          const mapped = mapSupabaseRowToAuthAccount(u as Record<string, unknown>);
          if (mapped) {
            const mem = authAccounts.get(email);
            if (!mapped.passwordHash && mem?.passwordHash) mapped.passwordHash = mem.passwordHash;
            authAccounts.set(email, mapped);
            usersByEmail.set(email, toSafeUserDto(mapped));
          }
        }
        for (const p of dbPayments || []) {
          const id = String(p.id);
          const mem = localPayments.get(id);
          paymentsById.set(id, { ...p, receipt_image: p.receipt_image || p.receipt_url || mem?.receipt_image || '' });
        }
      } catch {
        // return in-memory records cleanly
      }
    }

    const users = [...usersByEmail.values()];
    const payments = [...paymentsById.values()].sort((a, b) =>
      String(b.created_at || b.updated_at || '').localeCompare(String(a.created_at || a.updated_at || ''))
    );

    res.json({
      ok: true,
      stats: {
        totalUsers: users.length,
        paidUsers: users.filter((u) => u.planId && u.planId !== 'free').length,
        pendingPayments: payments.filter((p) => String(p.status).toLowerCase() === 'pending').length,
        approvedPayments: payments.filter((p) => String(p.status).toLowerCase() === 'approved').length,
      },
      users,
      payments,
      payoutSettings: currentPayoutSettings,
    });
  });

  app.patch('/api/admin/users/:email', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.isAdmin) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const email = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
    if (!email || email === ADMIN_EMAIL) {
      res.status(400).json({ error: 'Invalid user email.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const planId = body.planId ? normalizePlanId(body.planId) : undefined;
    const accessStatus =
      body.accessStatus === 'suspended' ? 'suspended' : body.accessStatus === 'active' ? 'active' : undefined;
    const toolOverrides = Array.isArray(body.toolOverrides)
      ? body.toolOverrides.map((x) => String(x)).filter((x) => PLAN_INCLUDED_TOOLS.pro.includes(x))
      : undefined;
    const blockedTools = Array.isArray(body.blockedTools)
      ? body.blockedTools.map((x) => String(x)).filter((x) => PLAN_INCLUDED_TOOLS.pro.includes(x))
      : undefined;

    let acct = await loadAuthAccountFromSupabase(email);
    if (!acct) {
      acct = {
        id: `usr_${crypto.randomBytes(6).toString('hex')}`,
        email,
        name: String(body.name || email.split('@')[0]),
        passwordHash: '',
        planId: planId || 'free',
        country: 'Pakistan',
        educationLevel: 'Undergraduate',
        institution: '',
        paymentMethod: '',
        accessStatus: accessStatus || 'active',
        toolOverrides: toolOverrides || [],
        blockedTools: blockedTools || [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
    } else {
      if (planId) acct.planId = planId;
      if (accessStatus) acct.accessStatus = accessStatus;
      if (toolOverrides) acct.toolOverrides = toolOverrides;
      if (blockedTools) acct.blockedTools = blockedTools;
      acct.updatedAt = Date.now();
    }

    await saveAuthAccountToSupabase(acct);
    res.json({ ok: true, user: toSafeUserDto(acct) });
  });

  app.patch('/api/admin/payments/:id', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.isAdmin) {
      res.status(403).json({ error: 'Only Admin can approve or reject payments.' });
      return;
    }
    const id = String(req.params.id || '').slice(0, 128);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawStatus = String(body.status || 'Pending').trim().toLowerCase();
    const status: 'Pending' | 'Approved' | 'Rejected' =
      rawStatus === 'approved' ? 'Approved' : rawStatus === 'rejected' ? 'Rejected' : 'Pending';
    const adminNote = String(body.admin_note || '').slice(0, 300);

    let payEmail = String(body.user_email || '').trim().toLowerCase();
    let payPlan = normalizePlanId(body.plan_name || body.plan_id);
    const memPay = localPayments.get(id);
    if (memPay) {
      memPay.status = status;
      memPay.admin_note = adminNote;
      memPay.updated_at = new Date().toISOString();
      payEmail = payEmail || memPay.user_email;
      payPlan = payPlan === 'free' ? memPay.plan_id : payPlan;
    }

    const { client, configured } = getSupabaseServer();
    if (configured && client) {
      try {
        const { data: updatedPay } = await client
          .from('payments')
          .update({ status, admin_note: adminNote, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .maybeSingle();
        if (updatedPay) {
          payEmail = payEmail || String(updatedPay.user_email || '').toLowerCase();
          if (updatedPay.plan_name) payPlan = normalizePlanId(updatedPay.plan_name);
        }
      } catch {
        // non-fatal
      }
    }

    // Automatically activate plan in Supabase when Admin approves receipt!
    if (status === 'Approved' && payEmail && payPlan !== 'free') {
      const acct = await loadAuthAccountFromSupabase(payEmail);
      if (acct) {
        acct.planId = payPlan;
        acct.accessStatus = 'active';
        acct.updatedAt = Date.now();
        await saveAuthAccountToSupabase(acct);
      } else if (configured && client) {
        try {
          await client
            .from('users')
            .update({ plan: planLabel(payPlan), updated_at: new Date().toISOString() })
            .eq('email', payEmail);
        } catch {
          // non-fatal
        }
      }
    }

    res.json({ ok: true, id, status, userEmail: payEmail, activatedPlan: status === 'Approved' ? payPlan : null });
  });

  app.put('/api/admin/payout-settings', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.isAdmin) {
      res.status(403).json({ error: 'Only Admin can update bank payout settings.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const nextSettings: PayoutSettings = {
      accountTitle: String(body.accountTitle || currentPayoutSettings.accountTitle).trim().slice(0, 120),
      bankName: String(body.bankName || currentPayoutSettings.bankName).trim().slice(0, 120),
      ibanOrAccount: String(body.ibanOrAccount || currentPayoutSettings.ibanOrAccount).trim().slice(0, 80),
      supportEmail: ADMIN_EMAIL,
    };
    const persisted = await savePayoutSettingsToSupabase(nextSettings);
    res.json({ ok: true, settings: nextSettings, persistedToSupabase: persisted });
  });

  // =========================================================================
  // SERVER-SIDE SUPABASE PROXY (Hardened against client spoofing)
  // =========================================================================
  app.get('/api/supabase/status', async (_req, res) => {
    const { client, bucket, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ configured: false, tablesReady: false, bucket });
      return;
    }
    try {
      const checks = await Promise.all([
        client.from('users').select('id').limit(1),
        client.from('payments').select('id').limit(1),
        client.from('subjects').select('id').limit(1),
        client.from('lectures').select('id').limit(1),
      ]);
      const tablesReady = checks.every((c) => !c.error);
      const rawErrors = checks.map((c) => c.error?.message || null).filter(Boolean) as string[];
      const reachable = !rawErrors.some((e) => /fetch failed|ECONN|ENOTFOUND|ETIMEDOUT/i.test(e));
      res.json({
        configured: true,
        reachable,
        tablesReady,
        bucket,
        message: tablesReady
          ? 'Supabase connected and all 4 tables ready.'
          : !reachable
            ? 'Supabase temporarily unreachable; server backup vault is active.'
            : 'Supabase connected; run schema setup for missing tables.',
        errors: rawErrors,
      });
    } catch (err) {
      res.json({
        configured: true,
        reachable: false,
        tablesReady: false,
        bucket,
        message: 'Supabase temporarily unreachable; server backup vault is active.',
        errors: [getErrorMessage(err)],
      });
    }
  });

  // 1. Users table sync (protected: Admin lists all; signed-in user sees own record only)
  app.get('/api/supabase/users', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated) {
      res.status(401).json({ ok: false, error: 'Sign in required.', rows: [] });
      return;
    }
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false, rows: [] });
      return;
    }
    const requestedEmail = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if (!authCheck.ctx.isAdmin && requestedEmail && requestedEmail !== authCheck.ctx.email) {
      res.status(403).json({ ok: false, error: 'Forbidden.', rows: [] });
      return;
    }
    const targetEmail = authCheck.ctx.isAdmin ? requestedEmail : authCheck.ctx.email || '';
    const q = targetEmail
      ? client.from('users').select('*').eq('email', targetEmail).limit(1)
      : client.from('users').select('*').order('updated_at', { ascending: false }).limit(200);
    const { data, error } = await q;
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message, rows: [] });
      return;
    }
    res.json({ ok: true, tableReady: true, rows: data || [] });
  });

  app.post('/api/supabase/users', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated) {
      res.status(401).json({ ok: false, error: 'Sign in required.' });
      return;
    }
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = authCheck.ctx.isAdmin
      ? String(body.email || '').trim().toLowerCase().slice(0, 160)
      : String(authCheck.ctx.email || '').trim().toLowerCase().slice(0, 160);
    const id = String(body.id || authCheck.ctx.uid || `usr_${Date.now()}`).trim().slice(0, 128);
    const name = String(body.name || email.split('@')[0] || 'Qalam Member').trim().slice(0, 120);
    // Only Admin can assign a paid plan; regular users keep their verified server plan
    const plan = authCheck.ctx.isAdmin
      ? planLabel(normalizePlanId(body.plan || 'Free'))
      : planLabel(authCheck.ctx.planId);
    if (!id || !email) {
      res.status(400).json({ ok: false, error: 'id and email are required.' });
      return;
    }
    const { data, error } = await client
      .from('users')
      .upsert(
        {
          id,
          name,
          email,
          plan,
          country: String(body.country || 'Pakistan').slice(0, 80),
          education_level: String(body.education_level || 'Undergraduate').slice(0, 80),
          institution: String(body.institution || '').slice(0, 160),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'email' }
      )
      .select()
      .maybeSingle();
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message });
      return;
    }
    res.json({ ok: true, row: data });
  });

  // 2. Payments table sync (non-admin submissions are strictly forced to status: 'Pending')
  app.get('/api/supabase/payments', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated) {
      res.status(401).json({ ok: false, error: 'Sign in required.', rows: [] });
      return;
    }
    const { client, configured } = getSupabaseServer();
    const targetEmail = authCheck.ctx.isAdmin
      ? typeof req.query.email === 'string'
        ? req.query.email.trim().toLowerCase()
        : ''
      : authCheck.ctx.email || '';

    const memRows = [...localPayments.values()].filter((p) =>
      targetEmail ? p.user_email === targetEmail : true
    );
    if (!configured || !client) {
      res.json({ ok: true, configured: false, rows: memRows });
      return;
    }
    const q = targetEmail
      ? client.from('payments').select('*').eq('user_email', targetEmail).order('created_at', { ascending: false })
      : client.from('payments').select('*').order('created_at', { ascending: false }).limit(200);
    const { data, error } = await q;
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message, rows: memRows });
      return;
    }
    const mergedRows = data && data.length
      ? data.map((p: Record<string, unknown>) => {
          const mem = localPayments.get(String(p.id));
          return { ...p, receipt_image: p.receipt_image || p.receipt_url || mem?.receipt_image || '' };
        })
      : memRows;
    res.json({ ok: true, tableReady: true, rows: mergedRows });
  });

  app.post('/api/supabase/payments', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    const { client, configured } = getSupabaseServer();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const isAdmin = Boolean(authCheck.ok && authCheck.ctx.isAdmin);
    const userEmail =
      authCheck.ok && authCheck.ctx.authenticated && !isAdmin
        ? String(authCheck.ctx.email || '').toLowerCase()
        : String(body.user_email || '').trim().toLowerCase().slice(0, 160);
    const tid = String(body.tid || '').trim().slice(0, 120);
    const sender = String(body.sender_number || '').trim().slice(0, 120);
    if (!tid || tid.length < 4 || !sender) {
      res.status(400).json({ ok: false, error: 'Valid Transaction ID (TID) and sender number are required.' });
      return;
    }
    const id = String(body.id || `pay_${crypto.randomBytes(6).toString('hex')}`).slice(0, 128);
    // CRITICAL SECURITY RULE: clients can NEVER self-approve their own payment
    const status: 'Pending' | 'Approved' | 'Rejected' = isAdmin
      ? (() => {
          const r = String(body.status || 'Pending').trim().toLowerCase();
          return r === 'approved' ? 'Approved' : r === 'rejected' ? 'Rejected' : 'Pending';
        })()
      : 'Pending';
    const rawReceipt = typeof body.receipt_image === 'string' ? body.receipt_image.trim() : '';
    const receiptImage =
      rawReceipt &&
      /^data:image\/(?:jpeg|jpg|png|webp);base64,[a-zA-Z0-9+/=]+$/i.test(rawReceipt) &&
      rawReceipt.length <= 1600000
        ? rawReceipt
        : '';
    if (rawReceipt && !receiptImage) {
      res.status(400).json({ ok: false, error: 'Receipt must be a valid JPG, PNG, or WebP image under 1.2 MB.' });
      return;
    }
    const planId = normalizePlanId(body.plan_name || body.plan_id || 'student');
    const recPay: PaymentRecord = {
      id,
      user_email: userEmail,
      user_name: String(body.user_name || userEmail.split('@')[0] || 'Student').trim().slice(0, 120),
      plan_name: planLabel(planId),
      plan_id: planId === 'free' ? 'student' : planId,
      tid,
      sender_number: sender,
      status,
      country: String(body.country || 'Pakistan').slice(0, 80),
      payment_method: String(body.payment_method || '').slice(0, 80),
      amount_display: String(body.amount_display || '').slice(0, 40),
      admin_note: isAdmin ? String(body.admin_note || '').slice(0, 300) : '',
      receipt_image: receiptImage || undefined,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localPayments.set(id, recPay);
    schedulePersistServerState();

    if (!configured || !client) {
      res.json({ ok: true, configured: false, row: recPay });
      return;
    }
    const fullPayRow = {
      id: recPay.id,
      user_email: recPay.user_email,
      user_name: recPay.user_name,
      plan_name: recPay.plan_name,
      plan_id: recPay.plan_id,
      tid: recPay.tid,
      sender_number: recPay.sender_number,
      status: recPay.status,
      country: recPay.country,
      payment_method: recPay.payment_method,
      amount_display: recPay.amount_display,
      admin_note: recPay.admin_note,
      receipt_image: recPay.receipt_image || '',
      updated_at: recPay.updated_at,
    };
    let { data, error } = await client.from('payments').upsert(fullPayRow, { onConflict: 'id' }).select().maybeSingle();
    if (error && isMissingColumnError(error)) {
      const legacyPayRow = {
        id: recPay.id,
        user_email: recPay.user_email,
        user_name: recPay.user_name,
        plan_name: recPay.plan_name,
        tid: recPay.tid,
        sender_number: recPay.sender_number,
        status: recPay.status,
        country: recPay.country,
        payment_method: recPay.payment_method,
        amount_display: recPay.amount_display,
        admin_note: recPay.admin_note,
        updated_at: recPay.updated_at,
      };
      ({ data, error } = await client.from('payments').upsert(legacyPayRow, { onConflict: 'id' }).select().maybeSingle());
    }
    if (error) {
      res.json({ ok: true, tableReady: !isMissingTableError(error), error: error.message, row: recPay });
      return;
    }
    res.json({ ok: true, row: data ? { ...data, receipt_image: data.receipt_image || recPay.receipt_image || '' } : recPay });
  });

  app.patch('/api/supabase/payments/:id', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.isAdmin) {
      res.status(403).json({ error: 'Only admin can update payment status.' });
      return;
    }
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false });
      return;
    }
    const id = String(req.params.id || '').slice(0, 128);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawStatus = String(body.status || 'Pending').trim().toLowerCase();
    const status =
      rawStatus === 'approved' ? 'Approved' : rawStatus === 'rejected' ? 'Rejected' : 'Pending';
    const { data, error } = await client
      .from('payments')
      .update({
        status,
        admin_note: String(body.admin_note || '').slice(0, 300),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .maybeSingle();
    if (error) {
      res.json({ ok: false, error: error.message });
      return;
    }
    res.json({ ok: true, row: data });
  });

  // 3. Subjects table sync (name, color, user_email, date_added)
  app.get('/api/supabase/subjects', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false, rows: [] });
      return;
    }
    const email = authCheck.ok && authCheck.ctx.authenticated ? String(authCheck.ctx.email || '').toLowerCase() : '';
    const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    let q = client.from('subjects').select('*').order('created_at', { ascending: true }).limit(200);
    if (email && !(authCheck.ok && authCheck.ctx.isAdmin)) {
      q = q.or(`user_email.eq.${email},user_email.eq.,user_email.is.null`);
    }
    if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
      q = q.eq('date_added', dateFilter);
    }
    let { data, error } = await q;
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await client.from('subjects').select('*').order('created_at', { ascending: true }).limit(200));
    }
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message, rows: [] });
      return;
    }
    res.json({ ok: true, tableReady: true, rows: data || [] });
  });

  app.post('/api/supabase/subjects', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to save subjects to cloud.' });
      return;
    }
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = String(body.id || `subj-${Date.now()}`).slice(0, 128);
    const name = String(body.name || '').trim().slice(0, 100);
    if (!name) {
      res.status(400).json({ ok: false, error: 'Subject name is required.' });
      return;
    }
    const dateAdded = String(body.date_added || body.dateAdded || new Date().toISOString().slice(0, 10)).slice(0, 20);
    const fullRow = {
      id,
      name,
      color: String(body.color || '#2563EB').slice(0, 24),
      code: String(body.code || '').slice(0, 24),
      user_email: email,
      date_added: dateAdded,
    };
    let { data, error } = await client.from('subjects').upsert(fullRow, { onConflict: 'id' }).select().maybeSingle();
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await client
        .from('subjects')
        .upsert({ id, name, color: fullRow.color, code: fullRow.code }, { onConflict: 'id' })
        .select()
        .maybeSingle());
    }
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message });
      return;
    }
    res.json({ ok: true, row: data });
  });

  app.delete('/api/supabase/subjects/:id', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to delete subjects.' });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const isAdmin = authCheck.ctx.isAdmin;
    const id = String(req.params.id || '').slice(0, 128);
    const subjectNameParam = typeof req.query.name === 'string' ? req.query.name.trim() : '';

    // Always clean in-memory backup vault first so deleted items never return
    let deletedLecturesCount = 0;
    const vault = userCloudBackups.get(email);
    if (vault) {
      const targetSubj = vault.subjects.find((s) => String(s.id) === id);
      const targetName = subjectNameParam || String(targetSubj?.name || '');
      vault.subjects = vault.subjects.filter((s) => String(s.id) !== id);
      const before = vault.lectures.length;
      vault.lectures = vault.lectures.filter((l) => {
        const sid = String(l.subject_id || l.subjectId || '');
        const sname = String(l.subject || '');
        return sid !== id && (!targetName || sname !== targetName);
      });
      deletedLecturesCount = Math.max(0, before - vault.lectures.length);
      vault.updatedAt = new Date().toISOString();
    }

    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: true, configured: false, deletedLecturesCount });
      return;
    }

    try {
      const { data: existingSubj } = await client.from('subjects').select('*').eq('id', id).maybeSingle();
      if (existingSubj && !isAdmin) {
        const owner = String((existingSubj as Record<string, unknown>).user_email || '').toLowerCase();
        if (owner && owner !== email) {
          res.status(403).json({ ok: false, error: 'You can only delete your own subjects.' });
          return;
        }
      }
      const resolvedName = subjectNameParam || String((existingSubj as Record<string, unknown> | null)?.name || '');

      // Cascade-delete lectures belonging to this subject for the user
      let lecQ = client.from('lectures').select('id');
      if (!isAdmin) lecQ = lecQ.eq('user_email', email);
      lecQ = lecQ.eq('subject_id', id);
      const { data: byId } = await lecQ;
      const idsToDelete = new Set<string>((byId || []).map((r: { id: string }) => String(r.id)));
      if (resolvedName) {
        let nameQ = client.from('lectures').select('id').eq('subject', resolvedName);
        if (!isAdmin) nameQ = nameQ.eq('user_email', email);
        const { data: byName } = await nameQ;
        for (const r of byName || []) idsToDelete.add(String((r as { id: string }).id));
      }
      if (idsToDelete.size > 0) {
        const idArr = [...idsToDelete];
        await client.from('lectures').delete().in('id', idArr);
        deletedLecturesCount = Math.max(deletedLecturesCount, idArr.length);
      }

      const { error } = await client.from('subjects').delete().eq('id', id);
      if (error) {
        res.json({ ok: false, error: error.message });
        return;
      }
      res.json({ ok: true, deletedLecturesCount });
    } catch (err) {
      res.json({ ok: false, error: getErrorMessage(err) });
    }
  });

  // 4. Lectures table sync (per user & date, media links, pipeline JSON & complete notes PDF HTML)
  app.get('/api/supabase/lectures', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to read cloud lectures.', rows: [] });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const isAdmin = authCheck.ctx.isAdmin;
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false, rows: [] });
      return;
    }
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const qText = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    let queryBuilder = client.from('lectures').select('*');
    if (!isAdmin) {
      queryBuilder = queryBuilder.eq('user_email', email);
    }
    if (id) {
      queryBuilder = queryBuilder.eq('id', id).limit(1);
    } else if (date) {
      queryBuilder = queryBuilder.eq('date', date).order('created_at', { ascending: false });
    } else if (qText) {
      const safe = qText.replace(/[%(),]/g, ' ').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(safe)) {
        queryBuilder = queryBuilder.eq('date', safe).order('created_at', { ascending: false });
      } else {
        queryBuilder = queryBuilder
          .or(`title.ilike.%${safe}%,subject.ilike.%${safe}%,summary.ilike.%${safe}%`)
          .order('created_at', { ascending: false })
          .limit(100);
      }
    } else {
      queryBuilder = queryBuilder.order('created_at', { ascending: false }).limit(500);
    }

    const { data, error } = await queryBuilder;
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message, rows: [] });
      return;
    }
    res.json({ ok: true, tableReady: true, rows: data || [] });
  });

  app.post('/api/supabase/lectures', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to save lectures to cloud.' });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: false, configured: false });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const id = String(b.id || '').trim().slice(0, 128);
    const date = String(b.date || b.dateKey || '').trim().slice(0, 20);
    const title = String(b.title || 'Untitled Lecture').trim().slice(0, 240);
    if (!id || !date) {
      res.status(400).json({ ok: false, error: 'id and date (YYYY-MM-DD) are required.' });
      return;
    }

    const notesObj =
      b.notes && typeof b.notes === 'object'
        ? (b.notes as Record<string, unknown>)
        : {
            bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks : [],
            pastedEntries: Array.isArray(b.pastedEntries) ? b.pastedEntries : [],
            definitions: Array.isArray(b.definitions) ? b.definitions : [],
            homework: Array.isArray(b.homework) ? b.homework : [],
            summaryList: Array.isArray(b.summaryList) ? b.summaryList : [],
          };

    const fullRow = {
      id,
      date,
      subject: String(b.subject || 'General Lecture').slice(0, 120),
      subject_id: String(b.subject_id || b.subjectId || '').slice(0, 120),
      title,
      summary: Array.isArray(b.summary) ? b.summary.join('\n') : String(b.summary || ''),
      full_notes: String(b.full_notes || b.cleanNotes || ''),
      notes: notesObj,
      important_points: Array.isArray(b.important_points) ? b.important_points : [],
      homework_suggestions: Array.isArray(b.homework_suggestions) ? b.homework_suggestions : (Array.isArray(b.homework) ? b.homework : []),
      pasted_text: String(b.pasted_text || ''),
      transcript: String(b.transcript || ''),
      imported_transcript: String(b.imported_transcript || ''),
      audio_link: String(b.audio_link || ''),
      imported_audio_link: String(b.imported_audio_link || ''),
      video_link: String(b.video_link || ''),
      photos_links: Array.isArray(b.photos_links) ? b.photos_links : [],
      page_link: String(b.page_link || `/?lecture=${encodeURIComponent(id)}&date=${encodeURIComponent(date)}`),
      language_mode: String(b.language_mode || 'bilingual_ur'),
      duration_sec: Number(b.duration_sec || b.durationSec || 0),
      video_start_offset_sec: Number(b.video_start_offset_sec || 0),
      user_email: email,
      pipeline_json: b.pipeline_json && typeof b.pipeline_json === 'object' ? b.pipeline_json : (b.pipeline && typeof b.pipeline === 'object' ? b.pipeline : {}),
      pdf_html: String(b.pdf_html || b.completePdfHtml || '').slice(0, 400000),
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await client.from('lectures').upsert(fullRow, { onConflict: 'id' }).select().maybeSingle();
    if (error && isMissingColumnError(error)) {
      const { pipeline_json: _pj, pdf_html: _ph, ...legacyRow } = fullRow;
      ({ data, error } = await client.from('lectures').upsert(legacyRow, { onConflict: 'id' }).select().maybeSingle());
    }
    if (error) {
      res.json({ ok: false, tableReady: !isMissingTableError(error), error: error.message });
      return;
    }
    res.json({ ok: true, row: data });
  });

  app.delete('/api/supabase/lectures/:id', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to delete lectures.' });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const isAdmin = authCheck.ctx.isAdmin;
    const id = String(req.params.id || '').slice(0, 128);

    const vault = userCloudBackups.get(email);
    if (vault) {
      vault.lectures = vault.lectures.filter((l) => String(l.id) !== id);
      vault.updatedAt = new Date().toISOString();
    }

    const { client, configured } = getSupabaseServer();
    if (!configured || !client) {
      res.json({ ok: true, configured: false });
      return;
    }
    try {
      if (!isAdmin) {
        const { data: existing } = await client.from('lectures').select('user_email').eq('id', id).maybeSingle();
        const owner = String((existing as Record<string, unknown> | null)?.user_email || '').toLowerCase();
        if (owner && owner !== email) {
          res.status(403).json({ ok: false, error: 'You can only delete your own lectures.' });
          return;
        }
      }
      const { error } = await client.from('lectures').delete().eq('id', id);
      if (error) {
        res.json({ ok: false, error: error.message });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.json({ ok: false, error: getErrorMessage(err) });
    }
  });

  // 4b. Authenticated Cloud Backup & Restore (Supabase primary + memory cache fallback)
  app.post('/api/supabase/backup', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to sync cloud backup.' });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const rawSubjects = Array.isArray(b.subjects) ? b.subjects.slice(0, 120) : [];
    const rawLectures = Array.isArray(b.lectures) ? b.lectures.slice(0, 500) : [];

    const cleanSubjects = rawSubjects
      .map((s) => {
        const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        const id = String(obj.id || '').trim().slice(0, 128);
        const name = String(obj.name || '').trim().slice(0, 100);
        if (!id || !name) return null;
        return {
          id,
          name,
          color: String(obj.color || '#2563EB').slice(0, 24),
          code: String(obj.code || '').slice(0, 24),
          user_email: email,
          date_added: String(obj.dateAdded || obj.date_added || new Date().toISOString().slice(0, 10)).slice(0, 20),
        };
      })
      .filter(Boolean) as Array<Record<string, unknown>>;

    const cleanLectures = rawLectures
      .map((l) => {
        const obj = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
        const id = String(obj.id || '').trim().slice(0, 128);
        const date = String(obj.date || obj.dateKey || '').trim().slice(0, 20);
        if (!id || !date) return null;
        const summaryStr = Array.isArray(obj.summary) ? obj.summary.join('\n') : String(obj.summary || '').slice(0, 4000);
        return {
          id,
          date,
          dateKey: date,
          subject: String(obj.subject || 'General Lecture').slice(0, 120),
          subject_id: String(obj.subjectId || obj.subject_id || '').slice(0, 120),
          title: String(obj.title || 'Untitled Lecture').slice(0, 240),
          summary: summaryStr,
          summaryArr: Array.isArray(obj.summary) ? obj.summary.slice(0, 30) : [],
          cleanNotes: String(obj.cleanNotes || obj.full_notes || '').slice(0, 30000),
          full_notes: String(obj.cleanNotes || obj.full_notes || '').slice(0, 30000),
          definitions: Array.isArray(obj.definitions) ? obj.definitions.slice(0, 60) : [],
          homework: Array.isArray(obj.homework) ? obj.homework.slice(0, 60) : [],
          pastedEntries: Array.isArray(obj.pastedEntries) ? obj.pastedEntries.slice(0, 120) : [],
          bookmarks: Array.isArray(obj.bookmarks) ? obj.bookmarks.slice(0, 120) : [],
          pipeline: obj.pipeline && typeof obj.pipeline === 'object' ? obj.pipeline : {},
          completePdfHtml: String(obj.completePdfHtml || obj.pdf_html || '').slice(0, 300000),
          durationSec: Number(obj.durationSec || obj.duration_sec || 0),
          createdAt: Number(obj.createdAt || Date.now()),
          user_email: email,
          page_link: `/?lecture=${encodeURIComponent(id)}&date=${encodeURIComponent(date)}`,
        };
      })
      .filter(Boolean) as Array<Record<string, unknown>>;

    const updatedAt = new Date().toISOString();
    userCloudBackups.set(email, { updatedAt, subjects: cleanSubjects, lectures: cleanLectures });

    let supabaseSynced = false;
    let supabaseWarning = '';
    const { client, configured } = getSupabaseServer();
    if (configured && client) {
      try {
        if (cleanSubjects.length) {
          let { error: sErr } = await client.from('subjects').upsert(cleanSubjects, { onConflict: 'id' });
          if (sErr && isMissingColumnError(sErr)) {
            const legacySubj = cleanSubjects.map(({ user_email: _u, date_added: _d, ...rest }) => rest);
            ({ error: sErr } = await client.from('subjects').upsert(legacySubj, { onConflict: 'id' }));
          }
          if (sErr) supabaseWarning = sErr.message;
        }
        if (cleanLectures.length) {
          const dbLectures = cleanLectures.map((l) => ({
            id: l.id,
            date: l.date,
            subject: l.subject,
            subject_id: l.subject_id,
            title: l.title,
            summary: l.summary,
            full_notes: l.full_notes,
            notes: {
              bookmarks: l.bookmarks,
              pastedEntries: l.pastedEntries,
              definitions: l.definitions,
              homework: l.homework,
              summaryArr: l.summaryArr,
            },
            homework_suggestions: l.homework,
            duration_sec: l.durationSec,
            user_email: email,
            page_link: l.page_link,
            pipeline_json: l.pipeline,
            pdf_html: l.completePdfHtml,
            updated_at: updatedAt,
          }));
          let { error: lErr } = await client.from('lectures').upsert(dbLectures, { onConflict: 'id' });
          if (lErr && isMissingColumnError(lErr)) {
            const legacyLecs = dbLectures.map(({ pipeline_json: _p, pdf_html: _h, ...rest }) => rest);
            ({ error: lErr } = await client.from('lectures').upsert(legacyLecs, { onConflict: 'id' }));
          }
          if (lErr && !supabaseWarning) supabaseWarning = lErr.message;
        }
        supabaseSynced = !supabaseWarning;
      } catch (err) {
        supabaseWarning = getErrorMessage(err);
      }
    }

    res.json({
      ok: true,
      syncedSubjects: cleanSubjects.length,
      syncedLectures: cleanLectures.length,
      updatedAt,
      supabaseSynced,
      destination: supabaseSynced ? 'Supabase Cloud' : 'Temporary Cache (Check Supabase)',
      warning: supabaseSynced ? undefined : (supabaseWarning || undefined),
    });
  });

  app.get('/api/supabase/backup', async (req, res) => {
    const authCheck = await verifyCallerEntitlement(req);
    if (!authCheck.ok || !authCheck.ctx.authenticated || !authCheck.ctx.email) {
      res.status(401).json({ ok: false, error: 'Sign in required to restore cloud backup.' });
      return;
    }
    const email = authCheck.ctx.email.toLowerCase();
    const { client, configured } = getSupabaseServer();
    if (configured && client) {
      try {
        let sRes = await client
          .from('subjects')
          .select('*')
          .or(`user_email.eq.${email},user_email.eq.,user_email.is.null`)
          .order('created_at', { ascending: true })
          .limit(120);
        if (sRes.error && isMissingColumnError(sRes.error)) {
          sRes = await client.from('subjects').select('*').order('created_at', { ascending: true }).limit(120);
        }
        const lRes = await client
          .from('lectures')
          .select('*')
          .eq('user_email', email)
          .order('created_at', { ascending: false })
          .limit(500);
        if (!sRes.error && !lRes.error) {
          const sRows = sRes.data || [];
          const lRows = lRes.data || [];
          res.json({
            ok: true,
            source: 'Supabase Cloud',
            subjects: sRows.map((s: Record<string, unknown>) => ({
              id: s.id,
              name: s.name,
              color: s.color || '#2563EB',
              code: s.code || '',
              dateAdded: s.date_added || (s.created_at ? String(s.created_at).slice(0, 10) : ''),
            })),
            lectures: lRows.map((r: Record<string, unknown>) => {
              const nObj = (r.notes && typeof r.notes === 'object' ? r.notes : {}) as Record<string, unknown>;
              const sumStr = String(r.summary || '');
              const sumArr = Array.isArray(nObj.summaryArr)
                ? nObj.summaryArr
                : sumStr
                  ? sumStr.split('\n').map((x) => x.trim()).filter(Boolean)
                  : [];
              return {
                id: r.id,
                date: r.date,
                dateKey: r.date,
                subject: r.subject || 'General Lecture',
                subjectId: r.subject_id || 'subj-general',
                title: r.title || 'Untitled Lecture',
                summary: sumArr,
                cleanNotes: r.full_notes || '',
                definitions: Array.isArray(nObj.definitions) ? nObj.definitions : [],
                homework: Array.isArray(nObj.homework) ? nObj.homework : (Array.isArray(r.homework_suggestions) ? r.homework_suggestions : []),
                bookmarks: Array.isArray(nObj.bookmarks) ? nObj.bookmarks : [],
                pastedEntries: Array.isArray(nObj.pastedEntries) ? nObj.pastedEntries : [],
                pipeline: r.pipeline_json && typeof r.pipeline_json === 'object' ? r.pipeline_json : null,
                completePdfHtml: String(r.pdf_html || ''),
                durationSec: Number(r.duration_sec || 0),
                createdAt: r.updated_at ? Date.parse(String(r.updated_at)) || Date.now() : Date.now(),
              };
            }),
          });
          return;
        }
      } catch {
        // fallback cleanly to memory cache
      }
    }

    const vault = userCloudBackups.get(email);
    if (!vault) {
      res.json({ ok: true, source: 'Server Cache', subjects: [], lectures: [], empty: true });
      return;
    }
    res.json({
      ok: true,
      source: 'Server Cache',
      updatedAt: vault.updatedAt,
      subjects: vault.subjects,
      lectures: vault.lectures,
    });
  });

  // 5. Supabase Storage Upload Proxy (Audio / Synced Video / Imported Audio / Board Photos)
  app.post(
    '/api/supabase/upload',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const { client, bucket, configured } = getSupabaseServer();
      if (!configured || !client) {
        res.json({ ok: false, configured: false, publicUrl: '' });
        return;
      }
      const buffer = req.body as Buffer;
      if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
        res.status(400).json({ ok: false, error: 'Empty upload buffer.' });
        return;
      }
      const lectureId = String(req.headers['x-lecture-id'] || `lec-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const kind = String(req.headers['x-media-kind'] || 'audio').replace(/[^a-zA-Z0-9_-]/g, '');
      const contentType = String(req.headers['x-mime-type'] || 'application/octet-stream').split(';')[0].trim();
      const ext = contentType.includes('mp4')
        ? 'mp4'
        : contentType.includes('video')
          ? 'webm'
          : contentType.includes('mpeg') || contentType.includes('mp3')
            ? 'mp3'
            : contentType.includes('png')
              ? 'png'
              : contentType.includes('jpeg') || contentType.includes('jpg')
                ? 'jpg'
                : contentType.includes('wav')
                  ? 'wav'
                  : 'webm';
      const storagePath = `${lectureId}/${kind}-${Date.now()}.${ext}`;

      try {
        const { error } = await client.storage.from(bucket).upload(storagePath, buffer, {
          contentType,
          upsert: true,
        });
        if (error) {
          res.json({ ok: false, error: error.message, publicUrl: '' });
          return;
        }
        const { data: pub } = client.storage.from(bucket).getPublicUrl(storagePath);
        res.json({ ok: true, storagePath, publicUrl: pub?.publicUrl || '' });
      } catch (err) {
        res.json({ ok: false, error: getErrorMessage(err), publicUrl: '' });
      }
    }
  );

  // Transcribe audio (supports long lectures up to 250MB via Gemini Files API)
  app.post(
    '/api/lectures/transcribe',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const rawMime = String(req.headers['x-mime-type'] || 'audio/webm');
      const mimeType = rawMime.split(';')[0].trim() || 'audio/webm';
      const languageMode = String(req.headers['x-language-mode'] || 'en');
      const buffer = req.body as Buffer;

      if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
        res.status(400).json({ error: 'Empty audio payload received.' });
        return;
      }

      const ext = mimeType.includes('mp3') || mimeType.includes('mpeg')
        ? 'mp3'
        : mimeType.includes('wav')
          ? 'wav'
          : mimeType.includes('mp4') || mimeType.includes('m4a')
            ? 'm4a'
            : mimeType.includes('ogg')
              ? 'ogg'
              : 'webm';

      let tmpPath: string | null = null;
      let uploadedFileName: string | null = null;
      let ai: GoogleGenAI | null = null;

      try {
        const client = getAI();
        ai = client;
        const promptText =
          languageMode === 'bilingual_ur'
            ? 'Listen carefully to this entire audio lecture or voice recording and transcribe every spoken sentence accurately with [MM:SS] timestamps and paragraph breaks. If Urdu or Hindi is spoken, transcribe it accurately (preserving English technical terms cleanly). If English is spoken, transcribe verbatim. Do not skip content.'
            : 'Listen carefully to this entire audio lecture or voice recording and transcribe all spoken words accurately with [MM:SS] timestamps and clean topic paragraphs.';

        const runAudioModel = async (
          modelName: string,
          part: Record<string, unknown>
        ): Promise<string> => {
          const response = await withRetry(() =>
            client.models.generateContent({
              model: modelName,
              contents: {
                parts: [part, { text: promptText }],
              },
            })
          );
          return (response.text ?? '').trim();
        };

        let audioPart: Record<string, unknown>;

        if (buffer.length <= 12 * 1024 * 1024) {
          audioPart = {
            inlineData: {
              mimeType,
              data: buffer.toString('base64'),
            },
          };
        } else {
          tmpPath = path.join(os.tmpdir(), `qalam-lecture-${Date.now()}.${ext}`);
          await fs.promises.writeFile(tmpPath, buffer);
          const uploaded = await client.files.upload({
            file: tmpPath,
            config: { mimeType },
          });
          uploadedFileName = uploaded.name ?? null;

          let activeFile = uploaded;
          let attempts = 0;
          while (activeFile.state === 'PROCESSING' && attempts < 45) {
            await new Promise((r) => setTimeout(r, 2000));
            if (!activeFile.name) break;
            activeFile = await client.files.get({ name: activeFile.name });
            attempts++;
          }

          if (activeFile.state === 'FAILED' || !activeFile.uri) {
            throw new Error('Audio file processing failed on Gemini File API.');
          }

          audioPart = {
            fileData: {
              fileUri: activeFile.uri,
              mimeType: activeFile.mimeType || mimeType,
            },
          };
        }

        let transcript = '';
        try {
          transcript = await runAudioModel('gemini-3.5-transcribe', audioPart);
        } catch (err) {
          console.warn('gemini-3.5-transcribe fallback:', getErrorMessage(err));
          const resp = await generateWithFallback(client, {
            contents: { parts: [audioPart, { text: promptText }] },
          });
          transcript = (resp.text ?? '').trim();
        }

        if (!transcript) {
          res.status(422).json({
            error:
              'No intelligible speech was detected in this recording. Try speaking closer to the microphone or check microphone permissions.',
          });
          return;
        }

        res.json({ transcript });
      } catch (err) {
        console.error('Transcription error:', err);
        res.status(500).json({ error: formatCleanError(err) });
      } finally {
        if (tmpPath) {
          fs.promises.unlink(tmpPath).catch(() => {});
        }
        if (uploadedFileName && ai) {
          ai.files.delete({ name: uploadedFileName }).catch(() => {});
        }
      }
    }
  );

  // Analyze transcript -> Notes + Solved Assignments (with generated diagrams) + Tasks + Quiz + Live Web Research
  app.post('/api/lectures/analyze', async (req, res) => {
    try {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const ai = getAI();
      const { transcript, title, languageMode = 'en', bookmarks = [] } = (req.body ?? {}) as {
        transcript?: string;
        title?: string;
        languageMode?: string;
        bookmarks?: { timestampSec: number; label: string }[];
      };

      if (!transcript || !transcript.trim()) {
        res.status(400).json({ error: 'Transcript text is required for analysis.' });
        return;
      }

      const langInstruction =
        languageMode === 'bilingual_ur'
          ? 'Write clear, authoritative explanations in English paired with concise Urdu summaries/explanations (using clean Urdu script where helpful) so bilingual students master both concepts and technical English terminology.'
          : 'Write clear, structured, publication-grade academic and professional English.';

      const bookmarkNote =
        bookmarks.length > 0
          ? `\nUser-marked lecture highlights:\n${bookmarks
              .map((b) => `- [${Math.floor(b.timestampSec / 60)}m ${b.timestampSec % 60}s] ${b.label}`)
              .join('\n')}`
          : '';

      const structuredResp = await generateWithFallback(ai, {
        timeoutMs: 45000,
        contents: `Analyze this lecture/voice recording transcript deeply and generate comprehensive, university- & industry-grade deliverables.
Title hint: ${title || 'Untitled Lecture'}
${langInstruction}
${bookmarkNote}

Requirements:
1. "notes": Rich, authoritative study & reference notes covering every core topic, exact definitions, mathematical/technical derivations or frameworks, real-world examples, and exam/interview takeaways.
2. "assignments": Extract every assignment, homework, problem set, or project announced in the lecture. If no explicit assignment was announced, synthesize 1 rigorous applied capstone assignment directly testing the lecture's core concepts. Solve each assignment completely in "solvedSolutionMarkdown" with step-by-step methodology, deep reasoning, and references, AND craft a descriptive "imagePrompt" for an educational diagram/figure to embed in the assignment PDF.
3. "tasks": Extract every actionable deadline, reading, preparation item, or follow-up task.
4. "quiz": Generate 8 high-yield multiple-choice questions (mix of easy, medium, and hard conceptual + applied problems) with 4 options each, the 0-based correctIndex, and a crisp explanation.

Transcript:
${transcript}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              refinedTitle: { type: Type.STRING },
              subject: { type: Type.STRING },
              notes: {
                type: Type.OBJECT,
                properties: {
                  executiveSummary: { type: Type.STRING },
                  sections: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        heading: { type: Type.STRING },
                        keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                        detailedExplanation: { type: Type.STRING },
                        examples: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['heading', 'keyPoints', 'detailedExplanation', 'examples'],
                    },
                  },
                  formulasOrFrameworks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['executiveSummary', 'sections', 'formulasOrFrameworks', 'keyTakeaways'],
              },
              assignments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    promptSummary: { type: Type.STRING },
                    requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                    solvedSolutionMarkdown: { type: Type.STRING },
                    imagePrompt: { type: Type.STRING },
                    imageCaption: { type: Type.STRING },
                    referencesUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'title',
                    'promptSummary',
                    'requirements',
                    'solvedSolutionMarkdown',
                    'imagePrompt',
                    'imageCaption',
                    'referencesUsed',
                  ],
                },
              },
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    dueHint: { type: Type.STRING },
                    category: { type: Type.STRING },
                  },
                  required: ['title', 'priority', 'dueHint', 'category'],
                },
              },
              quiz: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation', 'difficulty'],
                },
              },
            },
            required: ['refinedTitle', 'subject', 'notes', 'assignments', 'tasks', 'quiz'],
          },
        },
      });

      const structuredData = safeParseJson<Record<string, any>>(structuredResp.text ?? '', {});
      if (!structuredData.notes) {
        throw new Error('Could not structure lecture deliverables cleanly. Please retry.');
      }

      const researchPrompt = `Based on this lecture transcript (${title || 'Lecture'}), perform research on the core topics discussed.
Identify:
1. What NEW research, recent papers, or emerging developments exist right now in this field.
2. What industry professionals and researchers say about practical adoption, limitations, and future direction.
3. High-impact open research questions a student or professional could explore next.
${langInstruction}

Return the response as clean JSON matching this exact structure (no markdown fences):
{
  "overview": "string",
  "newFrontiers": [{ "topic": "string", "summary": "string", "whyItMatters": "string" }],
  "professionalPerspectives": ["string"],
  "openResearchQuestions": ["string"]
}

Transcript excerpt:
${transcript.slice(0, 12000)}`;

      let researchResp: unknown;
      if (Date.now() > searchQuotaCooldownUntil) {
        try {
          researchResp = await withRetry(() =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: researchPrompt,
              config: {
                tools: [{ googleSearch: {} }],
              },
            })
          );
        } catch (err) {
          if (isQuotaOrNotFoundError(err)) {
            searchQuotaCooldownUntil = Date.now() + 15 * 60 * 1000;
          }
          researchResp = await generateWithFallback(ai, {
            contents: researchPrompt,
          });
        }
      } else {
        researchResp = await generateWithFallback(ai, {
          contents: researchPrompt,
        });
      }

      let researchData = {
        overview: '',
        newFrontiers: [] as { topic: string; summary: string; whyItMatters: string }[],
        professionalPerspectives: [] as string[],
        openResearchQuestions: [] as string[],
      };
      const rawResearch = ((researchResp as { text?: string }).text ?? '').trim();
      const parsedResearch = safeParseJson<Partial<typeof researchData> | null>(rawResearch, null);
      if (parsedResearch && typeof parsedResearch === 'object') {
        researchData = {
          overview: String(parsedResearch.overview || ''),
          newFrontiers: Array.isArray(parsedResearch.newFrontiers) ? parsedResearch.newFrontiers : [],
          professionalPerspectives: Array.isArray(parsedResearch.professionalPerspectives)
            ? parsedResearch.professionalPerspectives.map(String)
            : [],
          openResearchQuestions: Array.isArray(parsedResearch.openResearchQuestions)
            ? parsedResearch.openResearchQuestions.map(String)
            : [],
        };
      } else {
        researchData.overview = rawResearch;
      }

      const citations = extractGroundingCitations(researchResp);

      const assignments = Array.isArray(structuredData.assignments) ? structuredData.assignments : [];
      const enrichedAssignments = await Promise.all(
        assignments.map(async (a: Record<string, unknown>, idx: number) => {
          let generatedImageUrl: string | undefined;
          if (idx < 2 && typeof a.imagePrompt === 'string' && a.imagePrompt.trim()) {
            const img = await generateDiagramImage(ai, a.imagePrompt, '4:3');
            if (img) generatedImageUrl = img;
          }
          return {
            id: `asg-${Date.now()}-${idx}`,
            title: String(a.title || `Assignment ${idx + 1}`),
            promptSummary: String(a.promptSummary || ''),
            requirements: Array.isArray(a.requirements) ? a.requirements.map(String) : [],
            solvedSolutionMarkdown: String(a.solvedSolutionMarkdown || ''),
            imagePrompt: String(a.imagePrompt || ''),
            imageCaption: String(a.imageCaption || 'Supporting technical diagram'),
            generatedImageUrl,
            referencesUsed: Array.isArray(a.referencesUsed) ? a.referencesUsed.map(String) : [],
          };
        })
      );

      res.json({
        refinedTitle: structuredData.refinedTitle || title || 'Processed Lecture',
        subject: structuredData.subject || 'General',
        notes: structuredData.notes,
        assignments: enrichedAssignments,
        tasks: Array.isArray(structuredData.tasks)
          ? structuredData.tasks.map((t: Record<string, unknown>, idx: number) => ({
              id: `task-${Date.now()}-${idx}`,
              title: String(t.title || ''),
              priority: t.priority === 'high' || t.priority === 'low' ? t.priority : 'medium',
              dueHint: String(t.dueHint || 'This week'),
              category:
                t.category === 'assignment' ||
                t.category === 'study' ||
                t.category === 'research' ||
                t.category === 'followup'
                  ? t.category
                  : 'study',
              completed: false,
              createdAt: Date.now(),
            }))
          : [],
        quiz: Array.isArray(structuredData.quiz)
          ? structuredData.quiz.map((q: Record<string, unknown>, idx: number) => ({
              id: `q-${Date.now()}-${idx}`,
              question: String(q.question || ''),
              options: Array.isArray(q.options) ? q.options.map(String) : [],
              correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
              explanation: String(q.explanation || ''),
              difficulty: q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium',
            }))
          : [],
        research: {
          ...researchData,
          citations,
        },
      });
    } catch (err) {
      console.error('Analyze error:', err);
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // Board / Notebook Photo Auto-OCR (Urdu + English + Math Formulas)
  app.post('/api/lectures/ocr', async (req, res) => {
    try {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const { imageBase64, imageMimeType = 'image/jpeg', languageMode = 'bilingual_ur' } = (req.body ?? {}) as {
        imageBase64?: string;
        imageMimeType?: string;
        languageMode?: string;
      };
      if (!imageBase64) {
        res.status(400).json({ error: 'imageBase64 is required for OCR.' });
        return;
      }
      const ai = getAI();
      const ocrPrompt =
        languageMode === 'bilingual_ur'
          ? 'Read all text, headings, bullet points, math equations, diagrams labels, and handwritten notes from this classroom whiteboard or notebook photo. Preserve English and Urdu text accurately as written. Output clean editable plain text with bullet points and formulas preserved.'
          : 'Read all text, headings, bullet points, math equations, diagram labels, and handwritten notes from this classroom whiteboard or notebook photo accurately. Output clean editable plain text.';
      const resp = await generateWithFallback(ai, {
        timeoutMs: 25000,
        contents: {
          parts: [
            { inlineData: { data: imageBase64, mimeType: imageMimeType } },
            { text: ocrPrompt },
          ],
        },
      });
      res.json({ text: (resp.text ?? '').trim() });
    } catch (err) {
      console.error('OCR error:', err);
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // Unified 5-in-1 Combined Smart Notes Endpoint
  // Merges: (A) Live Audio Transcript + (B) Video Offset/Context + (C) Imported Audio Transcript + (D) Pasted Notes + (E) Board Photo OCR
  app.post('/api/lectures/combine-smart-notes', async (req, res) => {
    try {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const ai = getAI();
      const {
        title,
        subject,
        dateKey,
        languageMode = 'bilingual_ur',
        liveTranscript = '',
        importedTranscript = '',
        pastedEntries = [],
        photoOcrTexts = [],
        bookmarks = [],
        videoRecorded = false,
        videoStartOffsetSec = 0,
      } = (req.body ?? {}) as {
        title?: string;
        subject?: string;
        dateKey?: string;
        languageMode?: string;
        liveTranscript?: string;
        importedTranscript?: string;
        pastedEntries?: { timestampSec: number; source?: string; text: string }[];
        photoOcrTexts?: { timestampSec: number; caption?: string; text: string }[];
        bookmarks?: { timestampSec: number; label: string }[];
        videoRecorded?: boolean;
        videoStartOffsetSec?: number;
      };

      const hasAnySource =
        liveTranscript.trim() ||
        importedTranscript.trim() ||
        pastedEntries.some((p) => p.text?.trim()) ||
        photoOcrTexts.some((o) => o.text?.trim());

      if (!hasAnySource) {
        res.status(400).json({
          error: 'At least one source (audio, imported audio, pasted text, or board photo text) is required.',
        });
        return;
      }

      const fmtTs = (sec: number) => {
        const m = Math.floor((sec || 0) / 60);
        const s = Math.floor((sec || 0) % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      };

      const compiledSourcesBlock = [
        `=== METADATA ===\nTitle: ${title || 'Untitled Lecture'}\nSubject: ${subject || 'General Lecture'}\nDate: ${dateKey || 'Today'}\nVideo Recorded: ${videoRecorded ? `Yes (started at ${fmtTs(videoStartOffsetSec)})` : 'No'}`,
        liveTranscript.trim() ? `=== SOURCE A: LIVE RECORDED AUDIO TRANSCRIPT ===\n${liveTranscript.trim()}` : '',
        importedTranscript.trim() ? `=== SOURCE C: IMPORTED LONG AUDIO TRACK TRANSCRIPT ===\n${importedTranscript.trim()}` : '',
        pastedEntries.length > 0
          ? `=== SOURCE D: PASTED CLASS NOTES (CHRONOLOGICAL) ===\n${pastedEntries
              .map((p) => `[${fmtTs(p.timestampSec)} · ${p.source || 'Pasted'}] ${p.text}`)
              .join('\n\n')}`
          : '',
        photoOcrTexts.length > 0
          ? `=== SOURCE E: WHITEBOARD / NOTEBOOK PHOTO OCR TEXT ===\n${photoOcrTexts
              .map((o, idx) => `[${fmtTs(o.timestampSec)} · Board Photo ${idx + 1}${o.caption ? ` - ${o.caption}` : ''}]\n${o.text}`)
              .join('\n\n')}`
          : '',
        bookmarks.length > 0
          ? `=== STUDENT HIGHLIGHT BOOKMARKS ===\n${bookmarks.map((b) => `[${fmtTs(b.timestampSec)}] ${b.label}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const langRule =
        languageMode === 'bilingual_ur'
          ? 'CRITICAL LANGUAGE RULE: Keep the natural Urdu + English bilingual mix exactly as teachers speak in Pakistani/South Asian classrooms (use clean Urdu script + English technical terms naturally, or clear English paired with Roman/Urdu clarity where appropriate so nothing feels lost).'
          : 'Write crisp, well-structured academic English.';

      const structuredResp = await generateWithFallback(ai, {
        timeoutMs: 55000,
        contents: `You are merging multiple captured sources from the SAME single lecture into ONE clean, deduplicated, chronologically ordered Smart Notes page.
${langRule}

CRITICAL MERGE RULES:
1. Combine Live Audio transcript, Imported Audio transcript, Timestamped Pasted Notes, and Whiteboard/Notebook Photo OCR into ONE unified lecture story.
2. DEDUPLICATE: If the teacher spoke a definition or point AND also wrote it on the whiteboard (or it appeared in pasted notes), merge them into ONE stronger, clearer bullet point — NEVER repeat the same sentence twice.
3. ARRANGE CHRONOLOGICALLY by timestamp/flow of the lecture.
4. Build:
   - "summaryLines": EXACTLY 5 concise crisp summary lines covering the whole lecture.
   - "cleanNotesPoints": Point-wise clean notes grouped by chronological lecture topic (each with optional timeHint like "00:00 - 15:20", topic title, points[], and brief explanation).
   - "importantPoints": Key definitions, formulas, exam-critical laws, and core takeaways.
   - "homeworkSuggestions": Any homework, assignment, reading, deadline, or teacher tip/suggestion mentioned in audio/board/notes.
   - "notes": Compatible structured notes object (executiveSummary, sections, formulasOrFrameworks, keyTakeaways).
   - "assignments": Any announced assignment (or 1 applied practice capstone) with full worked "solvedSolutionMarkdown" and an educational "imagePrompt".
   - "tasks": Actionable student tasks extracted.
   - "quiz": 8 high-yield MCQs.

INPUT SOURCES:
${compiledSourcesBlock}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              refinedTitle: { type: Type.STRING },
              summaryLines: { type: Type.ARRAY, items: { type: Type.STRING } },
              cleanNotesPoints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timeHint: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    points: { type: Type.ARRAY, items: { type: Type.STRING } },
                    explanation: { type: Type.STRING },
                  },
                  required: ['topic', 'points'],
                },
              },
              importantPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              homeworkSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              notes: {
                type: Type.OBJECT,
                properties: {
                  executiveSummary: { type: Type.STRING },
                  sections: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        heading: { type: Type.STRING },
                        keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                        detailedExplanation: { type: Type.STRING },
                        examples: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['heading', 'keyPoints', 'detailedExplanation', 'examples'],
                    },
                  },
                  formulasOrFrameworks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['executiveSummary', 'sections', 'formulasOrFrameworks', 'keyTakeaways'],
              },
              assignments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    promptSummary: { type: Type.STRING },
                    requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                    solvedSolutionMarkdown: { type: Type.STRING },
                    imagePrompt: { type: Type.STRING },
                    imageCaption: { type: Type.STRING },
                    referencesUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'title',
                    'promptSummary',
                    'requirements',
                    'solvedSolutionMarkdown',
                    'imagePrompt',
                    'imageCaption',
                    'referencesUsed',
                  ],
                },
              },
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    dueHint: { type: Type.STRING },
                    category: { type: Type.STRING },
                  },
                  required: ['title', 'priority', 'dueHint', 'category'],
                },
              },
              quiz: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation', 'difficulty'],
                },
              },
            },
            required: [
              'refinedTitle',
              'summaryLines',
              'cleanNotesPoints',
              'importantPoints',
              'homeworkSuggestions',
              'notes',
              'assignments',
              'tasks',
              'quiz',
            ],
          },
        },
      });

      const structuredData = safeParseJson<Record<string, any>>(structuredResp.text ?? '', {});
      if (!structuredData.notes) {
        throw new Error('Could not merge lecture sources cleanly. Please retry.');
      }

      const summaryLines = Array.isArray(structuredData.summaryLines)
        ? structuredData.summaryLines.slice(0, 5).map(String)
        : [];
      const cleanNotesPoints = Array.isArray(structuredData.cleanNotesPoints)
        ? structuredData.cleanNotesPoints
        : [];
      const importantPoints = Array.isArray(structuredData.importantPoints)
        ? structuredData.importantPoints.map(String)
        : [];
      const homeworkSuggestions = Array.isArray(structuredData.homeworkSuggestions)
        ? structuredData.homeworkSuggestions.map(String)
        : [];

      const fullCleanNotesMarkdown = [
        `# ${structuredData.refinedTitle || title || 'Combined Lecture Notes'}`,
        '',
        '## Summary',
        ...summaryLines.map((l: string) => `- ${l}`),
        '',
        '## Full Clean Notes (Point-Wise)',
        ...cleanNotesPoints.flatMap((grp: { timeHint?: string; topic: string; points: string[]; explanation?: string }) => [
          `### ${grp.timeHint ? `[${grp.timeHint}] ` : ''}${grp.topic}`,
          ...(grp.points || []).map((p) => `- ${p}`),
          ...(grp.explanation ? ['', grp.explanation] : []),
          '',
        ]),
        '## Important Points & Definitions',
        ...importantPoints.map((p: string) => `- ${p}`),
        '',
        '## Homework & Teacher Suggestions',
        ...homeworkSuggestions.map((h: string) => `- ${h}`),
      ].join('\n');

      // Generate supporting assignment diagrams (skip web search if quota cooled down)
      const assignments = Array.isArray(structuredData.assignments) ? structuredData.assignments : [];
      const enrichedAssignments = await Promise.all(
        assignments.map(async (a: Record<string, unknown>, idx: number) => {
          let generatedImageUrl: string | undefined;
          if (idx < 1 && typeof a.imagePrompt === 'string' && a.imagePrompt.trim()) {
            const img = await generateDiagramImage(ai, a.imagePrompt, '4:3');
            if (img) generatedImageUrl = img;
          }
          return {
            id: `asg-${Date.now()}-${idx}`,
            title: String(a.title || `Assignment ${idx + 1}`),
            promptSummary: String(a.promptSummary || ''),
            requirements: Array.isArray(a.requirements) ? a.requirements.map(String) : [],
            solvedSolutionMarkdown: String(a.solvedSolutionMarkdown || ''),
            imagePrompt: String(a.imagePrompt || ''),
            imageCaption: String(a.imageCaption || 'Supporting technical diagram'),
            generatedImageUrl,
            referencesUsed: Array.isArray(a.referencesUsed) ? a.referencesUsed.map(String) : [],
          };
        })
      );

      res.json({
        refinedTitle: structuredData.refinedTitle || title || 'Combined Lecture Notes',
        summaryLines,
        cleanNotesPoints,
        importantPoints,
        homeworkSuggestions,
        fullCleanNotesMarkdown,
        notes: structuredData.notes,
        assignments: enrichedAssignments,
        tasks: Array.isArray(structuredData.tasks)
          ? structuredData.tasks.map((t: Record<string, unknown>, idx: number) => ({
              id: `task-${Date.now()}-${idx}`,
              title: String(t.title || ''),
              priority: t.priority === 'high' || t.priority === 'low' ? t.priority : 'medium',
              dueHint: String(t.dueHint || 'This week'),
              category:
                t.category === 'assignment' ||
                t.category === 'study' ||
                t.category === 'research' ||
                t.category === 'followup'
                  ? t.category
                  : 'study',
              completed: false,
              createdAt: Date.now(),
            }))
          : [],
        quiz: Array.isArray(structuredData.quiz)
          ? structuredData.quiz.map((q: Record<string, unknown>, idx: number) => ({
              id: `q-${Date.now()}-${idx}`,
              question: String(q.question || ''),
              options: Array.isArray(q.options) ? q.options.map(String) : [],
              correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
              explanation: String(q.explanation || ''),
              difficulty: q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium',
            }))
          : [],
      });
    } catch (err) {
      console.error('Combine smart notes error:', err);
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // Daily Multi-Subject Calendar Digest (synthesizes all lectures recorded in a 24-hour cycle)
  app.post('/api/calendar/daily-digest', async (req, res) => {
    try {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const ai = getAI();
      const { dateKey, dayName, items = [] } = (req.body ?? {}) as {
        dateKey?: string;
        dayName?: string;
        items?: { subject: string; title: string; summary: string; recordedAt: string }[];
      };

      if (!items.length) {
        res.status(400).json({ error: 'No lectures available in this 24-hour cycle to summarize.' });
        return;
      }

      const resp = await generateWithFallback(ai, {
        timeoutMs: 25000,
        contents: `Synthesize a unified Daily Academic & Professional Study Digest for ${dayName || ''} (${dateKey || 'Today'}).
Lectures recorded across subjects during this 24-hour cycle:
${items.map((it, i) => `${i + 1}. [${it.recordedAt}] Subject: ${it.subject} — Title: ${it.title}\n   Notes/Transcript excerpt: ${it.summary}`).join('\n\n')}

Produce:
- "summary": A cohesive 1-paragraph overview tying together everything studied/recorded today.
- "crossSubjectConnections": 3-4 insights showing how today's subjects connect or reinforce each other.
- "priorityStudyPlan": 4 concrete next-day revision and assignment action steps.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              crossSubjectConnections: { type: Type.ARRAY, items: { type: Type.STRING } },
              priorityStudyPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'crossSubjectConnections', 'priorityStudyPlan'],
          },
        },
      });

      const parsed = safeParseJson<{
        summary: string;
        crossSubjectConnections: string[];
        priorityStudyPlan: string[];
      }>(resp.text ?? '', {
        summary: '',
        crossSubjectConnections: [],
        priorityStudyPlan: [],
      });
      res.json({
        ...parsed,
        generatedAt: Date.now(),
      });
    } catch (err) {
      console.error('Daily digest error:', err);
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // Unified Dispatcher for all 12 Professional AI Tools
  app.post('/api/tools/run', async (req, res) => {
    try {
      const authCheck = await verifyCallerEntitlement(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const ai = getAI();
      const { toolId, prompt, inputText, secondaryInput, aspectRatio, imageBase64, imageMimeType } = (req.body ?? {}) as {
        toolId: string;
        prompt?: string;
        inputText?: string;
        secondaryInput?: string;
        aspectRatio?: string;
        imageBase64?: string;
        imageMimeType?: string;
      };

      if (!authCheck.ctx.allowedTools.has(toolId)) {
        res.status(403).json({
          error: authCheck.ctx.authenticated
            ? `Tool "${toolId}" is locked on your current plan (${authCheck.ctx.planId}). Please upgrade or contact Admin.`
            : `Please sign in and upgrade from the Free Plan to unlock "${toolId}".`,
        });
        return;
      }

      switch (toolId) {
        case 'image-to-writing': {
          if (!imageBase64 || !imageMimeType) {
            res.status(400).json({ error: 'Please upload or capture an image first.' });
            return;
          }
          const resp = await generateWithFallback(ai, {
            contents: {
              parts: [
                { inlineData: { data: imageBase64, mimeType: imageMimeType } },
                {
                  text:
                    prompt?.trim() ||
                    'Extract all text, equations, diagrams, and handwritten notes from this image and convert them into a clean, well-structured, publication-ready document.',
                },
              ],
            },
          });
          res.json({ kind: 'markdown', title: 'Extracted & Formatted Document', content: resp.text ?? '' });
          return;
        }

        case 'writing-to-image': {
          const textPrompt = prompt?.trim() || inputText?.trim();
          if (!textPrompt) {
            res.status(400).json({ error: 'Please describe the image or diagram to generate.' });
            return;
          }
          const imageUrl = await generateDiagramImage(ai, textPrompt, aspectRatio || '1:1');
          if (!imageUrl) {
            res.status(502).json({ error: 'Could not generate image. Please try refining your prompt.' });
            return;
          }
          const isVector = imageUrl.startsWith('data:image/svg+xml');
          res.json({
            kind: 'image',
            imageUrl,
            caption: isVector
              ? `${textPrompt} (Generated as high-resolution Vector Diagram SVG)`
              : textPrompt,
          });
          return;
        }

        case '3d-concept': {
          const desc = prompt?.trim() || inputText?.trim();
          if (!desc) {
            res.status(400).json({ error: 'Describe the 3D object, mechanism, or architecture to model.' });
            return;
          }
          const resp = await generateWithFallback(ai, {
            timeoutMs: 30000,
            contents: `Design a clean, recognizable 3D parametric assembly for: "${desc}".
Build it using 6 to 16 geometric primitives ("box", "cylinder", "sphere", "cone", "torus") positioned accurately in 3D space (centered near [0,0,0], units roughly within -3 to +3) so it visually resembles the subject cleanly. Include realistic PBR hex colors, metalness (0-1), roughness (0-1), and engineering annotations.`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  engineeringNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
                  parts: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        shape: { type: Type.STRING },
                        position: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                        rotation: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                        scale: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                        color: { type: Type.STRING },
                        metalness: { type: Type.NUMBER },
                        roughness: { type: Type.NUMBER },
                        annotation: { type: Type.STRING },
                      },
                      required: [
                        'name',
                        'shape',
                        'position',
                        'rotation',
                        'scale',
                        'color',
                        'metalness',
                        'roughness',
                        'annotation',
                      ],
                    },
                  },
                },
                required: ['title', 'summary', 'engineeringNotes', 'parts'],
              },
            },
          });
          const scene = safeParseJson(resp.text ?? '', {
            title: desc,
            summary: '',
            engineeringNotes: [],
            parts: [],
          });
          res.json({ kind: '3d-scene', scene });
          return;
        }

        case 'research-newspaper': {
          const topic = prompt?.trim() || inputText?.trim();
          if (!topic) {
            res.status(400).json({ error: 'Enter a research topic or domain for the broadsheet edition.' });
            return;
          }
          const newspaperPrompt = `Compile a Research Newspaper / Academic Broadsheet on: "${topic}".
Gather current breakthroughs, peer-reviewed directions, industry shifts, and open debates.
Return strictly valid JSON (no markdown code fences) with this exact shape:
{
  "editionTitle": "string",
  "dateLabel": "string",
  "leadStory": { "headline": "string", "kicker": "string", "summary": "string", "implications": "string" },
  "articles": [
    { "headline": "string", "kicker": "string", "summary": "string", "implications": "string" }
  ]
}
Include 4 articles in "articles".`;

          let resp: unknown;
          if (Date.now() > searchQuotaCooldownUntil) {
            try {
              resp = await withRetry(() =>
                ai.models.generateContent({
                  model: 'gemini-4-hydrogen',
                  contents: newspaperPrompt,
                  config: {
                    tools: [{ googleSearch: {} }],
                  },
                })
              );
            } catch (err) {
              if (isQuotaOrNotFoundError(err)) {
                searchQuotaCooldownUntil = Date.now() + 15 * 60 * 1000;
              }
              resp = await generateWithFallback(ai, { contents: newspaperPrompt });
            }
          } else {
            resp = await generateWithFallback(ai, { contents: newspaperPrompt });
          }
          const citations = extractGroundingCitations(resp);
          const raw = ((resp as { text?: string }).text ?? '').trim();
          const newspaper = safeParseJson<Record<string, unknown> | null>(raw, null);
          if (!newspaper || !newspaper.leadStory) {
            res.json({ kind: 'markdown', title: 'Research Brief', content: raw, citations });
            return;
          }
          res.json({ kind: 'newspaper', newspaper: { ...newspaper, citations } });
          return;
        }

        case 'assignment-pdf': {
          const questionText = inputText?.trim() || prompt?.trim();
          if (!questionText && !imageBase64) {
            res.status(400).json({ error: 'Provide an assignment prompt or upload an assignment image.' });
            return;
          }
          const parts: Record<string, unknown>[] = [];
          if (imageBase64 && imageMimeType) {
            parts.push({ inlineData: { data: imageBase64, mimeType: imageMimeType } });
          }
          parts.push({
            text: `Solve this academic or professional assignment completely with rigorous methodology, clear headings, worked steps, citations/references, and a diagram prompt.
Assignment: ${questionText || 'Solve the assignment shown in the attached image.'}`,
          });

          const resp = await generateWithFallback(ai, {
            timeoutMs: 35000,
            contents: { parts },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  promptSummary: { type: Type.STRING },
                  requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                  solvedSolutionMarkdown: { type: Type.STRING },
                  imagePrompt: { type: Type.STRING },
                  imageCaption: { type: Type.STRING },
                  referencesUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'title',
                  'promptSummary',
                  'requirements',
                  'solvedSolutionMarkdown',
                  'imagePrompt',
                  'imageCaption',
                  'referencesUsed',
                ],
              },
            },
          });
          const solved = safeParseJson<Record<string, any>>(resp.text ?? '', {});
          const generatedImageUrl =
            typeof solved.imagePrompt === 'string' && solved.imagePrompt
              ? await generateDiagramImage(ai, solved.imagePrompt, '4:3')
              : null;

          res.json({
            kind: 'assignment',
            assignment: {
              id: `asg-tool-${Date.now()}`,
              ...solved,
              generatedImageUrl: generatedImageUrl || undefined,
            },
          });
          return;
        }

        case 'doc-summarizer': {
          if (!inputText?.trim()) {
            res.status(400).json({ error: 'Paste an article, paper, or report text to summarize.' });
            return;
          }
          const resp = await generateWithFallback(ai, {
            contents: `Analyze and summarize this document for a researcher or executive. Provide:
1. Executive Abstract
2. Key Claims & Evidence
3. Methodology / Strengths & Blind Spots
4. Actionable Takeaways
${prompt ? `Focus area: ${prompt}` : ''}

Document:
${inputText}`,
          });
          res.json({ kind: 'markdown', title: 'Document Executive Analysis', content: resp.text ?? '' });
          return;
        }

        case 'translator': {
          if (!inputText?.trim()) {
            res.status(400).json({ error: 'Enter text to translate.' });
            return;
          }
          const targetLang = secondaryInput?.trim() || 'Urdu (with technical English terms preserved)';
          const resp = await generateWithFallback(ai, {
            contents: `Translate the following academic/professional text accurately into ${targetLang}. Preserve technical terminology, formulas, and tone faithfully.

Text:
${inputText}`,
          });
          res.json({ kind: 'markdown', title: `Translation (${targetLang})`, content: resp.text ?? '' });
          return;
        }

        case 'voice-brief': {
          const script = inputText?.trim() || prompt?.trim();
          if (!script) {
            res.status(400).json({ error: 'Enter notes or text to convert into a spoken audio brief.' });
            return;
          }
          const voiceName = secondaryInput?.trim() || 'Kore';
          const resp = await withRetry(() =>
            ai.models.generateContent({
              model: 'gemini-3.8-flash-lite-tts',
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: script.slice(0, 4500),
                      speechMetadata: {
                        style: 'Clear, articulate academic & executive briefing voice',
                      },
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              },
            })
          );
          const audioPart = resp.candidates?.[0]?.content?.parts?.[0]?.inlineData;
          const audioBase64 = audioPart?.data;
          if (!audioBase64) {
            res.status(502).json({ error: 'TTS model did not return audio data.' });
            return;
          }
          const rawBuf = Buffer.from(audioBase64, 'base64');
          const mime = String(audioPart?.mimeType || '');
          const isAlreadyWav =
            rawBuf.length > 12 &&
            rawBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
            rawBuf.subarray(8, 12).toString('ascii') === 'WAVE';
          let audioDataUrl = `data:${mime && !/pcm|l16/i.test(mime) ? mime : 'audio/wav'};base64,${audioBase64}`;
          if (!isAlreadyWav && (!mime || /pcm|l16/i.test(mime))) {
            const rateMatch = mime.match(/rate=(\d+)/i);
            const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
            const wavHeader = Buffer.alloc(44);
            wavHeader.write('RIFF', 0);
            wavHeader.writeUInt32LE(36 + rawBuf.length, 4);
            wavHeader.write('WAVE', 8);
            wavHeader.write('fmt ', 12);
            wavHeader.writeUInt32LE(16, 16);
            wavHeader.writeUInt16LE(1, 20); // PCM
            wavHeader.writeUInt16LE(1, 22); // mono
            wavHeader.writeUInt32LE(sampleRate, 24);
            wavHeader.writeUInt32LE(sampleRate * 2, 28);
            wavHeader.writeUInt16LE(2, 32);
            wavHeader.writeUInt16LE(16, 34);
            wavHeader.write('data', 36);
            wavHeader.writeUInt32LE(rawBuf.length, 40);
            audioDataUrl = `data:audio/wav;base64,${Buffer.concat([wavHeader, rawBuf]).toString('base64')}`;
          }
          res.json({ kind: 'audio', audioDataUrl, voiceName });
          return;
        }

        case 'flashcards': {
          const source = inputText?.trim() || prompt?.trim();
          if (!source) {
            res.status(400).json({ error: 'Provide a topic or notes to generate active-recall flashcards.' });
            return;
          }
          const resp = await generateWithFallback(ai, {
            timeoutMs: 18000,
            contents: `Create 8 high-yield active-recall flashcards from the following topic or notes:\n${source}`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                    hint: { type: Type.STRING },
                  },
                  required: ['front', 'back', 'hint'],
                },
              },
            },
          });
          const cards = safeParseJson(resp.text ?? '', []);
          res.json({ kind: 'flashcards', cards });
          return;
        }

        case 'code-architect': {
          const reqText = inputText?.trim() || prompt?.trim();
          if (!reqText) {
            res.status(400).json({ error: 'Describe the algorithm, bug, or architecture problem.' });
            return;
          }
          const lang = secondaryInput?.trim() || 'TypeScript / Python';
          const resp = await generateWithFallback(ai, {
            contents: `As a principal software architect (${lang}), solve/architect/debug the following request with clean production code, edge-case handling, and time/space complexity analysis:\n\n${reqText}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            },
          });
          res.json({ kind: 'markdown', title: `Code & Architecture (${lang})`, content: resp.text ?? '' });
          return;
        }

        case 'pitch-builder': {
          const topic = inputText?.trim() || prompt?.trim();
          if (!topic) {
            res.status(400).json({ error: 'Provide your presentation topic, research, or project brief.' });
            return;
          }
          const resp = await generateWithFallback(ai, {
            contents: `Build an 8-slide executive or academic presentation deck outline for: "${topic}".
For each slide include: Slide Title, 3 Concise Bullet Points, Visual/Chart Direction, and a 2-sentence Speaker Script.`,
          });
          res.json({ kind: 'markdown', title: 'Presentation & Speaker Script', content: resp.text ?? '' });
          return;
        }

        case 'pro-drafter': {
          const notes = inputText?.trim() || prompt?.trim();
          if (!notes) {
            res.status(400).json({ error: 'Enter rough bullets or voice memo notes to polish.' });
            return;
          }
          const format = secondaryInput?.trim() || 'Executive Email';
          const resp = await generateWithFallback(ai, {
            contents: `Transform these rough notes into a polished, high-impact ${format}. Include a clear subject/title line, structured body, and explicit next steps.\n\nNotes:\n${notes}`,
          });
          res.json({ kind: 'markdown', title: `Drafted ${format}`, content: resp.text ?? '' });
          return;
        }

        default:
          res.status(400).json({ error: `Unknown tool: ${toolId}` });
      }
    } catch (err) {
      console.error('Tool run error:', err);
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Qalam Studio server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

import type {
  CountryPaymentConfig,
  EducationLevel,
  PaidPlanId,
  PayoutPublicSettings,
  PlanDefinition,
  PlanId,
  ToolId,
  UserEntitlement,
} from '../types';

export const ALL_TOOL_CATALOG: { id: ToolId; number: string; name: string; category: string }[] = [
  { id: 'image-to-writing', number: '01', name: 'Image to Writing', category: 'Vision & OCR' },
  { id: 'writing-to-image', number: '02', name: 'Writing to Image', category: 'Visual Studio' },
  { id: '3d-concept', number: '03', name: '3D Modeling Studio', category: 'Spatial 3D' },
  { id: 'research-newspaper', number: '04', name: 'Research Newspaper', category: 'Live Intelligence' },
  { id: 'assignment-pdf', number: '05', name: 'Assignment Solver to PDF', category: 'Academic Pro' },
  { id: 'doc-summarizer', number: '06', name: 'Paper & Doc Summarizer', category: 'Reading Pro' },
  { id: 'translator', number: '07', name: 'Academic Translator', category: 'Bilingual' },
  { id: 'voice-brief', number: '08', name: 'Voice Brief & Podcast TTS', category: 'Audio Studio' },
  { id: 'flashcards', number: '09', name: 'Active Recall Flashcards', category: 'Exam Prep' },
  { id: 'code-architect', number: '10', name: 'Code & Algorithm Architect', category: 'Engineering' },
  { id: 'pitch-builder', number: '11', name: 'Presentation & Pitch Builder', category: 'Communication' },
  { id: 'pro-drafter', number: '12', name: 'Executive & Email Drafter', category: 'Workplace' },
];

export const EDUCATION_LEVELS: EducationLevel[] = [
  'High School',
  'Undergraduate',
  'Masters',
  'PhD / Researcher',
  'Working Professional',
  'Educator / Faculty',
];

export const PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Free Plan',
    tagline: 'Unlimited offline recording, 3 starter AI tools & 5 AI lectures/mo',
    usdMonthly: 0,
    pkrMonthly: 0,
    inrMonthly: 0,
    eurMonthly: 0,
    gbpMonthly: 0,
    aedMonthly: 0,
    geminiAccessLabel: 'Starter Tier (Gemini 3.5 Flash Lite)',
    geminiModelTier: 'gemini-3.5-flash-lite · Offline-first',
    aiMonthlyLimit: 5,
    liveSearchGrounding: false,
    imageAnd3DAccess: false,
    voiceBriefTts: false,
    customApiKeySupport: false,
    includedTools: ['doc-summarizer', 'translator', 'flashcards'],
    highlights: [
      'Unlimited offline lecture recording & 2-year local storage',
      '24-hour calendar cycle & 3 starter tools (Summarizer, Translator, Flashcards)',
      '5 cloud AI lecture analyses per month',
      'Upgrade anytime for OCR, PDF Solver, Diagrams, Research & 3D Studio',
    ],
  },
  {
    id: 'student',
    name: 'Student Plan',
    tagline: 'Affordable student pack with Solved PDFs, OCR, Voice Brief & 8 AI tools',
    usdMonthly: 1.5,
    pkrMonthly: 390,
    inrMonthly: 129,
    eurMonthly: 1.4,
    gbpMonthly: 1.2,
    aedMonthly: 5.5,
    geminiAccessLabel: 'Standard Gemini Access (Gemini Helium + Transcribe)',
    geminiModelTier: 'gemini-helium + gemini-3.5-transcribe',
    aiMonthlyLimit: 35,
    liveSearchGrounding: false,
    imageAnd3DAccess: false,
    voiceBriefTts: true,
    customApiKeySupport: false,
    includedTools: [
      'image-to-writing',
      'assignment-pdf',
      'doc-summarizer',
      'translator',
      'voice-brief',
      'flashcards',
      'code-architect',
      'pitch-builder',
    ],
    highlights: [
      '35 cloud AI lecture transcriptions & study packs/mo',
      'Assignment Solver to printable PDF + Board OCR',
      'Natural Voice Brief TTS & Code Architect',
      'Priced from real API cost (~Rs 110 avg API cost, ~72% margin)',
    ],
  },
  {
    id: 'research',
    name: 'Research Plan',
    tagline: 'Web Search Grounding, Diagrams, Daily Digest & 10 cloud AI tools',
    usdMonthly: 3.5,
    pkrMonthly: 890,
    inrMonthly: 299,
    eurMonthly: 3.2,
    gbpMonthly: 2.8,
    aedMonthly: 13,
    geminiAccessLabel: 'Priority Gemini + Live Search Grounding',
    geminiModelTier: 'gemini-4-hydrogen · Search + Diagrams',
    aiMonthlyLimit: 90,
    liveSearchGrounding: true,
    imageAnd3DAccess: true,
    voiceBriefTts: true,
    customApiKeySupport: true,
    includedTools: [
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
    highlights: [
      '90 cloud AI lectures/month with grounded citations',
      'Research Newspaper broadsheet & vector diagrams',
      'Daily multi-subject AI digest synthesis',
      'Balanced margin (~Rs 300 avg API cost, ~66% margin)',
    ],
  },
  {
    id: 'pro',
    name: 'Pro Qalam Studio',
    tagline: 'All 12 cloud AI tools, Deep Thinking, 3D Studio & Executive Drafter',
    usdMonthly: 6.5,
    pkrMonthly: 1690,
    inrMonthly: 549,
    eurMonthly: 6,
    gbpMonthly: 5.2,
    aedMonthly: 24,
    geminiAccessLabel: 'Full Gemini Suite (Deep Thinking + All 12 Tools)',
    geminiModelTier: 'gemini-4-hydrogen + 3.5 Transcribe + TTS + Image + Search',
    aiMonthlyLimit: 250,
    liveSearchGrounding: true,
    imageAnd3DAccess: true,
    voiceBriefTts: true,
    customApiKeySupport: true,
    includedTools: [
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
    highlights: [
      'All 12 AI Tools unlocked including 3D Studio & Drafter',
      '250 fair-use AI lectures/mo (protects your API budget)',
      'Deep reasoning, diagrams, TTS & priority sync',
      'Sustainable profit (~Rs 690 max avg cost, ~59% margin)',
    ],
  },
];

export const COUNTRIES_PAYMENT_CATALOG: CountryPaymentConfig[] = [
  {
    country: 'Pakistan',
    code: 'PK',
    currency: 'PKR',
    currencySymbol: 'Rs',
    methods: [
      {
        id: 'easypaisa',
        label: 'Easypaisa Mobile Wallet',
        railType: 'mobile-wallet',
        settlementRoute: 'pk_wallet',
        instructions: 'Send via Easypaisa App to the verified wallet / IBFT below and enter your 11-digit TID.',
      },
      {
        id: 'jazzcash',
        label: 'JazzCash Mobile Account',
        railType: 'mobile-wallet',
        settlementRoute: 'pk_wallet',
        instructions: 'Transfer from JazzCash App to the wallet or IBAN below and enter your TID.',
      },
      {
        id: 'raast-ibft',
        label: 'Raast / IBFT Bank Transfer (HBL, Meezan, UBL, Alfalah)',
        railType: 'instant-bank',
        settlementRoute: 'pk_raast',
        instructions: 'Use Raast ID or IBAN from any Pakistani bank app for instant zero-fee settlement.',
      },
      {
        id: 'sadapay-nayapay',
        label: 'SadaPay / NayaPay',
        railType: 'digital-wallet',
        settlementRoute: 'pk_raast',
        instructions: 'Send via Raast/IBFT from SadaPay or NayaPay to the configured bank IBAN.',
      },
      {
        id: 'pk-card',
        label: 'Pakistani Debit / Credit Card (Visa / Mastercard)',
        railType: 'card',
        settlementRoute: 'bank_iban',
        instructions: 'Pay via card settlement transfer to the merchant bank IBAN and attach the reference.',
      },
    ],
  },
  {
    country: 'India',
    code: 'IN',
    currency: 'INR',
    currencySymbol: '₹',
    methods: [
      {
        id: 'upi',
        label: 'UPI (GPay / PhonePe / Paytm)',
        railType: 'digital-wallet',
        settlementRoute: 'intl_handle',
        instructions: 'Send international remittance or cross-border payment reference to the settlement handle.',
      },
      {
        id: 'in-card',
        label: 'International Visa / Mastercard',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Complete payment through the international settlement link/IBAN and submit receipt ID.',
      },
      {
        id: 'in-swift',
        label: 'IMPS / International Bank Wire (SWIFT)',
        railType: 'bank-transfer',
        settlementRoute: 'bank_iban',
        instructions: 'Wire to the merchant IBAN + SWIFT code listed below and paste the UTR/SWIFT reference.',
      },
    ],
  },
  {
    country: 'United States',
    code: 'US',
    currency: 'USD',
    currencySymbol: '$',
    methods: [
      {
        id: 'us-card',
        label: 'Credit / Debit Card (Visa, Mastercard, Amex)',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Pay via the international checkout handle or bank route below and enter the transaction ID.',
      },
      {
        id: 'us-apple-google-pay',
        label: 'Apple Pay / Google Pay',
        railType: 'digital-wallet',
        settlementRoute: 'intl_handle',
        instructions: 'Send via supported mobile checkout handle and submit your confirmation reference.',
      },
      {
        id: 'us-ach-wire',
        label: 'ACH / Wise / International SWIFT Wire',
        railType: 'bank-transfer',
        settlementRoute: 'bank_iban',
        instructions: 'Transfer via Wise/Remitly/ACH-to-IBAN directly into Admin bank account.',
      },
    ],
  },
  {
    country: 'United Kingdom',
    code: 'UK',
    currency: 'GBP',
    currencySymbol: '£',
    methods: [
      {
        id: 'uk-faster',
        label: 'UK Faster Payments / Monzo / Revolut',
        railType: 'instant-bank',
        settlementRoute: 'bank_iban',
        instructions: 'Send directly to Admin IBAN / Wise global receiving route and submit payment ID.',
      },
      {
        id: 'uk-card',
        label: 'UK Debit / Credit Card',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Complete via international settlement handle and submit your confirmation ID.',
      },
    ],
  },
  {
    country: 'UAE',
    code: 'AE',
    currency: 'AED',
    currencySymbol: 'AED ',
    methods: [
      {
        id: 'ae-bank',
        label: 'UAE Bank / Aani / Al Ansari Transfer',
        railType: 'instant-bank',
        settlementRoute: 'bank_iban',
        instructions: 'Transfer directly to the Admin IBAN / SWIFT destination and paste your transfer reference.',
      },
      {
        id: 'ae-card',
        label: 'Visa / Mastercard / Apple Pay',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Pay via the international settlement handle and submit receipt code.',
      },
    ],
  },
  {
    country: 'Saudi Arabia',
    code: 'SA',
    currency: 'USD',
    currencySymbol: '$',
    methods: [
      {
        id: 'sa-mada-bank',
        label: 'mada / STC Pay / Sarie / Bank Remittance',
        railType: 'instant-bank',
        settlementRoute: 'bank_iban',
        instructions: 'Remit directly to Admin IBAN + SWIFT destination and submit your transaction reference.',
      },
      {
        id: 'sa-card',
        label: 'International Card',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Submit payment via international settlement handle and enter confirmation code.',
      },
    ],
  },
  {
    country: 'Germany / EU',
    code: 'EU',
    currency: 'EUR',
    currencySymbol: '€',
    methods: [
      {
        id: 'eu-sepa',
        label: 'SEPA / Revolut / Wise IBAN Transfer',
        railType: 'bank-transfer',
        settlementRoute: 'bank_iban',
        instructions: 'Transfer EUR via Wise/SEPA to the Admin IBAN/SWIFT details and enter reference.',
      },
      {
        id: 'eu-card',
        label: 'Euro Card / Google Pay',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Complete via international payment handle and paste confirmation reference.',
      },
    ],
  },
  {
    country: 'Other / Global',
    code: 'GLOBAL',
    currency: 'USD',
    currencySymbol: '$',
    methods: [
      {
        id: 'global-card',
        label: 'International Visa / Mastercard',
        railType: 'card',
        settlementRoute: 'intl_handle',
        instructions: 'Use the international checkout handle or Wise/Payoneer route and enter confirmation code.',
      },
      {
        id: 'global-swift',
        label: 'International Wire (IBAN / SWIFT / Wise / Remitly)',
        railType: 'bank-transfer',
        settlementRoute: 'bank_iban',
        instructions: 'Wire directly into the Admin receiving bank account below and paste transaction reference.',
      },
    ],
  },
];

export const DEFAULT_PAYOUT_SETTINGS: PayoutPublicSettings = {
  accountTitle: 'Engr. Subhan (Qalam Studio Admin)',
  bankName: 'Configure receiving Bank / IBAN in Admin Console',
  ibanOrAccount: 'PK00-XXXX-0000-0000-0000',
  swiftOrRouting: 'SWIFT / BIC Pending Setup',
  pkMobileWallet: 'Easypaisa / JazzCash (Admin Pending Setup)',
  pkRaastId: 'Raast ID (Admin Pending Setup)',
  intlHandle: 'enggsubhan51214@gmail.com (Wise / Payoneer / Card)',
  supportEmail: 'enggsubhan51214@gmail.com',
};

export function getPlanDefinition(planId: PlanId | undefined): PlanDefinition {
  return PLANS.find((p) => p.id === planId) || PLANS[0];
}

export function getCountryPaymentConfig(country: string): CountryPaymentConfig {
  return (
    COUNTRIES_PAYMENT_CATALOG.find(
      (c) => c.country.toLowerCase() === (country || '').toLowerCase()
    ) || COUNTRIES_PAYMENT_CATALOG[0]
  );
}

export function formatPlanPriceForCountry(planId: PaidPlanId | PlanId, country: string): {
  currency: string;
  amountDisplay: string;
} {
  const plan = getPlanDefinition(planId);
  const cfg = getCountryPaymentConfig(country);
  let num = plan.usdMonthly;
  if (cfg.currency === 'PKR') num = plan.pkrMonthly;
  else if (cfg.currency === 'INR') num = plan.inrMonthly;
  else if (cfg.currency === 'GBP') num = plan.gbpMonthly;
  else if (cfg.currency === 'EUR') num = plan.eurMonthly;
  else if (cfg.currency === 'AED') num = plan.aedMonthly;

  const formatted =
    num === 0
      ? 'Free'
      : cfg.currency === 'PKR' || cfg.currency === 'INR'
        ? `${cfg.currencySymbol} ${num.toLocaleString()}/mo`
        : `${cfg.currencySymbol}${num}/mo`;

  return { currency: cfg.currency, amountDisplay: formatted };
}

export function resolveEffectiveTools(entitlement: UserEntitlement | null, isAdmin: boolean): {
  allowedTools: Set<ToolId>;
  isSuspended: boolean;
  plan: PlanDefinition;
} {
  if (isAdmin) {
    return {
      allowedTools: new Set(ALL_TOOL_CATALOG.map((t) => t.id)),
      isSuspended: false,
      plan: PLANS[3],
    };
  }
  if (!entitlement) {
    return {
      allowedTools: new Set(PLANS[0].includedTools),
      isSuspended: false,
      plan: PLANS[0],
    };
  }
  const plan = getPlanDefinition(entitlement.planId);
  const isSuspended = entitlement.accessStatus === 'suspended';
  if (isSuspended) {
    return { allowedTools: new Set<ToolId>(), isSuspended: true, plan };
  }
  const allowed = new Set<ToolId>(plan.includedTools);
  for (const t of entitlement.toolOverrides || []) {
    allowed.add(t);
  }
  for (const blocked of entitlement.blockedTools || []) {
    allowed.delete(blocked);
  }
  return { allowedTools: allowed, isSuspended: false, plan };
}

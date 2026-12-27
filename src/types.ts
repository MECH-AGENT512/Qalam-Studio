export type LectureStatus = 'recording' | 'pending_sync' | 'transcribing' | 'analyzing' | 'completed' | 'error';

export type LanguageMode = 'en' | 'bilingual_ur';

export type RecordingQuality = 'voice_16' | 'voice_24' | 'studio_64' | 'ultra_128';

export interface SubjectItem {
  id: string;
  name: string;
  code?: string;
  accentHex: string;
  createdAt: number;
}

export interface LectureBookmark {
  id: string;
  timestampSec: number;
  label: string;
}

export interface NoteSection {
  heading: string;
  keyPoints: string[];
  detailedExplanation: string;
  examples: string[];
}

export interface LectureNotes {
  executiveSummary: string;
  sections: NoteSection[];
  formulasOrFrameworks: string[];
  keyTakeaways: string[];
}

export interface SolvedAssignment {
  id: string;
  title: string;
  promptSummary: string;
  requirements: string[];
  solvedSolutionMarkdown: string;
  imagePrompt: string;
  generatedImageUrl?: string;
  imageCaption?: string;
  referencesUsed: string[];
}

export interface ExtractedTask {
  id: string;
  lectureId?: string;
  lectureTitle?: string;
  title: string;
  priority: 'high' | 'medium' | 'low';
  dueHint: string;
  category: 'assignment' | 'study' | 'research' | 'followup';
  completed: boolean;
  createdAt: number;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface GroundingCitation {
  title: string;
  uri: string;
}

export interface LectureResearch {
  overview: string;
  newFrontiers: {
    topic: string;
    summary: string;
    whyItMatters: string;
  }[];
  professionalPerspectives: string[];
  openResearchQuestions: string[];
  citations: GroundingCitation[];
}

export interface PastedTextEntry {
  id: string;
  timestampSec: number;
  source: string;
  text: string;
  createdAt: number;
}

export interface LecturePhotoItem {
  id: string;
  dataUrl?: string;
  url?: string;
  ocrText: string;
  caption?: string;
  capturedAt: number;
  timestampSec: number;
  enhanced?: boolean;
}

export interface SmartCleanNoteItem {
  timeHint?: string;
  topic: string;
  points: string[];
  explanation?: string;
}

export interface LectureRecord {
  id: string;
  title: string;
  subject: string;
  subjectId?: string;
  dateKey?: string; // Local YYYY-MM-DD for 24-hour calendar cycle
  createdAt: number;
  durationSec: number;
  mimeType: string;
  sampleRateHz?: number;
  bitrateKbps?: number;
  audioBytes: number;
  hasAudioBlob: boolean;
  keepAudioOffline?: boolean;
  audioFreedAt?: number;
  // 5-in-1 Smart Recorder fields
  hasVideoBlob?: boolean;
  videoMimeType?: string;
  videoBytes?: number;
  videoStartOffsetSec?: number;
  videoLink?: string;
  audioLink?: string;
  importedAudioName?: string;
  importedAudioDurationSec?: number;
  importedAudioMimeType?: string;
  importedAudioBytes?: number;
  hasImportedAudioBlob?: boolean;
  importedAudioLink?: string;
  importedTranscript?: string;
  pastedEntries?: PastedTextEntry[];
  photos?: LecturePhotoItem[];
  photosLinks?: { url: string; ocrText: string; caption?: string; timestampSec?: number }[];
  smartSummary?: string[];
  cleanNotesPoints?: SmartCleanNoteItem[];
  importantPoints?: string[];
  homeworkSuggestions?: string[];
  fullCleanNotesMarkdown?: string;
  pageLink?: string;
  status: LectureStatus;
  errorMessage?: string;
  languageMode: LanguageMode;
  bookmarks: LectureBookmark[];
  transcript?: string;
  notes?: LectureNotes;
  assignments?: SolvedAssignment[];
  quiz?: QuizQuestion[];
  research?: LectureResearch;
  quizAnswers?: Record<string, number>;
}

export interface MediaBlobRecord {
  id: string; // e.g. `${lectureId}:video` | `${lectureId}:importedAudio`
  lectureId: string;
  kind: 'video' | 'importedAudio';
  mimeType: string;
  blob: Blob;
  updatedAt: number;
}

export interface DailySubjectSnapshot {
  subjectId: string;
  subjectName: string;
  accentHex: string;
  lectureIds: string[];
  totalDurationSec: number;
}

export interface DailyDigest {
  summary: string;
  crossSubjectConnections: string[];
  priorityStudyPlan: string[];
  generatedAt: number;
}

export interface DailyCycleArchive {
  dateKey: string; // YYYY-MM-DD
  dayName: string; // e.g. Sunday
  cycleStartAt: number;
  cycleEndAt: number;
  archivedAt: number;
  totalLectures: number;
  totalDurationSec: number;
  subjects: DailySubjectSnapshot[];
  digest?: DailyDigest;
}

export interface AudioChunkRecord {
  id: string;
  lectureId: string;
  index: number;
  data: Blob;
  createdAt: number;
}

export type ToolId =
  | 'image-to-writing'
  | 'writing-to-image'
  | '3d-concept'
  | 'research-newspaper'
  | 'assignment-pdf'
  | 'doc-summarizer'
  | 'translator'
  | 'voice-brief'
  | 'flashcards'
  | 'code-architect'
  | 'pitch-builder'
  | 'pro-drafter';

export interface ThreePrimitivePart {
  name: string;
  shape: 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus';
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  metalness: number;
  roughness: number;
  annotation: string;
}

export interface ThreeConceptScene {
  title: string;
  summary: string;
  engineeringNotes: string[];
  parts: ThreePrimitivePart[];
}

export interface NewspaperArticle {
  headline: string;
  kicker: string;
  summary: string;
  implications: string;
}

export interface ResearchNewspaperResult {
  editionTitle: string;
  dateLabel: string;
  leadStory: NewspaperArticle;
  articles: NewspaperArticle[];
  citations: GroundingCitation[];
}

export interface FlashcardItem {
  front: string;
  back: string;
  hint: string;
}

export type PlanId = 'free' | 'student' | 'research' | 'pro';

export type PaidPlanId = 'student' | 'research' | 'pro';

export type EducationLevel =
  | 'High School'
  | 'Undergraduate'
  | 'Masters'
  | 'PhD / Researcher'
  | 'Working Professional'
  | 'Educator / Faculty';

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  country: string;
  educationLevel: EducationLevel;
  institution: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateBilling {
  uid: string;
  address: string;
  preferredPaymentMethod: string;
  paymentAccountHint: string;
  updatedAt?: unknown;
}

export interface UserEntitlement {
  uid: string;
  planId: PlanId;
  accessStatus: 'active' | 'suspended';
  toolOverrides: ToolId[];
  blockedTools: ToolId[];
  aiMonthlyLimit: number;
  customApiKeyAllowed: boolean;
  grantedBy: string;
  updatedAt?: unknown;
}

export interface PaymentSubmission {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: PaidPlanId;
  country: string;
  paymentMethod: string;
  currency: string;
  amountDisplay: string;
  transactionRef: string;
  payerAccountHint: string;
  destinationBankLabel: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayoutPublicSettings {
  accountTitle: string;
  bankName: string;
  ibanOrAccount: string;
  swiftOrRouting: string;
  pkMobileWallet: string;
  pkRaastId: string;
  intlHandle: string;
  supportEmail: string;
  updatedAt?: unknown;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  usdMonthly: number;
  pkrMonthly: number;
  inrMonthly: number;
  eurMonthly: number;
  gbpMonthly: number;
  aedMonthly: number;
  geminiAccessLabel: string;
  geminiModelTier: string;
  aiMonthlyLimit: number;
  liveSearchGrounding: boolean;
  imageAnd3DAccess: boolean;
  voiceBriefTts: boolean;
  customApiKeySupport: boolean;
  includedTools: ToolId[];
  highlights: string[];
}

export interface CountryPaymentMethod {
  id: string;
  label: string;
  railType: 'mobile-wallet' | 'instant-bank' | 'bank-transfer' | 'card' | 'digital-wallet';
  settlementRoute: 'pk_wallet' | 'pk_raast' | 'bank_iban' | 'intl_handle';
  instructions: string;
}

export interface CountryPaymentConfig {
  country: string;
  code: string;
  currency: 'PKR' | 'INR' | 'USD' | 'GBP' | 'EUR' | 'AED';
  currencySymbol: string;
  methods: CountryPaymentMethod[];
}


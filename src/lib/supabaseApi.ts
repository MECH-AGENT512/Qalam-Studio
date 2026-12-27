import { safeFetchJson } from './safeFetchJson';
import type { LectureRecord, SubjectItem } from '../types';

export interface SupabaseStatus {
  configured: boolean;
  tablesReady: boolean;
  bucket?: string;
}

export interface SupabaseLectureRow {
  id: string;
  date: string;
  subject: string;
  subject_id?: string;
  title: string;
  summary?: string;
  full_notes?: string;
  notes?: Record<string, unknown>;
  important_points?: string[];
  homework_suggestions?: string[];
  pasted_text?: string;
  transcript?: string;
  imported_transcript?: string;
  audio_link?: string;
  imported_audio_link?: string;
  video_link?: string;
  photos_links?: { url: string; ocrText: string; caption?: string; timestampSec?: number }[];
  page_link?: string;
  language_mode?: string;
  duration_sec?: number;
  video_start_offset_sec?: number;
  created_at?: string;
}

export async function getSupabaseStatus(): Promise<SupabaseStatus> {
  try {
    const res = await safeFetchJson<SupabaseStatus>('/api/supabase/status');
    if (!res.ok) return { configured: false, tablesReady: false };
    return res.data;
  } catch {
    return { configured: false, tablesReady: false };
  }
}

export async function syncUserToSupabase(payload: {
  id: string;
  name: string;
  email: string;
  plan: string;
  country?: string;
  education_level?: string;
  institution?: string;
}): Promise<void> {
  try {
    await fetch('/api/supabase/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking mirror sync
  }
}

export async function syncPaymentToSupabase(payload: {
  id: string;
  user_email: string;
  user_name: string;
  plan_name: string;
  tid: string;
  sender_number: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  country?: string;
  payment_method?: string;
  amount_display?: string;
  admin_note?: string;
}): Promise<void> {
  try {
    await fetch('/api/supabase/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking mirror sync
  }
}

export async function updateSupabasePaymentStatus(
  id: string,
  status: 'Pending' | 'Approved' | 'Rejected',
  adminNote: string,
  authHeaders: Record<string, string>
): Promise<void> {
  try {
    await fetch(`/api/supabase/payments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ status, admin_note: adminNote }),
    });
  } catch {
    // Non-blocking mirror sync
  }
}

export async function syncSubjectToSupabase(subject: SubjectItem): Promise<void> {
  try {
    await fetch('/api/supabase/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: subject.id,
        name: subject.name,
        color: subject.accentHex,
        code: subject.code || '',
      }),
    });
  } catch {
    // Non-blocking mirror sync
  }
}

export async function deleteSubjectFromSupabase(id: string): Promise<void> {
  try {
    await fetch(`/api/supabase/subjects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch {
    // Non-blocking mirror sync
  }
}

export async function fetchSubjectsFromSupabase(): Promise<SubjectItem[]> {
  try {
    const res = await safeFetchJson<{
      ok: boolean;
      rows?: { id: string; name: string; color?: string; code?: string; created_at?: string }[];
    }>('/api/supabase/subjects');
    if (!res.ok || !res.data.ok || !Array.isArray(res.data.rows)) return [];
    return res.data.rows.map((r, idx) => ({
      id: r.id,
      name: r.name,
      color: r.color || '#2563EB',
      accentHex: r.color || '#2563EB',
      code: r.code || '',
      createdAt: r.created_at ? Date.parse(r.created_at) || idx + 1 : idx + 1,
    })) as SubjectItem[];
  } catch {
    return [];
  }
}

export async function uploadMediaToSupabase(
  lectureId: string,
  kind: 'audio' | 'video' | 'importedAudio' | 'photo',
  blob: Blob,
  mimeType: string
): Promise<string> {
  try {
    const res = await safeFetchJson<{ ok: boolean; publicUrl?: string }>('/api/supabase/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-lecture-id': lectureId,
        'x-media-kind': kind,
        'x-mime-type': mimeType || blob.type || 'application/octet-stream',
      },
      body: blob,
    });
    if (res.ok && res.data.ok && res.data.publicUrl) {
      return res.data.publicUrl;
    }
    return '';
  } catch {
    return '';
  }
}

export function mapSupabaseRowToLecture(row: SupabaseLectureRow): LectureRecord {
  const createdMs = row.created_at ? Date.parse(row.created_at) || Date.now() : Date.now();
  const rawNotes = (row.notes || {}) as Record<string, unknown>;
  const photosLinks = Array.isArray(row.photos_links) ? row.photos_links : [];
  const summaryArr = row.summary ? row.summary.split('\n').filter(Boolean) : [];

  return {
    id: row.id,
    dateKey: row.date,
    subject: row.subject || 'General Lecture',
    subjectId: row.subject_id || undefined,
    title: row.title || 'Saved Lecture',
    createdAt: createdMs,
    durationSec: Number(row.duration_sec || 0),
    mimeType: 'audio/webm',
    audioBytes: 0,
    hasAudioBlob: false,
    audioLink: row.audio_link || undefined,
    importedAudioLink: row.imported_audio_link || undefined,
    videoLink: row.video_link || undefined,
    videoStartOffsetSec: Number(row.video_start_offset_sec || 0),
    photosLinks,
    photos: photosLinks.map((p, idx) => ({
      id: `supa-photo-${idx}`,
      url: p.url,
      ocrText: p.ocrText || '',
      caption: p.caption || '',
      capturedAt: createdMs,
      timestampSec: p.timestampSec || 0,
    })),
    pastedEntries: row.pasted_text
      ? [
          {
            id: 'supa-pasted-0',
            timestampSec: 0,
            source: 'Saved Notes',
            text: row.pasted_text,
            createdAt: createdMs,
          },
        ]
      : [],
    transcript: row.transcript || '',
    importedTranscript: row.imported_transcript || '',
    smartSummary: summaryArr,
    importantPoints: Array.isArray(row.important_points) ? row.important_points : [],
    homeworkSuggestions: Array.isArray(row.homework_suggestions) ? row.homework_suggestions : [],
    fullCleanNotesMarkdown: row.full_notes || '',
    notes: rawNotes.executiveSummary
      ? (rawNotes as unknown as LectureRecord['notes'])
      : {
          executiveSummary: row.summary || '',
          sections: Array.isArray((rawNotes as { cleanNotesPoints?: unknown[] }).cleanNotesPoints)
            ? ((rawNotes as {
                cleanNotesPoints: { topic: string; points: string[]; explanation?: string }[];
              }).cleanNotesPoints.map((c) => ({
                heading: c.topic || 'Topic',
                keyPoints: c.points || [],
                detailedExplanation: c.explanation || '',
                examples: [],
              })))
            : [],
          formulasOrFrameworks: Array.isArray(row.important_points) ? row.important_points : [],
          keyTakeaways: Array.isArray(row.homework_suggestions) ? row.homework_suggestions : [],
        },
    cleanNotesPoints: Array.isArray((rawNotes as { cleanNotesPoints?: unknown[] }).cleanNotesPoints)
      ? ((rawNotes as { cleanNotesPoints: LectureRecord['cleanNotesPoints'] }).cleanNotesPoints)
      : undefined,
    pageLink: row.page_link || `/?lecture=${encodeURIComponent(row.id)}&date=${encodeURIComponent(row.date)}`,
    languageMode: row.language_mode === 'en' ? 'en' : 'bilingual_ur',
    bookmarks: [],
    status: 'completed',
  };
}

export async function syncLectureToSupabase(
  lecture: LectureRecord,
  userEmail?: string
): Promise<{ ok: boolean; pageLink: string; error?: string }> {
  const dateKey = lecture.dateKey || new Date(lecture.createdAt).toISOString().slice(0, 10);
  const pageLink = lecture.pageLink || `/?lecture=${encodeURIComponent(lecture.id)}&date=${encodeURIComponent(dateKey)}`;
  const pastedCombined = (lecture.pastedEntries || [])
    .map((e) => `[${Math.floor(e.timestampSec / 60)}m${e.timestampSec % 60}s] ${e.text}`)
    .join('\n\n');
  const summaryText =
    lecture.smartSummary && lecture.smartSummary.length > 0
      ? lecture.smartSummary.join('\n')
      : lecture.notes?.executiveSummary || '';

  const photosLinks =
    lecture.photosLinks && lecture.photosLinks.length > 0
      ? lecture.photosLinks
      : (lecture.photos || []).map((p) => ({
          url: p.url || '',
          ocrText: p.ocrText || '',
          caption: p.caption || '',
          timestampSec: p.timestampSec || 0,
        }));

  try {
    const res = await safeFetchJson<{ ok: boolean; error?: string }>('/api/supabase/lectures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: lecture.id,
        date: dateKey,
        subject: lecture.subject,
        subject_id: lecture.subjectId || '',
        title: lecture.title,
        summary: summaryText,
        full_notes: lecture.fullCleanNotesMarkdown || '',
        notes: {
          ...(lecture.notes || {}),
          cleanNotesPoints: lecture.cleanNotesPoints || [],
        },
        important_points: lecture.importantPoints || [],
        homework_suggestions: lecture.homeworkSuggestions || [],
        pasted_text: pastedCombined,
        transcript: lecture.transcript || '',
        imported_transcript: lecture.importedTranscript || '',
        audio_link: lecture.audioLink || '',
        imported_audio_link: lecture.importedAudioLink || '',
        video_link: lecture.videoLink || '',
        photos_links: photosLinks,
        page_link: pageLink,
        language_mode: lecture.languageMode,
        duration_sec: lecture.durationSec,
        video_start_offset_sec: lecture.videoStartOffsetSec || 0,
        user_email: userEmail || '',
      }),
    });
    return {
      ok: Boolean(res.ok && res.data.ok),
      pageLink,
      error: res.data.error,
    };
  } catch (err) {
    return { ok: false, pageLink, error: err instanceof Error ? err.message : 'Sync failed' };
  }
}

export async function fetchLecturesFromSupabase(params?: {
  date?: string;
  q?: string;
  id?: string;
}): Promise<LectureRecord[]> {
  try {
    const qs = new URLSearchParams();
    if (params?.id) qs.set('id', params.id);
    if (params?.date) qs.set('date', params.date);
    if (params?.q) qs.set('q', params.q);
    const res = await safeFetchJson<{ ok: boolean; rows?: SupabaseLectureRow[] }>(
      `/api/supabase/lectures${qs.toString() ? `?${qs.toString()}` : ''}`
    );
    if (!res.ok || !res.data.ok || !Array.isArray(res.data.rows)) return [];
    return res.data.rows.map(mapSupabaseRowToLecture);
  } catch {
    return [];
  }
}

export async function deleteLectureFromSupabase(id: string): Promise<void> {
  try {
    await fetch(`/api/supabase/lectures/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // ignore
  }
}

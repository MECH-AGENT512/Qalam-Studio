import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  CheckCircle2,
  Circle,
  CloudUpload,
  Copy,
  Download,
  FileDown,
  HelpCircle,
  Link2,
  RefreshCw,
  Share2,
  Sparkles,
} from 'lucide-react';
import {
  assembleAudioBlob,
  deleteAudioChunksForLecture,
  getMediaBlob,
  saveLecture,
  saveTasks,
} from '../lib/db';
import { copyTextSafe, getShareOrigin } from '../lib/apiBase';
import { auth } from '../lib/firebase';
import { exportAssignmentPdf, exportSmartNotesPdf } from '../lib/pdfExport';
import { syncLectureToSupabase } from '../lib/supabaseApi';
import type { ExtractedTask, LecturePhotoItem, LectureRecord, SubjectItem } from '../types';
import { BoardPhotoEditorModal } from './BoardPhotoEditorModal';

interface LectureDetailProps {
  lecture: LectureRecord;
  subjects: SubjectItem[];
  tasks: ExtractedTask[];
  isOnline: boolean;
  isSyncing: boolean;
  onBack: () => void;
  onSyncNow: (lecture: LectureRecord) => void;
  onRefresh: () => void;
}

type DetailTab = 'smart' | 'assignments' | 'tasks' | 'quiz' | 'sources';

export const LectureDetail: React.FC<LectureDetailProps> = ({
  lecture,
  subjects,
  tasks,
  isOnline,
  isSyncing,
  onBack,
  onSyncNow,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<DetailTab>('smart');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [importedAudioUrl, setImportedAudioUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<LecturePhotoItem | null>(null);

  // Save to Calendar modal state
  const [showSaveCalendar, setShowSaveCalendar] = useState(false);
  const [calDate, setCalDate] = useState(
    lecture.dateKey || new Date(lecture.createdAt).toISOString().slice(0, 10)
  );
  const [calSubject, setCalSubject] = useState(lecture.subject || 'General Lecture');
  const [calSaving, setCalSaving] = useState(false);
  const [calStatusMsg, setCalStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let localAudioObjUrl: string | null = null;
    let localVideoObjUrl: string | null = null;
    let localImportedObjUrl: string | null = null;

    if (lecture.hasAudioBlob) {
      assembleAudioBlob(lecture.id, lecture.mimeType).then((blob) => {
        if (blob) {
          localAudioObjUrl = URL.createObjectURL(blob);
          setAudioUrl(localAudioObjUrl);
        } else if (lecture.audioLink) {
          setAudioUrl(lecture.audioLink);
        }
      });
    } else if (lecture.audioLink) {
      setAudioUrl(lecture.audioLink);
    }

    if (lecture.hasVideoBlob) {
      getMediaBlob(lecture.id, 'video').then((rec) => {
        if (rec?.blob) {
          localVideoObjUrl = URL.createObjectURL(rec.blob);
          setVideoUrl(localVideoObjUrl);
        } else if (lecture.videoLink) {
          setVideoUrl(lecture.videoLink);
        }
      });
    } else if (lecture.videoLink) {
      setVideoUrl(lecture.videoLink);
    }

    if (lecture.hasImportedAudioBlob) {
      getMediaBlob(lecture.id, 'importedAudio').then((rec) => {
        if (rec?.blob) {
          localImportedObjUrl = URL.createObjectURL(rec.blob);
          setImportedAudioUrl(localImportedObjUrl);
        } else if (lecture.importedAudioLink) {
          setImportedAudioUrl(lecture.importedAudioLink);
        }
      });
    } else if (lecture.importedAudioLink) {
      setImportedAudioUrl(lecture.importedAudioLink);
    }

    return () => {
      if (localAudioObjUrl) URL.revokeObjectURL(localAudioObjUrl);
      if (localVideoObjUrl) URL.revokeObjectURL(localVideoObjUrl);
      if (localImportedObjUrl) URL.revokeObjectURL(localImportedObjUrl);
    };
  }, [
    lecture.id,
    lecture.hasAudioBlob,
    lecture.audioLink,
    lecture.mimeType,
    lecture.hasVideoBlob,
    lecture.videoLink,
    lecture.hasImportedAudioBlob,
    lecture.importedAudioLink,
  ]);

  const lectureTasks = tasks.filter((t) => t.lectureId === lecture.id);

  const toggleTask = async (task: ExtractedTask) => {
    await saveTasks([{ ...task, completed: !task.completed }]);
    onRefresh();
  };

  const selectQuizOption = async (questionId: string, optionIdx: number) => {
    const nextAnswers = { ...(lecture.quizAnswers || {}), [questionId]: optionIdx };
    await saveLecture({ ...lecture, quizAnswers: nextAnswers });
    onRefresh();
  };

  const resetQuiz = async () => {
    await saveLecture({ ...lecture, quizAnswers: {} });
    onRefresh();
  };

  const handleCopy = async (text: string, id: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const authHeadersPromise = async (): Promise<Record<string, string>> => {
    if (!auth.currentUser) return {};
    try {
      const token = await auth.currentUser.getIdToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
      return {};
    }
  };

  // Build plain-text representations for the Copy / WhatsApp tools
  const summaryLines =
    lecture.smartSummary && lecture.smartSummary.length > 0
      ? lecture.smartSummary
      : lecture.notes?.executiveSummary
        ? [lecture.notes.executiveSummary]
        : [];

  const cleanNotesGroups: { timeHint?: string; topic: string; points: string[]; explanation?: string }[] =
    lecture.cleanNotesPoints && lecture.cleanNotesPoints.length > 0
      ? lecture.cleanNotesPoints
      : (lecture.notes?.sections || []).map((s) => ({
          timeHint: undefined,
          topic: s.heading,
          points: s.keyPoints,
          explanation: s.detailedExplanation,
        }));

  const importantPointsList =
    lecture.importantPoints && lecture.importantPoints.length > 0
      ? lecture.importantPoints
      : lecture.notes?.formulasOrFrameworks || [];

  const homeworkList =
    lecture.homeworkSuggestions && lecture.homeworkSuggestions.length > 0
      ? lecture.homeworkSuggestions
      : lecture.notes?.keyTakeaways || [];

  const fullNotesCopyText =
    lecture.fullCleanNotesMarkdown ||
    [
      lecture.title,
      `Subject: ${lecture.subject} · Date: ${lecture.dateKey || ''}`,
      '',
      'SUMMARY:',
      ...summaryLines.map((l) => `• ${l}`),
      '',
      'FULL CLEAN NOTES:',
      ...cleanNotesGroups.flatMap((g) => [
        `${g.timeHint ? `[${g.timeHint}] ` : ''}${g.topic}`,
        ...(g.points || []).map((p) => `- ${p}`),
        g.explanation || '',
        '',
      ]),
      'IMPORTANT POINTS / DEFINITIONS:',
      ...importantPointsList.map((p) => `• ${p}`),
      '',
      'HOMEWORK / TEACHER SUGGESTIONS:',
      ...homeworkList.map((h) => `• ${h}`),
    ].join('\n');

  const handleShareWhatsApp = async () => {
    const snippet = fullNotesCopyText.slice(0, 1800);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: lecture.title,
          text: snippet,
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    const shareUrl = `https://wa.me/?text=${encodeURIComponent(snippet)}`;
    window.location.href = shareUrl;
  };

  const handleSaveToCalendar = async () => {
    setCalSaving(true);
    setCalStatusMsg(null);
    try {
      const matchedSubj = subjects.find(
        (s) => s.name.toLowerCase() === calSubject.trim().toLowerCase()
      );
      const pageLink = `/?lecture=${encodeURIComponent(lecture.id)}&date=${encodeURIComponent(calDate)}`;
      const updated: LectureRecord = {
        ...lecture,
        dateKey: calDate,
        subject: calSubject.trim() || lecture.subject,
        subjectId: matchedSubj?.id || lecture.subjectId,
        pageLink,
      };
      await saveLecture(updated);
      const supaRes = await syncLectureToSupabase(updated, auth.currentUser?.email || '');
      onRefresh();
      setCalStatusMsg(
        supaRes.ok
          ? `Saved to Calendar (${calDate}) & synced to Supabase.`
          : `Saved to Calendar (${calDate}) locally.`
      );
      setTimeout(() => setShowSaveCalendar(false), 1200);
    } finally {
      setCalSaving(false);
    }
  };

  const handleSaveEditedPhoto = async (updatedPhoto: LecturePhotoItem) => {
    const nextPhotos = (lecture.photos || []).map((p) =>
      p.id === updatedPhoto.id ? updatedPhoto : p
    );
    const updatedLecture = { ...lecture, photos: nextPhotos };
    await saveLecture(updatedLecture);
    onRefresh();
  };

  const handleFreeLectureAudio = async () => {
    await deleteAudioChunksForLecture(lecture.id);
    await saveLecture({
      ...lecture,
      hasAudioBlob: false,
      keepAudioOffline: false,
      audioFreedAt: Date.now(),
    });
    if (!lecture.audioLink) setAudioUrl(null);
    onRefresh();
  };

  const quizQuestions = lecture.quiz || [];
  const answeredCount = quizQuestions.filter(
    (q) => lecture.quizAnswers && typeof lecture.quizAnswers[q.id] === 'number'
  ).length;
  const correctCount = quizQuestions.filter(
    (q) => lecture.quizAnswers && lecture.quizAnswers[q.id] === q.correctIndex
  ).length;

  const fullPageUrl =
    typeof window !== 'undefined'
      ? `${getShareOrigin()}/?lecture=${encodeURIComponent(lecture.id)}&date=${encodeURIComponent(lecture.dateKey || '')}`
      : lecture.pageLink || '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 cursor-pointer shrink-0"
            aria-label="Back to lectures"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {lecture.title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-blue-600 dark:text-blue-400">{lecture.subject}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{lecture.dateKey || new Date(lecture.createdAt).toLocaleDateString()}</span>
              <span aria-hidden="true">·</span>
              <span>{lecture.languageMode === 'bilingual_ur' ? 'Urdu + English' : 'English'}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSaveCalendar(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 cursor-pointer"
          >
            <CalendarPlus className="w-4 h-4 text-blue-600" />
            <span>Save to Calendar</span>
          </button>

          <button
            type="button"
            disabled={!isOnline || isSyncing}
            onClick={() => onSyncNow(lecture)}
            className="flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
          >
            {isSyncing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Combining 5 Sources...</span>
              </>
            ) : (
              <>
                <CloudUpload className="w-4 h-4" />
                <span>{lecture.status === 'completed' ? 'Re-Merge Smart Notes' : 'Combine 5 Sources with AI'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* SECTION 1 (TOP): VIDEO PLAYER + SYNCED AUDIO TRACKS */}
      {(videoUrl || audioUrl || importedAudioUrl) && (
        <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-sm space-y-4">
          {videoUrl && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span>
                  1. Synced Lecture Video Player
                  {lecture.videoStartOffsetSec
                    ? ` (Started at ${Math.floor(lecture.videoStartOffsetSec / 60)}m ${lecture.videoStartOffsetSec % 60}s)`
                    : ''}
                </span>
                <a
                  href={videoUrl}
                  download={`${lecture.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.webm`}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Video</span>
                </a>
              </div>
              <video
                controls
                playsInline
                src={videoUrl}
                className="w-full max-h-[420px] rounded-2xl bg-slate-950 border border-slate-800"
              />
            </div>
          )}

          {audioUrl && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Live Audio Track
              </span>
              <audio controls src={audioUrl} className="w-full h-10" />
              <div className="flex items-center gap-2 shrink-0">
                {lecture.hasAudioBlob && lecture.status === 'completed' && (
                  <button
                    type="button"
                    onClick={() => void handleFreeLectureAudio()}
                    className="px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Free Local Audio
                  </button>
                )}
              </div>
            </div>
          )}

          {importedAudioUrl && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Imported Track 2 {lecture.importedAudioName ? `(${lecture.importedAudioName})` : ''}
              </span>
              <audio controls src={importedAudioUrl} className="w-full h-10" />
            </div>
          )}
        </section>
      )}

      {/* SECTION 7: COPY & SHARE TOOLS BAR */}
      <div className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
        <button
          type="button"
          onClick={() => void handleCopy(fullNotesCopyText, 'full')}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
        >
          {copiedId === 'full' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedId === 'full' ? 'Copied Full Notes' : 'Copy Full Notes'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy(summaryLines.join('\n'), 'summary')}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          {copiedId === 'summary' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedId === 'summary' ? 'Copied Summary' : 'Copy Summary Only'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy(importantPointsList.map((p) => `• ${p}`).join('\n'), 'important')}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          {copiedId === 'important' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedId === 'important' ? 'Copied Key Points' : 'Copy Important Points'}</span>
        </button>

        <button
          type="button"
          disabled={exportingPdfId === 'smart-notes'}
          onClick={async () => {
            setExportingPdfId('smart-notes');
            try {
              await exportSmartNotesPdf(lecture);
            } finally {
              setExportingPdfId(null);
            }
          }}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <FileDown className="w-3.5 h-3.5 text-blue-600" />
          <span>{exportingPdfId === 'smart-notes' ? 'Exporting...' : 'Share as PDF'}</span>
        </button>

        <button
          type="button"
          onClick={handleShareWhatsApp}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>WhatsApp</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy(fullPageUrl, 'pagelink')}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          {copiedId === 'pagelink' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Link2 className="w-3.5 h-3.5" />}
          <span>{copiedId === 'pagelink' ? 'Link Copied' : 'Page Link'}</span>
        </button>
      </div>

      {/* Tabs: Unified Smart Notes + Secondary Deliverables */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-xl overflow-x-auto">
        {(
          [
            { id: 'smart', label: 'Combined Smart Notes' },
            { id: 'assignments', label: 'Assignment PDF' },
            { id: 'tasks', label: `Tasks (${lectureTasks.length})` },
            { id: 'quiz', label: `Quiz (${quizQuestions.length})` },
            { id: 'sources', label: 'Raw 5 Sources' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* MAIN CONTENT CARD */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-8 shadow-sm">
        {/* UNIFIED 6-SECTION COMBINED SMART NOTES PAGE */}
        {activeTab === 'smart' && (
          <div className="space-y-8 max-w-4xl">
            {summaryLines.length === 0 && cleanNotesGroups.length === 0 && !(lecture.photos?.length) ? (
              <div className="py-8 text-center space-y-3">
                <Sparkles className="w-8 h-8 mx-auto text-blue-600" />
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  All your captured audio, video, imported audio, pasted notes, and board photos are saved safely. Tap Combine 5 Sources with AI to merge everything into clean notes.
                </p>
              </div>
            ) : (
              <>
                {/* 2. SUMMARY (5 LINES) */}
                {summaryLines.length > 0 && (
                  <section className="rounded-2xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/60 p-5 space-y-2.5">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                      2. Summary (Key Overview)
                    </h2>
                    <ul className="space-y-1.5 text-sm text-slate-800 dark:text-slate-200 list-disc pl-5">
                      {summaryLines.map((line, i) => (
                        <li key={i} className="leading-relaxed">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* 3. FULL CLEAN NOTES (POINT WISE) */}
                {cleanNotesGroups.length > 0 && (
                  <section className="space-y-5">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      3. Full Clean Notes (Point-Wise &amp; Chronological)
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 space-y-5">
                      {cleanNotesGroups.map((grp, idx) => (
                        <div key={idx} className="pt-5 first:pt-0 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {grp.timeHint && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400">
                                {grp.timeHint}
                              </span>
                            )}
                            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                              {String(idx + 1).padStart(2, '0')}. {grp.topic}
                            </h3>
                          </div>
                          {grp.points?.length > 0 && (
                            <ul className="space-y-1.5 list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
                              {grp.points.map((pt, pIdx) => (
                                <li key={pIdx} className="leading-relaxed">
                                  {pt}
                                </li>
                              ))}
                            </ul>
                          )}
                          {grp.explanation && (
                            <p className="font-serif-reading text-[15px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line">
                              {grp.explanation}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* 4. IMPORTANT POINTS / DEFINITIONS */}
                {importantPointsList.length > 0 && (
                  <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      4. Important Points, Formulas &amp; Definitions
                    </h2>
                    <ul className="space-y-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 text-sm text-slate-800 dark:text-slate-200 list-disc pl-8">
                      {importantPointsList.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* 5. HOMEWORK / TEACHER SUGGESTIONS */}
                {homeworkList.length > 0 && (
                  <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      5. Homework &amp; Teacher Suggestions
                    </h2>
                    <ul className="space-y-2 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50 rounded-2xl p-4 text-sm text-slate-800 dark:text-slate-200 list-disc pl-8">
                      {homeworkList.map((hw, i) => (
                        <li key={i}>{hw}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* 6. BOARD PICTURES GALLERY */}
                {(lecture.photos?.length || 0) > 0 && (
                  <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      6. Board Pictures Gallery ({lecture.photos?.length})
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {lecture.photos?.map((photo) => (
                        <div
                          key={photo.id}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden"
                        >
                          {(photo.dataUrl || photo.url) && (
                            <img
                              src={photo.dataUrl || photo.url}
                              alt={photo.caption || 'Board photo'}
                              className="w-full h-52 object-cover bg-slate-900"
                            />
                          )}
                          <div className="p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {photo.caption || 'Board Snapshot'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingPhoto(photo)}
                                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                              >
                                Edit / OCR
                              </button>
                            </div>
                            {photo.ocrText && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                                {photo.ocrText}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {/* ASSIGNMENTS PDF */}
        {activeTab === 'assignments' && (
          <div className="space-y-8">
            {!lecture.assignments || lecture.assignments.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Solved assignments with diagrams and PDF export will appear after combining sources.
              </p>
            ) : (
              lecture.assignments.map((asg) => (
                <article
                  key={asg.id}
                  className="space-y-5 pb-8 border-b border-slate-200 dark:border-slate-800 last:border-b-0 last:pb-0"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{asg.title}</h2>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{asg.promptSummary}</p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingPdfId === asg.id}
                      onClick={async () => {
                        setExportingPdfId(asg.id);
                        try {
                          await exportAssignmentPdf(asg, lecture.title);
                        } finally {
                          setExportingPdfId(null);
                        }
                      }}
                      className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      <FileDown className="w-4 h-4" />
                      <span>{exportingPdfId === asg.id ? 'Building PDF...' : 'Download Assignment PDF'}</span>
                    </button>
                  </div>
                  {asg.generatedImageUrl && (
                    <figure className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-50 p-3 max-w-2xl">
                      <img
                        src={asg.generatedImageUrl}
                        alt={asg.imageCaption || asg.title}
                        className="w-full h-auto rounded-xl object-contain"
                      />
                    </figure>
                  )}
                  <div className="font-serif-reading text-[15px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-line max-w-3xl">
                    {asg.solvedSolutionMarkdown}
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {/* TASKS */}
        {activeTab === 'tasks' && (
          <div className="space-y-3">
            {lectureTasks.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">No tasks extracted yet.</p>
            ) : (
              lectureTasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void toggleTask(t)}
                  className="w-full min-h-[54px] p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-3 text-left cursor-pointer"
                >
                  {t.completed ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-5 h-5 text-slate-400 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm font-medium ${t.completed ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                      {t.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {t.priority} · {t.dueHint}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {/* QUIZ */}
        {activeTab === 'quiz' && (
          <div className="space-y-6 max-w-3xl">
            {quizQuestions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">Quiz will appear after AI combine completes.</p>
            ) : (
              <>
                <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <HelpCircle className="w-4 h-4 text-blue-600" />
                    <span className="font-mono-tabular">
                      Score: {correctCount}/{quizQuestions.length} ({answeredCount} answered)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resetQuiz()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
                {quizQuestions.map((q, qIdx) => {
                  const selected = lecture.quizAnswers?.[q.id];
                  const hasAnswered = typeof selected === 'number';
                  return (
                    <div key={q.id} className="space-y-2.5 pb-5 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                      <h3 className="text-sm sm:text-base font-semibold">
                        {qIdx + 1}. {q.question}
                      </h3>
                      <div className="grid grid-cols-1 gap-2">
                        {(q.options || []).map((opt, oIdx) => {
                          const isSelected = selected === oIdx;
                          const isCorrect = oIdx === q.correctIndex;
                          let style = 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950';
                          if (hasAnswered) {
                            if (isCorrect) style = 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 font-medium';
                            else if (isSelected) style = 'border-red-500 bg-red-50 dark:bg-red-950/40';
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() => void selectQuizOption(q.id, oIdx)}
                              className={`w-full min-h-[42px] px-4 py-2 rounded-xl border text-left text-xs sm:text-sm cursor-pointer ${style}`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                      {hasAnswered && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-xl">
                          {q.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        )}

        {/* RAW 5 SOURCES */}
        {activeTab === 'sources' && (
          <div className="space-y-6 max-w-3xl">
            {lecture.transcript && (
              <div>
                <h3 className="text-sm font-bold mb-2">Source A: Live Audio Transcript</h3>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                  {lecture.transcript}
                </p>
              </div>
            )}
            {lecture.importedTranscript && (
              <div>
                <h3 className="text-sm font-bold mb-2">Source C: Imported Track 2 Transcript</h3>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                  {lecture.importedTranscript}
                </p>
              </div>
            )}
            {(lecture.pastedEntries?.length || 0) > 0 && (
              <div>
                <h3 className="text-sm font-bold mb-2">Source D: Pasted Text Notes</h3>
                <div className="space-y-2">
                  {lecture.pastedEntries?.map((p) => (
                    <div key={p.id} className="text-xs sm:text-sm bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="font-mono-tabular text-[11px] text-blue-600 mb-1">
                        {Math.floor(p.timestampSec / 60)}m {p.timestampSec % 60}s · {p.source}
                      </div>
                      <p className="whitespace-pre-wrap">{p.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Save to Calendar Modal */}
      {showSaveCalendar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Save Lecture to Calendar &amp; Supabase
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Date (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={calDate}
                  onChange={(e) => setCalDate(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Subject
                </label>
                <select
                  value={calSubject}
                  onChange={(e) => setCalSubject(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {calStatusMsg && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                {calStatusMsg}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSaveCalendar(false)}
                className="px-4 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={calSaving}
                onClick={() => void handleSaveToCalendar()}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                {calSaving ? 'Saving...' : 'Save to Calendar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingPhoto && (
        <BoardPhotoEditorModal
          photo={editingPhoto}
          languageMode={lecture.languageMode}
          authHeadersPromise={authHeadersPromise}
          onSave={(updated) => void handleSaveEditedPhoto(updated)}
          onClose={() => setEditingPhoto(null)}
        />
      )}
    </div>
  );
};

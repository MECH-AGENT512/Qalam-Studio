import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  CloudUpload,
  FileAudio,
  Image as ImageIcon,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  SwitchCamera,
  Trash2,
  Upload,
  Video,
  VideoOff,
  ZoomIn,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { getStorageEstimate } from '../lib/db';
import { QUALITY_PRESETS, useOfflineRecorder } from '../hooks/useOfflineRecorder';
import { BoardPhotoEditorModal } from './BoardPhotoEditorModal';
import type {
  LanguageMode,
  LecturePhotoItem,
  LectureRecord,
  RecordingQuality,
  SubjectItem,
} from '../types';

interface RecorderStudioProps {
  isOnline: boolean;
  lectures: LectureRecord[];
  subjects: SubjectItem[];
  todayKey: string;
  countdownText: string;
  syncingLectureId: string | null;
  syncStage: string;
  onLecturesChanged: () => void;
  onSyncNow: (lecture: LectureRecord) => void;
  onOpenLecture: (lectureId: string) => void;
}

type StudioTab = 'audio' | 'video' | 'import' | 'paste' | 'camera';

function formatDuration(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const RecorderStudio: React.FC<RecorderStudioProps> = ({
  isOnline,
  lectures,
  subjects,
  todayKey,
  countdownText,
  syncingLectureId,
  syncStage,
  onLecturesChanged,
  onSyncNow,
  onOpenLecture,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('audio');
  const [lectureTitle, setLectureTitle] = useState('');
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [languageMode, setLanguageMode] = useState<LanguageMode>('bilingual_ur');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(subjects[0]?.id || 'subj-cs');
  const [quality, setQuality] = useState<RecordingQuality>('voice_16');
  const [bookmarkInput, setBookmarkInput] = useState('');
  const [pasteDraft, setPasteDraft] = useState('');
  const [pasteSource, setPasteSource] = useState('WhatsApp');
  const [editingPhoto, setEditingPhoto] = useState<LecturePhotoItem | null>(null);
  const [storageInfo, setStorageInfo] = useState<{
    usedMB: number;
    quotaMB: number;
    persisted: boolean;
  } | null>(null);

  const importAudioInputRef = useRef<HTMLInputElement | null>(null);
  const photoUploadInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync default date when 24h midnight cycle rolls over
  useEffect(() => {
    setSelectedDateKey(todayKey);
  }, [todayKey]);

  useEffect(() => {
    if (subjects.length > 0 && !subjects.some((s) => s.id === selectedSubjectId)) {
      setSelectedSubjectId(subjects[0].id);
    }
  }, [subjects, selectedSubjectId]);

  const selectedSubject: SubjectItem =
    subjects.find((s) => s.id === selectedSubjectId) ||
    subjects[0] || {
      id: 'subj-gen',
      name: 'General Lecture',
      accentHex: '#2563EB',
      createdAt: 0,
    };

  const activePreset = QUALITY_PRESETS[quality];

  const recorder = useOfflineRecorder((saved) => {
    setLectureTitle('');
    onLecturesChanged();
    if (saved) {
      onOpenLecture(saved.id);
      if (isOnline) {
        onSyncNow(saved);
      }
    }
  });

  useEffect(() => {
    getStorageEstimate().then(setStorageInfo);
  }, [lectures.length, recorder.recordedBytes]);

  // Open camera stream automatically when visiting Video or Camera tab; release cleanly when leaving if not recording video
  useEffect(() => {
    if (activeTab === 'video' || activeTab === 'camera') {
      if (!recorder.videoStreamActive) {
        void recorder.openCameraPreview(recorder.facingMode);
      }
    } else if (!recorder.isVideoRecording && recorder.videoStreamActive) {
      recorder.closeCameraPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // High-DPI Dual-Layer Canvas Visualizer
  useEffect(() => {
    if (activeTab !== 'audio') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 520;
    const height = canvas.clientHeight || 96;
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const ratio of [0.25, 0.5, 0.75]) {
      const y = Math.round(height * ratio) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const bars = recorder.audioLevels;
    const total = bars.length;
    const gap = 3;
    const barW = Math.max(2.5, (width - gap * (total - 1)) / total);
    const midY = height / 2;

    const grad = ctx.createLinearGradient(0, 0, width, 0);
    if (recorder.isRecording && !recorder.isPaused) {
      grad.addColorStop(0, '#EF4444');
      grad.addColorStop(0.5, '#38BDF8');
      grad.addColorStop(1, '#3B82F6');
    } else {
      grad.addColorStop(0, '#334155');
      grad.addColorStop(1, '#475569');
    }
    ctx.fillStyle = grad;

    for (let i = 0; i < total; i++) {
      const level = bars[i] ?? 0.05;
      const barH = Math.max(4, level * (height - 14));
      const x = i * (barW + gap);
      const y = midY - barH / 2;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, barW, barH, Math.min(barW / 2, 3));
      } else {
        ctx.rect(x, y, barW, barH);
      }
      ctx.fill();
    }

    const wave = recorder.waveformSamples;
    if (wave.length > 1) {
      ctx.save();
      ctx.strokeStyle =
        recorder.isRecording && !recorder.isPaused
          ? 'rgba(248, 250, 252, 0.9)'
          : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = recorder.isRecording && !recorder.isPaused ? 1.75 : 1;
      ctx.beginPath();
      const stepX = width / (wave.length - 1);
      for (let i = 0; i < wave.length; i++) {
        const x = i * stepX;
        const amp = recorder.isRecording && !recorder.isPaused ? wave[i] * (height * 0.35) : 0;
        const y = midY + amp;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, [activeTab, recorder.audioLevels, recorder.waveformSamples, recorder.isRecording, recorder.isPaused]);

  const authHeadersPromise = async (): Promise<Record<string, string>> => {
    if (!auth.currentUser) return {};
    try {
      const token = await auth.currentUser.getIdToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
      return {};
    }
  };

  const hasNonAudioSources =
    recorder.hasRecordedVideo ||
    Boolean(recorder.importedAudio) ||
    recorder.pastedEntries.length > 0 ||
    recorder.photos.length > 0;

  const queuedLectures = lectures.filter(
    (l) => l.status === 'pending_sync' || l.status === 'transcribing' || l.status === 'analyzing' || l.status === 'error'
  );

  const tabs: { id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }[] = [
    {
      id: 'audio',
      label: 'Audio',
      icon: Mic,
      badge: recorder.isRecording ? 'LIVE' : undefined,
    },
    {
      id: 'video',
      label: 'Video',
      icon: Video,
      badge: recorder.isVideoRecording ? 'REC' : recorder.hasRecordedVideo ? '✓' : undefined,
    },
    {
      id: 'import',
      label: 'Import Audio',
      icon: FileAudio,
      badge: recorder.importedAudio ? '1' : undefined,
    },
    {
      id: 'paste',
      label: 'Paste Text',
      icon: ClipboardPaste,
      badge: recorder.pastedEntries.length ? String(recorder.pastedEntries.length) : undefined,
    },
    {
      id: 'camera',
      label: 'Camera',
      icon: Camera,
      badge: recorder.photos.length ? String(recorder.photos.length) : undefined,
    },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main 5-in-1 Smart Lecture Recorder Console */}
      <section className="lg:col-span-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        {/* TOP BAR: Title, Subject, Date Selector, Language & Permissions */}
        <div className="p-5 sm:p-6 bg-slate-950 text-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                Smart Lecture Recorder · All-in-One 5 Parallel Engine
              </div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                {recorder.isRecording
                  ? 'Live Background Recording Active'
                  : 'Capture Audio, Video, Photos & Notes Together'}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!recorder.permissionsReady && (
                <button
                  type="button"
                  onClick={() => void recorder.requestAllPermissions()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-sky-300 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Allow Mic &amp; Camera</span>
                </button>
              )}
              <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setLanguageMode('bilingual_ur')}
                  disabled={recorder.isRecording}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    languageMode === 'bilingual_ur' ? 'bg-blue-600 text-white' : 'text-slate-300'
                  }`}
                >
                  Urdu + English
                </button>
                <button
                  type="button"
                  onClick={() => setLanguageMode('en')}
                  disabled={recorder.isRecording}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    languageMode === 'en' ? 'bg-blue-600 text-white' : 'text-slate-300'
                  }`}
                >
                  English
                </button>
              </div>
            </div>
          </div>

          {/* Top Metadata Row: Lecture Title + Subject + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5">
              <label htmlFor="smart-rec-title" className="block text-[11px] text-slate-400 mb-1">
                Lecture Title
              </label>
              <input
                id="smart-rec-title"
                type="text"
                value={lectureTitle}
                onChange={(e) => setLectureTitle(e.target.value)}
                disabled={recorder.isRecording}
                placeholder={`e.g., ${selectedSubject.name} · Lecture`}
                className="w-full min-h-[40px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="smart-rec-subject" className="block text-[11px] text-slate-400 mb-1">
                Subject Folder
              </label>
              <select
                id="smart-rec-subject"
                value={selectedSubject.id}
                disabled={recorder.isRecording}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="smart-rec-date" className="block text-[11px] text-slate-400 mb-1">
                Calendar Date (24h Reset: {countdownText})
              </label>
              <input
                id="smart-rec-date"
                type="date"
                value={selectedDateKey}
                disabled={recorder.isRecording}
                onChange={(e) => setSelectedDateKey(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs sm:text-sm text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* MIDDLE 5 PARALLEL TABS (Switching never stops background recording!) */}
          <div className="grid grid-cols-5 gap-1.5 pt-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[11px] sm:text-xs font-semibold transition-all cursor-pointer border ${
                    isActive
                      ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                      : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                  {tab.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono-tabular leading-none ${
                        tab.badge === 'LIVE' || tab.badge === 'REC'
                          ? 'bg-red-500 text-white animate-pulse'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* MIDDLE CONTENT PANEL FOR SELECTED PARALLEL TAB */}
        <div className="p-5 sm:p-6 space-y-5 min-h-[340px]">
          {recorder.error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
              {recorder.error}
            </div>
          )}

          {/* TAB 1: AUDIO DSP + WAVEFORM + BOOKMARKS */}
          {activeTab === 'audio' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-slate-950 border border-slate-800 p-4 sm:p-5 text-white">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-sky-300">
                      {recorder.isRecording
                        ? `${(recorder.activeSampleRate / 1000).toFixed(1)} kHz · ${Math.round(activePreset.bitrate / 1000)} kbps`
                        : activePreset.badge}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatBytes(recorder.recordedBytes)}</span>
                  </div>
                  <span>2-3 Hr Background Mode Ready</span>
                </div>

                <canvas
                  ref={canvasRef}
                  className="mt-3 w-full h-[96px] block"
                  aria-label="Live microphone waveform"
                />

                {recorder.isRecording && recorder.liveTranscript && (
                  <div className="mt-3 rounded-xl bg-slate-900 border border-slate-800 p-3">
                    <div className="text-[11px] font-medium text-slate-400 mb-1">
                      Live Speech Monitor
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed line-clamp-3">
                      {recorder.liveTranscript}
                    </p>
                  </div>
                )}
              </div>

              {/* Classroom DSP Enhancers */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  disabled={recorder.isRecording}
                  onClick={() => recorder.setNoiseCancelEnabled((v) => !v)}
                  className={`p-3 rounded-2xl border text-left transition-colors cursor-pointer disabled:opacity-70 ${
                    recorder.noiseCancelEnabled
                      ? 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Auto Noise Cancel: {recorder.noiseCancelEnabled ? 'ON' : 'OFF'}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Filters fan, AC &amp; classroom bench rumble cleanly.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={recorder.isRecording}
                  onClick={() => recorder.setFarVoiceBoostEnabled((v) => !v)}
                  className={`p-3 rounded-2xl border text-left transition-colors cursor-pointer disabled:opacity-70 ${
                    recorder.farVoiceBoostEnabled
                      ? 'border-blue-500/40 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Far Voice + Slow Speech: {recorder.farVoiceBoostEnabled ? 'BOOST' : 'NORMAL'}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Lifts quiet or distant teacher voice + anti-clipping AGC.
                  </p>
                </button>

                <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                  <label htmlFor="audio-quality-sel" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Bitrate &amp; Storage Saver
                  </label>
                  <select
                    id="audio-quality-sel"
                    value={quality}
                    disabled={recorder.isRecording}
                    onChange={(e) => setQuality(e.target.value as RecordingQuality)}
                    className="w-full bg-transparent text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
                  >
                    {(Object.keys(QUALITY_PRESETS) as RecordingQuality[]).map((key) => (
                      <option key={key} value={key} className="dark:bg-slate-900">
                        {QUALITY_PRESETS[key].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Bookmarks while recording */}
              {recorder.isRecording && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Timestamp Highlights (keeps audio running)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {['Assignment Announced', 'Exam Topic', 'Key Formula', 'Board Explanation'].map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => recorder.addBookmark(tag)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                      >
                        + {tag}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={bookmarkInput}
                      onChange={(e) => setBookmarkInput(e.target.value)}
                      placeholder="Custom moment note..."
                      className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (bookmarkInput.trim()) {
                          recorder.addBookmark(bookmarkInput);
                          setBookmarkInput('');
                        }
                      }}
                      className="flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>Mark</span>
                    </button>
                  </div>
                  {recorder.bookmarks.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {recorder.bookmarks.map((bm) => (
                        <span
                          key={bm.id}
                          className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono-tabular"
                        >
                          {formatDuration(bm.timestampSec)} · {bm.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SYNCED VIDEO RECORDING (Runs in parallel with Audio!) */}
          {activeTab === 'video' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Synced Teacher &amp; Whiteboard Video
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Video locks onto your active enhanced audio track. Stopping video keeps audio running.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void recorder.switchCamera()}
                    className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                    <span>{recorder.facingMode === 'environment' ? 'Back Cam' : 'Front Cam'}</span>
                  </button>
                  {[1, 2, 3].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => void recorder.updateVideoZoom(z)}
                      className={`px-2.5 py-1.5 min-h-[36px] rounded-xl border text-xs font-mono-tabular font-semibold cursor-pointer ${
                        recorder.videoZoom === z
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {z}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-video flex items-center justify-center">
                <video
                  ref={recorder.attachVideoElement}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-cover transition-transform duration-200"
                  style={{ transform: `scale(${recorder.videoZoom})` }}
                />

                {recorder.isVideoRecording && (
                  <div className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1 rounded-full bg-red-600/95 text-white text-xs font-semibold shadow">
                    <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                    <span className="font-mono-tabular">
                      VIDEO {formatDuration(recorder.videoDurationSec)} · {formatBytes(recorder.videoBytes)}
                    </span>
                  </div>
                )}

                {recorder.videoZoom > 1 && (
                  <div className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-950/75 text-sky-300 text-xs font-mono-tabular flex items-center gap-1">
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>{recorder.videoZoom}x Far Board Zoom</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {!recorder.isVideoRecording ? (
                    <button
                      type="button"
                      onClick={() => void recorder.startVideoRecording()}
                      className="flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                      <span>{recorder.hasRecordedVideo ? 'Record Another Clip' : 'Record Video (Synced)'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={recorder.stopVideoRecording}
                      className="flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                    >
                      <VideoOff className="w-4 h-4" />
                      <span>Stop Video (Audio Stays ON)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void recorder.captureBoardPhotoFromVideo()}
                    className="flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-blue-600" />
                    <span>Screenshot Board</span>
                  </button>
                </div>

                {recorder.hasRecordedVideo && (
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    Synced video attached ({formatBytes(recorder.videoBytes)})
                  </span>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: IMPORT LONG AUDIO AS TRACK 2 IN SAME LECTURE */}
          {activeTab === 'import' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Import Long Audio (Track 2 Inside Same Lecture)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Attach a 1–3 hour audio file from your phone while live recording keeps running. Both tracks merge into one Smart Notes page.
                </p>
              </div>

              <input
                ref={importAudioInputRef}
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void recorder.attachImportedAudioFile(f);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {!recorder.importedAudio ? (
                <button
                  type="button"
                  onClick={() => importAudioInputRef.current?.click()}
                  className="w-full py-10 px-6 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 bg-slate-50 dark:bg-slate-950/60 flex flex-col items-center justify-center gap-2 text-center cursor-pointer transition-colors"
                >
                  <Upload className="w-8 h-8 text-blue-600" />
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Select 1–3 Hour Audio File (MP3, M4A, WAV, OGG)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Will be transcribed and merged chronologically with this lecture
                  </div>
                </button>
              ) : (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileAudio className="w-6 h-6 text-emerald-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {recorder.importedAudio.name}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 font-mono-tabular">
                          {recorder.importedAudio.durationSec > 0
                            ? `${formatDuration(recorder.importedAudio.durationSec)} · `
                            : ''}
                          {formatBytes(recorder.importedAudio.bytes)} · Ready to Auto-Transcribe &amp; Merge
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={recorder.clearImportedAudio}
                      className="p-2 rounded-lg text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="w-full h-2 rounded-full bg-emerald-200 dark:bg-emerald-900 overflow-hidden">
                    <div className="h-full bg-emerald-600 w-full" />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: TIMESTAMPED PASTE TEXT (Appends, never replaces) */}
          {activeTab === 'paste' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Paste Lecture Text / WhatsApp / Google / PDF
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Paste multiple times during the same lecture — each block appends with a live timestamp.
                  </p>
                </div>
                <select
                  value={pasteSource}
                  onChange={(e) => setPasteSource(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Google">Google / Web</option>
                  <option value="PDF">PDF / Slides</option>
                  <option value="Class Note">Quick Note</option>
                </select>
              </div>

              <textarea
                rows={5}
                value={pasteDraft}
                onChange={(e) => setPasteDraft(e.target.value)}
                placeholder="Paste class definitions, formulas, WhatsApp notes, or PDF excerpts here..."
                className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    if (pasteDraft.trim()) {
                      recorder.appendPastedText(pasteDraft, pasteSource);
                      setPasteDraft('');
                    }
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    Append at {formatDuration(recorder.durationSec)}
                  </span>
                </button>
              </div>

              {recorder.pastedEntries.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Appended Blocks ({recorder.pastedEntries.length})
                  </div>
                  {recorder.pastedEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono-tabular font-semibold text-blue-600 dark:text-blue-400">
                          {formatDuration(entry.timestampSec)} · {entry.source}
                        </div>
                        <p className="mt-1 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                          {entry.text}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => recorder.removePastedEntry(entry.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: CAMERA / BOARD PHOTOS + CROP / ROTATE / ENHANCE / OCR */}
          {activeTab === 'camera' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Whiteboard &amp; Notebook Camera + Auto-OCR
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Snap multiple board photos without stopping audio or video. Crop, brighten &amp; convert to editable text.
                  </p>
                </div>
                <input
                  ref={photoUploadInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    for (const f of files) {
                      await recorder.addPhotoFromFile(f);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => photoUploadInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Upload Photos</span>
                </button>
              </div>

              <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-video max-h-64 flex items-center justify-center">
                <video
                  ref={recorder.attachVideoElement}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-cover"
                  style={{ transform: `scale(${recorder.videoZoom})` }}
                />
                <div className="absolute bottom-3 inset-x-0 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void recorder.captureBoardPhotoFromVideo()}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-slate-950 font-semibold text-xs shadow-lg cursor-pointer hover:bg-slate-100"
                  >
                    <Camera className="w-4 h-4 text-blue-600" />
                    <span>Snap Board Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void recorder.switchCamera()}
                    className="p-2.5 rounded-full bg-slate-900/85 text-white border border-slate-700 cursor-pointer"
                    aria-label="Switch camera"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {recorder.photos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  {recorder.photos.map((photo) => (
                    <div
                      key={photo.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden flex flex-col"
                    >
                      <div className="relative aspect-[4/3] bg-slate-900">
                        <img
                          src={photo.dataUrl || photo.url}
                          alt={photo.caption || 'Board photo'}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-mono-tabular">
                          {formatDuration(photo.timestampSec)}
                        </span>
                      </div>
                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {photo.caption || 'Board Photo'}
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                            {photo.ocrText ? photo.ocrText : 'Auto-OCR ready (runs on Edit or Combine)'}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingPhoto(photo)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Crop / Enhance / OCR</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => recorder.removePhotoItem(photo.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ALWAYS-VISIBLE BOTTOM RED RECORDING BAR */}
        <div className="px-5 py-4 bg-slate-950 border-t border-slate-800 text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-3 h-3 rounded-full shrink-0 ${
                recorder.isRecording && !recorder.isPaused
                  ? 'bg-red-500 animate-pulse'
                  : recorder.isPaused
                    ? 'bg-amber-400'
                    : 'bg-slate-600'
              }`}
            />
            <div>
              <div className="text-lg sm:text-2xl font-bold font-mono-tabular tracking-tight leading-none">
                {formatDuration(recorder.durationSec)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span>
                  {recorder.isRecording
                    ? recorder.isPaused
                      ? 'Audio Paused'
                      : 'Audio Recording Active'
                    : 'Ready to Record'}
                </span>
                {recorder.isVideoRecording && (
                  <span className="px-1.5 py-0.5 rounded bg-red-600/30 border border-red-500/40 text-red-300 font-semibold">
                    VIDEO REC
                  </span>
                )}
                {recorder.importedAudio && <span>· Track 2 Attached</span>}
                {recorder.pastedEntries.length > 0 && <span>· {recorder.pastedEntries.length} Pasted</span>}
                {recorder.photos.length > 0 && <span>· {recorder.photos.length} Photos</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!recorder.isRecording ? (
              <>
                {hasNonAudioSources && (
                  <button
                    type="button"
                    onClick={() =>
                      void recorder.saveStandaloneMultiSourceLecture(
                        lectureTitle,
                        languageMode,
                        selectedSubject,
                        selectedDateKey
                      )
                    }
                    className="flex items-center gap-2 min-h-[48px] px-5 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs sm:text-sm cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Combine Added Sources</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void recorder.startRecording(
                      lectureTitle,
                      languageMode,
                      selectedSubject,
                      quality,
                      selectedDateKey
                    )
                  }
                  className="flex items-center justify-center gap-2.5 min-h-[50px] px-7 rounded-full bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white font-semibold text-sm shadow-lg shadow-red-600/30 cursor-pointer"
                >
                  <Mic className="w-5 h-5" />
                  <span>Push to Record</span>
                </button>
              </>
            ) : (
              <>
                {recorder.isPaused ? (
                  <button
                    type="button"
                    onClick={recorder.resumeRecording}
                    className="flex items-center gap-1.5 min-h-[46px] px-5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    <span>Resume</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={recorder.pauseRecording}
                    className="flex items-center gap-1.5 min-h-[46px] px-5 rounded-full bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    <Pause className="w-4 h-4" />
                    <span>Pause</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={recorder.stopRecording}
                  className="flex items-center gap-2 min-h-[48px] px-6 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold shadow-lg shadow-red-600/30 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>STOP &amp; Combine Smart Notes</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Right Column: Auto-Sync Queue & 5-Source Smart Notes Summary */}
      <aside className="lg:col-span-4 space-y-6">
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Auto-Sync &amp; AI Queue
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {isOnline ? 'Connected' : 'Offline Mode'}
            </span>
          </div>

          {syncingLectureId && (
            <div className="mt-4 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 p-3.5 flex items-center gap-3">
              <RefreshCw className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
              <div className="text-xs text-blue-900 dark:text-blue-200">
                <div className="font-semibold">Combining 5-in-1 Lecture</div>
                <div className="mt-0.5 opacity-85">{syncStage || 'Syncing...'}</div>
              </div>
            </div>
          )}

          {queuedLectures.length === 0 ? (
            <div className="mt-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="w-6 h-6 mx-auto mb-2 text-slate-400" />
              <p>All lectures synced &amp; saved cleanly.</p>
              {storageInfo && (
                <p className="mt-1 font-mono-tabular">
                  {storageInfo.usedMB} MB local · 2-Yr Storage Ready
                </p>
              )}
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {queuedLectures.map((lec) => (
                <li key={lec.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenLecture(lec.id)}
                      className="text-sm font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 truncate block text-left cursor-pointer"
                    >
                      {lec.title}
                    </button>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {formatDuration(lec.durationSec)} ·{' '}
                      {lec.status === 'error'
                        ? 'Needs Retry'
                        : lec.status === 'pending_sync'
                          ? 'Queued'
                          : lec.status === 'transcribing'
                            ? 'Transcribing'
                            : 'Merging'}
                    </div>
                    {lec.errorMessage && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400 line-clamp-2">
                        {lec.errorMessage}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!isOnline || syncingLectureId === lec.id}
                    onClick={() => onSyncNow(lec)}
                    className="flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>{lec.status === 'error' ? 'Retry' : 'Combine'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            How 5-in-1 Parallel Mode Works
          </h2>
          <ul className="mt-3 space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <li>
              <span className="font-semibold text-slate-900 dark:text-slate-100">1. Push to Record:</span> Background audio runs 2–3h with fan noise cancel + far voice boost.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-slate-100">2. Synced Video:</span> Open Video anytime — synced to audio, stopping video keeps audio live.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-slate-100">3. Import Track 2:</span> Add a 1–3h audio file inside the same lecture.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-slate-100">4. Paste Notes:</span> Append multiple timestamped snippets without overwriting.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-slate-100">5. Board Camera + OCR:</span> Snap, crop, brighten &amp; extract text. On STOP, AI merges all 5 into ONE Smart Notes page.
            </li>
          </ul>
        </div>
      </aside>

      {editingPhoto && (
        <BoardPhotoEditorModal
          photo={editingPhoto}
          languageMode={languageMode}
          authHeadersPromise={authHeadersPromise}
          onSave={(updated) => recorder.updatePhotoItem(updated)}
          onClose={() => setEditingPhoto(null)}
        />
      )}
    </div>
  );
};

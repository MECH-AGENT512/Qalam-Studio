import { useCallback, useEffect, useRef, useState } from 'react';
import {
  assembleAudioBlob,
  deleteAudioChunksForLecture,
  getAllLectures,
  getMediaBlob,
  getStoragePolicy,
  saveLecture,
  saveTasks,
} from '../lib/db';
import { auth } from '../lib/firebase';
import { safeFetchJson } from '../lib/safeFetchJson';
import { syncLectureToSupabase, uploadMediaToSupabase } from '../lib/supabaseApi';
import type { ExtractedTask, LecturePhotoItem, LectureRecord, SmartCleanNoteItem } from '../types';

export function useAutoSync(isOnline: boolean, onLecturesUpdated: () => void) {
  const [syncingLectureId, setSyncingLectureId] = useState<string | null>(null);
  const [syncStage, setSyncStage] = useState<string>('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const isSyncingRef = useRef(false);
  const onLecturesUpdatedRef = useRef(onLecturesUpdated);
  onLecturesUpdatedRef.current = onLecturesUpdated;

  const processLecture = useCallback(async (lecture: LectureRecord) => {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;
    setSyncingLectureId(lecture.id);
    setSyncError(null);

    try {
      let authHeader: Record<string, string> = {};
      if (auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          if (token) authHeader = { Authorization: `Bearer ${token}` };
        } catch {
          // proceed cleanly
        }
      }

      // 1. Live Audio Transcription + Upload Audio to Supabase Storage
      let transcript = lecture.transcript || '';
      let audioLink = lecture.audioLink || '';

      if (lecture.hasAudioBlob) {
        const audioBlob = await assembleAudioBlob(lecture.id, lecture.mimeType);
        if (audioBlob && audioBlob.size > 0) {
          if (!transcript) {
            setSyncStage('Transcribing live lecture audio...');
            await saveLecture({ ...lecture, status: 'transcribing', errorMessage: undefined });
            onLecturesUpdatedRef.current();

            const transRes = await safeFetchJson<{ transcript: string }>('/api/lectures/transcribe', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-mime-type': lecture.mimeType || audioBlob.type || 'audio/webm',
                'x-language-mode': lecture.languageMode,
                ...authHeader,
              },
              body: audioBlob,
            });
            if (!transRes.ok || !transRes.data.transcript) {
              throw new Error(transRes.data.error || 'Live audio transcription failed.');
            }
            transcript = transRes.data.transcript;
          }

          if (!audioLink) {
            setSyncStage('Uploading lecture audio to Supabase Storage...');
            audioLink = await uploadMediaToSupabase(
              lecture.id,
              'audio',
              audioBlob,
              lecture.mimeType || audioBlob.type || 'audio/webm'
            );
          }
        }
      }

      // 2. Imported Audio Track 2 Transcription + Upload
      let importedTranscript = lecture.importedTranscript || '';
      let importedAudioLink = lecture.importedAudioLink || '';
      if (lecture.hasImportedAudioBlob) {
        const impMedia = await getMediaBlob(lecture.id, 'importedAudio');
        if (impMedia && impMedia.blob.size > 0) {
          if (!importedTranscript) {
            setSyncStage('Transcribing Track 2 (imported long audio)...');
            const impRes = await safeFetchJson<{ transcript: string }>('/api/lectures/transcribe', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-mime-type': impMedia.mimeType || 'audio/mp3',
                'x-language-mode': lecture.languageMode,
                ...authHeader,
              },
              body: impMedia.blob,
            });
            if (impRes.ok && impRes.data.transcript) {
              importedTranscript = impRes.data.transcript;
            }
          }
          if (!importedAudioLink) {
            setSyncStage('Uploading Track 2 audio to Supabase...');
            importedAudioLink = await uploadMediaToSupabase(
              lecture.id,
              'importedAudio',
              impMedia.blob,
              impMedia.mimeType
            );
          }
        }
      }

      // 3. Video Upload to Supabase Storage
      let videoLink = lecture.videoLink || '';
      if (lecture.hasVideoBlob && !videoLink) {
        const vidMedia = await getMediaBlob(lecture.id, 'video');
        if (vidMedia && vidMedia.blob.size > 0) {
          setSyncStage('Uploading synced lecture video...');
          videoLink = await uploadMediaToSupabase(
            lecture.id,
            'video',
            vidMedia.blob,
            vidMedia.mimeType
          );
        }
      }

      // 4. Auto-OCR any board photos missing OCR text + Upload photos to Supabase Storage
      const photos: LecturePhotoItem[] = [...(lecture.photos || [])];
      const photosLinks: { url: string; ocrText: string; caption?: string; timestampSec?: number }[] = [];

      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        let ocrText = p.ocrText || '';
        if (!ocrText && p.dataUrl && p.dataUrl.startsWith('data:')) {
          setSyncStage(`Reading board photo ${i + 1} of ${photos.length} (OCR)...`);
          try {
            const [meta, base64] = p.dataUrl.split(',');
            const mimeMatch = meta.match(/data:(.*?);base64/);
            const imageMimeType = mimeMatch?.[1] || 'image/jpeg';
            const ocrRes = await safeFetchJson<{ text?: string }>('/api/lectures/ocr', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...authHeader },
              body: JSON.stringify({
                imageBase64: base64,
                imageMimeType,
                languageMode: lecture.languageMode,
              }),
            });
            if (ocrRes.ok && ocrRes.data.text) {
              ocrText = ocrRes.data.text;
            }
          } catch {
            // Skip OCR failure for individual photo cleanly
          }
        }

        let uploadedUrl = p.url || '';
        if (!uploadedUrl && p.dataUrl && p.dataUrl.startsWith('data:')) {
          try {
            const res = await fetch(p.dataUrl);
            const photoBlob = await res.blob();
            uploadedUrl = await uploadMediaToSupabase(
              lecture.id,
              'photo',
              photoBlob,
              photoBlob.type || 'image/jpeg'
            );
          } catch {
            // Keep local dataUrl fallback
          }
        }

        photos[i] = { ...p, ocrText, url: uploadedUrl || p.url };
        photosLinks.push({
          url: uploadedUrl || p.dataUrl || '',
          ocrText,
          caption: p.caption,
          timestampSec: p.timestampSec,
        });
      }

      // 5. Merge ALL 5 sources chronologically via Combine Smart Notes endpoint
      setSyncStage('Merging audio, video, imported track, pasted notes & photos into Smart Notes...');
      await saveLecture({
        ...lecture,
        transcript,
        importedTranscript,
        photos,
        status: 'analyzing',
        errorMessage: undefined,
      });
      onLecturesUpdatedRef.current();

      const combineRes = await safeFetchJson<{
        refinedTitle?: string;
        summaryLines?: string[];
        cleanNotesPoints?: SmartCleanNoteItem[];
        importantPoints?: string[];
        homeworkSuggestions?: string[];
        fullCleanNotesMarkdown?: string;
        notes?: LectureRecord['notes'];
        assignments?: LectureRecord['assignments'];
        quiz?: LectureRecord['quiz'];
        tasks?: ExtractedTask[];
      }>('/api/lectures/combine-smart-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify({
          title: lecture.title,
          subject: lecture.subject,
          dateKey: lecture.dateKey,
          languageMode: lecture.languageMode,
          liveTranscript: transcript,
          importedTranscript,
          pastedEntries: (lecture.pastedEntries || []).map((e) => ({
            timestampSec: e.timestampSec,
            source: e.source,
            text: e.text,
          })),
          photoOcrTexts: photos.map((p) => ({
            timestampSec: p.timestampSec,
            caption: p.caption,
            text: p.ocrText,
          })),
          bookmarks: lecture.bookmarks || [],
          videoRecorded: Boolean(lecture.hasVideoBlob || videoLink),
          videoStartOffsetSec: lecture.videoStartOffsetSec || 0,
        }),
      });

      if (!combineRes.ok) {
        throw new Error(combineRes.data.error || 'Could not generate Combined Smart Notes.');
      }

      const merged = combineRes.data;
      const shouldCompactAudio =
        getStoragePolicy().autoCompactAfterSync && !lecture.keepAudioOffline && lecture.hasAudioBlob;

      if (shouldCompactAudio) {
        await deleteAudioChunksForLecture(lecture.id);
      }

      const dateKey = lecture.dateKey || new Date(lecture.createdAt).toISOString().slice(0, 10);
      const pageLink = `/?lecture=${encodeURIComponent(lecture.id)}&date=${encodeURIComponent(dateKey)}`;

      const completed: LectureRecord = {
        ...lecture,
        dateKey,
        title: merged.refinedTitle || lecture.title,
        hasAudioBlob: shouldCompactAudio ? false : lecture.hasAudioBlob,
        audioFreedAt: shouldCompactAudio ? Date.now() : lecture.audioFreedAt,
        audioLink: audioLink || lecture.audioLink,
        importedAudioLink: importedAudioLink || lecture.importedAudioLink,
        videoLink: videoLink || lecture.videoLink,
        photos,
        photosLinks,
        transcript,
        importedTranscript,
        smartSummary: merged.summaryLines || [],
        cleanNotesPoints: merged.cleanNotesPoints || [],
        importantPoints: merged.importantPoints || [],
        homeworkSuggestions: merged.homeworkSuggestions || [],
        fullCleanNotesMarkdown: merged.fullCleanNotesMarkdown || '',
        pageLink,
        notes: merged.notes,
        assignments: merged.assignments,
        quiz: merged.quiz,
        status: 'completed',
        errorMessage: undefined,
      };

      await saveLecture(completed);

      setSyncStage('Saving Smart Notes page to Supabase Calendar...');
      await syncLectureToSupabase(completed, auth.currentUser?.email || '');

      if (Array.isArray(merged.tasks) && merged.tasks.length > 0) {
        const boundTasks: ExtractedTask[] = merged.tasks.map((t: ExtractedTask) => ({
          ...t,
          lectureId: completed.id,
          lectureTitle: completed.title,
        }));
        await saveTasks(boundTasks);
      }

      onLecturesUpdatedRef.current();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed.';
      setSyncError(msg);
      await saveLecture({
        ...lecture,
        status: 'error',
        errorMessage: msg,
      });
      onLecturesUpdatedRef.current();
    } finally {
      isSyncingRef.current = false;
      setSyncingLectureId(null);
      setSyncStage('');
    }
  }, []);

  const runQueue = useCallback(async () => {
    if (!isOnline || isSyncingRef.current) return;
    try {
      const health = await fetch('/api/health', { cache: 'no-store' });
      if (!health.ok) return;
    } catch {
      return;
    }

    const all = await getAllLectures();
    const pending = all.filter((l) => l.status === 'pending_sync');
    if (pending.length > 0) {
      await processLecture(pending[0]);
    }
  }, [isOnline, processLecture]);

  useEffect(() => {
    if (!isOnline) return;
    runQueue();
    const interval = window.setInterval(runQueue, 15000);
    return () => window.clearInterval(interval);
  }, [isOnline, runQueue]);

  return {
    syncingLectureId,
    syncStage,
    syncError,
    processLecture,
    runQueue,
  };
}

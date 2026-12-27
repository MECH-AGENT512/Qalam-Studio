import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendAudioChunk,
  ensurePersistentStorage,
  getLocalDateKey,
  saveLecture,
  saveMediaBlob,
} from '../lib/db';
import type {
  LanguageMode,
  LectureBookmark,
  LecturePhotoItem,
  LectureRecord,
  PastedTextEntry,
  RecordingQuality,
  SubjectItem,
} from '../types';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const QUALITY_PRESETS: Record<
  RecordingQuality,
  { label: string; sampleRate: number; bitrate: number; mbPerHour: number; badge: string }
> = {
  voice_16: {
    label: '48 kHz · 16 kbps 2-Yr Saver (~7.2 MB/hr)',
    sampleRate: 48000,
    bitrate: 16000,
    mbPerHour: 7.2,
    badge: '48 kHz · 16 kbps · 7.2 MB/hr',
  },
  voice_24: {
    label: '48 kHz · 24 kbps Clear Speech (~10.8 MB/hr)',
    sampleRate: 48000,
    bitrate: 24000,
    mbPerHour: 10.8,
    badge: '48 kHz · 24 kbps · 10.8 MB/hr',
  },
  studio_64: {
    label: '48 kHz · 64 kbps Studio (~28.8 MB/hr)',
    sampleRate: 48000,
    bitrate: 64000,
    mbPerHour: 28.8,
    badge: '48 kHz · 64 kbps · 28.8 MB/hr',
  },
  ultra_128: {
    label: '48 kHz · 128 kbps Ultra HD (~57.6 MB/hr)',
    sampleRate: 48000,
    bitrate: 128000,
    mbPerHour: 57.6,
    badge: '48 kHz · 128 kbps · 57.6 MB/hr',
  },
};

export interface ImportedAudioMeta {
  name: string;
  mimeType: string;
  bytes: number;
  durationSec: number;
}

export function useOfflineRecorder(onLectureSaved: (saved?: LectureRecord) => void) {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [recordedBytes, setRecordedBytes] = useState(0);
  const [bookmarks, setBookmarks] = useState<LectureBookmark[]>([]);
  const [audioLevels, setAudioLevels] = useState<number[]>(new Array(64).fill(0.05));
  const [waveformSamples, setWaveformSamples] = useState<number[]>(new Array(64).fill(0));
  const [activeSampleRate, setActiveSampleRate] = useState<number>(48000);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  // Audio DSP enhancements state
  const [noiseCancelEnabled, setNoiseCancelEnabled] = useState(true);
  const [farVoiceBoostEnabled, setFarVoiceBoostEnabled] = useState(true);

  // Parallel Video state (runs alongside Audio)
  const [isVideoRecording, setIsVideoRecording] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [videoBytes, setVideoBytes] = useState(0);
  const [hasRecordedVideo, setHasRecordedVideo] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoZoom, setVideoZoom] = useState<number>(1);
  const [videoStreamActive, setVideoStreamActive] = useState(false);

  // Parallel Track 2 Imported Long Audio + Pasted Notes + Board Photos
  const [importedAudio, setImportedAudio] = useState<ImportedAudioMeta | null>(null);
  const [pastedEntries, setPastedEntries] = useState<PastedTextEntry[]>([]);
  const [photos, setPhotos] = useState<LecturePhotoItem[]>([]);
  const [permissionsReady, setPermissionsReady] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processedStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  // Video refs
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoPreviewElRef = useRef<HTMLVideoElement | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const videoBlobRef = useRef<Blob | null>(null);
  const videoMimeTypeRef = useRef<string>('video/webm');
  const videoStartOffsetRef = useRef<number>(0);
  const videoStartedAtRef = useRef<number>(0);
  const videoTimerRef = useRef<number | null>(null);

  // Session refs
  const lectureIdRef = useRef<string>('');
  const dateKeyRef = useRef<string>(getLocalDateKey());
  const chunkIndexRef = useRef<number>(0);
  const totalBytesRef = useRef<number>(0);
  const accumulatedMsRef = useRef<number>(0);
  const lastTickRef = useRef<number>(0);
  const durationRef = useRef<number>(0);
  const createdAtRef = useRef<number>(0);
  const mimeTypeRef = useRef<string>('audio/webm');
  const titleRef = useRef<string>('');
  const subjectRef = useRef<{ id?: string; name: string }>({ name: 'General Lecture' });
  const langModeRef = useRef<LanguageMode>('bilingual_ur');
  const sampleRateRef = useRef<number>(48000);
  const bitrateKbpsRef = useRef<number>(16);
  const bookmarksRef = useRef<LectureBookmark[]>([]);
  const pastedEntriesRef = useRef<PastedTextEntry[]>([]);
  const photosRef = useRef<LecturePhotoItem[]>([]);
  const importedAudioFileRef = useRef<File | null>(null);
  const importedAudioMetaRef = useRef<ImportedAudioMeta | null>(null);
  const finalLiveTextRef = useRef<string>('');
  const shouldRunSpeechRef = useRef<boolean>(false);
  const lastVizAtRef = useRef<number>(0);

  const ensureSessionId = useCallback(() => {
    if (!lectureIdRef.current) {
      const now = Date.now();
      lectureIdRef.current = `lec-${now}`;
      createdAtRef.current = now;
    }
    return lectureIdRef.current;
  }, []);

  const stopVideoTracksOnly = useCallback(() => {
    if (videoTimerRef.current) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    setVideoStreamActive(false);
    setIsVideoRecording(false);
  }, []);

  const releaseResources = useCallback(() => {
    shouldRunSpeechRef.current = false;
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    rafRef.current = null;
    timerRef.current = null;

    stopVideoTracksOnly();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    processedStreamRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }
  }, [stopVideoTracksOnly]);

  useEffect(() => {
    return () => releaseResources();
  }, [releaseResources]);

  const requestAllPermissions = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      await ensurePersistentStorage();
      if (navigator.mediaDevices?.getUserMedia) {
        const tmp = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        tmp.getTracks().forEach((t) => t.stop());
      }
      setPermissionsReady(true);
      return true;
    } catch {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioOnly.getTracks().forEach((t) => t.stop());
        setPermissionsReady(true);
        return true;
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Microphone/Camera permission was declined. Please allow access in your browser.'
        );
        return false;
      }
    }
  }, []);

  const pumpWaveform = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return;

    const now = performance.now();
    if (now - lastVizAtRef.current >= 50) {
      lastVizAtRef.current = now;
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freqData);
      const bars = 64;
      const usableBins = Math.floor(freqData.length * 0.72);
      const step = Math.max(1, Math.floor(usableBins / bars));
      const nextFreq: number[] = [];
      for (let i = 0; i < bars; i++) {
        const val = freqData[i * step] || 0;
        nextFreq.push(Math.max(0.05, Math.min(1, val / 185)));
      }
      setAudioLevels(nextFreq);

      const timeData = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(timeData);
      const waveStep = Math.max(1, Math.floor(timeData.length / bars));
      const nextWave: number[] = [];
      for (let i = 0; i < bars; i++) {
        const normalized = ((timeData[i * waveStep] ?? 128) - 128) / 128;
        nextWave.push(normalized);
      }
      setWaveformSamples(nextWave);
    }

    rafRef.current = requestAnimationFrame(pumpWaveform);
  }, []);

  const startSpeechPreview = useCallback((languageMode: LanguageMode) => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) return;

    try {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = languageMode === 'bilingual_ur' ? 'en-PK' : 'en-US';
      shouldRunSpeechRef.current = true;

      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            finalLiveTextRef.current = `${finalLiveTextRef.current} ${text}`.trim();
          } else {
            interim += text;
          }
        }
        setLiveTranscript(`${finalLiveTextRef.current} ${interim}`.trim());
      };

      rec.onerror = () => {};
      rec.onend = () => {
        if (shouldRunSpeechRef.current && mediaRecorderRef.current?.state === 'recording') {
          try {
            rec.start();
          } catch {
            // ignore
          }
        }
      };

      rec.start();
      speechRecRef.current = rec;
    } catch {
      // Unsupported
    }
  }, []);

  const resetParallelDrafts = useCallback(() => {
    videoBlobRef.current = null;
    videoChunksRef.current = [];
    videoStartOffsetRef.current = 0;
    setHasRecordedVideo(false);
    setVideoBytes(0);
    setVideoDurationSec(0);
    importedAudioFileRef.current = null;
    importedAudioMetaRef.current = null;
    setImportedAudio(null);
    pastedEntriesRef.current = [];
    setPastedEntries([]);
    photosRef.current = [];
    setPhotos([]);
    bookmarksRef.current = [];
    setBookmarks([]);
    lectureIdRef.current = '';
  }, []);

  // FEATURE 1: Start background audio recording with Far-Voice & Slow-Speech DSP
  const startRecording = async (
    customTitle: string,
    languageMode: LanguageMode,
    subject: SubjectItem,
    quality: RecordingQuality = 'voice_16',
    customDateKey?: string
  ) => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is not supported in this browser.');
      return;
    }

    const preset = QUALITY_PRESETS[quality];

    try {
      let rawStream: MediaStream;
      try {
        rawStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            sampleRate: preset.sampleRate,
            sampleSize: 16,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        rawStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      streamRef.current = rawStream;

      try {
        const nav = navigator as unknown as {
          wakeLock?: { request: (type: string) => Promise<WakeLockSentinelLike> };
        };
        if (nav.wakeLock) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
          setWakeLockActive(true);
        }
      } catch {
        setWakeLockActive(false);
      }

      let audioCtx: AudioContext;
      try {
        audioCtx = new AudioContext({ sampleRate: preset.sampleRate });
      } catch {
        audioCtx = new AudioContext();
      }
      audioCtxRef.current = audioCtx;
      setActiveSampleRate(audioCtx.sampleRate || preset.sampleRate);
      sampleRateRef.current = audioCtx.sampleRate || preset.sampleRate;
      bitrateKbpsRef.current = Math.round(preset.bitrate / 1000);

      // Web Audio Classroom DSP Chain:
      // Source -> Highpass (95Hz fan/bench noise filter) -> Lowpass (7.5kHz hiss cut)
      // -> Peaking (+7.5dB @ 2.4kHz Far-Voice Clarity) -> Gain (Slow/Quiet Speech Boost)
      // -> DynamicsCompressor (AGC anti-clipping) -> Processed Stream + Analyser
      const source = audioCtx.createMediaStreamSource(rawStream);
      let currentNode: AudioNode = source;

      if (noiseCancelEnabled) {
        const highpass = audioCtx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 95;
        highpass.Q.value = 0.7;

        const lowpass = audioCtx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 7500;
        lowpass.Q.value = 0.7;

        currentNode.connect(highpass);
        highpass.connect(lowpass);
        currentNode = lowpass;
      }

      if (farVoiceBoostEnabled) {
        const voicePresence = audioCtx.createBiquadFilter();
        voicePresence.type = 'peaking';
        voicePresence.frequency.value = 2400;
        voicePresence.Q.value = 1.1;
        voicePresence.gain.value = 7.5;

        const boostGain = audioCtx.createGain();
        boostGain.gain.value = 1.65;

        currentNode.connect(voicePresence);
        voicePresence.connect(boostGain);
        currentNode = boostGain;
      }

      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -26;
      compressor.knee.value = 24;
      compressor.ratio.value = 5.5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;

      currentNode.connect(compressor);

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.72;
      compressor.connect(analyser);
      analyserRef.current = analyser;

      const dest = audioCtx.createMediaStreamDestination();
      compressor.connect(dest);
      processedStreamRef.current = dest.stream;

      const recordSourceStream = dest.stream.getAudioTracks().length > 0 ? dest.stream : rawStream;
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(recordSourceStream, { mimeType, audioBitsPerSecond: preset.bitrate })
          : new MediaRecorder(recordSourceStream, { audioBitsPerSecond: preset.bitrate });
      } catch {
        recorder = new MediaRecorder(rawStream);
      }

      const now = Date.now();
      const lectureId = lectureIdRef.current || `lec-${now}`;
      lectureIdRef.current = lectureId;
      createdAtRef.current = createdAtRef.current || now;
      dateKeyRef.current = customDateKey || getLocalDateKey(now);
      chunkIndexRef.current = 0;
      totalBytesRef.current = 0;
      accumulatedMsRef.current = 0;
      lastTickRef.current = now;
      durationRef.current = 0;
      mimeTypeRef.current = recorder.mimeType || mimeType || 'audio/webm';
      subjectRef.current = { id: subject.id, name: subject.name };
      titleRef.current =
        customTitle.trim() ||
        `${subject.name} · ${new Date(now).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}`;
      langModeRef.current = languageMode;
      finalLiveTextRef.current = '';

      setDurationSec(0);
      setRecordedBytes(0);
      setLiveTranscript('');

      const initialRecord: LectureRecord = {
        id: lectureId,
        title: titleRef.current,
        subject: subject.name,
        subjectId: subject.id,
        dateKey: dateKeyRef.current,
        createdAt: createdAtRef.current,
        durationSec: 0,
        mimeType: mimeTypeRef.current,
        sampleRateHz: sampleRateRef.current,
        bitrateKbps: bitrateKbpsRef.current,
        audioBytes: 0,
        hasAudioBlob: true,
        pastedEntries: pastedEntriesRef.current,
        photos: photosRef.current,
        status: 'recording',
        languageMode,
        bookmarks: bookmarksRef.current,
      };
      await saveLecture(initialRecord);

      recorder.ondataavailable = async (ev) => {
        if (ev.data && ev.data.size > 0) {
          const idx = chunkIndexRef.current++;
          totalBytesRef.current += ev.data.size;
          setRecordedBytes(totalBytesRef.current);
          await appendAudioChunk({
            id: `${lectureId}-chunk-${idx}`,
            lectureId,
            index: idx,
            data: ev.data,
            createdAt: Date.now(),
          });
        }
      };

      recorder.onstop = async () => {
        // Persist video & imported audio track 2 into IndexedDB if collected
        let hasVideoBlob = Boolean(videoBlobRef.current && videoBlobRef.current.size > 0);
        if (videoBlobRef.current && videoBlobRef.current.size > 0) {
          await saveMediaBlob(
            lectureIdRef.current,
            'video',
            videoBlobRef.current,
            videoMimeTypeRef.current
          );
          hasVideoBlob = true;
        }

        let hasImportedAudioBlob = false;
        if (importedAudioFileRef.current) {
          await saveMediaBlob(
            lectureIdRef.current,
            'importedAudio',
            importedAudioFileRef.current,
            importedAudioFileRef.current.type || 'audio/mp3'
          );
          hasImportedAudioBlob = true;
        }

        const finalRecord: LectureRecord = {
          id: lectureIdRef.current,
          title: titleRef.current,
          subject: subjectRef.current.name,
          subjectId: subjectRef.current.id,
          dateKey: dateKeyRef.current,
          createdAt: createdAtRef.current,
          durationSec: durationRef.current,
          mimeType: mimeTypeRef.current,
          sampleRateHz: sampleRateRef.current,
          bitrateKbps: bitrateKbpsRef.current,
          audioBytes: totalBytesRef.current,
          hasAudioBlob: totalBytesRef.current > 0,
          hasVideoBlob,
          videoMimeType: hasVideoBlob ? videoMimeTypeRef.current : undefined,
          videoBytes: videoBlobRef.current?.size || 0,
          videoStartOffsetSec: videoStartOffsetRef.current,
          hasImportedAudioBlob,
          importedAudioName: importedAudioMetaRef.current?.name,
          importedAudioDurationSec: importedAudioMetaRef.current?.durationSec,
          importedAudioMimeType: importedAudioMetaRef.current?.mimeType,
          importedAudioBytes: importedAudioMetaRef.current?.bytes,
          pastedEntries: pastedEntriesRef.current,
          photos: photosRef.current,
          status: 'pending_sync',
          languageMode: langModeRef.current,
          bookmarks: bookmarksRef.current,
        };
        await saveLecture(finalRecord);
        releaseResources();
        setIsRecording(false);
        setIsPaused(false);
        setAudioLevels(new Array(64).fill(0.05));
        setWaveformSamples(new Array(64).fill(0));
        resetParallelDrafts();
        onLectureSaved(finalRecord);
      };

      recorder.start(10000);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setIsPaused(false);
      startSpeechPreview(languageMode);

      timerRef.current = window.setInterval(() => {
        if (mediaRecorderRef.current?.state === 'recording') {
          const tickNow = Date.now();
          accumulatedMsRef.current += tickNow - lastTickRef.current;
          lastTickRef.current = tickNow;
          const secs = Math.floor(accumulatedMsRef.current / 1000);
          durationRef.current = secs;
          setDurationSec(secs);
        } else {
          lastTickRef.current = Date.now();
        }
      }, 500);

      rafRef.current = requestAnimationFrame(pumpWaveform);
    } catch (err) {
      releaseResources();
      setError(
        err instanceof Error
          ? err.message
          : 'Microphone access denied. You can still paste notes, take board photos, or upload audio.'
      );
    }
  };

  const pauseRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause();
      setIsPaused(true);
    }
  };

  const resumeRecording = () => {
    if (mediaRecorderRef.current?.state === 'paused') {
      lastTickRef.current = Date.now();
      mediaRecorderRef.current.resume();
      setIsPaused(false);
    }
  };

  const stopRecording = () => {
    // If video is still recording, stop it cleanly first so videoBlobRef is finalized before audio stops
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
      const vidRec = videoRecorderRef.current;
      const originalOnStop = vidRec.onstop;
      vidRec.onstop = (ev) => {
        if (originalOnStop) originalOnStop.call(vidRec, ev);
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      };
      vidRec.stop();
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  // FEATURE 2: Synced Camera Preview + Video Recording (Shares active DSP audio track, never stops Audio!)
  const attachVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoPreviewElRef.current = el;
    if (el && videoStreamRef.current) {
      el.srcObject = videoStreamRef.current;
      el.muted = true;
      void el.play().catch(() => {});
    }
  }, []);

  const applyCameraCapabilities = useCallback(async (stream: MediaStream, zoomLevel: number) => {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as {
        zoom?: { min: number; max: number };
        focusMode?: string[];
      };
      const adv: Record<string, unknown>[] = [];
      if (caps.zoom) {
        const targetZoom = Math.min(caps.zoom.max, Math.max(caps.zoom.min, zoomLevel));
        adv.push({ zoom: targetZoom });
      }
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        adv.push({ focusMode: 'continuous' });
      }
      if (adv.length > 0) {
        await track.applyConstraints({ advanced: adv as never });
      }
    } catch {
      // Hardware zoom/autofocus optional; CSS preview zoom still gives clear 2x view
    }
  }, []);

  const openCameraPreview = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera is not supported in this browser.');
        return null;
      }
      if (videoStreamRef.current) {
        videoStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: mode,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        videoStreamRef.current = camStream;
        setVideoStreamActive(true);
        await applyCameraCapabilities(camStream, videoZoom);
        if (videoPreviewElRef.current) {
          videoPreviewElRef.current.srcObject = camStream;
          videoPreviewElRef.current.muted = true;
          void videoPreviewElRef.current.play().catch(() => {});
        }
        return camStream;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open camera.');
        return null;
      }
    },
    [applyCameraCapabilities, facingMode, videoZoom]
  );

  const closeCameraPreview = useCallback(() => {
    if (isVideoRecording) return; // Don't kill active video recording if tab switches
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    setVideoStreamActive(false);
  }, [isVideoRecording]);

  const switchCamera = useCallback(async () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (videoStreamRef.current && !isVideoRecording) {
      await openCameraPreview(next);
    }
  }, [facingMode, isVideoRecording, openCameraPreview]);

  const updateVideoZoom = useCallback(
    async (zoom: number) => {
      setVideoZoom(zoom);
      if (videoStreamRef.current) {
        await applyCameraCapabilities(videoStreamRef.current, zoom);
      }
    },
    [applyCameraCapabilities]
  );

  const startVideoRecording = useCallback(async () => {
    setError(null);
    let camStream = videoStreamRef.current;
    if (!camStream || camStream.getVideoTracks().every((t) => t.readyState !== 'live')) {
      camStream = await openCameraPreview(facingMode);
    }
    if (!camStream) return;

    const videoTracks = camStream.getVideoTracks();
    const audioSourceStream = processedStreamRef.current || streamRef.current;
    const audioTracks = audioSourceStream ? audioSourceStream.getAudioTracks() : [];

    // Combine camera video + active DSP audio track into ONE synced stream!
    const combinedTracks = [...videoTracks, ...audioTracks];
    const combinedStream = new MediaStream(combinedTracks);

    const preferredVideoTypes = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
      'video/mp4',
    ];
    const vMime = preferredVideoTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    let vRec: MediaRecorder;
    try {
      vRec = vMime
        ? new MediaRecorder(combinedStream, { mimeType: vMime, videoBitsPerSecond: 1400000 })
        : new MediaRecorder(combinedStream);
    } catch {
      vRec = new MediaRecorder(camStream);
    }

    videoChunksRef.current = [];
    videoMimeTypeRef.current = vRec.mimeType || vMime || 'video/webm';
    videoStartOffsetRef.current = durationRef.current;
    videoStartedAtRef.current = Date.now();
    setVideoDurationSec(0);
    setVideoBytes(0);

    vRec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        videoChunksRef.current.push(ev.data);
        setVideoBytes((prev) => prev + ev.data.size);
      }
    };

    vRec.onstop = () => {
      const assembled = new Blob(videoChunksRef.current, {
        type: videoMimeTypeRef.current || 'video/webm',
      });
      videoBlobRef.current = assembled;
      setHasRecordedVideo(assembled.size > 0);
      setVideoBytes(assembled.size);
      if (videoTimerRef.current) {
        window.clearInterval(videoTimerRef.current);
        videoTimerRef.current = null;
      }
      setIsVideoRecording(false);
    };

    vRec.start(3000);
    videoRecorderRef.current = vRec;
    setIsVideoRecording(true);
    videoTimerRef.current = window.setInterval(() => {
      setVideoDurationSec(Math.floor((Date.now() - videoStartedAtRef.current) / 1000));
    }, 500);
  }, [facingMode, openCameraPreview]);

  const stopVideoRecording = useCallback(() => {
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
      videoRecorderRef.current.stop();
    } else {
      setIsVideoRecording(false);
    }
  }, []);

  // Capture sharp frame directly from active video stream OR camera preview into Board Photos Gallery
  const captureBoardPhotoFromVideo = useCallback(async (caption?: string): Promise<LecturePhotoItem | null> => {
    let el = videoPreviewElRef.current;
    if (!el || !videoStreamRef.current) {
      const cam = await openCameraPreview('environment');
      if (!cam) return null;
      await new Promise((r) => setTimeout(r, 350));
      el = videoPreviewElRef.current;
    }
    if (!el || el.videoWidth === 0) {
      setError('Camera preview is warming up. Please wait 1 second and tap capture again.');
      return null;
    }
    const w = el.videoWidth || 1280;
    const h = el.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Apply digital zoom crop if user zoomed in for far board
    if (videoZoom > 1) {
      const cropW = w / videoZoom;
      const cropH = h / videoZoom;
      const sx = (w - cropW) / 2;
      const sy = (h - cropH) / 2;
      ctx.drawImage(el, sx, sy, cropW, cropH, 0, 0, w, h);
    } else {
      ctx.drawImage(el, 0, 0, w, h);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const photo: LecturePhotoItem = {
      id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dataUrl,
      ocrText: '',
      caption: caption || `Board Photo #${photosRef.current.length + 1}`,
      capturedAt: Date.now(),
      timestampSec: durationRef.current,
    };
    photosRef.current = [...photosRef.current, photo];
    setPhotos(photosRef.current);
    return photo;
  }, [openCameraPreview, videoZoom]);

  // FEATURE 3: Attach Long Imported Audio as Track 2 inside SAME lecture
  const attachImportedAudioFile = useCallback(async (file: File) => {
    setError(null);
    let measuredDur = 0;
    try {
      const url = URL.createObjectURL(file);
      measuredDur = await new Promise<number>((resolve) => {
        const audio = document.createElement('audio');
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          const d = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
          URL.revokeObjectURL(url);
          resolve(d);
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(0);
        };
        audio.src = url;
      });
    } catch {
      measuredDur = 0;
    }

    const meta: ImportedAudioMeta = {
      name: file.name,
      mimeType: file.type || 'audio/mp3',
      bytes: file.size,
      durationSec: measuredDur,
    };
    importedAudioFileRef.current = file;
    importedAudioMetaRef.current = meta;
    setImportedAudio(meta);
  }, []);

  const clearImportedAudio = useCallback(() => {
    importedAudioFileRef.current = null;
    importedAudioMetaRef.current = null;
    setImportedAudio(null);
  }, []);

  // FEATURE 4: Append timestamped pasted text (never replaces old text)
  const appendPastedText = useCallback((text: string, source = 'Notes') => {
    const clean = text.trim();
    if (!clean) return;
    const entry: PastedTextEntry = {
      id: `paste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestampSec: durationRef.current,
      source,
      text: clean,
      createdAt: Date.now(),
    };
    pastedEntriesRef.current = [...pastedEntriesRef.current, entry];
    setPastedEntries(pastedEntriesRef.current);
  }, []);

  const removePastedEntry = useCallback((id: string) => {
    pastedEntriesRef.current = pastedEntriesRef.current.filter((p) => p.id !== id);
    setPastedEntries(pastedEntriesRef.current);
  }, []);

  // FEATURE 5: Board photos CRUD
  const addPhotoFromFile = useCallback(async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const photo: LecturePhotoItem = {
      id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dataUrl,
      ocrText: '',
      caption: file.name.replace(/\.[^/.]+$/, '') || `Board Photo #${photosRef.current.length + 1}`,
      capturedAt: Date.now(),
      timestampSec: durationRef.current,
    };
    photosRef.current = [...photosRef.current, photo];
    setPhotos(photosRef.current);
    return photo;
  }, []);

  const updatePhotoItem = useCallback((updated: LecturePhotoItem) => {
    photosRef.current = photosRef.current.map((p) => (p.id === updated.id ? updated : p));
    setPhotos(photosRef.current);
  }, []);

  const removePhotoItem = useCallback((id: string) => {
    photosRef.current = photosRef.current.filter((p) => p.id !== id);
    setPhotos(photosRef.current);
  }, []);

  const addBookmark = (label: string) => {
    const bm: LectureBookmark = {
      id: `bm-${Date.now()}`,
      timestampSec: durationRef.current,
      label: label.trim() || 'Key Highlight',
    };
    bookmarksRef.current = [...bookmarksRef.current, bm];
    setBookmarks(bookmarksRef.current);
  };

  // Save a combined lecture from whichever sources were added even WITHOUT live audio recording
  const saveStandaloneMultiSourceLecture = useCallback(
    async (
      customTitle: string,
      languageMode: LanguageMode,
      subject: SubjectItem,
      customDateKey?: string
    ): Promise<LectureRecord | null> => {
      const hasAny =
        Boolean(videoBlobRef.current && videoBlobRef.current.size > 0) ||
        Boolean(importedAudioFileRef.current) ||
        pastedEntriesRef.current.length > 0 ||
        photosRef.current.length > 0;

      if (!hasAny) {
        setError('Add pasted text, a board photo, a video, or an imported audio first.');
        return null;
      }

      const lectureId = ensureSessionId();
      const now = createdAtRef.current || Date.now();
      const dateKey = customDateKey || getLocalDateKey(now);

      let hasVideoBlob = false;
      if (videoBlobRef.current && videoBlobRef.current.size > 0) {
        await saveMediaBlob(lectureId, 'video', videoBlobRef.current, videoMimeTypeRef.current);
        hasVideoBlob = true;
      }

      let hasImportedAudioBlob = false;
      if (importedAudioFileRef.current) {
        await saveMediaBlob(
          lectureId,
          'importedAudio',
          importedAudioFileRef.current,
          importedAudioFileRef.current.type || 'audio/mp3'
        );
        hasImportedAudioBlob = true;
      }

      const totalDur = Math.max(
        videoDurationSec,
        importedAudioMetaRef.current?.durationSec || 0,
        pastedEntriesRef.current.length * 60
      );

      const record: LectureRecord = {
        id: lectureId,
        title:
          customTitle.trim() ||
          `${subject.name} · ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        subject: subject.name,
        subjectId: subject.id,
        dateKey,
        createdAt: now,
        durationSec: totalDur,
        mimeType: 'text/plain',
        audioBytes: importedAudioMetaRef.current?.bytes || 0,
        hasAudioBlob: false,
        hasVideoBlob,
        videoMimeType: hasVideoBlob ? videoMimeTypeRef.current : undefined,
        videoBytes: videoBlobRef.current?.size || 0,
        videoStartOffsetSec: 0,
        hasImportedAudioBlob,
        importedAudioName: importedAudioMetaRef.current?.name,
        importedAudioDurationSec: importedAudioMetaRef.current?.durationSec,
        importedAudioMimeType: importedAudioMetaRef.current?.mimeType,
        importedAudioBytes: importedAudioMetaRef.current?.bytes,
        pastedEntries: pastedEntriesRef.current,
        photos: photosRef.current,
        status: 'pending_sync',
        languageMode,
        bookmarks: bookmarksRef.current,
      };
      await saveLecture(record);
      releaseResources();
      resetParallelDrafts();
      onLectureSaved(record);
      return record;
    },
    [ensureSessionId, onLectureSaved, releaseResources, resetParallelDrafts, videoDurationSec]
  );

  return {
    isRecording,
    isPaused,
    durationSec,
    recordedBytes,
    bookmarks,
    audioLevels,
    waveformSamples,
    activeSampleRate,
    liveTranscript,
    wakeLockActive,
    error,
    setError,
    // DSP & Permissions
    noiseCancelEnabled,
    setNoiseCancelEnabled,
    farVoiceBoostEnabled,
    setFarVoiceBoostEnabled,
    permissionsReady,
    requestAllPermissions,
    // Audio Controls
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    addBookmark,
    // Parallel Video Controls
    isVideoRecording,
    videoDurationSec,
    videoBytes,
    hasRecordedVideo,
    facingMode,
    videoZoom,
    videoStreamActive,
    attachVideoElement,
    openCameraPreview,
    closeCameraPreview,
    switchCamera,
    updateVideoZoom,
    startVideoRecording,
    stopVideoRecording,
    captureBoardPhotoFromVideo,
    // Parallel Imported Track 2
    importedAudio,
    attachImportedAudioFile,
    clearImportedAudio,
    // Parallel Pasted Entries
    pastedEntries,
    appendPastedText,
    removePastedEntry,
    // Parallel Board Photos
    photos,
    addPhotoFromFile,
    updatePhotoItem,
    removePhotoItem,
    // Standalone Save
    saveStandaloneMultiSourceLecture,
  };
}

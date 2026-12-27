import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, RotateCw, Sparkles, X } from 'lucide-react';
import { safeFetchJson } from '../lib/safeFetchJson';
import type { LanguageMode, LecturePhotoItem } from '../types';

interface BoardPhotoEditorModalProps {
  photo: LecturePhotoItem;
  languageMode: LanguageMode;
  authHeadersPromise: () => Promise<Record<string, string>>;
  onSave: (updated: LecturePhotoItem) => void;
  onClose: () => void;
}

export const BoardPhotoEditorModal: React.FC<BoardPhotoEditorModalProps> = ({
  photo,
  languageMode,
  authHeadersPromise,
  onSave,
  onClose,
}) => {
  const [rotation, setRotation] = useState<number>(0);
  const [enhanceBoard, setEnhanceBoard] = useState<boolean>(Boolean(photo.enhanced));
  const [cropMarginPct, setCropMarginPct] = useState<number>(0);
  const [caption, setCaption] = useState<string>(photo.caption || '');
  const [ocrText, setOcrText] = useState<string>(photo.ocrText || '');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string>(photo.dataUrl || photo.url || '');

  const sourceImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const src = photo.dataUrl || photo.url;
    if (!src) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      sourceImgRef.current = img;
      renderTransform(img, rotation, enhanceBoard, cropMarginPct);
    };
    img.src = src;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo.dataUrl, photo.url]);

  const renderTransform = (
    img: HTMLImageElement,
    rotDeg: number,
    enhance: boolean,
    cropPct: number
  ) => {
    const w = img.naturalWidth || 1280;
    const h = img.naturalHeight || 720;
    const padX = Math.floor((w * cropPct) / 100);
    const padY = Math.floor((h * cropPct) / 100);
    const cw = Math.max(120, w - padX * 2);
    const ch = Math.max(120, h - padY * 2);

    const quarterTurns = ((rotDeg % 360) + 360) % 360;
    const swapDims = quarterTurns === 90 || quarterTurns === 270;

    const canvas = document.createElement('canvas');
    // Cap max dimension at 1600px to keep OCR crisp and storage lightweight
    const maxDim = 1600;
    const rawOutW = swapDims ? ch : cw;
    const rawOutH = swapDims ? cw : ch;
    const scale = Math.min(1, maxDim / Math.max(rawOutW, rawOutH));
    canvas.width = Math.round(rawOutW * scale);
    canvas.height = Math.round(rawOutH * scale);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    if (enhance) {
      ctx.filter = 'contrast(1.38) brightness(1.14) saturate(1.08)';
    }
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((quarterTurns * Math.PI) / 180);
    const drawW = cw * scale;
    const drawH = ch * scale;
    ctx.drawImage(img, padX, padY, cw, ch, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    setPreviewDataUrl(canvas.toDataURL('image/jpeg', 0.9));
  };

  useEffect(() => {
    if (sourceImgRef.current) {
      renderTransform(sourceImgRef.current, rotation, enhanceBoard, cropMarginPct);
    }
  }, [rotation, enhanceBoard, cropMarginPct]);

  const handleRunOcr = async () => {
    if (!previewDataUrl.startsWith('data:')) {
      setOcrError('Please edit or enhance the photo locally before running OCR.');
      return;
    }
    setOcrLoading(true);
    setOcrError(null);
    try {
      const [meta, base64] = previewDataUrl.split(',');
      const mimeMatch = meta.match(/data:(.*?);base64/);
      const imageMimeType = mimeMatch?.[1] || 'image/jpeg';
      const headers = await authHeadersPromise();
      const res = await safeFetchJson<{ text?: string }>('/api/lectures/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          imageBase64: base64,
          imageMimeType,
          languageMode,
        }),
      });
      if (!res.ok) {
        throw new Error(res.data.error || 'Could not extract board text.');
      }
      setOcrText(res.data.text || '');
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'OCR failed.');
    } finally {
      setOcrLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-3xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Board Photo Editor &amp; Auto-OCR
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Crop edges, rotate, brighten board writing, and convert photo into editable text.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-3">
            <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-[4/3] flex items-center justify-center">
              {previewDataUrl ? (
                <img
                  src={previewDataUrl}
                  alt="Board photo preview"
                  className="max-h-full max-w-full object-contain"
                />
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Rotate -90°</span>
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Rotate +90°</span>
              </button>
              <button
                type="button"
                onClick={() => setEnhanceBoard((e) => !e)}
                className={`flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border text-xs font-semibold cursor-pointer ${
                  enhanceBoard
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{enhanceBoard ? 'Board Enhanced' : 'Enhance Writing'}</span>
              </button>
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                <span>Crop Margin Trim</span>
                <span className="font-mono-tabular">{cropMarginPct}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={30}
                step={2}
                value={cropMarginPct}
                onChange={(e) => setCropMarginPct(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          </div>

          <div className="space-y-3 flex flex-col">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Photo Label / Board Topic
              </label>
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="e.g., Whiteboard Derivation Step 2"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Extracted Board Text (Editable OCR)
              </span>
              <button
                type="button"
                disabled={ocrLoading}
                onClick={() => void handleRunOcr()}
                className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {ocrLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{ocrLoading ? 'Reading Board...' : 'Auto-OCR Photo'}</span>
              </button>
            </div>

            {ocrError && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {ocrError}
              </div>
            )}

            <textarea
              rows={8}
              value={ocrText}
              onChange={(e) => setOcrText(e.target.value)}
              placeholder="Click Auto-OCR Photo or type key formulas/points from this whiteboard picture..."
              className="flex-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onSave({
                    ...photo,
                    dataUrl: previewDataUrl,
                    caption: caption.trim(),
                    ocrText: ocrText.trim(),
                    enhanced: enhanceBoard,
                  });
                  onClose();
                }}
                className="flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Save Photo &amp; Text</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

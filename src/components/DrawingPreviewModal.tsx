import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileCode2,
  Image as ImageIcon,
  Printer,
  SlidersHorizontal,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  generateEnclosureDrawing,
  type DrawingSheetSize,
  type DrawingTitleBlockMeta,
} from '../cad/enclosureDrawing';
import { MATERIAL_FINISHES } from '../cad/presets';
import type {
  EnclosureComputedLayout,
  EnclosureParams,
  MaterialFinishId,
} from '../cad/types';
import type { Language, Translations } from '../i18n/translations';
import { useDownloadGuard } from '../hooks/useDownloadGuard';

interface DrawingPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  t: Translations;
  params: EnclosureParams;
  layout: EnclosureComputedLayout;
  materialId: MaterialFinishId;
  exportBaseName: string;
  meta: DrawingTitleBlockMeta;
  onMetaChange: (next: DrawingTitleBlockMeta) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilenamePart(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  return cleaned || fallback;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const DrawingPreviewModal: React.FC<DrawingPreviewModalProps> = ({
  isOpen,
  onClose,
  lang,
  t,
  params,
  layout,
  materialId,
  exportBaseName,
  meta,
  onMetaChange,
}) => {
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [zoomPct, setZoomPct] = useState<number | 'fit'>('fit');
  const [showMetaPanel, setShowMetaPanel] = useState(true);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [qtyDraft, setQtyDraft] = useState<string>(String(meta.quantity));
  const qtyFocusedRef = useRef(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const drawingDoc = useMemo(
    () => generateEnclosureDrawing(params, materialId, meta, layout),
    [params, materialId, meta, layout],
  );

  useEffect(() => {
    if (!qtyFocusedRef.current) {
      setQtyDraft(String(meta.quantity));
    }
  }, [meta.quantity]);

  useEffect(() => {
    if (activeSheetIdx >= drawingDoc.sheets.length) {
      setActiveSheetIdx(0);
    }
  }, [activeSheetIdx, drawingDoc.sheets.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const downloadGuard = useDownloadGuard(t);
  const { disarm: disarmDownload } = downloadGuard;

  const activeSheet = drawingDoc.sheets[activeSheetIdx] ?? drawingDoc.sheets[0];
  const drawingSignature = useMemo(
    () =>
      JSON.stringify({
        sheet: activeSheet?.sheetNumber ?? 1,
        svg: activeSheet?.svg ?? '',
      }),
    [activeSheet?.sheetNumber, activeSheet?.svg],
  );

  useEffect(() => {
    disarmDownload();
  }, [drawingSignature, isOpen, disarmDownload]);

  useEffect(() => {
    if (!exportStatus) return;
    const id = window.setTimeout(() => setExportStatus(null), 3500);
    return () => window.clearTimeout(id);
  }, [exportStatus]);

  if (!isOpen) return null;

  const materialShort = MATERIAL_FINISHES[materialId]?.shortLabel ?? materialId.toUpperCase();

  const updateField = <K extends keyof DrawingTitleBlockMeta>(
    key: K,
    value: DrawingTitleBlockMeta[K],
  ) => {
    onMetaChange({ ...meta, [key]: value });
  };

  const safeDrawingNo = sanitizeFilenamePart(meta.drawingNumber, 'Draw1');
  const sheetSuffix = drawingDoc.sheets.length > 1 ? `_S${activeSheet.sheetNumber}` : '';
  const svgFilename = `${exportBaseName}_${safeDrawingNo}${sheetSuffix}.svg`;
  const pngFilename = `${exportBaseName}_${safeDrawingNo}${sheetSuffix}.png`;

  const svgDownloadedCount = downloadGuard.getRecord('drawing-svg', drawingSignature)?.count ?? 0;
  const pngDownloadedCount = downloadGuard.getRecord('drawing-png', drawingSignature)?.count ?? 0;

  const handleDownloadSvg = () => {
    void downloadGuard.triggerGuardedDownload({
      buttonId: 'drawing-svg',
      format: 'drawing-svg',
      signature: drawingSignature,
      label: 'SVG',
      filename: svgFilename,
      onExecute: () => {
        const blob = new Blob([activeSheet.svg], { type: 'image/svg+xml;charset=utf-8' });
        downloadBlob(blob, svgFilename);
        return true;
      },
    });
  };

  const handleDownloadPng = () => {
    void downloadGuard.triggerGuardedDownload({
      buttonId: 'drawing-png',
      format: 'drawing-png',
      signature: drawingSignature,
      label: 'PNG',
      filename: pngFilename,
      onExecute: async () => {
        try {
          const svgBlob = new Blob([activeSheet.svg], { type: 'image/svg+xml;charset=utf-8' });
          const url = URL.createObjectURL(svgBlob);
          const img = new Image();
          img.decoding = 'async';
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Failed to rasterize SVG drawing'));
            img.src = url;
          });

          const scaleFactor = 3; // 3564 x 2520 (~305 DPI on A4)
          const canvas = document.createElement('canvas');
          canvas.width = 1188 * scaleFactor;
          canvas.height = 840 * scaleFactor;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            return false;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);

          const pngBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/png'),
          );
          if (!pngBlob) return false;
          downloadBlob(pngBlob, pngFilename);
          return true;
        } catch {
          setExportStatus(t.exportErrorPrefix);
          return false;
        }
      },
    });
  };

  const handlePrintPdf = () => {
    const win = window.open('', '_blank', 'width=1280,height=900');
    if (!win) {
      setExportStatus(
        lang === 'th'
          ? 'เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up แล้วลองใหม่'
          : 'Print popup blocked by browser. Please allow popups and retry.',
      );
      return;
    }
    const pageSize = meta.sheetSize === 'A3' ? 'A3 landscape' : 'A4 landscape';
    const pagesHtml = drawingDoc.sheets
      .map(
        (s) =>
          `<div class="drawing-page">${s.svg}</div>`,
      )
      .join('\n');

    const safeTitle = escapeHtml(`${meta.drawingNumber || 'Draw1'} — ${exportBaseName}`);

    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: ${pageSize}; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: #ffffff; width: 100%; height: 100%; }
    .drawing-page {
      width: 100vw;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      page-break-after: always;
      break-after: page;
    }
    .drawing-page:last-child { page-break-after: auto; break-after: auto; }
    .drawing-page svg { width: 100%; height: 100%; max-width: 100%; max-height: 100%; display: block; }
  </style>
</head>
<body>
  ${pagesHtml}
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.focus(); window.print(); }, 180);
    });
  </script>
</body>
</html>`);
    win.document.close();
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setExportStatus(
        lang === 'th'
          ? 'ไฟล์โลโก้ต้องมีขนาดไม่เกิน 1 MB'
          : 'Logo image must be 1 MB or smaller.',
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        updateField('customLogoDataUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.drawingModalTitle}
      data-testid="drawing-preview-modal"
      className="fixed inset-0 z-50 flex flex-col bg-black/60 backdrop-blur-sm p-2 sm:p-4"
    >
      <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden">
        {/* Top Modal Header & Export Actions */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-black/[0.07] dark:border-white/[0.08] bg-white dark:bg-[#11141B] shrink-0 overflow-x-auto">
          <div className="flex items-center gap-2 min-w-0 shrink">
            <h2 className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6] truncate">
              {t.drawingModalTitle}
            </h2>
            <span className="hidden xl:inline-flex items-center rounded-md bg-[#F4F5F7] dark:bg-[#191D26] px-2 py-0.5 text-[11px] font-mono-num text-[#555E6F] dark:text-[#9CA3B5] whitespace-nowrap shrink-0">
              {meta.sheetSize} · {activeSheet.scaleText} · {drawingDoc.holes.length} {t.drawingFeaturesUnit}
            </span>
          </div>

          {/* Sheet Tabs */}
          {drawingDoc.sheets.length > 1 && (
            <div
              className="flex items-center gap-0.5 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-0.5 shrink-0"
              role="tablist"
              aria-label="Drawing sheets"
            >
              {drawingDoc.sheets.map((s, idx) => {
                const active = idx === activeSheetIdx;
                return (
                  <button
                    key={s.sheetNumber}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`drawing-sheet-tab-${s.sheetNumber}`}
                    onClick={() => setActiveSheetIdx(idx)}
                    className={`px-2 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-xs'
                        : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-white'
                    }`}
                  >
                    {t.drawingSheetLabel(s.sheetNumber, s.totalSheets)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Zoom + Export Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden sm:flex items-center rounded-lg border border-black/[0.08] dark:border-white/[0.10] bg-[#F8F9FB] dark:bg-[#151922] p-0.5">
              <button
                type="button"
                onClick={() =>
                  setZoomPct((z) => (z === 'fit' ? 85 : Math.max(50, z - 15)))
                }
                aria-label="Zoom out"
                className="p-1 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-[#555E6F] dark:text-[#9CA3B5]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPct('fit')}
                className="px-2 py-0.5 text-[11.5px] font-mono-num text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] rounded"
              >
                {zoomPct === 'fit' ? 'Fit' : `${zoomPct}%`}
              </button>
              <button
                type="button"
                onClick={() =>
                  setZoomPct((z) => (z === 'fit' ? 115 : Math.min(200, z + 15)))
                }
                aria-label="Zoom in"
                className="p-1 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-[#555E6F] dark:text-[#9CA3B5]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowMetaPanel((v) => !v)}
              aria-pressed={showMetaPanel}
              title={t.drawingTitleBlockBtn}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                showMetaPanel
                  ? 'border-[#2563EB]/40 bg-[#2563EB]/10 text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'border-black/[0.10] dark:border-white/[0.12] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F4F5F7] dark:hover:bg-[#1A1F2B]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{t.drawingTitleBlockBtn}</span>
            </button>

            {(() => {
              const svgArmed = downloadGuard.armedButtonId === 'drawing-svg';
              const pngArmed = downloadGuard.armedButtonId === 'drawing-png';
              const btnTone = (armed: boolean, count: number) =>
                armed
                  ? count > 0
                    ? 'border-amber-600 bg-amber-600 hover:bg-amber-700 text-white'
                    : 'border-[#1D5CE5] bg-[#1D5CE5] hover:bg-[#174BC2] text-white'
                  : 'border-black/[0.10] dark:border-white/[0.12] bg-white dark:bg-[#161A23] hover:bg-[#F4F5F7] dark:hover:bg-[#1E2330] text-[#14171F] dark:text-[#ECEFF4]';
              return (
                <>
                  <button
                    type="button"
                    data-testid="drawing-export-svg-btn"
                    data-confirm-armed={svgArmed ? 'true' : 'false'}
                    data-downloaded-count={svgDownloadedCount}
                    onClick={handleDownloadSvg}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${btnTone(svgArmed, svgDownloadedCount)}`}
                  >
                    {svgDownloadedCount > 0 && !svgArmed ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {svgArmed
                        ? svgDownloadedCount > 0
                          ? t.alreadyDownloadedShort
                          : `${t.confirmDownloadPrefix} SVG`
                        : 'SVG'}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="drawing-export-png-btn"
                    data-confirm-armed={pngArmed ? 'true' : 'false'}
                    data-downloaded-count={pngDownloadedCount}
                    onClick={handleDownloadPng}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${btnTone(pngArmed, pngDownloadedCount)}`}
                  >
                    {pngDownloadedCount > 0 && !pngArmed ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {pngArmed
                        ? pngDownloadedCount > 0
                          ? t.alreadyDownloadedShort
                          : `${t.confirmDownloadPrefix} PNG`
                        : 'PNG'}
                    </span>
                  </button>
                </>
              );
            })()}

            <button
              type="button"
              data-testid="drawing-print-pdf-btn"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#14171F] hover:bg-[#262B38] dark:bg-[#F3F4F6] dark:hover:bg-white px-2.5 py-1.5 text-[12px] font-medium text-white dark:text-[#0B0D12] transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t.drawingPrintPdfBtn}</span>
            </button>

            <button
              type="button"
              data-testid="drawing-close-btn"
              onClick={onClose}
              aria-label={t.drawingCloseAria}
              className="p-1.5 rounded-lg text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#14171F] dark:hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: Live SVG Preview + Optional Title Block Editor Sidebar */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* Vector Drawing Canvas */}
          <div
            data-testid="drawing-canvas-viewport"
            className={`flex-1 min-h-0 bg-[#E5E7EB] dark:bg-[#090B10] p-3 sm:p-4 relative ${
              zoomPct === 'fit' ? 'overflow-hidden' : 'overflow-auto'
            }`}
          >
            {downloadGuard.toast && (
              <div
                role="status"
                data-testid="drawing-download-toast"
                data-tone={downloadGuard.toast.tone}
                className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] sm:max-w-lg inline-flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg backdrop-blur-md ${
                  downloadGuard.toast.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-950/92 text-amber-100'
                    : downloadGuard.toast.tone === 'success'
                      ? 'border-emerald-500/40 bg-emerald-950/92 text-emerald-100'
                      : 'border-white/15 bg-[#14171F]/95 text-white'
                }`}
              >
                {downloadGuard.toast.tone === 'warning' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : downloadGuard.toast.tone === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                )}
                <span>{downloadGuard.toast.message}</span>
                <button
                  type="button"
                  onClick={downloadGuard.dismissToast}
                  aria-label="Dismiss notification"
                  className="p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
            {exportStatus && !downloadGuard.toast && (
              <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 inline-flex items-center gap-1.5 rounded-lg bg-[#14171F] text-white px-3.5 py-2 text-xs font-medium shadow-lg">
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span>{exportStatus}</span>
              </div>
            )}
            {zoomPct === 'fit' ? (
              <div
                className="w-full h-full flex items-center justify-center"
                style={{ containerType: 'size' }}
              >
                <div
                  data-testid="drawing-svg-container"
                  className="bg-white shadow-[0_12px_36px_rgba(0,0,0,0.18)] border border-black/15"
                  style={{
                    width: 'min(100cqw, calc(100cqh * 1188 / 840))',
                    height: 'min(100cqh, calc(100cqw * 840 / 1188))',
                  }}
                  dangerouslySetInnerHTML={{
                    __html: activeSheet.svg.replace(
                      '<svg ',
                      '<svg style="width:100%;height:100%;display:block;" ',
                    ),
                  }}
                />
              </div>
            ) : (
              <div
                data-testid="drawing-svg-container"
                className="mx-auto bg-white shadow-[0_12px_36px_rgba(0,0,0,0.18)] border border-black/15"
                style={{
                  width: `${Math.round((1188 * zoomPct) / 100)}px`,
                  aspectRatio: '1188 / 840',
                }}
                dangerouslySetInnerHTML={{
                  __html: activeSheet.svg.replace(
                    '<svg ',
                    '<svg style="width:100%;height:100%;display:block;" ',
                  ),
                }}
              />
            )}
          </div>

          {/* Title Block Metadata Editor Sidebar */}
          {showMetaPanel && (
            <aside className="w-full lg:w-[300px] shrink-0 border-t lg:border-t-0 lg:border-l border-black/[0.07] dark:border-white/[0.08] bg-white dark:bg-[#11141B] overflow-y-auto cad-scroll p-4 space-y-3.5">
              <div className="space-y-0.5">
                <h3 className="text-[13px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                  {t.drawingTitleBlockHeading}
                </h3>
                <p className="text-[11.5px] text-[#6B7280] dark:text-[#8E96A8]">
                  {t.drawingTitleBlockDesc}
                </p>
              </div>

              {/* Auto-synced CAD facts */}
              <div className="rounded-lg bg-[#F8F9FB] dark:bg-[#151922] border border-black/[0.06] dark:border-white/[0.08] px-3 py-2 text-[11.5px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-[#6B7280] dark:text-[#8E96A8]">Material</span>
                  <span className="font-mono-num font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                    {materialShort}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6B7280] dark:text-[#8E96A8]">Approx Weight</span>
                  <span className="font-mono-num font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                    {drawingDoc.approxWeightGrams.toLocaleString('en-US')} g
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6B7280] dark:text-[#8E96A8]">Overall / Thk</span>
                  <span className="font-mono-num font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                    {params.width}×{params.height}×{params.depth} · t{params.wallThickness}
                  </span>
                </div>
              </div>

              {/* Editable Fields Matching Reference Title Block */}
              <div className="space-y-2.5 text-[12px]">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Drawing Number
                    </span>
                    <input
                      type="text"
                      value={meta.drawingNumber}
                      onChange={(e) => updateField('drawingNumber', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] font-mono-num text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Q&apos;ty (Pcs.)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Quantity (Pcs.)"
                      value={qtyDraft}
                      onFocus={() => {
                        qtyFocusedRef.current = true;
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (!/^\d*$/.test(raw)) return;
                        setQtyDraft(raw);
                        if (raw !== '') {
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed) && parsed >= 1) {
                            updateField('quantity', Math.min(9999, Math.round(parsed)));
                          }
                        }
                      }}
                      onBlur={() => {
                        qtyFocusedRef.current = false;
                        const parsed = Number(qtyDraft);
                        const clamped =
                          Number.isFinite(parsed) && parsed >= 1
                            ? Math.min(9999, Math.round(parsed))
                            : 1;
                        setQtyDraft(String(clamped));
                        if (clamped !== meta.quantity) {
                          updateField('quantity', clamped);
                        }
                      }}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] font-mono-num text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                    Sheet Size
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-0.5">
                    {(['A4', 'A3'] as DrawingSheetSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => updateField('sheetSize', sz)}
                        className={`py-1 rounded-md text-[12px] font-medium transition-colors ${
                          meta.sheetSize === sz
                            ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-xs'
                            : 'text-[#6B7280] dark:text-[#8E96A8]'
                        }`}
                      >
                        {sz} Landscape
                      </button>
                    ))}
                  </div>
                </div>

                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                    Machine name
                  </span>
                  <input
                    type="text"
                    value={meta.machineName}
                    onChange={(e) => updateField('machineName', e.target.value)}
                    className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                    Division
                  </span>
                  <input
                    type="text"
                    value={meta.division}
                    onChange={(e) => updateField('division', e.target.value)}
                    className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Finish
                    </span>
                    <input
                      type="text"
                      value={meta.finish}
                      onChange={(e) => updateField('finish', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Hardness
                    </span>
                    <input
                      type="text"
                      value={meta.hardness}
                      onChange={(e) => updateField('hardness', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Drawn by
                    </span>
                    <input
                      type="text"
                      value={meta.drawnBy}
                      onChange={(e) => updateField('drawnBy', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Date
                    </span>
                    <input
                      type="text"
                      value={meta.date}
                      onChange={(e) => updateField('date', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] font-mono-num text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Checked by
                    </span>
                    <input
                      type="text"
                      value={meta.checkedBy}
                      onChange={(e) => updateField('checkedBy', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                      Approved by
                    </span>
                    <input
                      type="text"
                      value={meta.approvedBy}
                      onChange={(e) => updateField('approvedBy', e.target.value)}
                      className="w-full rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent focus:border-[#2563EB] px-2.5 py-1.5 text-[12.5px] text-[#14171F] dark:text-[#F3F4F6] focus:outline-none"
                    />
                  </label>
                </div>

                <hr className="border-black/[0.06] dark:border-white/[0.08]" />

                <div className="flex items-center gap-1.5">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml,image/webp"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-black/[0.10] dark:border-white/[0.12] px-2.5 py-1.5 text-[11.5px] font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F4F5F7] dark:hover:bg-[#1A1F2B] transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t.drawingUploadLogoBtn}</span>
                  </button>
                  {meta.customLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => updateField('customLogoDataUrl', undefined)}
                      className="rounded-md border border-red-500/25 px-2.5 py-1.5 text-[11.5px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      {t.drawingResetLogoBtn}
                    </button>
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
};

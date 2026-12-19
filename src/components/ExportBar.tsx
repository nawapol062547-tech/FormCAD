import React, { useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronUp, Download, FileText } from 'lucide-react';
import { formatMass, formatThb } from '../cad/validation';
import type { CabinetCostEstimate, ExportReceipt } from '../cad/types';
import type { Language, Translations } from '../i18n/translations';

interface ExportBarProps {
  lang: Language;
  t: Translations;
  massKg: number;
  volumeCm3: number;
  surfaceAreaCm2: number;
  materialLabel: string;
  cabinetCostEstimate?: CabinetCostEstimate | null;
  hasErrors?: boolean;
  isExporting: boolean;
  exportError?: string | null;
  lastReceipt: ExportReceipt | null;
  showStlOption?: boolean;
  showDrawingOption?: boolean;
  onExportStep: () => void;
  onExportStl?: () => void;
  onOpenDrawing?: () => void;
  stepArmed?: boolean;
  stlArmed?: boolean;
  stepDownloadedCount?: number;
  stlDownloadedCount?: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportBar: React.FC<ExportBarProps> = ({
  lang,
  t,
  massKg,
  volumeCm3,
  surfaceAreaCm2,
  materialLabel,
  cabinetCostEstimate = null,
  hasErrors = false,
  isExporting,
  exportError = null,
  lastReceipt,
  showStlOption = false,
  showDrawingOption = false,
  onExportStep,
  onExportStl,
  onOpenDrawing,
  stepArmed = false,
  stlArmed = false,
  stepDownloadedCount = 0,
  stlDownloadedCount = 0,
}) => {
  const [showCostBreakdown, setShowCostBreakdown] = useState(false);

  const localizedReceiptNote = lastReceipt
    ? lastReceipt.format === 'step'
      ? t.receiptStepNote
      : lastReceipt.format === 'stl'
        ? t.receiptStlNote
        : lastReceipt.note
    : undefined;

  const localizedReceiptTime = lastReceipt
    ? typeof lastReceipt.exportedAtMs === 'number'
      ? new Date(lastReceipt.exportedAtMs).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-US')
      : lastReceipt.timestamp
    : '';

  return (
    <div
      data-testid="export-bar"
      className="border-t border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#11141B] px-4 py-2.5 space-y-2 shrink-0"
    >
      {/* Compact Engineering Mass & Material Summary */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] dark:text-[#8E96A8]">
        <span className="font-medium text-[#374151] dark:text-[#D1D5DB] truncate">
          {materialLabel}
        </span>
        <div className="flex items-center gap-1 font-mono-num text-[#14171F] dark:text-[#ECEFF4]">
          <span data-testid="mass-readout">{formatMass(massKg)}</span>
          <span aria-hidden="true" className="text-[#C0C6D1] dark:text-[#3B4252]">
            ·
          </span>
          <span className="text-[#6B7280] dark:text-[#8E96A8]">{volumeCm3.toFixed(0)} cm³</span>
          <span aria-hidden="true" className="text-[#C0C6D1] dark:text-[#3B4252]">
            ·
          </span>
          <span className="text-[#6B7280] dark:text-[#8E96A8]">{surfaceAreaCm2.toFixed(0)} cm²</span>
        </div>
      </div>

      {/* Compact Preliminary Fabrication Cost Estimate (Electrical Cabinet Only, Excl. Equipment) */}
      {cabinetCostEstimate && (
        <div
          data-testid="cabinet-cost-estimate"
          className="rounded-md border border-black/[0.07] dark:border-white/[0.09] bg-[#F8F9FB] dark:bg-[#151922] px-3 py-1.5 space-y-1"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[#374151] dark:text-[#D1D5DB] truncate">
              {t.costEstimateTitle}
            </span>
            <span
              data-testid="cabinet-cost-total"
              className="text-[13.5px] font-semibold font-mono-num tracking-[-0.01em] text-[#14171F] dark:text-[#F3F4F6] whitespace-nowrap"
            >
              ~{formatThb(cabinetCostEstimate.totalThb)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B7280] dark:text-[#8E96A8]">
            <div className="flex items-center gap-1.5 min-w-0 truncate">
              <span className="font-mono-num whitespace-nowrap">
                {formatThb(cabinetCostEstimate.minThb)}–{formatThb(cabinetCostEstimate.maxThb)}
              </span>
              <span aria-hidden="true" className="text-[#C0C6D1] dark:text-[#3B4252]">
                ·
              </span>
              <span className="truncate text-[#7B8392] dark:text-[#8E96A8]">
                {t.costEstimateExclShort}
              </span>
            </div>
            <button
              type="button"
              data-testid="toggle-cost-breakdown-btn"
              onClick={() => setShowCostBreakdown((v) => !v)}
              aria-expanded={showCostBreakdown}
              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#4B5563] dark:text-[#9CA3B5] hover:text-[#14171F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span>{showCostBreakdown ? t.costDetailHide : t.costDetailShow}</span>
              {showCostBreakdown ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          </div>

          {showCostBreakdown && (
            <div
              data-testid="cabinet-cost-breakdown"
              className="pt-1.5 mt-1 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1 text-[11px] text-[#555E6F] dark:text-[#9CA3B5]"
            >
              <div className="flex items-center justify-between gap-2">
                <span>{t.costMaterialLabel}</span>
                <span className="font-mono-num text-[#14171F] dark:text-[#E5E7EB] whitespace-nowrap">
                  {formatThb(cabinetCostEstimate.materialCostThb)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{t.costLaserLabel(cabinetCostEstimate.totalCutoutFeatures)}</span>
                <span className="font-mono-num text-[#14171F] dark:text-[#E5E7EB] whitespace-nowrap">
                  {formatThb(cabinetCostEstimate.laserCostThb)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>
                  {t.costFabLabel(
                    cabinetCostEstimate.includesDoor,
                    cabinetCostEstimate.isDoubleDoor,
                  )}
                </span>
                <span className="font-mono-num text-[#14171F] dark:text-[#E5E7EB] whitespace-nowrap">
                  {formatThb(cabinetCostEstimate.fabricationCostThb)}
                </span>
              </div>
              <p className="pt-1 text-[10.5px] leading-snug text-[#7B8392] dark:text-[#8E96A8]">
                {t.costEstimateExclNote}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Subtle DFM Export Warning when geometric errors exist */}
      {hasErrors && (
        <div
          role="note"
          data-testid="export-dfm-warning"
          className="flex items-start gap-1.5 rounded-md border border-red-500/20 bg-red-500/[0.05] px-2.5 py-1.5 text-[11px] leading-snug text-red-700 dark:text-red-300"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
          <span>{t.exportWarningHasErrors}</span>
        </div>
      )}

      {/* Compact Minimalist Primary Export Actions (2-Step Confirm on Same Button) */}
      {(() => {
        const stepLabel = stepArmed
          ? stepDownloadedCount > 0
            ? t.alreadyDownloadedShort
            : `${t.confirmDownloadPrefix} .STEP`
          : showStlOption || showDrawingOption
            ? t.downloadStepShort
            : t.downloadStepPrimary;
        const stepBtnClass = stepArmed
          ? stepDownloadedCount > 0
            ? 'bg-amber-600 hover:bg-amber-700 text-white'
            : 'bg-[#1D5CE5] hover:bg-[#174BC2] text-white'
          : 'bg-[#14171F] hover:bg-[#262B38] dark:bg-[#F3F4F6] dark:hover:bg-white text-white dark:text-[#0B0D12]';

        const stlLabel = stlArmed
          ? stlDownloadedCount > 0
            ? t.alreadyDownloadedShort
            : `${t.confirmDownloadPrefix} .STL`
          : t.downloadStlPrimary;
        const stlBtnClass = stlArmed
          ? stlDownloadedCount > 0
            ? 'border-amber-600 bg-amber-600 hover:bg-amber-700 text-white'
            : 'border-[#1D5CE5] bg-[#1D5CE5] hover:bg-[#174BC2] text-white'
          : 'border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#161A23] hover:bg-[#F4F5F7] dark:hover:bg-[#1E2330] text-[#14171F] dark:text-[#ECEFF4]';

        if (showStlOption && onExportStl) {
          return (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="export-step-btn"
                data-confirm-armed={stepArmed ? 'true' : 'false'}
                data-downloaded-count={stepDownloadedCount}
                disabled={isExporting}
                onClick={onExportStep}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium disabled:opacity-50 transition-colors whitespace-nowrap ${stepBtnClass}`}
              >
                {stepDownloadedCount > 0 && !stepArmed ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600 shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{stepLabel}</span>
              </button>
              <button
                type="button"
                data-testid="export-stl-btn"
                data-confirm-armed={stlArmed ? 'true' : 'false'}
                data-downloaded-count={stlDownloadedCount}
                disabled={isExporting}
                onClick={onExportStl}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium disabled:opacity-50 transition-colors whitespace-nowrap ${stlBtnClass}`}
              >
                {stlDownloadedCount > 0 && !stlArmed ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{stlLabel}</span>
              </button>
            </div>
          );
        }

        if (showDrawingOption && onOpenDrawing) {
          return (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="export-step-btn"
                data-confirm-armed={stepArmed ? 'true' : 'false'}
                data-downloaded-count={stepDownloadedCount}
                disabled={isExporting}
                onClick={onExportStep}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium disabled:opacity-50 transition-colors whitespace-nowrap ${stepBtnClass}`}
              >
                {stepDownloadedCount > 0 && !stepArmed ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600 shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{stepLabel}</span>
              </button>
              <button
                type="button"
                data-testid="open-drawing-btn"
                disabled={isExporting}
                onClick={onOpenDrawing}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#161A23] hover:bg-[#F4F5F7] dark:hover:bg-[#1E2330] px-2.5 py-1.5 text-[12px] font-medium text-[#14171F] dark:text-[#ECEFF4] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t.openDrawingPrimary}</span>
              </button>
            </div>
          );
        }

        return (
          <button
            type="button"
            data-testid="export-step-btn"
            data-confirm-armed={stepArmed ? 'true' : 'false'}
            data-downloaded-count={stepDownloadedCount}
            disabled={isExporting}
            onClick={onExportStep}
            className={`w-full inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium disabled:opacity-50 transition-colors ${stepBtnClass}`}
          >
            {stepDownloadedCount > 0 && !stepArmed ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600 shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{stepLabel}</span>
          </button>
        );
      })()}

      {/* Export Error Banner */}
      {exportError && (
        <div
          role="alert"
          data-testid="export-error"
          className="flex items-start gap-1.5 rounded-md border border-red-500/25 bg-red-500/[0.08] px-2.5 py-1.5 text-[11.5px] leading-snug text-red-700 dark:text-red-300"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
          <span className="min-w-0 break-words">
            <strong className="font-medium">{t.exportErrorPrefix}</strong> {exportError}
          </span>
        </div>
      )}

      {/* Compact Export Confirmation Receipt */}
      {lastReceipt && (
        <div
          role="status"
          data-testid="export-receipt"
          className="rounded-md border border-emerald-500/20 bg-emerald-500/[0.06] px-2.5 py-1.5 text-[11.5px] text-emerald-800 dark:text-emerald-300"
        >
          <div className="flex items-start gap-1.5">
            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium truncate">
                {t.exportSuccessPrefix}{' '}
                <span className="font-mono-num">{lastReceipt.filename}</span>
              </p>
              <p className="text-[10.5px] opacity-80 font-mono-num">
                {formatBytes(lastReceipt.byteLength)} · {lastReceipt.triangleCount.toLocaleString()} triangles · {localizedReceiptTime}
              </p>
              {localizedReceiptNote && (
                <p className="text-[10.5px] leading-snug opacity-80">
                  {localizedReceiptNote}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

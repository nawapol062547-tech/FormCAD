import React, { useRef, useState } from 'react';
import { Copy, Eye, Plus, Trash2 } from 'lucide-react';
import {
  BOX_DECORATION_MOTIFS,
  BOX_MAX_DIM_MM,
  BOX_QUICK_PRESETS,
  BOX_WALL_FACE_ORDER,
  createDefaultBoxDecoration,
} from '../cad/presets';
import { rescaleBoxDecorations } from '../cad/validation';
import { DimensionInput } from './DimensionInput';
import type {
  BoxComputedLayout,
  BoxDecorationMotif,
  BoxWallDecoration,
  BoxWallFaceId,
  CameraPreset,
  OrganizerBoxParams,
} from '../cad/types';
import type { Language, Translations } from '../i18n/translations';

interface BoxInspectorProps {
  lang: Language;
  t: Translations;
  params: OrganizerBoxParams;
  layout: BoxComputedLayout;
  onFocusFaceCamera?: (preset: CameraPreset) => void;
  onChange: (next: OrganizerBoxParams) => void;
}

type BoxTabId = 'structure' | 'decor';

/**
 * Temporarily hidden from the active UI per user request; keep all decoration
 * data, motifs, 3D builders, and controls intact so it can be re-enabled later.
 */
export const ENABLE_BOX_DECORATIONS_UI: boolean = false;

const BOX_WALL_TO_CAMERA: Record<BoxWallFaceId, CameraPreset> = {
  front: 'front',
  back: 'rear',
  right: 'side',
  left: 'left',
};

const OPPOSITE_WALL: Record<BoxWallFaceId, BoxWallFaceId> = {
  front: 'back',
  back: 'front',
  left: 'right',
  right: 'left',
};

export const BoxInspector: React.FC<BoxInspectorProps> = ({
  lang,
  t,
  params,
  layout,
  onFocusFaceCamera,
  onChange,
}) => {
  const [activeTab, setActiveTab] = useState<BoxTabId>('structure');
  const [selectedWall, setSelectedWall] = useState<BoxWallFaceId>('front');
  const resizeAnchorRef = useRef<OrganizerBoxParams | null>(null);
  const lastResizeOutputRef = useRef<OrganizerBoxParams | null>(null);

  const patch = (partial: Partial<OrganizerBoxParams>) => {
    resizeAnchorRef.current = null;
    lastResizeOutputRef.current = null;
    onChange({ ...params, ...partial });
  };

  const resizeBox = (partial: Partial<OrganizerBoxParams>) => {
    if (!resizeAnchorRef.current || lastResizeOutputRef.current !== params) {
      resizeAnchorRef.current = params;
    }
    const nextRaw: OrganizerBoxParams = { ...params, ...partial };
    const rescaled = rescaleBoxDecorations(resizeAnchorRef.current, nextRaw);
    lastResizeOutputRef.current = rescaled;
    onChange(rescaled);
  };

  const decorations = params.decorations ?? [];
  const wallDecorations = decorations.filter((d) => d.face === selectedWall);

  const wallWidthMm =
    selectedWall === 'front' || selectedWall === 'back' ? params.width : params.depth;
  const wallHeightMm = params.height;

  const handleAddDecoration = (motif: BoxDecorationMotif) => {
    const base = createDefaultBoxDecoration(motif, selectedWall);
    const maxRecommended = Math.max(
      20,
      Math.floor(
        (wallHeightMm - params.baseChamfer - 10) / (motif === 'cloud' ? 0.68 : 1),
      ),
    );
    const safeSize = Math.max(
      18,
      Math.min(base.size, maxRecommended, Math.floor(wallWidthMm * 0.65)),
    );

    // Avoid overlapping existing enabled decorations on the same wall by staggering offsetX
    const existingOnWall = decorations.filter((d) => d.face === selectedWall && d.enabled);
    const maxOffX = Math.max(0, Math.floor(wallWidthMm / 2 - safeSize / 2 - 8));
    let nextOffsetX = 0;
    if (existingOnWall.length > 0 && maxOffX >= 10) {
      const candidates = [
        0,
        Math.round(-maxOffX * 0.65),
        Math.round(maxOffX * 0.65),
        -maxOffX,
        maxOffX,
        Math.round(-maxOffX * 0.35),
        Math.round(maxOffX * 0.35),
      ];
      const freeX = candidates.find((cx) =>
        existingOnWall.every(
          (other) => Math.abs(cx - other.offsetX) >= (safeSize + other.size) * 0.52,
        ),
      );
      if (freeX !== undefined) {
        nextOffsetX = freeX;
      } else {
        const sign = existingOnWall.length % 2 === 1 ? 1 : -1;
        nextOffsetX = Math.max(-maxOffX, Math.min(maxOffX, sign * Math.round(maxOffX * 0.65)));
      }
    }

    const nextItem: BoxWallDecoration = {
      ...base,
      size: safeSize,
      offsetX: nextOffsetX,
    };
    patch({ decorations: [...decorations, nextItem] });
  };

  const handleUpdateDecoration = (id: string, updates: Partial<BoxWallDecoration>) => {
    patch({
      decorations: decorations.map((item) =>
        item.id === id ? { ...item, ...updates } : item,
      ),
    });
  };

  const handleDeleteDecoration = (id: string) => {
    patch({
      decorations: decorations.filter((item) => item.id !== id),
    });
  };

  const handleMirrorToOpposite = (source: BoxWallDecoration) => {
    const targetWall = OPPOSITE_WALL[source.face];
    const clone: BoxWallDecoration = {
      ...source,
      id: `decor_${source.motif}_${targetWall}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      face: targetWall,
    };
    patch({ decorations: [...decorations, clone] });
  };

  const getWallActiveCount = (face: BoxWallFaceId) =>
    decorations.filter((d) => d.face === face && d.enabled).length;

  return (
    <div className="space-y-5">
      {/* Minimalist 2-Tab Segmented Switcher (shown only when wall decorations UI is enabled) */}
      {ENABLE_BOX_DECORATIONS_UI && (
        <div
          role="tablist"
          aria-label="Organizer box inspector sections"
          className="grid grid-cols-2 gap-1 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'structure'}
            data-testid="box-tab-structure"
            onClick={() => setActiveTab('structure')}
            className={`rounded-md py-2 px-2 text-[13.5px] font-medium transition-all whitespace-nowrap ${
              activeTab === 'structure'
                ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
            }`}
          >
            {t.boxTabStructure}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'decor'}
            data-testid="box-tab-decor"
            onClick={() => setActiveTab('decor')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 px-2 text-[13.5px] font-medium transition-all whitespace-nowrap ${
              activeTab === 'decor'
                ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
            }`}
          >
            <span>{t.boxTabDecor}</span>
            {layout.totalDecorations > 0 && (
              <span className="font-mono-num text-xs text-[#6B7280] dark:text-[#9CA3B5]">
                · {layout.totalDecorations}
              </span>
            )}
          </button>
        </div>
      )}

      {(!ENABLE_BOX_DECORATIONS_UI || activeTab === 'structure') && (
        <div className="space-y-6">
          {/* Quick Minimalist Presets */}
          <div className="space-y-2">
            <h3 className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A8]">
              {t.boxPresetsTitle}
            </h3>
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] rounded-lg border border-black/[0.07] dark:border-white/[0.08] overflow-hidden">
              {BOX_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    resizeAnchorRef.current = null;
                    lastResizeOutputRef.current = null;
                    const nextWithDecor = rescaleBoxDecorations(params, {
                      ...preset.params,
                      decorations: decorations.map((d) => ({ ...d })),
                    });
                    onChange(nextWithDecor);
                  }}
                  className="w-full flex items-center justify-between gap-2 bg-white dark:bg-[#141821] px-3 py-2.5 text-left hover:bg-[#F7F8FA] dark:hover:bg-[#1B202C] transition-colors"
                >
                  <span className="text-[13.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] truncate">
                    {lang === 'th' ? preset.labelTh : preset.labelEn}
                  </span>
                  <span className="text-xs font-mono-num text-[#8A92A3] dark:text-[#6E7789] whitespace-nowrap shrink-0">
                    {preset.subtitle}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          {/* Compartment Grid Configuration */}
          <div className="space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                {t.boxCompartmentTitle}
              </h3>
              <span
                className="text-[13px] font-mono-num text-[#6B7280] dark:text-[#9CA3B5]"
                data-testid="box-compartment-total"
              >
                {t.boxTotalCompartments(layout.totalCompartments)}
              </span>
            </div>

            <DimensionInput
              id="box-columns"
              label={t.boxColumns}
              value={params.columns}
              min={1}
              max={8}
              step={1}
              unit={t.unitSlot}
              onChange={(columns) => patch({ columns: Math.max(1, Math.round(columns)) })}
            />

            <DimensionInput
              id="box-rows"
              label={t.boxRows}
              value={params.rows}
              min={1}
              max={6}
              step={1}
              unit={t.unitSlot}
              onChange={(rows) => patch({ rows: Math.max(1, Math.round(rows)) })}
            />

            <div className="text-[12.5px] text-[#6B7280] dark:text-[#8E96A8] flex items-center justify-between pt-1">
              <span>{t.boxPocketSize}</span>
              <span className="font-mono-num font-medium text-[#14171F] dark:text-[#ECEFF4]">
                {layout.pocketWidth.toFixed(1)} × {layout.pocketDepth.toFixed(1)} ×{' '}
                {layout.innerHeight.toFixed(1)} mm
              </span>
            </div>
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          {/* Outer Dimensions (Strictly capped at 340 x 340 x 340 mm) */}
          <div className="space-y-4">
            <h3 className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
              {t.boxOuterDimsTitle}
            </h3>

            <DimensionInput
              id="box-width"
              label={t.boxWidth}
              value={params.width}
              min={60}
              max={BOX_MAX_DIM_MM}
              step={1}
              onChange={(width) => resizeBox({ width: Math.min(BOX_MAX_DIM_MM, width) })}
            />
            <DimensionInput
              id="box-depth"
              label={t.boxDepth}
              value={params.depth}
              min={60}
              max={BOX_MAX_DIM_MM}
              step={1}
              onChange={(depth) => resizeBox({ depth: Math.min(BOX_MAX_DIM_MM, depth) })}
            />
            <DimensionInput
              id="box-height"
              label={t.boxHeight}
              value={params.height}
              min={25}
              max={BOX_MAX_DIM_MM}
              step={1}
              onChange={(rawHeight) => {
                const height = Math.min(BOX_MAX_DIM_MM, rawHeight);
                const maxOffset = Math.max(0, Math.floor(height - params.bottomThickness - 10));
                resizeBox({
                  height,
                  dividerHeightOffset: Math.min(params.dividerHeightOffset, maxOffset),
                });
              }}
            />
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          {/* Wall Thickness, Vertical Fillet & 45° Base Chamfer */}
          <div className="space-y-4">
            <h3 className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
              {t.boxStructureTitle}
            </h3>

            <DimensionInput
              id="box-base-chamfer"
              label={t.boxBaseChamfer}
              value={params.baseChamfer}
              min={0}
              max={12}
              step={0.5}
              onChange={(baseChamfer) => resizeBox({ baseChamfer })}
            />
            <DimensionInput
              id="box-corner-fillet"
              label={t.boxCornerFillet}
              value={params.cornerFillet}
              min={0}
              max={25}
              step={1}
              onChange={(cornerFillet) => resizeBox({ cornerFillet })}
            />
            <DimensionInput
              id="box-wall-thickness"
              label={t.boxWallThickness}
              value={params.wallThickness}
              min={0.8}
              max={12}
              step={0.2}
              onChange={(wallThickness) => patch({ wallThickness })}
            />
            <DimensionInput
              id="box-bottom-thickness"
              label={t.boxBottomThickness}
              value={params.bottomThickness}
              min={0.8}
              max={15}
              step={0.2}
              onChange={(bottomThickness) => {
                const maxOffset = Math.max(0, Math.floor(params.height - bottomThickness - 10));
                patch({
                  bottomThickness,
                  dividerHeightOffset: Math.min(params.dividerHeightOffset, maxOffset),
                });
              }}
            />
            <DimensionInput
              id="box-divider-thickness"
              label={t.boxDividerThickness}
              value={params.dividerThickness}
              min={1.0}
              max={8}
              step={0.2}
              onChange={(dividerThickness) => patch({ dividerThickness })}
            />
            <DimensionInput
              id="box-divider-offset"
              label={t.boxDividerOffset}
              value={params.dividerHeightOffset}
              min={0}
              max={Math.max(0, Math.floor(params.height - params.bottomThickness - 10))}
              step={1}
              onChange={(dividerHeightOffset) => patch({ dividerHeightOffset })}
            />
          </div>
        </div>
      )}

      {ENABLE_BOX_DECORATIONS_UI && activeTab === 'decor' && (
        <div className="space-y-5">
          {/* Minimalist 4-Wall Segmented Strip */}
          <div
            role="group"
            aria-label="Select box wall"
            className="grid grid-cols-4 gap-1 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-1"
          >
            {BOX_WALL_FACE_ORDER.map((face) => {
              const active = selectedWall === face;
              const count = getWallActiveCount(face);
              return (
                <button
                  key={face}
                  type="button"
                  data-testid={`box-wall-btn-${face}`}
                  aria-pressed={active}
                  onClick={() => setSelectedWall(face)}
                  className={`rounded-md py-1.5 px-1 text-[13px] font-medium transition-all whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  <span>{t.boxWallShort[face]}</span>
                  {count > 0 && (
                    <span className="ml-1 font-mono-num text-[11px] opacity-65">
                      ({count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Unboxed Wall Header + Quiet Focus Camera Action */}
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                {t.boxWallFullName[selectedWall]}
              </div>
              <div className="text-xs font-mono-num text-[#8A92A3] dark:text-[#6E7789] mt-0.5">
                {t.faceUsableArea(wallWidthMm, wallHeightMm)}
              </div>
            </div>
            {onFocusFaceCamera && (
              <button
                type="button"
                onClick={() => onFocusFaceCamera(BOX_WALL_TO_CAMERA[selectedWall])}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#555E6F] dark:text-[#9CA3B5] hover:bg-[#F4F5F7] dark:hover:bg-[#1B202C] hover:text-[#14171F] dark:hover:text-[#F3F4F6] transition-colors shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                {t.faceFocusCamera}
              </button>
            )}
          </div>

          {/* Gallery-Style Minimalist 3D Motif Picker */}
          <div className="space-y-2.5">
            <div className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A8]">
              {t.boxDecorAddTitle}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {BOX_DECORATION_MOTIFS.map((meta) => (
                <button
                  key={meta.id}
                  type="button"
                  data-testid={`add-box-decor-${meta.id}`}
                  onClick={() => handleAddDecoration(meta.id)}
                  className="group flex flex-col items-start gap-2 rounded-xl border border-black/[0.07] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#151922] p-2.5 text-left hover:border-black/20 dark:hover:border-white/25 hover:bg-white dark:hover:bg-[#1B202C] transition-all"
                >
                  <div
                    className={`w-full h-16 rounded-lg overflow-hidden flex items-center justify-center ${
                      meta.id === 'cloud'
                        ? 'bg-[#2C4B5A]'
                        : 'bg-[#F5F5F7] dark:bg-[#ECEEF2]'
                    }`}
                  >
                    <img
                      src={meta.thumbnailUrl}
                      alt={lang === 'th' ? meta.labelTh : meta.labelEn}
                      className="h-13 w-auto object-contain transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div className="w-full space-y-0.5 px-0.5">
                    <div className="flex items-center justify-between gap-1 text-[13px] font-medium text-[#14171F] dark:text-[#F3F4F6]">
                      <span className="truncate">
                        {lang === 'th' ? meta.labelTh : meta.labelEn}
                      </span>
                      <Plus className="w-4 h-4 text-[#6B7280] group-hover:text-[#14171F] dark:group-hover:text-white shrink-0 transition-colors" />
                    </div>
                    <p className="text-[11.5px] leading-snug text-[#8A92A3] dark:text-[#6E7789]">
                      {lang === 'th' ? meta.subtitleTh : meta.subtitleEn}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          {/* Attached Decorations on Selected Wall */}
          {wallDecorations.length === 0 ? (
            <div className="py-5 text-center text-[13px] text-[#8A92A3] dark:text-[#6E7789] leading-relaxed">
              {t.boxDecorEmptyHint}
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] space-y-5">
              {wallDecorations.map((item, idx) => {
                const motifMeta =
                  BOX_DECORATION_MOTIFS.find((m) => m.id === item.motif) ??
                  BOX_DECORATION_MOTIFS[0];
                const isHandle = item.standoffDepth >= 0.5;
                const maxOffsetX = Math.max(20, Math.round(wallWidthMm / 2 - 10));
                const maxOffsetY = Math.max(10, Math.round(wallHeightMm / 2 - 8));

                return (
                  <div
                    key={item.id}
                    data-testid={`box-decor-card-${item.motif}`}
                    className={idx > 0 ? 'pt-5 space-y-4' : 'space-y-4'}
                  >
                    {/* Minimalist Item Header Row */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            handleUpdateDecoration(item.id, { enabled: e.target.checked })
                          }
                          aria-label={t.enableItemLabel}
                          className="w-3.5 h-3.5 rounded accent-[#14171F] dark:accent-[#F3F4F6] shrink-0"
                        />
                        <img
                          src={motifMeta.thumbnailUrl}
                          alt=""
                          className={`w-5 h-5 rounded object-contain shrink-0 ${
                            item.motif === 'cloud' ? 'bg-[#2C4B5A] p-0.5' : 'bg-[#F0F1F4]'
                          }`}
                        />
                        <span className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6] truncate">
                          {lang === 'th' ? motifMeta.labelTh : motifMeta.labelEn} #{idx + 1}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <select
                          value={item.face}
                          aria-label={t.moveToFaceLabel}
                          onChange={(e) => {
                            const nextWall = e.target.value as BoxWallFaceId;
                            if (nextWall === item.face) return;
                            const movedParams = rescaleBoxDecorations(
                              {
                                ...params,
                                decorations: [{ ...item, face: nextWall }],
                              },
                              {
                                ...params,
                                decorations: [{ ...item, face: nextWall }],
                              },
                            );
                            const clampedItem = movedParams.decorations[0] ?? {
                              ...item,
                              face: nextWall,
                            };
                            handleUpdateDecoration(item.id, {
                              face: nextWall,
                              size: clampedItem.size,
                              offsetX: clampedItem.offsetX,
                              offsetY: clampedItem.offsetY,
                            });
                            setSelectedWall(nextWall);
                          }}
                          className="rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent hover:border-black/10 dark:hover:border-white/15 px-1.5 py-0.5 text-xs text-[#374151] dark:text-[#CBD5E1] focus:outline-none"
                        >
                          {BOX_WALL_FACE_ORDER.map((f) => (
                            <option key={f} value={f}>
                              {t.boxWallShort[f]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleMirrorToOpposite(item)}
                          title={t.boxDecorApplyOpposite}
                          aria-label={t.boxDecorApplyOpposite}
                          className="p-1.5 rounded-md text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#1E2330] transition-colors"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDecoration(item.id)}
                          aria-label={`${t.deleteItemAria} ${motifMeta.labelEn} ${idx + 1}`}
                          className="p-1.5 rounded-md text-[#8A92A3] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/[0.08] transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Monochrome Segmented Style Toggle: Drawer Pull vs Wall Relief */}
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateDecoration(item.id, {
                            standoffDepth: item.standoffDepth < 4 ? 8 : item.standoffDepth,
                          })
                        }
                        className={`rounded-md py-1.5 text-xs font-medium transition-all ${
                          isHandle
                            ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                            : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                        }`}
                      >
                        {t.boxDecorModeHandle}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateDecoration(item.id, { standoffDepth: 0 })}
                        className={`rounded-md py-1.5 text-xs font-medium transition-all ${
                          !isHandle
                            ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                            : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                        }`}
                      >
                        {t.boxDecorModeRelief}
                      </button>
                    </div>

                    {/* Parametric Sliders */}
                    <div className="space-y-3.5">
                      <DimensionInput
                        id={`${item.id}-size`}
                        label={t.boxDecorSize}
                        value={item.size}
                        min={16}
                        max={160}
                        step={1}
                        onChange={(size) => handleUpdateDecoration(item.id, { size })}
                      />
                      <DimensionInput
                        id={`${item.id}-relief`}
                        label={t.boxDecorReliefDepth}
                        value={item.extrusionDepth}
                        min={3}
                        max={24}
                        step={0.5}
                        onChange={(extrusionDepth) =>
                          handleUpdateDecoration(item.id, { extrusionDepth })
                        }
                      />
                      <DimensionInput
                        id={`${item.id}-standoff`}
                        label={t.boxDecorStandoffDepth}
                        value={item.standoffDepth}
                        min={0}
                        max={22}
                        step={0.5}
                        onChange={(standoffDepth) =>
                          handleUpdateDecoration(item.id, { standoffDepth })
                        }
                      />
                      <DimensionInput
                        id={`${item.id}-offset-x`}
                        label={t.posOffsetX}
                        value={item.offsetX}
                        min={-maxOffsetX}
                        max={maxOffsetX}
                        step={1}
                        onChange={(offsetX) => handleUpdateDecoration(item.id, { offsetX })}
                      />
                      <DimensionInput
                        id={`${item.id}-offset-y`}
                        label={t.posOffsetY}
                        value={item.offsetY}
                        min={-maxOffsetY}
                        max={maxOffsetY}
                        step={1}
                        onChange={(offsetY) => handleUpdateDecoration(item.id, { offsetY })}
                      />
                      <DimensionInput
                        id={`${item.id}-rot`}
                        label={t.boxDecorRotation}
                        value={item.rotationDeg}
                        min={-180}
                        max={180}
                        step={5}
                        unit={t.unitDeg}
                        onChange={(rotationDeg) =>
                          handleUpdateDecoration(item.id, { rotationDeg })
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

import React, { useRef, useState } from 'react';
import {
  Cable,
  ChevronDown,
  ChevronUp,
  CircleDot,
  DoorClosed,
  DoorOpen,
  Eye,
  Fan,
  Monitor,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import {
  CABINET_FACE_ORDER,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  ENCLOSURE_QUICK_PRESETS,
  PLC_CUTOUT_CLEARANCE_MM,
  createDefaultEquipmentItem,
} from '../cad/presets';
import {
  fitAndPlaceEquipmentOnFace,
  rescaleEnclosureEquipment,
  resolveRearDoorConfig,
} from '../cad/validation';
import { DimensionInput } from './DimensionInput';
import {
  CableEquipmentEditor,
  FanEquipmentEditor,
  PlcEquipmentEditor,
  RectEquipmentEditor,
  SwitchEquipmentEditor,
} from './enclosure/EquipmentEditors';
import type {
  CabinetFaceId,
  CameraPreset,
  EnclosureComputedLayout,
  EnclosureParams,
  FaceEquipmentItem,
  FaceEquipmentType,
  RearDoorHandleType,
  RearDoorHingeSide,
  RearDoorMode,
} from '../cad/types';
import type { Language, Translations } from '../i18n/translations';

type InspectorTab = 'body' | CabinetFaceId;

interface EnclosureInspectorProps {
  lang: Language;
  t: Translations;
  params: EnclosureParams;
  layout: EnclosureComputedLayout;
  doorAngleDeg: number;
  onDoorAngleChange: (deg: number) => void;
  onFocusFaceCamera: (preset: CameraPreset) => void;
  onChange: (next: EnclosureParams) => void;
}

const FACE_TO_CAMERA: Record<CabinetFaceId, CameraPreset> = {
  front: 'front',
  rear: 'rear',
  left: 'left',
  right: 'side',
  top: 'top',
  bottom: 'bottom',
};

export const EnclosureInspector: React.FC<EnclosureInspectorProps> = ({
  lang,
  t,
  params,
  layout,
  doorAngleDeg,
  onDoorAngleChange,
  onFocusFaceCamera,
  onChange,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('body');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const resizeAnchorRef = useRef<EnclosureParams | null>(null);
  const lastResizeOutputRef = useRef<EnclosureParams | null>(null);

  const patch = (partial: Partial<EnclosureParams>) => {
    resizeAnchorRef.current = null;
    lastResizeOutputRef.current = null;
    onChange({ ...params, ...partial });
  };

  const resizeEnclosure = (partial: Partial<EnclosureParams>) => {
    // Anchor at the pre-resize snapshot so dragging sliders down & back up has zero rounding drift
    if (!resizeAnchorRef.current || lastResizeOutputRef.current !== params) {
      resizeAnchorRef.current = params;
    }
    const nextRaw: EnclosureParams = { ...params, ...partial };
    const rescaled = rescaleEnclosureEquipment(resizeAnchorRef.current, nextRaw);
    lastResizeOutputRef.current = rescaled;
    onChange(rescaled);
  };

  const updateEquipmentItem = (
    id: string,
    updater: (item: FaceEquipmentItem) => FaceEquipmentItem,
  ) => {
    patch({
      equipment: params.equipment.map((item) => (item.id === id ? updater(item) : item)),
    });
  };

  const removeEquipmentItem = (id: string) => {
    patch({
      equipment: params.equipment.filter((item) => item.id !== id),
    });
  };

  const clearFaceEquipment = (face: CabinetFaceId) => {
    patch({
      equipment: params.equipment.filter((item) => item.face !== face),
    });
  };

  const addEquipmentToFace = (
    face: CabinetFaceId,
    type: FaceEquipmentType,
    presetOverride?: Partial<FaceEquipmentItem>,
  ) => {
    const rawItem = {
      ...createDefaultEquipmentItem(type, face),
      ...(presetOverride ?? {}),
    } as FaceEquipmentItem;
    const nextItem = fitAndPlaceEquipmentOnFace(params, rawItem, face);
    patch({ equipment: [...params.equipment, nextItem] });
    setCollapsedIds((prev) => ({ ...prev, [nextItem.id]: false }));
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const isDoorOpen = doorAngleDeg > 8;
  const rearDoorCfg = resolveRearDoorConfig(params);

  const faceEquipmentCount = (face: CabinetFaceId): number =>
    params.equipment.filter((e) => e.face === face && e.enabled).length;

  const activeFaceData = activeTab !== 'body' ? layout.faces[activeTab] : null;
  const activeFaceItems =
    activeTab !== 'body'
      ? params.equipment.filter((item) => item.face === activeTab)
      : [];

  return (
    <div className="space-y-5">
      {/* Minimalist Segmented Navigation: Cabinet/Door + 6 Customizable Faces (incl. Rear Door) */}
      <div
        role="tablist"
        aria-label={t.enclosureInspectorTitle}
        data-testid="enclosure-face-tablist"
        className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F1F2F5] dark:bg-[#161A22] overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          data-testid="tab-body"
          aria-selected={activeTab === 'body'}
          onClick={() => setActiveTab('body')}
          className={`px-2 py-2 text-[12px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
            activeTab === 'body'
              ? 'bg-white dark:bg-[#232936] text-[#14171F] dark:text-[#F3F4F6] shadow-2xs font-semibold'
              : 'text-[#6B7280] dark:text-[#8E96A4] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
          }`}
        >
          {t.tabBody}
        </button>

        {CABINET_FACE_ORDER.map((face) => {
          const active = activeTab === face;
          const count = faceEquipmentCount(face);
          return (
            <button
              key={face}
              type="button"
              role="tab"
              data-testid={`tab-face-${face}`}
              aria-selected={active}
              onClick={() => setActiveTab(face)}
              className={`relative flex-1 min-w-0 px-1 py-2 text-[12px] font-medium rounded-md transition-all whitespace-nowrap flex items-center justify-center gap-0.5 ${
                active
                  ? 'bg-white dark:bg-[#232936] text-[#14171F] dark:text-[#F3F4F6] shadow-2xs font-semibold'
                  : 'text-[#6B7280] dark:text-[#8E96A4] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
              }`}
            >
              <span className="truncate">{t.faceTabShort[face]}</span>
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#14171F] dark:bg-[#E5E7EB] shrink-0"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: BODY, EDGE FILLET & HINGED REAR DOOR */}
      {activeTab === 'body' && (
        <div className="space-y-6">
          <div>
            <h3 className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A4] mb-2">
              {t.encPresetsTitle}
            </h3>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06] rounded-lg border border-black/[0.07] dark:border-white/[0.07] overflow-hidden">
              {ENCLOSURE_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`preset-${preset.id}`}
                  onClick={() => {
                    resizeAnchorRef.current = null;
                    lastResizeOutputRef.current = null;
                    onChange({
                      ...preset.params,
                      equipment: preset.params.equipment.map((e) => ({ ...e })),
                    });
                  }}
                  className="w-full flex items-center justify-between gap-2 bg-white dark:bg-[#11141B] px-3 py-2.5 text-left hover:bg-[#F7F8FA] dark:hover:bg-[#171B24] transition-colors"
                >
                  <span className="text-[13.5px] font-medium text-[#14171F] dark:text-[#F3F4F6] truncate">
                    {lang === 'th' ? preset.labelTh : preset.labelEn}
                  </span>
                  <span className="text-xs font-mono-num text-[#7B8392] dark:text-[#8E96A4] whitespace-nowrap shrink-0">
                    {preset.subtitle}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          <div className="space-y-4">
            <h3 className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A4]">
              {t.encOuterDimsTitle}
            </h3>
            <DimensionInput
              id="enc-width"
              label={t.encWidth}
              value={params.width}
              min={160}
              max={800}
              step={5}
              onChange={(width) => resizeEnclosure({ width })}
            />
            <DimensionInput
              id="enc-height"
              label={t.encHeight}
              value={params.height}
              min={160}
              max={800}
              step={5}
              onChange={(height) => resizeEnclosure({ height })}
            />
            <DimensionInput
              id="enc-depth"
              label={t.encDepth}
              value={params.depth}
              min={80}
              max={450}
              step={5}
              onChange={(depth) => resizeEnclosure({ depth })}
            />
          </div>

          <hr className="border-black/[0.06] dark:border-white/[0.07]" />

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A4]">
                {t.encStructureTitle}
              </h3>
              {rearDoorCfg.hasDoor && (
                <button
                  type="button"
                  onClick={() => {
                    const nextAngle = isDoorOpen ? 0 : 105;
                    onDoorAngleChange(nextAngle);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isDoorOpen
                      ? 'bg-[#14171F] text-white dark:bg-[#F3F4F6] dark:text-[#11141B]'
                      : 'bg-[#F4F5F7] dark:bg-[#191D26] text-[#14171F] dark:text-[#E5E7EB] hover:bg-[#E9ECF0] dark:hover:bg-[#222834]'
                  }`}
                >
                  {isDoorOpen ? (
                    <DoorClosed className="w-4 h-4" />
                  ) : (
                    <DoorOpen className="w-4 h-4" />
                  )}
                  <span>{isDoorOpen ? t.closeDoor : t.openDoor}</span>
                </button>
              )}
            </div>

            <div
              data-testid="door-mode-info"
              className="rounded-lg bg-[#F4F5F7] dark:bg-[#161A22] px-3 py-2.5 text-[12.5px] text-[#5B6372] dark:text-[#9CA3AF] flex items-center justify-between gap-2"
            >
              <span className="font-medium text-[#14171F] dark:text-[#F3F4F6]">
                {!rearDoorCfg.hasDoor
                  ? t.doorModeNone
                  : layout.isDoubleDoor
                    ? t.doorModeDouble
                    : t.doorModeSingle}
              </span>
              {rearDoorCfg.hasDoor && (
                <span className="text-[#7B8392] dark:text-[#8E96A4] whitespace-nowrap">
                  {t.doorInnerHingeNote}
                </span>
              )}
            </div>

            {/* Rear Door Mode Selector: Auto / Single / Double / None */}
            <div className="space-y-1.5">
              <span className="block text-[12.5px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                {t.encRearDoorModeLabel}
              </span>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F2F5] dark:bg-[#161A22] p-0.5">
                {(
                  [
                    ['auto', t.rearDoorModeAuto],
                    ['single', t.rearDoorModeSingle],
                    ['double', t.rearDoorModeDouble],
                    ['none', t.rearDoorModeNone],
                  ] as Array<[RearDoorMode, string]>
                ).map(([modeVal, label]) => {
                  const active = rearDoorCfg.mode === modeVal;
                  return (
                    <button
                      key={modeVal}
                      type="button"
                      data-testid={`rear-door-mode-${modeVal}`}
                      onClick={() => {
                        if (modeVal === 'none') {
                          onDoorAngleChange(0);
                        }
                        resizeEnclosure({ rearDoorMode: modeVal });
                      }}
                      className={`py-1.5 px-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-[#232936] text-[#14171F] dark:text-[#F3F4F6] shadow-2xs font-semibold'
                          : 'text-[#6B7280] dark:text-[#8E96A4] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Single-Door Hinge Side Selector (Left / Right when viewing from rear) */}
            {rearDoorCfg.hasDoor && !rearDoorCfg.isDoubleDoor && (
              <div className="space-y-1.5">
                <span className="block text-[12.5px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                  {t.encRearDoorHingeLabel}
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F1F2F5] dark:bg-[#161A22] p-0.5">
                  {(
                    [
                      ['left', t.rearDoorHingeLeft],
                      ['right', t.rearDoorHingeRight],
                    ] as Array<[RearDoorHingeSide, string]>
                  ).map(([sideVal, label]) => {
                    const active = rearDoorCfg.hingeSide === sideVal;
                    return (
                      <button
                        key={sideVal}
                        type="button"
                        data-testid={`rear-door-hinge-${sideVal}`}
                        onClick={() => patch({ rearDoorHingeSide: sideVal })}
                        className={`py-1.5 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white dark:bg-[#232936] text-[#14171F] dark:text-[#F3F4F6] shadow-2xs font-semibold'
                            : 'text-[#6B7280] dark:text-[#8E96A4] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Rear Door Handle / Latch Style Selector */}
            {rearDoorCfg.hasDoor && (
              <div className="space-y-1.5">
                <span className="block text-[12.5px] font-medium text-[#555E6F] dark:text-[#9CA3B5]">
                  {t.encRearDoorHandleLabel}
                </span>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F2F5] dark:bg-[#161A22] p-0.5">
                  {(
                    [
                      ['swing_handle', t.rearDoorHandleSwing],
                      ['t_handle', t.rearDoorHandleT],
                      ['cam_lock', t.rearDoorHandleCam],
                      ['none', t.rearDoorHandleNone],
                    ] as Array<[RearDoorHandleType, string]>
                  ).map(([handleVal, label]) => {
                    const active = rearDoorCfg.handleType === handleVal;
                    return (
                      <button
                        key={handleVal}
                        type="button"
                        data-testid={`rear-door-handle-${handleVal}`}
                        onClick={() => patch({ rearDoorHandleType: handleVal })}
                        className={`py-1.5 px-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap truncate ${
                          active
                            ? 'bg-white dark:bg-[#232936] text-[#14171F] dark:text-[#F3F4F6] shadow-2xs font-semibold'
                            : 'text-[#6B7280] dark:text-[#8E96A4] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div data-testid="enc-edge-fillet-control">
              <DimensionInput
                id="enc-edge-fillet"
                label={t.encEdgeFillet}
                value={params.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM}
                min={0}
                max={12}
                step={0.5}
                onChange={(edgeFillet) => resizeEnclosure({ edgeFillet })}
              />
            </div>
            {rearDoorCfg.hasDoor && (
              <>
                <DimensionInput
                  id="enc-door-angle"
                  label={t.encDoorAngle}
                  value={Math.round(doorAngleDeg)}
                  min={0}
                  max={115}
                  step={5}
                  unit={t.unitDeg}
                  onChange={(deg) => onDoorAngleChange(deg)}
                />
                <DimensionInput
                  id="enc-rear-t"
                  label={t.encRearDoorThickness}
                  value={params.rearCoverThickness}
                  min={10}
                  max={40}
                  step={1}
                  onChange={(rearCoverThickness) => resizeEnclosure({ rearCoverThickness })}
                />
              </>
            )}
            <DimensionInput
              id="enc-wall-t"
              label={t.encWallThickness}
              value={params.wallThickness}
              min={1.0}
              max={8.0}
              step={0.5}
              onChange={(wallThickness) => resizeEnclosure({ wallThickness })}
            />

            {rearDoorCfg.hasDoor && (
              <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={params.includeRearCoverInExport}
                  onChange={(e) =>
                    patch({ includeRearCoverInExport: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-black/20 dark:border-white/25 accent-[#14171F] dark:accent-[#F3F4F6]"
                />
                <span className="text-[13.5px] text-[#454D5B] dark:text-[#CBD5E1]">
                  {t.encIncludeRearDoor}
                </span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* PER-FACE CUSTOM EQUIPMENT EDITOR (FRONT / REAR DOOR / LEFT / RIGHT / TOP / BOTTOM) */}
      {activeTab !== 'body' && activeFaceData && (
        <div className="space-y-4" data-testid={`face-editor-${activeTab}`}>
          {/* Face Header & Quick Camera Focus */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.07] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#151922] px-3 py-2.5">
            <div className="min-w-0">
              <h3 className="text-[13.5px] font-semibold text-[#14171F] dark:text-[#F3F4F6]">
                {t.faceFullName[activeTab]}
              </h3>
              <p className="text-xs font-mono-num text-[#6B7280] dark:text-[#8E96A8]">
                {t.faceUsableArea(activeFaceData.faceWidth, activeFaceData.faceHeight)}
              </p>
            </div>
            <button
              type="button"
              data-testid="focus-face-camera-btn"
              onClick={() => onFocusFaceCamera(FACE_TO_CAMERA[activeTab])}
              className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#1C212D] px-2.5 py-1.5 text-xs font-medium text-[#374151] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#242B3A] transition-colors whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{t.faceFocusCamera}</span>
            </button>
          </div>

          {activeTab === 'rear' && !rearDoorCfg.hasDoor && (
            <div
              data-testid="rear-door-disabled-notice"
              className="rounded-lg border border-amber-500/30 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2.5 space-y-2"
            >
              <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                {t.rearDoorDisabledHint}
              </p>
              <button
                type="button"
                onClick={() => {
                  resizeEnclosure({ rearDoorMode: 'single' });
                  onFocusFaceCamera('rear');
                }}
                className="inline-flex items-center rounded-md bg-amber-600 hover:bg-amber-700 px-2.5 py-1 text-xs font-medium text-white transition-colors"
              >
                {t.rearDoorEnableSingleBtn}
              </button>
            </div>
          )}

          {/* Add Any of the 5 Feature Types to Current Face */}
          <div>
            <span className="block text-[12.5px] font-medium text-[#6B7280] dark:text-[#8E96A8] mb-2">
              {t.addEquipmentLabel}
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { type: 'plc' as const, testId: 'add-plc-btn', label: t.addPlcBtn },
                  { type: 'rect' as const, testId: 'add-rect-btn', label: t.addRectBtn },
                  { type: 'fan' as const, testId: 'add-fan-btn', label: t.addFanBtn },
                  {
                    type: 'fan' as const,
                    testId: 'add-air-filter-btn',
                    label: t.addAirFilterBtn,
                    override: { filterStyle: 'air_filter_only' as const },
                  },
                  { type: 'switch' as const, testId: 'add-switch-btn', label: t.addSwitchBtn },
                  { type: 'cable' as const, testId: 'add-cable-btn', label: t.addCableBtn },
                ]
              ).map(({ type, testId, label, override }) => {
                const isRearDisabled = activeTab === 'rear' && !rearDoorCfg.hasDoor;
                return (
                  <button
                    key={testId}
                    type="button"
                    data-testid={testId}
                    disabled={isRearDisabled}
                    onClick={() => addEquipmentToFace(activeTab, type, override)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white dark:disabled:hover:bg-[#151922] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Clear All Cutouts on Current Face Button */}
          {activeFaceItems.length > 0 && (
            <button
              type="button"
              data-testid="clear-face-cutouts-btn"
              onClick={() => clearFaceEquipment(activeTab)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/20 dark:border-red-400/25 bg-red-500/[0.04] hover:bg-red-500/[0.10] dark:bg-red-500/[0.08] dark:hover:bg-red-500/[0.16] px-3 py-2 text-[13px] font-medium text-red-600 dark:text-red-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t.clearFaceCutoutsBtn(activeFaceItems.length)}</span>
            </button>
          )}

          {/* Equipment Cards Placed on This Face */}
          {activeFaceItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-black/[0.12] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#151922] px-3.5 py-5 text-center text-[13px] text-[#6B7280] dark:text-[#8E96A8] leading-relaxed">
              {t.emptyFaceHint}
            </div>
          ) : (
            <div className="space-y-2.5">
              {activeFaceItems.map((item) => {
                const isCollapsed = Boolean(collapsedIds[item.id]);
                const maxU = Math.max(10, Math.floor(activeFaceData.faceWidth / 2 - 12));
                const maxV = Math.max(10, Math.floor(activeFaceData.faceHeight / 2 - 12));

                const title =
                  item.type === 'plc'
                    ? t.equipTypePlc
                    : item.type === 'rect'
                      ? t.equipTypeRect
                      : item.type === 'fan'
                        ? item.filterStyle === 'air_filter_only'
                          ? t.equipTypeAirFilter
                          : t.equipTypeFan
                        : item.type === 'switch'
                          ? (() => {
                              const fallback = item.switchStyle ?? 'push';
                              const styles = Array.from(
                                { length: Math.max(1, Math.round(item.count)) },
                                (_, i) => item.switchStyles?.[i] ?? fallback,
                              );
                              const allSame = styles.every((s) => s === styles[0]);
                              if (allSame && styles[0] === 'selector') return t.switchStyleSelector;
                              if (allSame && styles[0] === 'emergency') return t.switchStyleEmergency;
                              return t.equipTypeSwitch;
                            })()
                          : t.equipTypeCable;

                const subtitle =
                  item.type === 'plc'
                    ? `${Number((item.width + (item.clearance ?? PLC_CUTOUT_CLEARANCE_MM)).toFixed(1))}×${Number((item.height + (item.clearance ?? PLC_CUTOUT_CLEARANCE_MM)).toFixed(1))} mm (+${item.clearance ?? PLC_CUTOUT_CLEARANCE_MM})`
                    : item.type === 'rect'
                      ? `${item.width}×${item.height} mm`
                      : item.type === 'fan'
                        ? `${item.count > 1 ? `${item.count}× ` : ''}Ø${item.fanDiameter} · 4×Ø${item.boltHoleDiameter}`
                        : `${item.count} ${t.unitHole} · Ø${item.diameter}`;

                const IconComp =
                  item.type === 'plc'
                    ? Monitor
                    : item.type === 'rect'
                      ? Square
                      : item.type === 'fan'
                        ? Fan
                        : item.type === 'switch'
                          ? CircleDot
                          : Cable;

                return (
                  <div
                    key={item.id}
                    data-testid={`equip-card-${item.type}`}
                    className={`rounded-lg border px-3 py-2.5 transition-colors ${
                      item.enabled
                        ? 'border-black/[0.08] dark:border-white/[0.09] bg-[#FAFAFB] dark:bg-[#151922]'
                        : 'border-black/[0.06] dark:border-white/[0.06] bg-[#F4F5F7] dark:bg-[#11141B] opacity-70'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCollapse(item.id)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      >
                        <IconComp className="w-4 h-4 text-[#1D5CE5] dark:text-[#60A5FA] shrink-0" />
                        <span className="text-[13.5px] font-semibold text-[#151A22] dark:text-[#F1F5F9] truncate">
                          {title}
                        </span>
                        <span className="text-xs font-mono-num text-[#647184] dark:text-[#94A3B8] whitespace-nowrap">
                          {subtitle}
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          aria-label={`${t.enableItemLabel} ${title}`}
                          onChange={(e) =>
                            updateEquipmentItem(item.id, () => ({
                              ...item,
                              enabled: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-[#BFC8D6] dark:border-[#475569] text-[#1D5CE5] cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() => removeEquipmentItem(item.id)}
                          aria-label={`${t.deleteItemAria} ${title}`}
                          className="p-1 rounded text-[#687486] dark:text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEE2E2]/50 dark:hover:bg-[#7F1D1D]/30 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleCollapse(item.id)}
                          aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                          className="p-1 rounded text-[#687486] dark:text-[#94A3B8] hover:text-[#151A22] dark:hover:text-[#F1F5F9] transition-colors"
                        >
                          {isCollapsed ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronUp className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Expanded Equipment Controls */}
                    {!isCollapsed && (
                      <div className="mt-2.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`move-face-${item.id}`}
                            className="text-[12.5px] font-medium text-[#556070] dark:text-[#94A3B8]"
                          >
                            {t.moveToFaceLabel}
                          </label>
                          <select
                            id={`move-face-${item.id}`}
                            value={item.face}
                            onChange={(e) => {
                              const nextFace = e.target.value as CabinetFaceId;
                              if (nextFace === item.face) return;
                              const fitted = fitAndPlaceEquipmentOnFace(
                                params,
                                { ...item, offsetX: 0, offsetY: 0 },
                                nextFace,
                                item.id,
                              );
                              updateEquipmentItem(item.id, () => fitted);
                              setActiveTab(nextFace);
                              onFocusFaceCamera(FACE_TO_CAMERA[nextFace]);
                            }}
                            className="rounded border border-[#CFD7E2] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2 py-1 text-xs font-medium text-[#151A22] dark:text-[#F1F5F9] focus:border-[#1D5CE5] focus:outline-none"
                          >
                            {CABINET_FACE_ORDER.map((f) => (
                              <option key={f} value={f}>
                                {t.faceFullName[f]}
                              </option>
                            ))}
                          </select>
                        </div>

                        {item.type === 'plc' && (
                          <PlcEquipmentEditor
                            item={item}
                            maxU={maxU}
                            maxV={maxV}
                            t={t}
                            onUpdate={updateEquipmentItem}
                          />
                        )}
                        {item.type === 'rect' && (
                          <RectEquipmentEditor
                            item={item}
                            maxU={maxU}
                            maxV={maxV}
                            t={t}
                            onUpdate={updateEquipmentItem}
                          />
                        )}
                        {item.type === 'fan' && (
                          <FanEquipmentEditor
                            item={item}
                            maxU={maxU}
                            maxV={maxV}
                            t={t}
                            onUpdate={updateEquipmentItem}
                          />
                        )}
                        {item.type === 'switch' && (
                          <SwitchEquipmentEditor
                            item={item}
                            maxU={maxU}
                            maxV={maxV}
                            t={t}
                            onUpdate={updateEquipmentItem}
                          />
                        )}
                        {item.type === 'cable' && (
                          <CableEquipmentEditor
                            item={item}
                            maxU={maxU}
                            maxV={maxV}
                            t={t}
                            onUpdate={updateEquipmentItem}
                          />
                        )}
                      </div>
                    )}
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

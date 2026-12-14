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
  FAN_MODEL_PRESETS,
  PLC_CUTOUT_CLEARANCE_MM,
  PLC_MODEL_PRESETS,
  STANDARD_CABLE_GLAND_DIAMETERS,
  STANDARD_SWITCH_DIAMETERS,
  createDefaultEquipmentItem,
} from '../cad/presets';
import {
  fitAndPlaceEquipmentOnFace,
  rescaleEnclosureEquipment,
} from '../cad/validation';
import { DimensionInput } from './DimensionInput';
import type {
  CabinetFaceId,
  CableFaceEquipment,
  CameraPreset,
  EnclosureComputedLayout,
  EnclosureParams,
  FaceEquipmentItem,
  FaceEquipmentType,
  FanFaceEquipment,
  PlcBrand,
  PlcFaceEquipment,
  RectCutoutFaceEquipment,
  SwitchFaceEquipment,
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

  const addEquipmentToFace = (face: CabinetFaceId, type: FaceEquipmentType) => {
    const rawItem = createDefaultEquipmentItem(type, face);
    const nextItem = fitAndPlaceEquipmentOnFace(params, rawItem, face);
    patch({ equipment: [...params.equipment, nextItem] });
    setCollapsedIds((prev) => ({ ...prev, [nextItem.id]: false }));
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const isDoorOpen = doorAngleDeg > 8;

  const faceEquipmentCount = (face: CabinetFaceId): number =>
    params.equipment.filter((e) => e.face === face && e.enabled).length;

  const renderPlcEditor = (
    item: PlcFaceEquipment,
    maxU: number,
    maxV: number,
  ) => {
    const brandPresets = PLC_MODEL_PRESETS.filter((p) => p.brand === item.brand);

    const handleBrand = (brand: PlcBrand) => {
      if (brand === 'custom') {
        updateEquipmentItem(item.id, () => ({
          ...item,
          brand: 'custom',
          presetId: 'custom',
        }));
        return;
      }
      const first = PLC_MODEL_PRESETS.find((m) => m.brand === brand);
      if (first) {
        updateEquipmentItem(item.id, () => ({
          ...item,
          brand,
          presetId: first.id,
          width: first.cutoutWidth,
          height: first.cutoutHeight,
        }));
      }
    };

    const handlePreset = (presetId: string) => {
      const preset = PLC_MODEL_PRESETS.find((m) => m.id === presetId);
      if (!preset) return;
      updateEquipmentItem(item.id, () => ({
        ...item,
        brand: preset.brand,
        presetId: preset.id,
        width: preset.cutoutWidth,
        height: preset.cutoutHeight,
      }));
    };

    return (
      <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
        <div>
          <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
            {t.plcBrandLabel}
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'seeku', label: 'Seeku' },
                { id: 'keyence', label: 'Keyence' },
                { id: 'custom', label: t.plcBrandCustom },
              ] as Array<{ id: PlcBrand; label: string }>
            ).map((b) => {
              const active = item.brand === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleBrand(b.id)}
                  aria-pressed={active}
                  className={`px-2 py-1.5 text-[13px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
                      : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#111827] text-[#3F4A5C] dark:text-[#CBD5E1] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                  }`}
                >
                  {b.label}
                </button>
              );
            })}
          </div>
        </div>

        {brandPresets.length > 0 && (
          <div>
            <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
              {t.plcModelPresetsLabel(item.brand === 'seeku' ? 'Seeku' : 'Keyence')}
            </span>
            <div className="grid grid-cols-1 gap-1">
              {brandPresets.map((preset) => {
                const active = item.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePreset(preset.id)}
                    className={`flex items-center justify-between rounded-md border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-[#1D5CE5] bg-[#EEF4FF] dark:border-[#3B82F6] dark:bg-[#1E3A5F]'
                        : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#111827] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                    }`}
                  >
                    <span className="text-[12.5px] font-semibold text-[#151A22] dark:text-[#F1F5F9]">
                      {preset.name} ({preset.screenSizeLabel})
                    </span>
                    <span className="text-xs font-mono-num text-[#4C5667] dark:text-[#94A3B8]">
                      {preset.cutoutWidth} × {preset.cutoutHeight}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <DimensionInput
          id={`plc-w-${item.id}`}
          label={t.plcWidth}
          value={item.width}
          min={30}
          max={Math.max(40, Math.round(maxU * 2))}
          step={0.5}
          onChange={(width) =>
            updateEquipmentItem(item.id, () => ({ ...item, width, presetId: 'custom' }))
          }
        />
        <DimensionInput
          id={`plc-h-${item.id}`}
          label={t.plcHeight}
          value={item.height}
          min={25}
          max={Math.max(40, Math.round(maxV * 2))}
          step={0.5}
          onChange={(height) =>
            updateEquipmentItem(item.id, () => ({ ...item, height, presetId: 'custom' }))
          }
        />
        <DimensionInput
          id={`plc-clr-${item.id}`}
          label={t.plcClearance}
          value={item.clearance ?? PLC_CUTOUT_CLEARANCE_MM}
          min={0}
          max={10}
          step={0.5}
          onChange={(clearance) =>
            updateEquipmentItem(item.id, () => ({ ...item, clearance }))
          }
        />
        <div
          data-testid={`plc-actual-cutout-${item.id}`}
          className="rounded-md bg-[#F4F5F7] dark:bg-[#161A22] px-2.5 py-2 text-xs font-mono-num text-[#14171F] dark:text-[#E5E7EB]"
        >
          {t.plcActualCutout(
            Number((item.width + (item.clearance ?? PLC_CUTOUT_CLEARANCE_MM)).toFixed(1)),
            Number((item.height + (item.clearance ?? PLC_CUTOUT_CLEARANCE_MM)).toFixed(1)),
            item.clearance ?? PLC_CUTOUT_CLEARANCE_MM,
          )}
        </div>
        <DimensionInput
          id={`plc-x-${item.id}`}
          label={t.posOffsetX}
          value={item.offsetX}
          min={-maxU}
          max={maxU}
          step={1}
          onChange={(offsetX) => updateEquipmentItem(item.id, () => ({ ...item, offsetX }))}
        />
        <DimensionInput
          id={`plc-y-${item.id}`}
          label={t.posOffsetY}
          value={item.offsetY}
          min={-maxV}
          max={maxV}
          step={1}
          onChange={(offsetY) => updateEquipmentItem(item.id, () => ({ ...item, offsetY }))}
        />
      </div>
    );
  };

  const renderRectEditor = (
    item: RectCutoutFaceEquipment,
    maxU: number,
    maxV: number,
  ) => (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <DimensionInput
        id={`rect-w-${item.id}`}
        label={t.rectWidth}
        value={item.width}
        min={12}
        max={Math.max(40, Math.round(maxU * 2))}
        step={1}
        onChange={(width) => updateEquipmentItem(item.id, () => ({ ...item, width }))}
      />
      <DimensionInput
        id={`rect-h-${item.id}`}
        label={t.rectHeight}
        value={item.height}
        min={12}
        max={Math.max(40, Math.round(maxV * 2))}
        step={1}
        onChange={(height) => updateEquipmentItem(item.id, () => ({ ...item, height }))}
      />
      <DimensionInput
        id={`rect-r-${item.id}`}
        label={t.rectCornerRadius}
        value={item.cornerRadius}
        min={0}
        max={20}
        step={0.5}
        onChange={(cornerRadius) =>
          updateEquipmentItem(item.id, () => ({ ...item, cornerRadius }))
        }
      />
      <DimensionInput
        id={`rect-x-${item.id}`}
        label={t.posOffsetX}
        value={item.offsetX}
        min={-maxU}
        max={maxU}
        step={1}
        onChange={(offsetX) => updateEquipmentItem(item.id, () => ({ ...item, offsetX }))}
      />
      <DimensionInput
        id={`rect-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => updateEquipmentItem(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );

  const renderFanEditor = (
    item: FanFaceEquipment,
    maxU: number,
    maxV: number,
  ) => (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <div>
        <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
          {t.fanPresetLabel}
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {FAN_MODEL_PRESETS.map((preset) => {
            const active = item.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  updateEquipmentItem(item.id, () => ({
                    ...item,
                    presetId: preset.id,
                    fanDiameter: preset.cutoutDiameter,
                    boltPitch: preset.boltPitch,
                    boltHoleDiameter: preset.boltHoleDiameter,
                    spacing: preset.frameSizeMm + 16,
                  }))
                }
                className={`px-2 py-1.5 text-xs font-mono-num font-medium rounded-md border transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
                    : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#111827] text-[#3F4A5C] dark:text-[#CBD5E1] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      <DimensionInput
        id={`fan-count-${item.id}`}
        label={t.fanCount}
        value={item.count}
        min={1}
        max={4}
        step={1}
        unit={t.unitUnit}
        onChange={(val) =>
          updateEquipmentItem(item.id, () => ({
            ...item,
            count: Math.max(1, Math.min(4, Math.round(val))),
          }))
        }
      />

      <DimensionInput
        id={`fan-dia-${item.id}`}
        label={t.fanDiameter}
        value={item.fanDiameter}
        min={24}
        max={180}
        step={1}
        onChange={(fanDiameter) =>
          updateEquipmentItem(item.id, () => ({ ...item, fanDiameter, presetId: 'custom' }))
        }
      />

      <DimensionInput
        id={`fan-pitch-${item.id}`}
        label={t.fanBoltPitch}
        value={item.boltPitch}
        min={20}
        max={170}
        step={0.5}
        onChange={(boltPitch) =>
          updateEquipmentItem(item.id, () => ({ ...item, boltPitch, presetId: 'custom' }))
        }
      />

      <DimensionInput
        id={`fan-bolt-${item.id}`}
        label={t.fanBoltDiameter}
        value={item.boltHoleDiameter}
        min={2.5}
        max={10}
        step={0.1}
        onChange={(boltHoleDiameter) =>
          updateEquipmentItem(item.id, () => ({
            ...item,
            boltHoleDiameter,
            presetId: 'custom',
          }))
        }
      />

      {item.count > 1 && (
        <DimensionInput
          id={`fan-spacing-${item.id}`}
          label={t.fanSpacing}
          value={item.spacing}
          min={45}
          max={220}
          step={2}
          onChange={(spacing) => updateEquipmentItem(item.id, () => ({ ...item, spacing }))}
        />
      )}

      <DimensionInput
        id={`fan-x-${item.id}`}
        label={t.posOffsetX}
        value={item.offsetX}
        min={-maxU}
        max={maxU}
        step={1}
        onChange={(offsetX) => updateEquipmentItem(item.id, () => ({ ...item, offsetX }))}
      />
      <DimensionInput
        id={`fan-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => updateEquipmentItem(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );

  const renderSwitchEditor = (
    item: SwitchFaceEquipment,
    maxU: number,
    maxV: number,
  ) => (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <DimensionInput
        id={`sw-count-${item.id}`}
        label={t.swCount}
        value={item.count}
        min={1}
        max={12}
        step={1}
        unit={t.unitHole}
        onChange={(val) => {
          const count = Math.max(1, Math.round(val));
          updateEquipmentItem(item.id, () => ({
            ...item,
            count,
            columns: Math.min(Math.max(1, item.columns), count),
          }));
        }}
      />

      <div>
        <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
          {t.swStandardLabel}
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {STANDARD_SWITCH_DIAMETERS.map((opt) => {
            const active = Math.abs(item.diameter - opt.value) < 0.05;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  updateEquipmentItem(item.id, () => ({ ...item, diameter: opt.value }))
                }
                className={`px-2 py-1.5 text-xs font-mono-num font-medium rounded-md border transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
                    : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#111827] text-[#3F4A5C] dark:text-[#CBD5E1] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <DimensionInput
        id={`sw-dia-${item.id}`}
        label={t.swDiameter}
        value={item.diameter}
        min={6}
        max={45}
        step={0.5}
        onChange={(diameter) => updateEquipmentItem(item.id, () => ({ ...item, diameter }))}
      />

      {item.count > 1 && (
        <>
          <DimensionInput
            id={`sw-cols-${item.id}`}
            label={t.swColumns}
            value={item.columns}
            min={1}
            max={item.count}
            step={1}
            unit={t.unitHole}
            onChange={(columns) =>
              updateEquipmentItem(item.id, () => ({
                ...item,
                columns: Math.max(1, Math.round(columns)),
              }))
            }
          />
          {item.columns > 1 && (
            <DimensionInput
              id={`sw-px-${item.id}`}
              label={t.swSpacingX}
              value={item.spacingX}
              min={16}
              max={120}
              step={1}
              onChange={(spacingX) =>
                updateEquipmentItem(item.id, () => ({ ...item, spacingX }))
              }
            />
          )}
          {item.count > item.columns && (
            <DimensionInput
              id={`sw-py-${item.id}`}
              label={t.swSpacingY}
              value={item.spacingY}
              min={16}
              max={100}
              step={1}
              onChange={(spacingY) =>
                updateEquipmentItem(item.id, () => ({ ...item, spacingY }))
              }
            />
          )}
        </>
      )}

      <div data-testid="switch-offset-x-control">
        <DimensionInput
          id={`sw-offset-x-${item.id}`}
          label={t.posOffsetX}
          value={item.offsetX}
          min={-maxU}
          max={maxU}
          step={1}
          onChange={(offsetX) => updateEquipmentItem(item.id, () => ({ ...item, offsetX }))}
        />
      </div>
      <DimensionInput
        id={`sw-offset-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => updateEquipmentItem(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );

  const renderCableEditor = (
    item: CableFaceEquipment,
    maxU: number,
    maxV: number,
  ) => (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <DimensionInput
        id={`cb-count-${item.id}`}
        label={t.cableCount}
        value={item.count}
        min={1}
        max={8}
        step={1}
        unit={t.unitHole}
        onChange={(val) => {
          const count = Math.max(1, Math.round(val));
          updateEquipmentItem(item.id, () => ({
            ...item,
            count,
            columns: Math.min(Math.max(1, item.columns), count),
          }));
        }}
      />

      <div>
        <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
          {t.cableStandardLabel}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {STANDARD_CABLE_GLAND_DIAMETERS.map((opt) => {
            const active = Math.abs(item.diameter - opt.value) < 0.1;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  updateEquipmentItem(item.id, () => ({ ...item, diameter: opt.value }))
                }
                className={`px-2 py-1.5 text-xs font-mono-num font-medium rounded-md border transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
                    : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#111827] text-[#3F4A5C] dark:text-[#CBD5E1] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <DimensionInput
        id={`cb-dia-${item.id}`}
        label={t.cableDiameter}
        value={item.diameter}
        min={8}
        max={50}
        step={0.5}
        onChange={(diameter) => updateEquipmentItem(item.id, () => ({ ...item, diameter }))}
      />

      {item.count > 1 && (
        <>
          <DimensionInput
            id={`cb-cols-${item.id}`}
            label={t.cableColumns}
            value={item.columns}
            min={1}
            max={item.count}
            step={1}
            unit={t.unitHole}
            onChange={(columns) =>
              updateEquipmentItem(item.id, () => ({
                ...item,
                columns: Math.max(1, Math.round(columns)),
              }))
            }
          />
          {item.columns > 1 && (
            <DimensionInput
              id={`cb-px-${item.id}`}
              label={t.cableSpacingX}
              value={item.spacingX}
              min={16}
              max={100}
              step={1}
              onChange={(spacingX) =>
                updateEquipmentItem(item.id, () => ({ ...item, spacingX }))
              }
            />
          )}
          {item.count > item.columns && (
            <DimensionInput
              id={`cb-py-${item.id}`}
              label={t.cableSpacingY}
              value={item.spacingY}
              min={16}
              max={100}
              step={1}
              onChange={(spacingY) =>
                updateEquipmentItem(item.id, () => ({ ...item, spacingY }))
              }
            />
          )}
        </>
      )}

      <DimensionInput
        id={`cb-offset-x-${item.id}`}
        label={t.posOffsetX}
        value={item.offsetX}
        min={-maxU}
        max={maxU}
        step={1}
        onChange={(offsetX) => updateEquipmentItem(item.id, () => ({ ...item, offsetX }))}
      />
      <DimensionInput
        id={`cb-offset-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => updateEquipmentItem(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );

  const activeFaceData = activeTab !== 'body' ? layout.faces[activeTab] : null;
  const activeFaceItems =
    activeTab !== 'body'
      ? params.equipment.filter((item) => item.face === activeTab)
      : [];

  return (
    <div className="space-y-5">
      {/* Minimalist Segmented Navigation: Cabinet/Door + 5 Customizable Faces */}
      <div
        role="tablist"
        aria-label={t.enclosureInspectorTitle}
        data-testid="enclosure-face-tablist"
        className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F1F2F5] dark:bg-[#161A22]"
      >
        <button
          type="button"
          role="tab"
          data-testid="tab-body"
          aria-selected={activeTab === 'body'}
          onClick={() => setActiveTab('body')}
          className={`px-2.5 py-2 text-[12.5px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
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
              className={`relative flex-1 min-w-0 px-1 py-2 text-[12.5px] font-medium rounded-md transition-all whitespace-nowrap flex items-center justify-center gap-1 ${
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
                  onClick={() =>
                    onChange({
                      ...preset.params,
                      equipment: preset.params.equipment.map((e) => ({ ...e })),
                    })
                  }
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
              <button
                type="button"
                onClick={() => onDoorAngleChange(isDoorOpen ? 0 : 105)}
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
            </div>

            <div
              data-testid="door-mode-info"
              className="rounded-lg bg-[#F4F5F7] dark:bg-[#161A22] px-3 py-2.5 text-[12.5px] text-[#5B6372] dark:text-[#9CA3AF] flex items-center justify-between gap-2"
            >
              <span className="font-medium text-[#14171F] dark:text-[#F3F4F6]">
                {layout.isDoubleDoor ? t.doorModeDouble : t.doorModeSingle}
              </span>
              <span className="text-[#7B8392] dark:text-[#8E96A4] whitespace-nowrap">
                {t.doorInnerHingeNote}
              </span>
            </div>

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
            <DimensionInput
              id="enc-wall-t"
              label={t.encWallThickness}
              value={params.wallThickness}
              min={1.0}
              max={8.0}
              step={0.5}
              onChange={(wallThickness) => resizeEnclosure({ wallThickness })}
            />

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
          </div>
        </div>
      )}

      {/* PER-FACE CUSTOM EQUIPMENT EDITOR (FRONT / LEFT / RIGHT / TOP / BOTTOM) */}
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

          {/* Add Any of the 5 Feature Types to Current Face */}
          <div>
            <span className="block text-[12.5px] font-medium text-[#6B7280] dark:text-[#8E96A8] mb-2">
              {t.addEquipmentLabel}
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="add-plc-btn"
                onClick={() => addEquipmentToFace(activeTab, 'plc')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                <span>{t.addPlcBtn}</span>
              </button>
              <button
                type="button"
                data-testid="add-rect-btn"
                onClick={() => addEquipmentToFace(activeTab, 'rect')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                <span>{t.addRectBtn}</span>
              </button>
              <button
                type="button"
                data-testid="add-fan-btn"
                onClick={() => addEquipmentToFace(activeTab, 'fan')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                <span>{t.addFanBtn}</span>
              </button>
              <button
                type="button"
                data-testid="add-switch-btn"
                onClick={() => addEquipmentToFace(activeTab, 'switch')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                <span>{t.addSwitchBtn}</span>
              </button>
              <button
                type="button"
                data-testid="add-cable-btn"
                onClick={() => addEquipmentToFace(activeTab, 'cable')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#151922] px-2 py-2 text-[12.5px] font-medium text-[#14171F] dark:text-[#ECEFF4] hover:border-black/20 dark:hover:border-white/25 hover:bg-[#F7F8FA] dark:hover:bg-[#1C212D] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3B5] shrink-0" />
                <span>{t.addCableBtn}</span>
              </button>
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
                        ? t.equipTypeFan
                        : item.type === 'switch'
                          ? t.equipTypeSwitch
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

                        {item.type === 'plc' && renderPlcEditor(item, maxU, maxV)}
                        {item.type === 'rect' && renderRectEditor(item, maxU, maxV)}
                        {item.type === 'fan' && renderFanEditor(item, maxU, maxV)}
                        {item.type === 'switch' && renderSwitchEditor(item, maxU, maxV)}
                        {item.type === 'cable' && renderCableEditor(item, maxU, maxV)}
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

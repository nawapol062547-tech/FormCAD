import React from 'react';
import {
  FAN_MODEL_PRESETS,
  PLC_CUTOUT_CLEARANCE_MM,
  PLC_MODEL_PRESETS,
  STANDARD_CABLE_GLAND_DIAMETERS,
  STANDARD_SWITCH_DIAMETERS,
} from '../../cad/presets';
import { DimensionInput } from '../DimensionInput';
import type {
  CableFaceEquipment,
  FaceEquipmentItem,
  FanFaceEquipment,
  PlcBrand,
  PlcFaceEquipment,
  RectCutoutFaceEquipment,
  SwitchFaceEquipment,
  SwitchStyle,
} from '../../cad/types';
import type { Translations } from '../../i18n/translations';

export type EquipmentUpdater = (
  id: string,
  updater: (item: FaceEquipmentItem) => FaceEquipmentItem,
) => void;

interface BaseEditorProps<T extends FaceEquipmentItem> {
  item: T;
  maxU: number;
  maxV: number;
  t: Translations;
  onUpdate: EquipmentUpdater;
}

export const PlcEquipmentEditor: React.FC<BaseEditorProps<PlcFaceEquipment>> = ({
  item,
  maxU,
  maxV,
  t,
  onUpdate,
}) => {
  const brandPresets = PLC_MODEL_PRESETS.filter((p) => p.brand === item.brand);

  const handleBrand = (brand: PlcBrand) => {
    if (brand === 'custom') {
      onUpdate(item.id, () => ({
        ...item,
        brand: 'custom',
        presetId: 'custom',
      }));
      return;
    }
    const first = PLC_MODEL_PRESETS.find((m) => m.brand === brand);
    if (first) {
      onUpdate(item.id, () => ({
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
    onUpdate(item.id, () => ({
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
        min={24}
        max={Math.max(40, Math.round(maxU * 2))}
        step={0.5}
        onChange={(width) =>
          onUpdate(item.id, () => ({ ...item, width, presetId: 'custom' }))
        }
      />
      <DimensionInput
        id={`plc-h-${item.id}`}
        label={t.plcHeight}
        value={item.height}
        min={24}
        max={Math.max(40, Math.round(maxV * 2))}
        step={0.5}
        onChange={(height) =>
          onUpdate(item.id, () => ({ ...item, height, presetId: 'custom' }))
        }
      />
      <DimensionInput
        id={`plc-clr-${item.id}`}
        label={t.plcClearance}
        value={item.clearance ?? PLC_CUTOUT_CLEARANCE_MM}
        min={0}
        max={10}
        step={0.5}
        onChange={(clearance) => onUpdate(item.id, () => ({ ...item, clearance }))}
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
        onChange={(offsetX) => onUpdate(item.id, () => ({ ...item, offsetX }))}
      />
      <DimensionInput
        id={`plc-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => onUpdate(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );
};

export const RectEquipmentEditor: React.FC<BaseEditorProps<RectCutoutFaceEquipment>> = ({
  item,
  maxU,
  maxV,
  t,
  onUpdate,
}) => (
  <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
    <DimensionInput
      id={`rect-w-${item.id}`}
      label={t.rectWidth}
      value={item.width}
      min={12}
      max={Math.max(40, Math.round(maxU * 2))}
      step={1}
      onChange={(width) => onUpdate(item.id, () => ({ ...item, width }))}
    />
    <DimensionInput
      id={`rect-h-${item.id}`}
      label={t.rectHeight}
      value={item.height}
      min={12}
      max={Math.max(40, Math.round(maxV * 2))}
      step={1}
      onChange={(height) => onUpdate(item.id, () => ({ ...item, height }))}
    />
    <DimensionInput
      id={`rect-r-${item.id}`}
      label={t.rectCornerRadius}
      value={item.cornerRadius}
      min={0}
      max={20}
      step={0.5}
      onChange={(cornerRadius) => onUpdate(item.id, () => ({ ...item, cornerRadius }))}
    />
    <DimensionInput
      id={`rect-x-${item.id}`}
      label={t.posOffsetX}
      value={item.offsetX}
      min={-maxU}
      max={maxU}
      step={1}
      onChange={(offsetX) => onUpdate(item.id, () => ({ ...item, offsetX }))}
    />
    <DimensionInput
      id={`rect-y-${item.id}`}
      label={t.posOffsetY}
      value={item.offsetY}
      min={-maxV}
      max={maxV}
      step={1}
      onChange={(offsetY) => onUpdate(item.id, () => ({ ...item, offsetY }))}
    />
  </div>
);

export const FanEquipmentEditor: React.FC<BaseEditorProps<FanFaceEquipment>> = ({
  item,
  maxU,
  maxV,
  t,
  onUpdate,
}) => {
  const activeFilterStyle = item.filterStyle ?? 'fan_only';
  return (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <div>
        <span className="block text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8] mb-1.5">
          {t.fanFilterStyleLabel}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'fan_only', label: t.fanFilterOnly },
              { id: 'air_filter_only', label: t.airFilterOnly },
            ] as const
          ).map((opt) => {
            const active =
              opt.id === 'air_filter_only'
                ? activeFilterStyle === 'air_filter_only'
                : activeFilterStyle !== 'air_filter_only';
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`fan-filter-style-${opt.id}`}
                onClick={() =>
                  onUpdate(item.id, () => ({
                    ...item,
                    filterStyle: opt.id,
                  }))
                }
                className={`px-1.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors text-center leading-tight ${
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
                  onUpdate(item.id, () => ({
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
          onUpdate(item.id, () => ({
            ...item,
            count: Math.max(1, Math.min(4, Math.round(val))),
          }))
        }
      />

      <DimensionInput
        id={`fan-dia-${item.id}`}
        label={t.fanDiameter}
        value={item.fanDiameter}
        min={20}
        max={180}
        step={1}
        onChange={(fanDiameter) =>
          onUpdate(item.id, () => ({ ...item, fanDiameter, presetId: 'custom' }))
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
          onUpdate(item.id, () => ({ ...item, boltPitch, presetId: 'custom' }))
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
          onUpdate(item.id, () => ({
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
          onChange={(spacing) => onUpdate(item.id, () => ({ ...item, spacing }))}
        />
      )}

      <DimensionInput
        id={`fan-x-${item.id}`}
        label={t.posOffsetX}
        value={item.offsetX}
        min={-maxU}
        max={maxU}
        step={1}
        onChange={(offsetX) => onUpdate(item.id, () => ({ ...item, offsetX }))}
      />
      <DimensionInput
        id={`fan-y-${item.id}`}
        label={t.posOffsetY}
        value={item.offsetY}
        min={-maxV}
        max={maxV}
        step={1}
        onChange={(offsetY) => onUpdate(item.id, () => ({ ...item, offsetY }))}
      />
    </div>
  );
};

export const SwitchEquipmentEditor: React.FC<BaseEditorProps<SwitchFaceEquipment>> = ({
  item,
  maxU,
  maxV,
  t,
  onUpdate,
}) => {
  const count = Math.max(1, Math.round(item.count));
  const fallbackStyle: SwitchStyle = item.switchStyle ?? 'push';
  const resolvedStyles: SwitchStyle[] = Array.from(
    { length: count },
    (_, i) => item.switchStyles?.[i] ?? fallbackStyle,
  );
  const allSameStyle = resolvedStyles.every((s) => s === resolvedStyles[0]);
  const uniformStyle: SwitchStyle | null = allSameStyle ? resolvedStyles[0] : null;

  const setSingleSwitchStyle = (index: number, nextStyle: SwitchStyle) => {
    const nextStyles = [...resolvedStyles];
    nextStyles[index] = nextStyle;
    const allMatch = nextStyles.every((s) => s === nextStyles[0]);
    onUpdate(item.id, () => ({
      ...item,
      switchStyle: allMatch ? nextStyles[0] : fallbackStyle,
      switchStyles: nextStyles,
    }));
  };

  return (
    <div className="space-y-3.5 pt-2.5 border-t border-[#E4E9F0] dark:border-[#253247]">
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[12.5px] font-medium text-[#4C5667] dark:text-[#94A3B8]">
            {t.switchStyleLabel}
          </span>
          {count > 1 && (
            <span className="text-[11px] text-[#7A8496] dark:text-[#64748B]">
              {t.switchStyleAllHint}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'push', label: t.switchStylePush },
              { id: 'selector', label: t.switchStyleSelector },
              { id: 'emergency', label: t.switchStyleEmergency },
            ] as const
          ).map((opt) => {
            const active = uniformStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`switch-style-${opt.id}`}
                onClick={() =>
                  onUpdate(item.id, () => ({
                    ...item,
                    switchStyle: opt.id,
                    switchStyles: Array.from({ length: count }, () => opt.id),
                  }))
                }
                className={`px-1.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors text-center leading-tight ${
                  active
                    ? opt.id === 'emergency'
                      ? 'border-red-500 bg-red-50 text-red-700 dark:border-red-500 dark:bg-red-950/50 dark:text-red-300'
                      : 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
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
        id={`sw-count-${item.id}`}
        label={t.swCount}
        value={item.count}
        min={1}
        max={12}
        step={1}
        unit={t.unitHole}
        onChange={(val) => {
          const nextCount = Math.max(1, Math.round(val));
          const nextStyles: SwitchStyle[] = Array.from(
            { length: nextCount },
            (_, i) => resolvedStyles[i] ?? fallbackStyle,
          );
          onUpdate(item.id, () => ({
            ...item,
            count: nextCount,
            columns: Math.min(Math.max(1, item.columns), nextCount),
            switchStyles: nextStyles,
          }));
        }}
      />

      {count > 1 && (
        <div data-testid="per-switch-style-list" className="space-y-1.5">
          <span className="block text-[12px] font-medium text-[#4C5667] dark:text-[#94A3B8]">
            {t.switchPerItemLabel}
          </span>
          <div className="space-y-1 rounded-lg border border-[#E4E9F0] dark:border-[#253247] bg-white/70 dark:bg-[#0F141D] p-1.5">
            {resolvedStyles.map((curStyle, idx) => (
              <div
                key={idx}
                className="flex items-center gap-1.5"
              >
                <span className="w-7 text-[11px] font-mono-num font-semibold text-[#647184] dark:text-[#94A3B8] text-center shrink-0">
                  #{idx + 1}
                </span>
                <div className="grid grid-cols-3 gap-1 flex-1">
                  {(
                    [
                      { id: 'push', label: t.switchStylePushShort },
                      { id: 'selector', label: t.switchStyleSelectorShort },
                      { id: 'emergency', label: t.switchStyleEmergencyShort },
                    ] as const
                  ).map((opt) => {
                    const active = curStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`switch-item-${idx}-style-${opt.id}`}
                        onClick={() => setSingleSwitchStyle(idx, opt.id)}
                        className={`px-1.5 py-1 text-[11px] font-medium rounded border transition-colors text-center whitespace-nowrap ${
                          active
                            ? opt.id === 'emergency'
                              ? 'border-red-500 bg-red-50 text-red-700 dark:border-red-500 dark:bg-red-950/50 dark:text-red-300'
                              : 'border-[#1D5CE5] bg-[#EEF4FF] text-[#1D5CE5] dark:border-[#3B82F6] dark:bg-[#1E3A5F] dark:text-[#93C5FD]'
                            : 'border-[#DCE2EB] dark:border-[#2B374B] bg-white dark:bg-[#151B26] text-[#4B5563] dark:text-[#CBD5E1] hover:border-[#B6C2D2] dark:hover:border-[#475569]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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
              onClick={() => onUpdate(item.id, () => ({ ...item, diameter: opt.value }))}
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
      onChange={(diameter) => onUpdate(item.id, () => ({ ...item, diameter }))}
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
            onUpdate(item.id, () => ({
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
            onChange={(spacingX) => onUpdate(item.id, () => ({ ...item, spacingX }))}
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
            onChange={(spacingY) => onUpdate(item.id, () => ({ ...item, spacingY }))}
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
        onChange={(offsetX) => onUpdate(item.id, () => ({ ...item, offsetX }))}
      />
    </div>
    <DimensionInput
      id={`sw-offset-y-${item.id}`}
      label={t.posOffsetY}
      value={item.offsetY}
      min={-maxV}
      max={maxV}
      step={1}
      onChange={(offsetY) => onUpdate(item.id, () => ({ ...item, offsetY }))}
    />
    </div>
  );
};

export const CableEquipmentEditor: React.FC<BaseEditorProps<CableFaceEquipment>> = ({
  item,
  maxU,
  maxV,
  t,
  onUpdate,
}) => (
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
        onUpdate(item.id, () => ({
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
              onClick={() => onUpdate(item.id, () => ({ ...item, diameter: opt.value }))}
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
      onChange={(diameter) => onUpdate(item.id, () => ({ ...item, diameter }))}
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
            onUpdate(item.id, () => ({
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
            onChange={(spacingX) => onUpdate(item.id, () => ({ ...item, spacingX }))}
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
            onChange={(spacingY) => onUpdate(item.id, () => ({ ...item, spacingY }))}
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
      onChange={(offsetX) => onUpdate(item.id, () => ({ ...item, offsetX }))}
    />
    <DimensionInput
      id={`cb-offset-y-${item.id}`}
      label={t.posOffsetY}
      value={item.offsetY}
      min={-maxV}
      max={maxV}
      step={1}
      onChange={(offsetY) => onUpdate(item.id, () => ({ ...item, offsetY }))}
    />
  </div>
);

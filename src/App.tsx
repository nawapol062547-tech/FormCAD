import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Languages,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import {
  buildElectricalEnclosureGroup,
  buildOrganizerBoxGroup,
  disposeObject3D,
  extractSolidBodies,
  extractTriangleMeshData,
} from './cad/geometryBuilder';
import {
  buildExportBaseName,
  generateBinarySTL,
  generateStepAP214,
} from './cad/exporters';
import {
  BOX_MATERIAL_IDS,
  BOX_MATERIAL_LIST,
  BOX_MAX_DIM_MM,
  DEFAULT_BOX_PARAMS,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  DEFAULT_ENCLOSURE_PARAMS,
  ENCLOSURE_MATERIAL_IDS,
  ENCLOSURE_MATERIAL_LIST,
  MATERIAL_FINISHES,
} from './cad/presets';
import {
  computeBoxLayout,
  computeEnclosureLayout,
  estimateCabinetCost,
} from './cad/validation';
import type {
  CadConfigSnapshot,
  CameraPreset,
  DisplayMode,
  EnclosureParams,
  ExportReceipt,
  MaterialFinishId,
  ModelType,
  OrganizerBoxParams,
  ThemeMode,
} from './cad/types';
import { TRANSLATIONS, type Language } from './i18n/translations';
import {
  createDefaultDrawingMeta,
  type DrawingTitleBlockMeta,
} from './cad/enclosureDrawing';
import { CadViewport3D } from './components/CadViewport3D';
import { BoxInspector } from './components/BoxInspector';
import { DrawingPreviewModal } from './components/DrawingPreviewModal';
import { EnclosureInspector } from './components/EnclosureInspector';
import { ExportBar } from './components/ExportBar';
import { useDownloadGuard } from './hooks/useDownloadGuard';

const STORAGE_KEY = 'formcad_studio_state_v5';
const DRAWING_META_STORAGE_KEY = 'formcad_drawing_meta_v1';

interface StoredState {
  lang: Language;
  theme: ThemeMode;
  modelType: ModelType;
  enclosureMaterialId: MaterialFinishId;
  boxMaterialId: MaterialFinishId;
  showDimensions: boolean;
  box: OrganizerBoxParams;
  enclosure: EnclosureParams;
}

function safeFinite(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function safeInt(val: unknown, fallback: number, min: number, max: number): number {
  return Math.round(safeFinite(val, fallback, min, max));
}

function isValidBoxDecoration(item: unknown): item is OrganizerBoxParams['decorations'][number] {
  if (!item || typeof item !== 'object') return false;
  const d = item as Record<string, unknown>;
  return (
    typeof d.id === 'string' &&
    (d.face === 'front' || d.face === 'back' || d.face === 'left' || d.face === 'right') &&
    (d.motif === 'lotus' || d.motif === 'cloud') &&
    typeof d.enabled === 'boolean' &&
    typeof d.size === 'number' &&
    Number.isFinite(d.size) &&
    typeof d.extrusionDepth === 'number' &&
    Number.isFinite(d.extrusionDepth) &&
    typeof d.standoffDepth === 'number' &&
    Number.isFinite(d.standoffDepth) &&
    typeof d.offsetX === 'number' &&
    Number.isFinite(d.offsetX) &&
    typeof d.offsetY === 'number' &&
    Number.isFinite(d.offsetY) &&
    typeof d.rotationDeg === 'number' &&
    Number.isFinite(d.rotationDeg)
  );
}

function isValidEquipmentItem(item: unknown): item is EnclosureParams['equipment'][number] {
  if (!item || typeof item !== 'object') return false;
  const e = item as Record<string, unknown>;
  const validFace =
    e.face === 'front' ||
    e.face === 'rear' ||
    e.face === 'left' ||
    e.face === 'right' ||
    e.face === 'top' ||
    e.face === 'bottom';
  if (
    typeof e.id !== 'string' ||
    !validFace ||
    typeof e.enabled !== 'boolean' ||
    typeof e.offsetX !== 'number' ||
    !Number.isFinite(e.offsetX) ||
    typeof e.offsetY !== 'number' ||
    !Number.isFinite(e.offsetY)
  ) {
    return false;
  }
  switch (e.type) {
    case 'plc':
      return (
        (e.brand === 'seeku' || e.brand === 'keyence' || e.brand === 'custom') &&
        typeof e.presetId === 'string' &&
        typeof e.width === 'number' &&
        Number.isFinite(e.width) &&
        typeof e.height === 'number' &&
        Number.isFinite(e.height)
      );
    case 'rect':
      return (
        typeof e.width === 'number' &&
        Number.isFinite(e.width) &&
        typeof e.height === 'number' &&
        Number.isFinite(e.height) &&
        typeof e.cornerRadius === 'number' &&
        Number.isFinite(e.cornerRadius)
      );
    case 'fan':
      return (
        typeof e.presetId === 'string' &&
        typeof e.fanDiameter === 'number' &&
        Number.isFinite(e.fanDiameter) &&
        typeof e.boltPitch === 'number' &&
        Number.isFinite(e.boltPitch) &&
        typeof e.boltHoleDiameter === 'number' &&
        Number.isFinite(e.boltHoleDiameter) &&
        typeof e.count === 'number' &&
        Number.isFinite(e.count) &&
        typeof e.spacing === 'number' &&
        Number.isFinite(e.spacing)
      );
    case 'switch':
    case 'cable':
      return (
        typeof e.count === 'number' &&
        Number.isFinite(e.count) &&
        typeof e.diameter === 'number' &&
        Number.isFinite(e.diameter) &&
        typeof e.columns === 'number' &&
        Number.isFinite(e.columns) &&
        typeof e.spacingX === 'number' &&
        Number.isFinite(e.spacingX) &&
        typeof e.spacingY === 'number' &&
        Number.isFinite(e.spacingY)
      );
    default:
      return false;
  }
}

function clampLoadedBox(raw?: Partial<OrganizerBoxParams>): OrganizerBoxParams {
  const src = raw ?? {};
  const height = safeFinite(src.height, DEFAULT_BOX_PARAMS.height, 25, BOX_MAX_DIM_MM);
  const bottomThickness = safeFinite(
    src.bottomThickness,
    DEFAULT_BOX_PARAMS.bottomThickness,
    0.8,
    15,
  );
  const maxDividerOffset = Math.max(0, Math.floor(height - bottomThickness - 10));

  return {
    width: safeFinite(src.width, DEFAULT_BOX_PARAMS.width, 60, BOX_MAX_DIM_MM),
    depth: safeFinite(src.depth, DEFAULT_BOX_PARAMS.depth, 60, BOX_MAX_DIM_MM),
    height,
    wallThickness: safeFinite(src.wallThickness, DEFAULT_BOX_PARAMS.wallThickness, 0.8, 12),
    bottomThickness,
    dividerThickness: safeFinite(
      src.dividerThickness,
      DEFAULT_BOX_PARAMS.dividerThickness,
      1.0,
      8,
    ),
    dividerHeightOffset: safeFinite(
      src.dividerHeightOffset,
      DEFAULT_BOX_PARAMS.dividerHeightOffset,
      0,
      maxDividerOffset,
    ),
    cornerFillet: safeFinite(src.cornerFillet, DEFAULT_BOX_PARAMS.cornerFillet, 0, 25),
    baseChamfer: safeFinite(src.baseChamfer, DEFAULT_BOX_PARAMS.baseChamfer, 0, 12),
    columns: safeInt(src.columns, DEFAULT_BOX_PARAMS.columns, 1, 8),
    rows: safeInt(src.rows, DEFAULT_BOX_PARAMS.rows, 1, 6),
    decorations: Array.isArray(src.decorations)
      ? src.decorations.filter(isValidBoxDecoration)
      : [],
  };
}

function normalizeLoadedEnclosure(raw?: Partial<EnclosureParams>): EnclosureParams {
  const src = raw ?? {};
  const rearDoorMode =
    src.rearDoorMode === 'single' ||
    src.rearDoorMode === 'double' ||
    src.rearDoorMode === 'none' ||
    src.rearDoorMode === 'auto'
      ? src.rearDoorMode
      : 'auto';
  const rearDoorHingeSide = src.rearDoorHingeSide === 'left' ? 'left' : 'right';
  const rearDoorHandleType =
    src.rearDoorHandleType === 't_handle' ||
    src.rearDoorHandleType === 'cam_lock' ||
    src.rearDoorHandleType === 'none' ||
    src.rearDoorHandleType === 'swing_handle'
      ? src.rearDoorHandleType
      : 'swing_handle';
  return {
    width: safeFinite(src.width, DEFAULT_ENCLOSURE_PARAMS.width, 160, 800),
    height: safeFinite(src.height, DEFAULT_ENCLOSURE_PARAMS.height, 160, 800),
    depth: safeFinite(src.depth, DEFAULT_ENCLOSURE_PARAMS.depth, 80, 450),
    wallThickness: safeFinite(
      src.wallThickness,
      DEFAULT_ENCLOSURE_PARAMS.wallThickness,
      1.0,
      8.0,
    ),
    edgeFillet: safeFinite(src.edgeFillet, DEFAULT_CABINET_EDGE_FILLET_MM, 0, 12),
    rearCoverThickness: safeFinite(
      src.rearCoverThickness,
      DEFAULT_ENCLOSURE_PARAMS.rearCoverThickness,
      10,
      40,
    ),
    includeRearCoverInExport:
      typeof src.includeRearCoverInExport === 'boolean'
        ? src.includeRearCoverInExport
        : DEFAULT_ENCLOSURE_PARAMS.includeRearCoverInExport,
    rearDoorMode,
    rearDoorHingeSide,
    rearDoorHandleType,
    equipment: Array.isArray(src.equipment)
      ? src.equipment.filter(isValidEquipmentItem)
      : DEFAULT_ENCLOSURE_PARAMS.equipment.map((e) => ({ ...e })),
  };
}

function loadInitialState(): StoredState {
  const defaults: StoredState = {
    lang: 'th',
    theme: 'light',
    modelType: 'electrical_enclosure',
    enclosureMaterialId: 'a5052',
    boxMaterialId: 'pla',
    showDimensions: true,
    box: { ...DEFAULT_BOX_PARAMS },
    enclosure: normalizeLoadedEnclosure(),
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    const encMat =
      parsed.enclosureMaterialId && ENCLOSURE_MATERIAL_IDS.includes(parsed.enclosureMaterialId)
        ? parsed.enclosureMaterialId
        : 'a5052';
    const boxMat =
      parsed.boxMaterialId && BOX_MATERIAL_IDS.includes(parsed.boxMaterialId)
        ? parsed.boxMaterialId
        : 'pla';
    return {
      lang: parsed.lang === 'en' || parsed.lang === 'th' ? parsed.lang : 'th',
      theme: parsed.theme === 'dark' || parsed.theme === 'light' ? parsed.theme : 'light',
      modelType:
        parsed.modelType === 'organizer_box' ||
        parsed.modelType === 'electrical_enclosure'
          ? parsed.modelType
          : 'electrical_enclosure',
      enclosureMaterialId: encMat,
      boxMaterialId: boxMat,
      showDimensions: typeof parsed.showDimensions === 'boolean' ? parsed.showDimensions : true,
      box: clampLoadedBox(parsed.box),
      enclosure: normalizeLoadedEnclosure(parsed.enclosure),
    };
  } catch {
    return defaults;
  }
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function loadInitialDrawingMeta(materialId: MaterialFinishId): DrawingTitleBlockMeta {
  const defaults = createDefaultDrawingMeta(materialId);
  try {
    const raw = window.localStorage.getItem(DRAWING_META_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DrawingTitleBlockMeta>;
    return {
      ...defaults,
      ...parsed,
      sheetSize: parsed.sheetSize === 'A3' ? 'A3' : 'A4',
      quantity:
        typeof parsed.quantity === 'number' && Number.isFinite(parsed.quantity)
          ? Math.max(1, Math.round(parsed.quantity))
          : defaults.quantity,
    };
  } catch {
    return defaults;
  }
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [lang, setLang] = useState<Language>(initial.lang);
  const [theme, setTheme] = useState<ThemeMode>(initial.theme);
  const [modelType, setModelType] = useState<ModelType>(initial.modelType);
  const [enclosureMaterialId, setEnclosureMaterialId] = useState<MaterialFinishId>(
    initial.enclosureMaterialId,
  );
  const [boxMaterialId, setBoxMaterialId] = useState<MaterialFinishId>(
    initial.boxMaterialId,
  );
  const [showDimensions, setShowDimensions] = useState<boolean>(initial.showDimensions);
  const [boxParams, setBoxParams] = useState<OrganizerBoxParams>(initial.box);
  const [enclosureParams, setEnclosureParams] = useState<EnclosureParams>(
    initial.enclosure,
  );

  const [displayMode, setDisplayMode] = useState<DisplayMode>('solid_edges');
  const [showPreviewHardware, setShowPreviewHardware] = useState(true);
  const [doorAngleDeg, setDoorAngleDeg] = useState(0);
  const [manualEditMode, setManualEditMode] = useState(false);
  const [focusCameraRequest, setFocusCameraRequest] = useState<{
    preset: CameraPreset;
    seq: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ExportReceipt | null>(null);
  const [isDrawingOpen, setIsDrawingOpen] = useState(false);
  const [drawingMeta, setDrawingMeta] = useState<DrawingTitleBlockMeta>(() =>
    loadInitialDrawingMeta(initial.enclosureMaterialId),
  );

  const t = TRANSLATIONS[lang];

  // Active model-specific material & list (Enclosure: A5052/SUS304/SS400, Box: ABS/PLA/Acrylic)
  const availableMaterials =
    modelType === 'organizer_box' ? BOX_MATERIAL_LIST : ENCLOSURE_MATERIAL_LIST;
  const activeMaterialId =
    modelType === 'organizer_box' ? boxMaterialId : enclosureMaterialId;

  const handleSelectMaterial = (id: MaterialFinishId) => {
    if (modelType === 'organizer_box') {
      if (BOX_MATERIAL_IDS.includes(id)) setBoxMaterialId(id);
    } else {
      if (ENCLOSURE_MATERIAL_IDS.includes(id)) setEnclosureMaterialId(id);
    }
  };

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === 'th'
        ? 'FormCAD Studio — ออกแบบโมเดล 3 มิติเชิงวิศวกรรม'
        : 'FormCAD Studio — Parametric 3D Engineering CAD';
  }, [lang]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    setLastReceipt(null);
    setExportError(null);
  }, [modelType, boxParams, enclosureParams, boxMaterialId, enclosureMaterialId]);

  useEffect(() => {
    try {
      const payload: StoredState = {
        lang,
        theme,
        modelType,
        enclosureMaterialId,
        boxMaterialId,
        showDimensions,
        box: boxParams,
        enclosure: enclosureParams,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    lang,
    theme,
    modelType,
    enclosureMaterialId,
    boxMaterialId,
    showDimensions,
    boxParams,
    enclosureParams,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAWING_META_STORAGE_KEY, JSON.stringify(drawingMeta));
    } catch {
      // Ignore storage quota errors
    }
  }, [drawingMeta]);

  const boxLayout = useMemo(
    () => computeBoxLayout(boxParams, boxMaterialId),
    [boxParams, boxMaterialId],
  );

  const enclosureLayout = useMemo(
    () => computeEnclosureLayout(enclosureParams, enclosureMaterialId),
    [enclosureParams, enclosureMaterialId],
  );

  const cabinetCostEstimate = useMemo(
    () => estimateCabinetCost(enclosureParams, enclosureLayout, enclosureMaterialId),
    [enclosureParams, enclosureLayout, enclosureMaterialId],
  );

  const activeIssues =
    modelType === 'organizer_box' ? boxLayout.issues : enclosureLayout.issues;
  const hasErrors = activeIssues.some((i) => i.severity === 'error');
  const activeMaterial = MATERIAL_FINISHES[activeMaterialId];
  const activeMaterialLabel =
    lang === 'th' ? activeMaterial.labelTh : activeMaterial.labelEn;

  const activeSummaryText =
    modelType === 'organizer_box'
      ? t.summaryBox(
          boxParams.width,
          boxParams.depth,
          boxParams.height,
          boxLayout.totalCompartments,
          boxParams.columns,
          boxParams.rows,
        )
      : t.summaryEnclosure(
          enclosureParams.width,
          enclosureParams.height,
          enclosureParams.depth,
          enclosureLayout.totalPlcCount,
          enclosureLayout.totalRectCount,
          enclosureLayout.totalFanCount,
          enclosureLayout.totalSwitchCount,
          enclosureLayout.totalCableCount,
        );

  const snapshot: CadConfigSnapshot = useMemo(
    () => ({
      modelType,
      materialId: activeMaterialId,
      box: boxParams,
      enclosure: enclosureParams,
    }),
    [modelType, activeMaterialId, boxParams, enclosureParams],
  );

  const exportBaseName = useMemo(() => buildExportBaseName(snapshot), [snapshot]);
  const modelSignature = useMemo(
    () =>
      JSON.stringify({
        modelType,
        materialId: activeMaterialId,
        params: modelType === 'organizer_box' ? boxParams : enclosureParams,
      }),
    [modelType, activeMaterialId, boxParams, enclosureParams],
  );

  const downloadGuard = useDownloadGuard(t);
  const { disarm: disarmDownload } = downloadGuard;

  useEffect(() => {
    disarmDownload();
  }, [modelSignature, disarmDownload]);

  const handleResetActiveModel = () => {
    if (modelType === 'organizer_box') {
      setBoxParams({ ...DEFAULT_BOX_PARAMS });
      setBoxMaterialId('pla');
    } else {
      setEnclosureParams(normalizeLoadedEnclosure());
      setEnclosureMaterialId('a5052');
      setDoorAngleDeg(0);
    }
    setFocusCameraRequest((prev) => ({ preset: 'iso', seq: (prev?.seq ?? 0) + 1 }));
    setLastReceipt(null);
    setExportError(null);
  };

  const handleFocusFaceCamera = (preset: CameraPreset) => {
    setFocusCameraRequest((prev) => ({ preset, seq: (prev?.seq ?? 0) + 1 }));
  };

  const executeExportStep = async (): Promise<boolean> => {
    setIsExporting(true);
    setExportError(null);
    try {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      const cadGroup =
        modelType === 'organizer_box'
          ? buildOrganizerBoxGroup(boxParams, activeMaterialId, {
              includeAnalyticBrep: true,
              includeEdges: false,
            })
          : buildElectricalEnclosureGroup(enclosureParams, activeMaterialId, {
              showPreviewHardware: false,
              includeAnalyticBrep: true,
              includeEdges: false,
            });
      const solidBodies = extractSolidBodies(cadGroup);
      disposeObject3D(cadGroup);

      const triangleCount = solidBodies.reduce(
        (sum, body) => sum + body.mesh.triangleCount,
        0,
      );

      const desc =
        modelType === 'organizer_box'
          ? `FDM 3D-Printed Organizer Box ${boxParams.width}x${boxParams.depth}x${boxParams.height}mm (${boxParams.columns}x${boxParams.rows}, C${boxParams.baseChamfer})`
          : `Sheet-Metal Bent Control Box ${enclosureParams.width}x${enclosureParams.height}x${enclosureParams.depth}mm (t${enclosureParams.wallThickness}, Bend R${enclosureParams.edgeFillet ?? 2}, ${!enclosureLayout.hasRearDoor ? 'Open Back' : enclosureLayout.isDoubleDoor ? 'Double Door' : 'Single Door'})`;

      const stepContent = generateStepAP214(solidBodies, exportBaseName, desc);
      const filename = `${exportBaseName}.step`;
      const blob = new Blob([stepContent], { type: 'application/step;charset=utf-8' });
      triggerBrowserDownload(blob, filename);

      const exportedAtMs = Date.now();
      setLastReceipt({
        format: 'step',
        filename,
        byteLength: blob.size,
        triangleCount,
        timestamp: new Date(exportedAtMs).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-US'),
        exportedAtMs,
        note: t.receiptStepNote,
      });
      return true;
    } catch (err) {
      setLastReceipt(null);
      setExportError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setIsExporting(false);
    }
  };

  const executeExportStl = async (): Promise<boolean> => {
    setIsExporting(true);
    setExportError(null);
    try {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      const cadGroup = buildOrganizerBoxGroup(boxParams, boxMaterialId, {
        includeAnalyticBrep: false,
        includeEdges: false,
      });
      const meshData = extractTriangleMeshData(cadGroup);
      disposeObject3D(cadGroup);

      const stlBytes = generateBinarySTL(meshData, exportBaseName);
      const filename = `${exportBaseName}.stl`;
      const blob = new Blob([stlBytes.buffer as ArrayBuffer], {
        type: 'application/octet-stream',
      });
      triggerBrowserDownload(blob, filename);

      const exportedAtMs = Date.now();
      setLastReceipt({
        format: 'stl',
        filename,
        byteLength: blob.size,
        triangleCount: meshData.triangleCount,
        timestamp: new Date(exportedAtMs).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-US'),
        exportedAtMs,
        note: t.receiptStlNote,
      });
      return true;
    } catch (err) {
      setLastReceipt(null);
      setExportError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setIsExporting(false);
    }
  };

  const stepDownloadedCount = downloadGuard.getRecord('step', modelSignature)?.count ?? 0;
  const stlDownloadedCount = downloadGuard.getRecord('stl', modelSignature)?.count ?? 0;

  const requestExportStep = (buttonId: 'header-step' | 'bar-step') => {
    void downloadGuard.triggerGuardedDownload({
      buttonId,
      format: 'step',
      signature: modelSignature,
      label: t.downloadStepShort,
      filename: `${exportBaseName}.step`,
      onExecute: executeExportStep,
    });
  };

  const requestExportStl = () => {
    void downloadGuard.triggerGuardedDownload({
      buttonId: 'bar-stl',
      format: 'stl',
      signature: modelSignature,
      label: t.downloadStlPrimary,
      filename: `${exportBaseName}.stl`,
      onExecute: executeExportStl,
    });
  };

  return (
    <div
      className="min-h-screen lg:h-screen flex flex-col bg-[#F4F5F7] dark:bg-[#0B0D12] text-[#14171F] dark:text-[#ECEFF4] lg:overflow-hidden transition-colors"
      data-lang={lang}
      data-theme={theme}
    >
      {/* Minimalist 3-Zone Top Bar */}
      <header className="h-[56px] shrink-0 bg-white dark:bg-[#11141B] border-b border-black/[0.06] dark:border-white/[0.08] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-8">
        {/* Zone 1: Quiet Precision Brand Wordmark */}
        <span className="font-display text-[15px] sm:text-[17px] font-semibold tracking-[-0.02em] text-[#14171F] dark:text-[#F3F4F6] whitespace-nowrap shrink-0">
          FormCAD<span className="hidden sm:inline font-normal text-[#6B7280] dark:text-[#8E96A8]"> Studio</span>
        </span>

        {/* Zone 2: Serene Single-Line Navigation */}
        <nav
          aria-label="Model navigation"
          className="flex items-center gap-3.5 sm:gap-8"
        >
          <button
            type="button"
            data-testid="nav-enclosure"
            onClick={() => {
              setModelType('electrical_enclosure');
              setLastReceipt(null);
            }}
            aria-current={modelType === 'electrical_enclosure' ? 'page' : undefined}
            className={`relative py-3.5 text-[13px] sm:text-[14.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              modelType === 'electrical_enclosure'
                ? 'text-[#14171F] dark:text-[#F3F4F6]'
                : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
            }`}
          >
            <span className="sm:hidden">{t.navEnclosureShort}</span>
            <span className="hidden sm:inline">{t.navEnclosure}</span>
            {modelType === 'electrical_enclosure' && (
              <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#14171F] dark:bg-[#F3F4F6]" />
            )}
          </button>

          <button
            type="button"
            data-testid="nav-box"
            onClick={() => {
              setModelType('organizer_box');
              setLastReceipt(null);
            }}
            aria-current={modelType === 'organizer_box' ? 'page' : undefined}
            className={`relative py-3.5 text-[13px] sm:text-[14.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              modelType === 'organizer_box'
                ? 'text-[#14171F] dark:text-[#F3F4F6]'
                : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
            }`}
          >
            <span className="sm:hidden">{t.navBoxShort}</span>
            <span className="hidden sm:inline">{t.navBox}</span>
            {modelType === 'organizer_box' && (
              <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#14171F] dark:bg-[#F3F4F6]" />
            )}
          </button>

          <button
            type="button"
            onClick={handleResetActiveModel}
            className="hidden md:inline-block py-3.5 text-[14px] font-normal text-[#8A92A3] dark:text-[#6E7789] hover:text-[#14171F] dark:hover:text-[#F3F4F6] transition-colors whitespace-nowrap shrink-0"
          >
            {t.navReset}
          </button>
        </nav>

        {/* Zone 3: Understated Ghost Utilities + Sleek Monochrome Export CTA */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="theme-toggle"
            onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            aria-label={theme === 'light' ? t.themeToDarkAria : t.themeToLightAria}
            title={theme === 'light' ? t.themeToDarkAria : t.themeToLightAria}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#555E6F] dark:text-[#9CA3B5] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#14171F] dark:hover:text-[#F3F4F6] transition-colors whitespace-nowrap shrink-0"
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4 text-amber-400" />
            )}
            <span className="hidden sm:inline">
              {theme === 'light' ? t.themeDarkLabel : t.themeLightLabel}
            </span>
          </button>

          <button
            type="button"
            data-testid="lang-toggle"
            onClick={() => setLang((prev) => (prev === 'th' ? 'en' : 'th'))}
            aria-label={t.langToggleAria}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#555E6F] dark:text-[#9CA3B5] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#14171F] dark:hover:text-[#F3F4F6] transition-colors whitespace-nowrap shrink-0"
          >
            <Languages className="w-4 h-4" />
            <span className="font-mono-num">
              {lang === 'th' ? 'EN' : 'ไทย'}
            </span>
          </button>

          {(() => {
            const headerArmed = downloadGuard.armedButtonId === 'header-step';
            const headerClass = headerArmed
              ? stepDownloadedCount > 0
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'bg-[#1D5CE5] hover:bg-[#174BC2] text-white'
              : 'bg-[#14171F] hover:bg-[#262B38] dark:bg-[#F3F4F6] dark:hover:bg-white text-white dark:text-[#0B0D12]';
            const headerLabel = headerArmed
              ? stepDownloadedCount > 0
                ? t.alreadyDownloadedShort
                : `${t.confirmDownloadPrefix} .STEP`
              : t.ctaExport;
            return (
              <button
                type="button"
                data-testid="header-export-step-btn"
                data-confirm-armed={headerArmed ? 'true' : 'false'}
                data-downloaded-count={stepDownloadedCount}
                disabled={isExporting}
                onClick={() => requestExportStep('header-step')}
                className={`ml-1 inline-flex items-center gap-1.5 rounded-lg px-3 sm:px-3.5 py-1.5 text-[13px] font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 ${headerClass}`}
              >
                {stepDownloadedCount > 0 && !headerArmed ? (
                  <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" />
                )}
                <span className="sm:hidden">{headerArmed ? `${t.confirmDownloadPrefix}` : t.ctaExportShort}</span>
                <span className="hidden sm:inline">{headerLabel}</span>
              </button>
            );
          })()}
        </div>
      </header>

      {/* Main Split Parametric CAD Workspace */}
      <main className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left/Center Unobstructed 3D CAD Studio Viewport */}
        <section
          aria-label="3D CAD Viewport"
          className="h-[46vh] min-h-[340px] lg:h-full lg:flex-1 flex flex-col min-w-0"
        >
          <CadViewport3D
            lang={lang}
            theme={theme}
            t={t}
            modelType={modelType}
            boxParams={boxParams}
            enclosureParams={enclosureParams}
            materialId={activeMaterialId}
            availableMaterials={availableMaterials}
            onMaterialChange={handleSelectMaterial}
            displayMode={displayMode}
            onDisplayModeChange={setDisplayMode}
            showDimensions={showDimensions}
            onToggleDimensions={() => setShowDimensions((v) => !v)}
            showPreviewHardware={showPreviewHardware}
            onTogglePreviewHardware={() => setShowPreviewHardware((v) => !v)}
            doorAngleDeg={doorAngleDeg}
            onDoorAngleChange={setDoorAngleDeg}
            manualEditMode={manualEditMode}
            onToggleManualEdit={() => setManualEditMode((v) => !v)}
            onUpdateEnclosureParams={setEnclosureParams}
            focusCameraRequest={focusCameraRequest}
            summaryText={activeSummaryText}
            issueCount={activeIssues.length}
            hasErrors={hasErrors}
          />
        </section>

        {/* Right Minimalist Parametric Inspector */}
        <aside
          aria-label="Engineering Parameter Inspector"
          className="w-full lg:w-[412px] xl:w-[432px] shrink-0 bg-white dark:bg-[#11141B] border-t lg:border-t-0 lg:border-l border-black/[0.06] dark:border-white/[0.08] flex flex-col lg:h-full min-h-0"
        >
          {/* Inspector Header */}
          <div className="px-5 pt-4 pb-3.5 border-b border-black/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <h1 className="text-[16px] font-semibold tracking-[-0.01em] text-[#14171F] dark:text-[#F3F4F6]">
                {modelType === 'organizer_box'
                  ? t.boxInspectorTitle
                  : t.enclosureInspectorTitle}
              </h1>
              <p className="text-[12.5px] text-[#7B8392] dark:text-[#8E96A8] mt-0.5 truncate">
                {modelType === 'organizer_box'
                  ? t.boxInspectorSubtitle
                  : t.enclosureInspectorSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetActiveModel}
              className="md:hidden text-[13px] font-medium text-[#555E6F] dark:text-[#9CA3B5] hover:underline whitespace-nowrap shrink-0"
            >
              {t.navResetShort}
            </button>
          </div>

          {/* Scrollable Parameter Form + Material Picker + Unboxed DFM Status */}
          <div className="flex-1 overflow-y-auto cad-scroll px-5 py-4 space-y-5">
            {/* Minimalist Manufacturing Process & Live DFM Status */}
            <div className="space-y-2">
              <div
                data-testid="manufacturing-process-note"
                className="text-[13px] font-medium text-[#555E6F] dark:text-[#9CA3B5]"
              >
                {modelType === 'organizer_box'
                  ? t.boxProcessLabel
                  : t.enclosureProcessLabel(
                      enclosureParams.wallThickness,
                      enclosureParams.edgeFillet ?? 2,
                    )}
              </div>

              {activeIssues.length > 0 ? (
                <div
                  role="alert"
                  data-testid="dfm-issues"
                  className={`rounded-lg border px-3.5 py-2.5 space-y-1.5 text-[13px] ${
                    hasErrors
                      ? 'border-red-500/20 bg-red-500/[0.05] text-red-700 dark:text-red-300'
                      : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {hasErrors ? (
                      <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
                    )}
                    <span>{t.dfmTitle(activeIssues.length)}</span>
                  </div>
                  <ul className="space-y-1 pl-5 list-disc leading-snug opacity-90">
                    {activeIssues.map((issue, idx) => {
                      const baseText = t.issueMessage(issue.code, issue.message);
                      const text =
                        lang === 'en' && issue.face
                          ? `${t.faceFullName[issue.face]}: ${baseText}`
                          : baseText;
                      return (
                        <li
                          key={issue.face ? `${issue.code}:${issue.face}` : `${issue.code}:${idx}`}
                        >
                          {text}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div
                  data-testid="dfm-ok"
                  className="flex items-center gap-2 text-[13px] text-emerald-700 dark:text-emerald-400"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 opacity-85" />
                  <span>{t.dfmOk}</span>
                </div>
              )}
            </div>

            {/* Minimalist Segmented 3-Material Selector */}
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[13px] font-medium text-[#6B7280] dark:text-[#8E96A8]">
                  {t.materialSectionLabel}
                </h2>
                <span className="text-xs font-mono-num text-[#8A92A3] dark:text-[#6E7789] whitespace-nowrap">
                  {activeMaterial.densityGcm3.toFixed(2)} g/cm³
                </span>
              </div>
              <div
                className="grid grid-cols-3 gap-1.5 rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-1"
                role="group"
                aria-label={t.materialSectionLabel}
                data-testid="material-selector"
              >
                {availableMaterials.map((mat) => {
                  const active = activeMaterialId === mat.id;
                  return (
                    <button
                      key={mat.id}
                      type="button"
                      data-testid={`material-btn-${mat.id}`}
                      onClick={() => handleSelectMaterial(mat.id)}
                      aria-pressed={active}
                      title={lang === 'th' ? mat.labelTh : mat.labelEn}
                      className={`flex items-center justify-center gap-2 rounded-md px-2 py-2 text-[13px] font-medium transition-all ${
                        active
                          ? 'bg-white dark:bg-[#242A37] text-[#14171F] dark:text-[#F3F4F6] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-[#F3F4F6]'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-black/15 dark:border-white/20 block shrink-0"
                        style={{
                          background: mat.transparent
                            ? 'linear-gradient(135deg, #E8F6FE 0%, #9AD0EC 100%)'
                            : mat.color,
                        }}
                      />
                      <span className="font-mono-num text-[12.5px] font-medium leading-none">
                        {mat.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <hr className="border-black/[0.06] dark:border-white/[0.07]" />

            {modelType === 'organizer_box' ? (
              <BoxInspector
                lang={lang}
                t={t}
                params={boxParams}
                layout={boxLayout}
                onFocusFaceCamera={handleFocusFaceCamera}
                onChange={setBoxParams}
              />
            ) : (
              <EnclosureInspector
                lang={lang}
                t={t}
                params={enclosureParams}
                layout={enclosureLayout}
                doorAngleDeg={doorAngleDeg}
                onDoorAngleChange={setDoorAngleDeg}
                onFocusFaceCamera={handleFocusFaceCamera}
                onChange={setEnclosureParams}
              />
            )}
          </div>

          {/* Pinned Export Bar: STEP + STL for Box, STEP + Cost Estimate for Cabinet */}
          <ExportBar
            lang={lang}
            t={t}
            massKg={
              modelType === 'organizer_box'
                ? boxLayout.massKg
                : enclosureLayout.massKg
            }
            volumeCm3={
              modelType === 'organizer_box'
                ? boxLayout.volumeCm3
                : enclosureLayout.volumeCm3
            }
            surfaceAreaCm2={
              modelType === 'organizer_box'
                ? boxLayout.surfaceAreaCm2
                : enclosureLayout.surfaceAreaCm2
            }
            materialLabel={activeMaterialLabel}
            cabinetCostEstimate={
              modelType === 'electrical_enclosure' ? cabinetCostEstimate : null
            }
            hasErrors={hasErrors}
            isExporting={isExporting}
            exportError={exportError}
            lastReceipt={lastReceipt}
            showStlOption={modelType === 'organizer_box'}
            showDrawingOption={modelType === 'electrical_enclosure'}
            onExportStep={() => requestExportStep('bar-step')}
            onExportStl={requestExportStl}
            onOpenDrawing={() => setIsDrawingOpen(true)}
            stepArmed={downloadGuard.armedButtonId === 'bar-step'}
            stlArmed={downloadGuard.armedButtonId === 'bar-stl'}
            stepDownloadedCount={stepDownloadedCount}
            stlDownloadedCount={stlDownloadedCount}
          />
        </aside>
      </main>

      {downloadGuard.toast && (
        <div
          role="status"
          data-testid="download-toast"
          data-tone={downloadGuard.toast.tone}
          className={`fixed top-[66px] right-4 z-50 max-w-[min(420px,calc(100vw-2rem))] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] font-medium shadow-lg backdrop-blur-md ${
            downloadGuard.toast.tone === 'warning'
              ? 'border-amber-500/40 bg-amber-950/92 text-amber-100'
              : downloadGuard.toast.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/92 text-emerald-100'
                : 'border-white/15 bg-[#14171F]/95 text-white'
          }`}
        >
          {downloadGuard.toast.tone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          ) : downloadGuard.toast.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Download className="w-4 h-4 text-[#60A5FA] shrink-0" />
          )}
          <span className="leading-snug">{downloadGuard.toast.message}</span>
          <button
            type="button"
            onClick={downloadGuard.dismissToast}
            aria-label="Dismiss notification"
            className="p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {modelType === 'electrical_enclosure' && (
        <DrawingPreviewModal
          isOpen={isDrawingOpen}
          onClose={() => setIsDrawingOpen(false)}
          lang={lang}
          t={t}
          params={enclosureParams}
          layout={enclosureLayout}
          materialId={enclosureMaterialId}
          exportBaseName={exportBaseName}
          meta={drawingMeta}
          onMetaChange={setDrawingMeta}
        />
      )}
    </div>
  );
}

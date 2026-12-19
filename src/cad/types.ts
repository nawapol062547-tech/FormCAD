import type { AnalyticBrepSolid } from './analyticBrep';

export type ModelType = 'organizer_box' | 'electrical_enclosure';

export type PlcBrand = 'seeku' | 'keyence' | 'custom';

export type CabinetFaceId = 'front' | 'rear' | 'left' | 'right' | 'top' | 'bottom';

export type RearDoorMode = 'auto' | 'single' | 'double' | 'none';

export type RearDoorHingeSide = 'left' | 'right';

export type RearDoorHandleType = 'swing_handle' | 't_handle' | 'cam_lock' | 'none';

export type FaceEquipmentType = 'plc' | 'switch' | 'cable' | 'rect' | 'fan';

export type ThemeMode = 'light' | 'dark';

export type MaterialFinishId =
  | 'a5052'
  | 'sus304'
  | 'ss400'
  | 'abs'
  | 'pla'
  | 'acrylic';

export type DisplayMode = 'solid_edges' | 'solid' | 'wireframe' | 'xray';

export type CameraPreset = 'iso' | 'front' | 'rear' | 'side' | 'left' | 'top' | 'bottom';

export type ExportFormat = 'step' | 'stl';

export interface MaterialFinish {
  id: MaterialFinishId;
  labelTh: string;
  labelEn: string;
  shortLabel: string;
  color: string;
  roughness: number;
  metalness: number;
  densityGcm3: number; // g/cm^3 for accurate engineering mass estimation
  transparent?: boolean;
  opacity?: number;
}

export interface PlcModelPreset {
  id: string;
  brand: PlcBrand;
  name: string;
  screenSizeLabel: string;
  cutoutWidth: number; // mm
  cutoutHeight: number; // mm
  bezelWidth: number; // mm
  bezelHeight: number; // mm
}

export interface FanModelPreset {
  id: string;
  name: string;
  frameSizeMm: number;
  cutoutDiameter: number; // main center hole Ø mm
  boltPitch: number; // square center-to-center distance mm
  boltHoleDiameter: number; // corner screw hole Ø mm
}

export type BoxWallFaceId = 'front' | 'back' | 'left' | 'right';

export type BoxDecorationMotif = 'lotus' | 'cloud';

export interface BoxWallDecoration {
  id: string;
  face: BoxWallFaceId;
  motif: BoxDecorationMotif;
  enabled: boolean;
  size: number; // overall motif width/diameter in mm
  extrusionDepth: number; // 3D relief height in mm
  standoffDepth: number; // drawer-handle stem depth in mm (0 = flat embossed relief)
  offsetX: number; // horizontal offset along wall (mm)
  offsetY: number; // vertical offset from wall center (mm)
  rotationDeg: number; // rotation around outward wall normal (deg)
}

export interface OrganizerBoxParams {
  width: number; // X outer mm (max 340)
  depth: number; // Z outer mm (max 340)
  height: number; // Y outer mm (max 340)
  wallThickness: number; // mm
  bottomThickness: number; // mm
  dividerThickness: number; // mm
  dividerHeightOffset: number; // mm below top rim (0 = flush)
  cornerFillet: number; // outer vertical corner fillet radius mm
  baseChamfer: number; // 45-deg bottom base chamfer mm
  columns: number; // compartments along X
  rows: number; // compartments along Z
  decorations: BoxWallDecoration[]; // 3D embossed / drawer-handle motifs on side walls
}

export interface PlcFaceEquipment {
  id: string;
  type: 'plc';
  face: CabinetFaceId;
  enabled: boolean;
  brand: PlcBrand;
  presetId: string;
  width: number; // nominal screen cutout width along face U (mm)
  height: number; // nominal screen cutout height along face V (mm)
  clearance?: number; // extra mounting clearance added to width & height (default +3 mm)
  offsetX: number; // horizontal offset from face center U (- left, + right)
  offsetY: number; // vertical offset from face center V (- down, + up)
}

export type SwitchStyle = 'push' | 'selector' | 'emergency';
export type FanFilterStyle = 'fan_only' | 'fan_with_filter' | 'air_filter_only';

export interface SwitchFaceEquipment {
  id: string;
  type: 'switch';
  face: CabinetFaceId;
  enabled: boolean;
  switchStyle?: SwitchStyle; // default/bulk style: 'push' (default), 'selector', or 'emergency'
  switchStyles?: SwitchStyle[]; // per-switch style override for each hole (index 0..count-1)
  count: number; // 1..12
  diameter: number; // mm (16, 22, 30 or custom)
  columns: number; // switches per row
  spacingX: number; // horizontal pitch along U (mm)
  spacingY: number; // vertical pitch along V (mm)
  offsetX: number; // horizontal left(-)/right(+) position from face center U (mm)
  offsetY: number; // vertical down(-)/up(+) position from face center V (mm)
}

export interface CableFaceEquipment {
  id: string;
  type: 'cable';
  face: CabinetFaceId;
  enabled: boolean;
  count: number; // 1..8
  diameter: number; // mm (15.2, 20.5, 25.5, 32.5 or custom)
  columns: number; // holes per row along U
  spacingX: number; // pitch along U (mm)
  spacingY: number; // pitch along V (mm)
  offsetX: number; // horizontal left(-)/right(+) position from face center U (mm)
  offsetY: number; // vertical down(-)/up(+) position from face center V (mm)
}

export interface RectCutoutFaceEquipment {
  id: string;
  type: 'rect';
  face: CabinetFaceId;
  enabled: boolean;
  width: number; // cutout width along face U (mm)
  height: number; // cutout height along face V (mm)
  cornerRadius: number; // inner corner radius (mm)
  offsetX: number; // horizontal left(-)/right(+) position from face center U (mm)
  offsetY: number; // vertical down(-)/up(+) position from face center V (mm)
}

export interface FanFaceEquipment {
  id: string;
  type: 'fan';
  face: CabinetFaceId;
  enabled: boolean;
  presetId: string;
  filterStyle?: FanFilterStyle; // 'fan_only' | 'fan_with_filter' | 'air_filter_only' (MISUMI E-SFG)
  fanDiameter: number; // center circular cutout Ø (mm)
  boltPitch: number; // 4-corner bolt hole pitch (mm)
  boltHoleDiameter: number; // mounting screw hole Ø (mm)
  count: number; // 1..4 fans
  spacing: number; // center-to-center pitch when count > 1 (mm)
  offsetX: number; // horizontal left(-)/right(+) position from face center U (mm)
  offsetY: number; // vertical down(-)/up(+) position from face center V (mm)
}

export type FaceEquipmentItem =
  | PlcFaceEquipment
  | SwitchFaceEquipment
  | CableFaceEquipment
  | RectCutoutFaceEquipment
  | FanFaceEquipment;

export interface EnclosureParams {
  width: number; // X outer mm
  height: number; // Y outer mm
  depth: number; // Z outer mm
  wallThickness: number; // sheet metal thickness mm
  edgeFillet: number; // outer cabinet edge fillet radius mm (default 2)
  rearCoverThickness: number; // rear door thickness mm
  includeRearCoverInExport: boolean;
  rearDoorMode?: RearDoorMode; // 'auto' (>500mm double), 'single', 'double', or 'none'
  rearDoorHingeSide?: RearDoorHingeSide; // single door hinge side when viewed from rear ('right' default, or 'left')
  rearDoorHandleType?: RearDoorHandleType; // rear door handle/latch preview style ('swing_handle' default)
  equipment: FaceEquipmentItem[];
}

export interface Hole2D {
  x: number; // U coordinate relative to face center
  y: number; // V coordinate relative to face center
  diameter: number;
  label: string;
  kind: 'switch' | 'cable' | 'fan' | 'fan_bolt';
  equipmentId: string;
  switchStyle?: SwitchStyle;
  filterStyle?: FanFilterStyle;
  boltPitch?: number;
}

export interface RectCutout2D {
  centerX: number; // U coordinate relative to face center
  centerY: number; // V coordinate relative to face center
  width: number;
  height: number;
  nominalWidth?: number;
  nominalHeight?: number;
  clearance?: number;
  cornerRadius: number;
  left: number;
  right: number;
  bottom: number;
  top: number;
  kind: 'plc' | 'rect';
  brand?: PlcBrand;
  equipmentId: string;
}

export interface FaceComputedCutouts {
  face: CabinetFaceId;
  faceWidth: number; // usable U span of the monolithic face
  faceHeight: number; // usable V span of the monolithic face
  plcRects: RectCutout2D[];
  rectCutouts: RectCutout2D[];
  switchHoles: Hole2D[];
  cableHoles: Hole2D[];
  fanHoles: Hole2D[];
  fanBoltHoles: Hole2D[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  face?: CabinetFaceId;
}

export interface BoxComputedLayout {
  totalCompartments: number;
  totalDecorations: number;
  innerWidth: number;
  innerDepth: number;
  innerHeight: number;
  pocketWidth: number;
  pocketDepth: number;
  dividerHeight: number;
  xDividerPositions: number[]; // centered coords in [-width/2, width/2]
  zDividerPositions: number[]; // centered coords in [-depth/2, depth/2]
  volumeCm3: number;
  massKg: number;
  surfaceAreaCm2: number;
  issues: ValidationIssue[];
}

export interface EnclosureComputedLayout {
  innerWidth: number;
  innerHeight: number;
  innerDepth: number;
  bodyDepth: number;
  rearBodyZ: number;
  frontInnerZ: number;
  faces: Record<CabinetFaceId, FaceComputedCutouts>;
  totalPlcCount: number;
  totalRectCount: number;
  totalSwitchCount: number;
  totalCableCount: number;
  totalFanCount: number;
  hasRearDoor: boolean;
  isDoubleDoor: boolean;
  volumeCm3: number;
  massKg: number;
  surfaceAreaCm2: number;
  issues: ValidationIssue[];
}

export interface CabinetCostEstimate {
  materialCostThb: number;
  laserCostThb: number;
  fabricationCostThb: number;
  totalThb: number;
  minThb: number;
  maxThb: number;
  grossMassKg: number;
  totalCutoutFeatures: number;
  includesDoor: boolean;
  isDoubleDoor: boolean;
}

export interface TriangleMeshData {
  vertices: Float32Array;
  normals: Float32Array;
  triangleCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

export interface NamedSolidMesh {
  name: string;
  mesh: TriangleMeshData;
  analyticBrep?: AnalyticBrepSolid;
}

export interface CadConfigSnapshot {
  modelType: ModelType;
  materialId: MaterialFinishId;
  box: OrganizerBoxParams;
  enclosure: EnclosureParams;
}

export interface ExportReceipt {
  format: ExportFormat;
  filename: string;
  byteLength: number;
  triangleCount: number;
  timestamp: string;
  exportedAtMs?: number;
  note: string;
}

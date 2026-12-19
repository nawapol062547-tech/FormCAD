import type {
  BoxDecorationMotif,
  BoxWallDecoration,
  BoxWallFaceId,
  CabinetFaceId,
  CableFaceEquipment,
  EnclosureParams,
  FaceEquipmentItem,
  FaceEquipmentType,
  FanFaceEquipment,
  FanModelPreset,
  MaterialFinish,
  MaterialFinishId,
  OrganizerBoxParams,
  PlcFaceEquipment,
  PlcModelPreset,
  RectCutoutFaceEquipment,
  SwitchFaceEquipment,
} from './types';

export const BOX_MAX_DIM_MM = 340;
export const ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM = 500;
export const DEFAULT_CABINET_EDGE_FILLET_MM = 2.0;
export const PLC_CUTOUT_CLEARANCE_MM = 3.0;

export const CABINET_FACE_ORDER: CabinetFaceId[] = [
  'front',
  'rear',
  'left',
  'right',
  'top',
  'bottom',
];

export const BOX_WALL_FACE_ORDER: BoxWallFaceId[] = [
  'front',
  'back',
  'left',
  'right',
];

export interface BoxDecorationMotifMeta {
  id: BoxDecorationMotif;
  labelTh: string;
  labelEn: string;
  subtitleTh: string;
  subtitleEn: string;
  thumbnailUrl: string;
  defaultSize: number;
  aspectRatio: number; // height / width
}

export const BOX_DECORATION_MOTIFS: BoxDecorationMotifMeta[] = [
  {
    id: 'lotus',
    labelTh: 'ดอกบัว 3 มิติ',
    labelEn: '3D Lotus Knob',
    subtitleTh: 'กลีบซ้อน 3 ชั้น + ก้านจับลิ้นชัก',
    subtitleEn: '3-tier sculpted petals + drawer knob',
    thumbnailUrl: '/assets/aistudio/image_958b1279.png',
    defaultSize: 44,
    aspectRatio: 1.0,
  },
  {
    id: 'cloud',
    labelTh: 'เมฆมงคล 3 มิติ',
    labelEn: '3D Cloud Pull',
    subtitleTh: 'ลายม้วนเมฆนูน 3 มิติ + มือจับลิ้นชัก',
    subtitleEn: 'Swirling cloud relief + drawer pull',
    thumbnailUrl: '/assets/aistudio/image_762a509a.png',
    defaultSize: 58,
    aspectRatio: 0.68,
  },
];

let uniqueIdSeq = 0;

function nextUniqueIdSuffix(): string {
  uniqueIdSeq += 1;
  return `${Date.now().toString(36)}_${uniqueIdSeq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultBoxDecoration(
  motif: BoxDecorationMotif,
  face: BoxWallFaceId,
  idSuffix?: string,
): BoxWallDecoration {
  const id = `decor_${motif}_${face}_${idSuffix ?? nextUniqueIdSuffix()}`;
  if (motif === 'lotus') {
    return {
      id,
      face,
      motif: 'lotus',
      enabled: true,
      size: 44,
      extrusionDepth: 9,
      standoffDepth: 8,
      offsetX: 0,
      offsetY: 0,
      rotationDeg: 0,
    };
  }
  return {
    id,
    face,
    motif: 'cloud',
    enabled: true,
    size: 58,
    extrusionDepth: 8,
    standoffDepth: 8,
    offsetX: 0,
    offsetY: 0,
    rotationDeg: 0,
  };
}

export const MATERIAL_FINISHES: Record<MaterialFinishId, MaterialFinish> = {
  a5052: {
    id: 'a5052',
    labelTh: 'อลูมิเนียม A5052',
    labelEn: 'Aluminum A5052',
    shortLabel: 'A5052',
    color: '#C9D0D9',
    roughness: 0.30,
    metalness: 0.78,
    densityGcm3: 2.68,
  },
  sus304: {
    id: 'sus304',
    labelTh: 'สแตนเลส SUS304',
    labelEn: 'Stainless SUS304',
    shortLabel: 'SUS304',
    color: '#D7DCE2',
    roughness: 0.21,
    metalness: 0.90,
    densityGcm3: 7.93,
  },
  ss400: {
    id: 'ss400',
    labelTh: 'เหล็กแผ่น SS400',
    labelEn: 'Carbon Steel SS400',
    shortLabel: 'SS400',
    color: '#8E97A3',
    roughness: 0.38,
    metalness: 0.84,
    densityGcm3: 7.85,
  },
  abs: {
    id: 'abs',
    labelTh: 'พลาสติก ABS',
    labelEn: 'Industrial ABS',
    shortLabel: 'ABS',
    color: '#465160',
    roughness: 0.56,
    metalness: 0.04,
    densityGcm3: 1.05,
  },
  pla: {
    id: 'pla',
    labelTh: 'พลาสติก PLA',
    labelEn: 'PLA Filament',
    shortLabel: 'PLA',
    color: '#E5E8EE',
    roughness: 0.66,
    metalness: 0.02,
    densityGcm3: 1.24,
  },
  acrylic: {
    id: 'acrylic',
    labelTh: 'อะคริลิคใส Acrylic',
    labelEn: 'Clear Acrylic (PMMA)',
    shortLabel: 'Acrylic',
    color: '#CBE7F5',
    roughness: 0.08,
    metalness: 0.05,
    densityGcm3: 1.18,
    transparent: true,
    opacity: 0.42,
  },
};

export const ENCLOSURE_MATERIAL_IDS: MaterialFinishId[] = ['a5052', 'sus304', 'ss400'];
export const BOX_MATERIAL_IDS: MaterialFinishId[] = ['abs', 'pla', 'acrylic'];

export const ENCLOSURE_MATERIAL_LIST: MaterialFinish[] = ENCLOSURE_MATERIAL_IDS.map(
  (id) => MATERIAL_FINISHES[id],
);
export const BOX_MATERIAL_LIST: MaterialFinish[] = BOX_MATERIAL_IDS.map(
  (id) => MATERIAL_FINISHES[id],
);
export const MATERIAL_FINISH_LIST: MaterialFinish[] = Object.values(MATERIAL_FINISHES);

export const PLC_MODEL_PRESETS: PlcModelPreset[] = [
  {
    id: 'seeku_ws043',
    brand: 'seeku',
    name: 'Seeku WS-043AP',
    screenSizeLabel: '4.3"',
    cutoutWidth: 130,
    cutoutHeight: 80,
    bezelWidth: 140,
    bezelHeight: 98,
  },
  {
    id: 'seeku_ws070',
    brand: 'seeku',
    name: 'Seeku WS-070AP',
    screenSizeLabel: '7.0"',
    cutoutWidth: 192,
    cutoutHeight: 138,
    bezelWidth: 204,
    bezelHeight: 150,
  },
  {
    id: 'seeku_ws102',
    brand: 'seeku',
    name: 'Seeku WS-102AP',
    screenSizeLabel: '10.2"',
    cutoutWidth: 260,
    cutoutHeight: 180,
    bezelWidth: 274,
    bezelHeight: 193,
  },
  {
    id: 'keyence_vt5_w07',
    brand: 'keyence',
    name: 'Keyence VT5-W07',
    screenSizeLabel: '7.0"',
    cutoutWidth: 190,
    cutoutHeight: 135,
    bezelWidth: 206,
    bezelHeight: 155,
  },
  {
    id: 'keyence_vt5_w10',
    brand: 'keyence',
    name: 'Keyence VT5-W10',
    screenSizeLabel: '10.4"',
    cutoutWidth: 259,
    cutoutHeight: 201,
    bezelWidth: 276,
    bezelHeight: 218,
  },
  {
    id: 'keyence_vt5_x12',
    brand: 'keyence',
    name: 'Keyence VT5-X12',
    screenSizeLabel: '12.1"',
    cutoutWidth: 301.5,
    cutoutHeight: 227.5,
    bezelWidth: 316,
    bezelHeight: 242,
  },
];

export const FAN_MODEL_PRESETS: FanModelPreset[] = [
  {
    id: 'fan_40',
    name: '40×40 mm',
    frameSizeMm: 40,
    cutoutDiameter: 38,
    boltPitch: 32,
    boltHoleDiameter: 3.5,
  },
  {
    id: 'fan_60',
    name: '60×60 mm',
    frameSizeMm: 60,
    cutoutDiameter: 57,
    boltPitch: 50,
    boltHoleDiameter: 4.3,
  },
  {
    id: 'fan_80',
    name: '80×80 mm',
    frameSizeMm: 80,
    cutoutDiameter: 76,
    boltPitch: 71.5,
    boltHoleDiameter: 4.5,
  },
  {
    id: 'fan_92',
    name: '92×92 mm',
    frameSizeMm: 92,
    cutoutDiameter: 88,
    boltPitch: 82.5,
    boltHoleDiameter: 4.5,
  },
  {
    id: 'fan_120',
    name: '120×120 mm',
    frameSizeMm: 120,
    cutoutDiameter: 114,
    boltPitch: 105,
    boltHoleDiameter: 4.5,
  },
];

export const STANDARD_SWITCH_DIAMETERS = [
  { label: 'Ø16 mm', value: 16 },
  { label: 'Ø22 mm (IEC)', value: 22 },
  { label: 'Ø30 mm', value: 30 },
];

export const STANDARD_CABLE_GLAND_DIAMETERS = [
  { label: 'PG9 (Ø15.2)', value: 15.2 },
  { label: 'M20 (Ø20.5)', value: 20.5 },
  { label: 'M25 (Ø25.5)', value: 25.5 },
  { label: 'M32 (Ø32.5)', value: 32.5 },
];

export function createDefaultEquipmentItem(
  type: FaceEquipmentType,
  face: CabinetFaceId,
  idSuffix?: string,
): FaceEquipmentItem {
  const id = `${type}_${face}_${idSuffix ?? nextUniqueIdSuffix()}`;
  if (type === 'plc') {
    const item: PlcFaceEquipment = {
      id,
      type: 'plc',
      face,
      enabled: true,
      brand: 'seeku',
      presetId: 'seeku_ws043',
      width: 130,
      height: 80,
      clearance: PLC_CUTOUT_CLEARANCE_MM,
      offsetX: 0,
      offsetY: face === 'front' ? 96 : 0,
    };
    return item;
  }
  if (type === 'rect') {
    const item: RectCutoutFaceEquipment = {
      id,
      type: 'rect',
      face,
      enabled: true,
      width: 80,
      height: 50,
      cornerRadius: 2,
      offsetX: 0,
      offsetY: 0,
    };
    return item;
  }
  if (type === 'fan') {
    const item: FanFaceEquipment = {
      id,
      type: 'fan',
      face,
      enabled: true,
      presetId: 'fan_80',
      filterStyle: 'fan_with_filter',
      fanDiameter: 76,
      boltPitch: 71.5,
      boltHoleDiameter: 4.5,
      count: 1,
      spacing: 96,
      offsetX: 0,
      offsetY: face === 'left' || face === 'right' ? 80 : 0,
    };
    return item;
  }
  if (type === 'switch') {
    const item: SwitchFaceEquipment = {
      id,
      type: 'switch',
      face,
      enabled: true,
      switchStyle: 'push',
      count: 2,
      diameter: 22,
      columns: 2,
      spacingX: 60,
      spacingY: 44,
      offsetX: 0,
      offsetY: face === 'front' ? -150 : 0,
    };
    return item;
  }
  const item: CableFaceEquipment = {
    id,
    type: 'cable',
    face,
    enabled: true,
    count: 2,
    diameter: 20.5,
    columns: 2,
    spacingX: 44,
    spacingY: 44,
    offsetX: 0,
    offsetY: face === 'left' || face === 'right' ? -150 : 0,
  };
  return item;
}

export const DEFAULT_BOX_PARAMS: OrganizerBoxParams = {
  width: 240,
  depth: 160,
  height: 75,
  wallThickness: 3.0,
  bottomThickness: 4.0,
  dividerThickness: 2.0,
  dividerHeightOffset: 4,
  cornerFillet: 6,
  baseChamfer: 3.0,
  columns: 3,
  rows: 2,
  decorations: [],
};

export const DEFAULT_ENCLOSURE_PARAMS: EnclosureParams = {
  width: 340,
  height: 440,
  depth: 220,
  wallThickness: 2.5,
  edgeFillet: DEFAULT_CABINET_EDGE_FILLET_MM,
  rearCoverThickness: 22,
  includeRearCoverInExport: true,
  rearDoorMode: 'auto',
  rearDoorHingeSide: 'right',
  rearDoorHandleType: 'swing_handle',
  equipment: [
    {
      id: 'plc_front_default',
      type: 'plc',
      face: 'front',
      enabled: true,
      brand: 'seeku',
      presetId: 'seeku_ws043',
      width: 130,
      height: 80,
      clearance: PLC_CUTOUT_CLEARANCE_MM,
      offsetX: 0,
      offsetY: 96,
    },
    {
      id: 'sw_front_default',
      type: 'switch',
      face: 'front',
      enabled: true,
      count: 2,
      diameter: 22,
      columns: 2,
      spacingX: 78,
      spacingY: 46,
      offsetX: 0,
      offsetY: -154,
    },
    {
      id: 'cable_right_default',
      type: 'cable',
      face: 'right',
      enabled: true,
      count: 2,
      diameter: 20.5,
      columns: 2,
      spacingX: 46,
      spacingY: 44,
      offsetX: 0,
      offsetY: -154,
    },
  ],
};

export interface QuickPreset<T> {
  id: string;
  labelTh: string;
  labelEn: string;
  subtitle: string;
  params: T;
}

export const BOX_QUICK_PRESETS: QuickPreset<OrganizerBoxParams>[] = [
  {
    id: 'standard_cube_100',
    labelTh: 'กล่องมาตรฐาน 1 ช่อง',
    labelEn: 'Standard 1-Slot Box',
    subtitle: '100×100×100 · 4mm · 1×1',
    params: {
      width: 100,
      depth: 100,
      height: 100,
      wallThickness: 4.0,
      bottomThickness: 4.0,
      dividerThickness: 4.0,
      dividerHeightOffset: 0,
      cornerFillet: 6,
      baseChamfer: 2.0,
      columns: 1,
      rows: 1,
      decorations: [],
    },
  },
  {
    id: 'parts_6',
    labelTh: 'กล่องอะไหล่ 6 ช่อง',
    labelEn: '6-Slot Parts Tray',
    subtitle: '240×160×75 mm · 3×2 · C3',
    params: { ...DEFAULT_BOX_PARAMS, decorations: [] },
  },
  {
    id: 'fastener_12',
    labelTh: 'ถาดคัดแยกสกรู 12 ช่อง',
    labelEn: '12-Slot Fastener Box',
    subtitle: '300×210×55 mm · 4×3 · C2.5',
    params: {
      width: 300,
      depth: 210,
      height: 55,
      wallThickness: 2.5,
      bottomThickness: 3.5,
      dividerThickness: 1.8,
      dividerHeightOffset: 3,
      cornerFillet: 5,
      baseChamfer: 2.5,
      columns: 4,
      rows: 3,
      decorations: [],
    },
  },
  {
    id: 'max_cube_9',
    labelTh: 'กล่องขนาดใหญ่สุด 340 mm (9 ช่อง)',
    labelEn: 'Max Envelope 340 mm (9-Slot)',
    subtitle: '340×340×140 mm · 3×3 · C4',
    params: {
      width: 340,
      depth: 340,
      height: 140,
      wallThickness: 3.5,
      bottomThickness: 5.0,
      dividerThickness: 2.5,
      dividerHeightOffset: 5,
      cornerFillet: 8,
      baseChamfer: 4.0,
      columns: 3,
      rows: 3,
      decorations: [],
    },
  },
];

export const ENCLOSURE_QUICK_PRESETS: QuickPreset<EnclosureParams>[] = [
  {
    id: 'tall_single_standard',
    labelTh: 'ตู้ทรงสูงฝาพับเดี่ยว (แบบมาตรฐาน)',
    labelEn: 'Tall Cabinet · Single Door',
    subtitle: '340×440×220 · R2 · Door 22mm',
    params: {
      ...DEFAULT_ENCLOSURE_PARAMS,
      equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((e) => ({ ...e })),
    },
  },
  {
    id: 'wide_double_door_600',
    labelTh: 'ตู้ใหญ่ 600mm ประตูคู่เปิดกลาง',
    labelEn: 'Wide 600mm · Double Doors',
    subtitle: '600×460×240 · Keyence 10.4"',
    params: {
      width: 600,
      height: 460,
      depth: 240,
      wallThickness: 2.5,
      edgeFillet: DEFAULT_CABINET_EDGE_FILLET_MM,
      rearCoverThickness: 24,
      includeRearCoverInExport: true,
      equipment: [
        {
          id: 'plc_front_600',
          type: 'plc',
          face: 'front',
          enabled: true,
          brand: 'keyence',
          presetId: 'keyence_vt5_w10',
          width: 259,
          height: 201,
          clearance: PLC_CUTOUT_CLEARANCE_MM,
          offsetX: 0,
          offsetY: 68,
        },
        {
          id: 'sw_front_600',
          type: 'switch',
          face: 'front',
          enabled: true,
          count: 6,
          diameter: 22,
          columns: 6,
          spacingX: 58,
          spacingY: 46,
          offsetX: 0,
          offsetY: -162,
        },
        {
          id: 'fan_left_600',
          type: 'fan',
          face: 'left',
          enabled: true,
          presetId: 'fan_80',
          fanDiameter: 76,
          boltPitch: 71.5,
          boltHoleDiameter: 4.5,
          count: 1,
          spacing: 96,
          offsetX: 0,
          offsetY: 85,
        },
        {
          id: 'cable_right_600',
          type: 'cable',
          face: 'right',
          enabled: true,
          count: 3,
          diameter: 25.5,
          columns: 3,
          spacingX: 44,
          spacingY: 44,
          offsetX: 0,
          offsetY: -160,
        },
      ],
    },
  },
  {
    id: 'seeku_7_medium',
    labelTh: 'ตู้กลาง Seeku 7" + 4 สวิตช์',
    labelEn: 'Medium Seeku 7" + 4 Switches',
    subtitle: '380×360×200 · R2 · Door 20mm',
    params: {
      width: 380,
      height: 360,
      depth: 200,
      wallThickness: 2.0,
      edgeFillet: DEFAULT_CABINET_EDGE_FILLET_MM,
      rearCoverThickness: 20,
      includeRearCoverInExport: true,
      equipment: [
        {
          id: 'plc_front_380',
          type: 'plc',
          face: 'front',
          enabled: true,
          brand: 'seeku',
          presetId: 'seeku_ws070',
          width: 192,
          height: 138,
          clearance: PLC_CUTOUT_CLEARANCE_MM,
          offsetX: 0,
          offsetY: 54,
        },
        {
          id: 'sw_front_380',
          type: 'switch',
          face: 'front',
          enabled: true,
          count: 4,
          diameter: 22,
          columns: 4,
          spacingX: 56,
          spacingY: 44,
          offsetX: 0,
          offsetY: -116,
        },
        {
          id: 'cable_right_380',
          type: 'cable',
          face: 'right',
          enabled: true,
          count: 2,
          diameter: 20.5,
          columns: 2,
          spacingX: 42,
          spacingY: 44,
          offsetX: 0,
          offsetY: -120,
        },
      ],
    },
  },
];

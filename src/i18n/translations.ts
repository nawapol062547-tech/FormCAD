import type { BoxWallFaceId, CabinetFaceId } from '../cad/types';

export type Language = 'th' | 'en';

export interface Translations {
  // Top bar
  navEnclosure: string;
  navEnclosureShort: string;
  navBox: string;
  navBoxShort: string;
  navReset: string;
  navResetShort: string;
  ctaExport: string;
  ctaExportShort: string;
  langToggleAria: string;
  themeToDarkAria: string;
  themeToLightAria: string;
  themeLightLabel: string;
  themeDarkLabel: string;

  // Viewport HUD & Dock
  boxTitleShort: string;
  enclosureTitleShort: string;
  orbitHint: string;
  warningBadge: (count: number) => string;
  showDock: string;
  hideDock: string;
  camIso: string;
  camFront: string;
  camRear: string;
  camSide: string;
  camTop: string;
  camResetAria: string;
  modeSolidEdges: string;
  modeSolid: string;
  modeWireframe: string;
  modeXray: string;
  toggleDimensions: string;
  openDoor: string;
  closeDoor: string;
  previewHardware: string;
  webglErrorTitle: string;
  webglErrorDesc: string;

  // Inspector Headers & DFM
  boxInspectorTitle: string;
  boxInspectorSubtitle: string;
  boxProcessLabel: string;
  enclosureInspectorTitle: string;
  enclosureInspectorSubtitle: string;
  enclosureProcessLabel: (thickness: number, bendR: number) => string;
  dfmOk: string;
  dfmTitle: (count: number) => string;

  // Material selector
  materialSectionLabel: string;

  // Box Inspector
  boxPresetsTitle: string;
  boxCompartmentTitle: string;
  boxTotalCompartments: (n: number) => string;
  boxColumns: string;
  boxRows: string;
  boxPocketSize: string;
  boxOuterDimsTitle: string;
  boxWidth: string;
  boxDepth: string;
  boxHeight: string;
  boxStructureTitle: string;
  boxWallThickness: string;
  boxBottomThickness: string;
  boxDividerThickness: string;
  boxDividerOffset: string;
  boxCornerFillet: string;
  boxBaseChamfer: string;
  boxTabStructure: string;
  boxTabDecor: string;
  boxWallShort: Record<BoxWallFaceId, string>;
  boxWallFullName: Record<BoxWallFaceId, string>;
  boxDecorAddTitle: string;
  boxDecorEmptyHint: string;
  boxDecorSize: string;
  boxDecorReliefDepth: string;
  boxDecorStandoffDepth: string;
  boxDecorModeHandle: string;
  boxDecorModeRelief: string;
  boxDecorRotation: string;
  boxDecorApplyOpposite: string;
  unitSlot: string;
  unitHole: string;
  unitUnit: string;
  unitDeg: string;

  // Enclosure Inspector Tabs (Body/Door + 5 Customizable Faces)
  tabBody: string;
  faceTabShort: Record<CabinetFaceId, string>;
  faceFullName: Record<CabinetFaceId, string>;
  faceUsableArea: (w: number, h: number) => string;
  faceFocusCamera: string;
  addEquipmentLabel: string;
  addPlcBtn: string;
  addRectBtn: string;
  addFanBtn: string;
  addSwitchBtn: string;
  addCableBtn: string;
  emptyFaceHint: string;
  clearFaceCutoutsBtn: (count: number) => string;
  moveToFaceLabel: string;
  enableItemLabel: string;
  deleteItemAria: string;
  equipTypePlc: string;
  equipTypeRect: string;
  equipTypeFan: string;
  equipTypeSwitch: string;
  equipTypeCable: string;

  // Enclosure Body Tab
  encPresetsTitle: string;
  encOuterDimsTitle: string;
  encWidth: string;
  encHeight: string;
  encDepth: string;
  encStructureTitle: string;
  encEdgeFillet: string;
  encWallThickness: string;
  encRearDoorThickness: string;
  encDoorAngle: string;
  encIncludeRearDoor: string;
  doorModeSingle: string;
  doorModeDouble: string;
  doorModeNone: string;
  doorInnerHingeNote: string;
  encRearDoorModeLabel: string;
  rearDoorModeAuto: string;
  rearDoorModeSingle: string;
  rearDoorModeDouble: string;
  rearDoorModeNone: string;
  encRearDoorHingeLabel: string;
  rearDoorHingeLeft: string;
  rearDoorHingeRight: string;
  encRearDoorHandleLabel: string;
  rearDoorHandleSwing: string;
  rearDoorHandleT: string;
  rearDoorHandleCam: string;
  rearDoorHandleNone: string;
  rearDoorDisabledHint: string;
  rearDoorEnableSingleBtn: string;

  // Equipment Controls (PLC / Rect / Fan / Switch / Cable on any face)
  plcBrandLabel: string;
  plcBrandCustom: string;
  plcModelPresetsLabel: (brand: string) => string;
  plcWidth: string;
  plcHeight: string;
  plcClearance: string;
  plcActualCutout: (w: number, h: number, clearance: number) => string;
  rectWidth: string;
  rectHeight: string;
  rectCornerRadius: string;
  fanPresetLabel: string;
  fanCount: string;
  fanDiameter: string;
  fanBoltPitch: string;
  fanBoltDiameter: string;
  fanSpacing: string;
  posOffsetX: string;
  posOffsetY: string;

  swCount: string;
  swStandardLabel: string;
  swDiameter: string;
  swColumns: string;
  swSpacingX: string;
  swSpacingY: string;

  cableCount: string;
  cableStandardLabel: string;
  cableDiameter: string;
  cableColumns: string;
  cableSpacingX: string;
  cableSpacingY: string;

  // Export Bar & Preliminary Cabinet Cost Estimate
  costEstimateTitle: string;
  costEstimateExclShort: string;
  costEstimateExclNote: string;
  costMaterialLabel: string;
  costLaserLabel: (cutoutCount: number) => string;
  costFabLabel: (includesDoor: boolean, isDoubleDoor: boolean) => string;
  costDetailShow: string;
  costDetailHide: string;
  exportWarningHasErrors: string;
  downloadStepPrimary: string;
  downloadStepShort: string;
  downloadStlPrimary: string;
  openDrawingPrimary: string;
  drawingModalTitle: string;
  drawingFeaturesUnit: string;
  drawingSheetLabel: (sheet: number, total: number) => string;
  drawingTitleBlockBtn: string;
  drawingTitleBlockHeading: string;
  drawingTitleBlockDesc: string;
  drawingPrintPdfBtn: string;
  drawingCloseAria: string;
  drawingUploadLogoBtn: string;
  drawingResetLogoBtn: string;
  exportSuccessPrefix: string;
  exportErrorPrefix: string;
  receiptStepNote: string;
  receiptStlNote: string;

  // Two-step download confirmation & duplicate alerts
  confirmDownloadPrefix: string;
  alreadyDownloadedShort: string;
  duplicateDownloadNotice: (filename: string) => string;
  confirmDownloadToast: (label: string) => string;
  redownloadSuccessToast: (filename: string, count: number) => string;
  downloadSuccessToast: (filename: string) => string;
  downloadedBadge: string;

  // Switch styles & Air filter (MISUMI catalog)
  switchStyleLabel: string;
  switchStyleAllHint: string;
  switchPerItemLabel: string;
  switchStylePush: string;
  switchStyleSelector: string;
  switchStyleEmergency: string;
  switchStylePushShort: string;
  switchStyleSelectorShort: string;
  switchStyleEmergencyShort: string;
  addAirFilterBtn: string;
  fanFilterStyleLabel: string;
  fanFilterOnly: string;
  fanWithFilter: string;
  airFilterOnly: string;
  equipTypeAirFilter: string;

  // 3D Manual Edit Mode
  manualEditBtn: string;
  manualEditActiveHint: string;
  manualEditDoneBtn: string;

  // Summary snippets
  summaryBox: (w: number, d: number, h: number, total: number, cols: number, rows: number) => string;
  summaryEnclosure: (
    w: number,
    h: number,
    d: number,
    plcCount: number,
    rectCount: number,
    fanCount: number,
    swCount: number,
    cableCount: number,
  ) => string;

  // Validation messages
  issueMessage: (code: string, fallback: string) => string;
}

const TH: Translations = {
  navEnclosure: 'Control Box',
  navEnclosureShort: 'Control Box',
  navBox: 'กล่องแบ่งช่อง',
  navBoxShort: 'กล่องช่อง',
  navReset: 'รีเซ็ตค่าเริ่มต้น',
  navResetShort: 'รีเซ็ต',
  ctaExport: 'ส่งออก .STEP',
  ctaExportShort: 'STEP',
  langToggleAria: 'เปลี่ยนภาษาเป็นอังกฤษ',
  themeToDarkAria: 'เปลี่ยนเป็นธีมมืด',
  themeToLightAria: 'เปลี่ยนเป็นธีมสว่าง',
  themeLightLabel: 'สว่าง',
  themeDarkLabel: 'มืด',

  boxTitleShort: 'กล่องแบ่งช่องเปิดด้านบน',
  enclosureTitleShort: 'Control Box (พับชิ้นเดียว · ประตูเปิด-ปิดได้)',
  orbitHint: 'ลากซ้ายเพื่อหมุน · เลื่อนลูกกลิ้งเพื่อซูม · ลากขวาเพื่อเลื่อนมุมมอง (สเกลจริง 1:1 mm)',
  warningBadge: (c) => `แจ้งเตือนแบบ ${c} จุด`,
  showDock: 'แสดงแถบมุมมอง',
  hideDock: 'ซ่อนแถบมุมมอง',
  camIso: '3 มิติ',
  camFront: 'ด้านหน้า',
  camRear: 'ด้านหลัง',
  camSide: 'ด้านข้าง',
  camTop: 'ด้านบน',
  camResetAria: 'รีเซ็ตมุมกล้อง',
  modeSolidEdges: 'ขอบเส้น',
  modeSolid: 'ผิวเรียบ',
  modeWireframe: 'โครงลวด',
  modeXray: 'X-Ray',
  toggleDimensions: 'เส้นบอกขนาด',
  openDoor: 'เปิดประตู',
  closeDoor: 'ปิดประตู',
  previewHardware: 'อุปกรณ์จำลอง',
  webglErrorTitle: 'ไม่สามารถเปิดการแสดงผล WebGL 3 มิติได้ในขณะนี้',
  webglErrorDesc: 'คุณยังสามารถกรอกขนาดและส่งออกไฟล์ STEP ได้ตามปกติ',

  boxInspectorTitle: 'กำหนดขนาดกล่องแบ่งช่อง',
  boxInspectorSubtitle: 'ผลิตด้วยเครื่องพิมพ์ 3 มิติ (FDM) · สูงสุด 340×340×340 mm · STEP & STL',
  boxProcessLabel: 'วิธีผลิต: พิมพ์ 3 มิติ (FDM) · ชิ้นเดียว ฐานเฉียง 45°',
  enclosureInspectorTitle: 'กำหนดขนาด Control Box',
  enclosureInspectorSubtitle: 'ผลิตด้วยการพับโลหะแผ่น (Sheet Metal Bending) · ปรับแต่งได้ทุกด้าน',
  enclosureProcessLabel: (t, r) => `วิธีผลิต: พับโลหะแผ่น (Bending) · หนา ${t} mm · รัศมีพับ R${r}`,
  dfmOk: 'ขนาดและระยะเว้นขอบผ่านเกณฑ์การผลิต (DFM Ready)',
  dfmTitle: (c) => `ตรวจสอบแบบเชิงวิศวกรรม (${c} รายการ)`,

  materialSectionLabel: 'วัสดุชิ้นงาน (คำนวณน้ำหนักและผิววัสดุจริง)',

  boxPresetsTitle: 'ชุดขนาดมาตรฐานพร้อมใช้',
  boxCompartmentTitle: 'การแบ่งช่องด้านบน (เปิดโล่ง ไม่มีฝาปิด)',
  boxTotalCompartments: (n) => `รวม ${n} ช่อง`,
  boxColumns: 'จำนวนช่องตามกว้าง (คอลัมน์)',
  boxRows: 'จำนวนช่องตามลึก (แถว)',
  boxPocketSize: 'ขนาดภายในต่อช่อง',
  boxOuterDimsTitle: 'ขนาดภายนอกกล่อง (สูงสุด 340 × 340 × 340 mm)',
  boxWidth: 'ความกว้างภายนอก (W)',
  boxDepth: 'ความลึกภายนอก (D)',
  boxHeight: 'ความสูงภายนอก (H)',
  boxStructureTitle: 'ความหนาผนัง ลบมุม และ Chamfer ที่ฐาน',
  boxWallThickness: 'ความหนาผนังภายนอก',
  boxBottomThickness: 'ความหนาแผ่นพื้น',
  boxDividerThickness: 'ความหนาแผ่นกั้นช่อง',
  boxDividerOffset: 'ลดระดับผนังกั้นจากขอบบน',
  boxCornerFillet: 'รัศมีลบมุมแนวตั้ง (Fillet R)',
  boxBaseChamfer: 'มุมปาดเฉียงที่ฐาน 45° (Base Chamfer C)',
  boxTabStructure: 'ขนาด / ช่องกล่อง',
  boxTabDecor: 'ตกแต่งผนัง 3 มิติ',
  boxWallShort: {
    front: 'หน้า',
    back: 'หลัง',
    left: 'ซ้าย',
    right: 'ขวา',
  },
  boxWallFullName: {
    front: 'ผนังด้านหน้ากล่อง',
    back: 'ผนังด้านหลังกล่อง',
    left: 'ผนังด้านซ้ายกล่อง',
    right: 'ผนังด้านขวากล่อง',
  },
  boxDecorAddTitle: 'เลือกลายนูน 3 มิติ / มือจับลิ้นชักติดด้านนี้',
  boxDecorEmptyHint:
    'ผนังด้านนี้ยังไม่มีลายตกแต่ง กดเลือกลายดอกบัว 3 มิติ หรือเมฆมงคล 3 มิติด้านบนเพื่อติดเป็นมือจับลิ้นชักหรือนูนติดผนังได้เลย',
  boxDecorSize: 'ขนาดลาย (กว้าง / Ø)',
  boxDecorReliefDepth: 'ความหนานูน 3 มิติ',
  boxDecorStandoffDepth: 'ความยาวก้านมือจับ (0 = นูนติดผนัง)',
  boxDecorModeHandle: 'มือจับลิ้นชัก',
  boxDecorModeRelief: 'นูนติดผนัง',
  boxDecorRotation: 'มุมหมุนลาย',
  boxDecorApplyOpposite: 'คัดลอกติดด้านตรงข้าม',
  unitSlot: 'ช่อง',
  unitHole: 'รู',
  unitUnit: 'ตัว',
  unitDeg: '°',

  tabBody: 'ตัวตู้/ฝาพับ',
  faceTabShort: {
    front: 'หน้า',
    rear: 'หลัง',
    left: 'ซ้าย',
    right: 'ขวา',
    top: 'บน',
    bottom: 'ล่าง',
  },
  faceFullName: {
    front: 'ด้านหน้าตู้',
    rear: 'ประตูหลัง (Rear Door)',
    left: 'ด้านซ้ายตู้',
    right: 'ด้านขวาตู้',
    top: 'ด้านบนตู้',
    bottom: 'ด้านล่างตู้',
  },
  faceUsableArea: (w, h) => `พื้นที่ด้านนี้ ${Math.round(w)} × ${Math.round(h)} mm`,
  faceFocusCamera: 'ส่องด้านนี้',
  addEquipmentLabel: 'เพิ่มช่องเจาะ / อุปกรณ์บนด้านนี้',
  addPlcBtn: 'จอ PLC',
  addRectBtn: 'ช่องสี่เหลี่ยม',
  addFanBtn: 'รูพัดลม',
  addSwitchBtn: 'รูสวิตช์',
  addCableBtn: 'รูสายไฟ',
  emptyFaceHint:
    'ด้านนี้ยังไม่มีช่องเจาะ กดปุ่มด้านบนเพื่อเพิ่มจอ PLC, ช่องสี่เหลี่ยม, รูพัดลม, รูสวิตช์ หรือรูสายไฟได้เลย',
  clearFaceCutoutsBtn: (count) => `ลบรูเจาะด้านนี้ทั้งหมด (${count})`,
  moveToFaceLabel: 'ย้ายไปด้าน',
  enableItemLabel: 'เปิดใช้งาน',
  deleteItemAria: 'ลบรายการนี้',
  equipTypePlc: 'จอ PLC / HMI',
  equipTypeRect: 'ช่องสี่เหลี่ยมธรรมดา',
  equipTypeFan: 'รูพัดลม + น็อตยึด 4 มุม',
  equipTypeSwitch: 'ชุดรูสวิตช์',
  equipTypeCable: 'ชุดรูร้อยสายไฟ',

  encPresetsTitle: 'ชุดตู้มาตรฐานอุตสาหกรรม',
  encOuterDimsTitle: 'ขนาดภายนอกตู้ทึบ (W × H × D)',
  encWidth: 'ความกว้างตู้ (W)',
  encHeight: 'ความสูงตู้ (H)',
  encDepth: 'ความลึกตู้ (D)',
  encStructureTitle: 'โครงสร้างตัวตู้ชิ้นเดียว ขอบ Fillet และประตูหลัง',
  encEdgeFillet: 'รัศมีลบมุมขอบตู้ (Edge Fillet R)',
  encWallThickness: 'ความหนาผนังตัวตู้ (ชิ้นเดียว 5 ด้าน)',
  encRearDoorThickness: 'ความหนาฝาประตูด้านหลัง',
  encDoorAngle: 'องศาการเปิดประตูด้านหลัง',
  encIncludeRearDoor: 'รวมฝาประตูด้านหลังในไฟล์ส่งออก .STEP',
  doorModeSingle: 'ฝาพับเดี่ยว (Single Door)',
  doorModeDouble: 'ประตูคู่เปิดตรงกลาง (Double Doors)',
  doorModeNone: 'เปิดหลังโล่ง (ไม่มีประตูหลัง)',
  doorInnerHingeNote: 'บานพับซ่อนด้านใน',
  encRearDoorModeLabel: 'รูปแบบประตูหลัง',
  rearDoorModeAuto: 'อัตโนมัติ',
  rearDoorModeSingle: 'บานเดี่ยว',
  rearDoorModeDouble: 'บานคู่',
  rearDoorModeNone: 'ไม่มีประตู',
  encRearDoorHingeLabel: 'ฝั่งบานพับ (มองจากด้านหลัง)',
  rearDoorHingeLeft: 'บานพับซ้าย',
  rearDoorHingeRight: 'บานพับขวา',
  encRearDoorHandleLabel: 'มือจับ / ตัวล็อกประตูหลัง',
  rearDoorHandleSwing: 'มือจับสวิง',
  rearDoorHandleT: 'มือจับตัว T',
  rearDoorHandleCam: 'ลูกบิดล็อก',
  rearDoorHandleNone: 'ไม่มีมือจับ',
  rearDoorDisabledHint:
    'ขณะนี้เลือกโหมด "ไม่มีประตูหลัง" — เปลี่ยนเป็นบานเดี่ยวหรือบานคู่เพื่อเจาะช่องและติดอุปกรณ์บนประตูหลัง',
  rearDoorEnableSingleBtn: 'เปิดใช้ประตูบานเดี่ยว',

  plcBrandLabel: 'ยี่ห้อจอ PLC / HMI',
  plcBrandCustom: 'กำหนดเอง',
  plcModelPresetsLabel: (brand) => `รุ่นมาตรฐาน ${brand}`,
  plcWidth: 'ความกว้างจอ PLC (W)',
  plcHeight: 'ความสูงจอ PLC (H)',
  plcClearance: 'เผื่อขนาดรูเจาะ (+mm ใส่จอง่าย)',
  plcActualCutout: (w, h, c) => `ขนาดรูเจาะจริง ${w} × ${h} mm (เผื่อ +${c} mm)`,
  rectWidth: 'ความกว้างช่องสี่เหลี่ยม (W)',
  rectHeight: 'ความสูงช่องสี่เหลี่ยม (H)',
  rectCornerRadius: 'รัศมีมุมช่องเจาะ (R)',
  fanPresetLabel: 'ขนาดพัดลมมาตรฐาน (พร้อมรูยึดน็อต 4 มุม)',
  fanCount: 'จำนวนพัดลม',
  fanDiameter: 'เส้นผ่านศูนย์กลางรูพัดลม (Ø)',
  fanBoltPitch: 'ระยะห่างรูยึดน็อต 4 มุม (Pitch)',
  fanBoltDiameter: 'เส้นผ่านศูนย์กลางรูยึดน็อต (Ø)',
  fanSpacing: 'ระยะห่างระหว่างพัดลม (Pitch X)',
  posOffsetX: 'ตำแหน่งซ้าย–ขวา (X)',
  posOffsetY: 'ตำแหน่งขึ้น–ลง (Y)',

  swCount: 'จำนวนรูสวิตช์',
  swStandardLabel: 'ขนาดรูสวิตช์มาตรฐาน',
  swDiameter: 'เส้นผ่านศูนย์กลางรูสวิตช์ (Ø)',
  swColumns: 'จำนวนรูต่อแถว (คอลัมน์)',
  swSpacingX: 'ระยะห่างแนวนอน (Pitch X)',
  swSpacingY: 'ระยะห่างระหว่างแถว (Pitch Y)',

  cableCount: 'จำนวนรูร้อยสายไฟ',
  cableStandardLabel: 'ขนาดมาตรฐานรูสายไฟ',
  cableDiameter: 'เส้นผ่านศูนย์กลางรูสายไฟ (Ø)',
  cableColumns: 'จำนวนรูต่อแถว',
  cableSpacingX: 'ระยะห่างแนวนอน (Pitch X)',
  cableSpacingY: 'ระยะห่างระหว่างแถว (Pitch Y)',

  costEstimateTitle: 'ราคาประมาณเบื้องต้น (เฉพาะตัวตู้)',
  costEstimateExclShort: 'ไม่รวมอุปกรณ์',
  costEstimateExclNote: 'เฉพาะค่าวัสดุและงานพับ/เลเซอร์ตัวตู้ ไม่รวมอุปกรณ์ไฟฟ้า บานพับ มือจับ และขอบยาง',
  costMaterialLabel: 'ค่าวัสดุแผ่นโลหะ (เผื่อเศษ 22%)',
  costLaserLabel: (c) => (c > 0 ? `ค่าตัดเลเซอร์ + เจาะรู (${c} จุด)` : 'ค่าตัดเลเซอร์แผ่นตัวตู้'),
  costFabLabel: (door, dbl) =>
    door
      ? dbl
        ? 'ค่าพับ เชื่อมมุม ทำผิว (รวมประตูคู่)'
        : 'ค่าพับ เชื่อมมุม ทำผิว (รวมประตูหลัง)'
      : 'ค่าพับ เชื่อมมุม ทำผิว (เฉพาะตัวตู้)',
  costDetailShow: 'รายละเอียด',
  costDetailHide: 'ซ่อน',
  exportWarningHasErrors:
    'พบข้อผิดพลาดเชิงวิศวกรรมในแบบ: รูเจาะที่ชนกันหรือเกินขอบจะถูกข้ามอัตโนมัติในไฟล์ส่งออกเพื่อให้โมเดลยังปิดสนิท (watertight)',
  downloadStepPrimary: 'ดาวน์โหลดไฟล์ .STEP (ISO AP214 · 1:1 mm)',
  downloadStepShort: 'ดาวน์โหลด .STEP',
  downloadStlPrimary: 'ดาวน์โหลด .STL',
  openDrawingPrimary: 'ออกแบบ Drawing 2D',
  drawingModalTitle: 'แบบวิศวกรรม Control Box 2D (Engineering Drawing)',
  drawingFeaturesUnit: 'รูเจาะ',
  drawingSheetLabel: (sheet, total) => `แผ่นที่ ${sheet}/${total}`,
  drawingTitleBlockBtn: 'แก้ไขตารางข้อมูล',
  drawingTitleBlockHeading: 'ข้อมูลตาราง Title Block',
  drawingTitleBlockDesc: 'แก้ไขชื่อแบบ ผู้เขียน หรืออัปโหลดโลโก้บริษัท ระบบจะอัปเดตลงบนแบบทันที',
  drawingPrintPdfBtn: 'พิมพ์ / PDF',
  drawingCloseAria: 'ปิดหน้าต่าง Drawing',
  drawingUploadLogoBtn: 'อัปโหลดโลโก้',
  drawingResetLogoBtn: 'รีเซ็ต',
  exportSuccessPrefix: 'ส่งออกสำเร็จ:',
  exportErrorPrefix: 'ส่งออกไฟล์ไม่สำเร็จ:',
  receiptStepNote:
    'ไฟล์ STEP AP214 Solid B-Rep หน่วย mm เปิดได้ทันทีใน SolidWorks, Fusion 360, Inventor และ FreeCAD',
  receiptStlNote:
    'ไฟล์ Binary STL ความละเอียดสูง หน่วย mm พร้อมเปิดในโปรแกรมพิมพ์ 3 มิติ (Bambu, Cura, PrusaSlicer) ทันที',

  confirmDownloadPrefix: 'ยืนยันดาวน์โหลด',
  alreadyDownloadedShort: 'โหลดแล้ว · กดซ้ำเพื่อโหลดอีก',
  duplicateDownloadNotice: (filename) =>
    `แจ้งเตือน: คุณได้ดาวน์โหลดไฟล์เวอร์ชันนี้ (${filename}) ไปแล้ว กดปุ่มเดิมอีกครั้งเพื่อยืนยันการดาวน์โหลดซ้ำ`,
  confirmDownloadToast: (label) => `กดปุ่ม "${label}" อีกครั้งเพื่อยืนยันการดาวน์โหลด`,
  redownloadSuccessToast: (filename, count) =>
    `ดาวน์โหลดไฟล์ซ้ำสำเร็จ (ครั้งที่ ${count}): ${filename}`,
  downloadSuccessToast: (filename) => `ดาวน์โหลดไฟล์สำเร็จ: ${filename}`,
  downloadedBadge: 'โหลดแล้ว',

  switchStyleLabel: 'ชนิดปุ่มสวิตช์ (MISUMI Ø22)',
  switchStyleAllHint: 'เปลี่ยนทั้งหมด',
  switchPerItemLabel: 'เลือกชนิดของแต่ละปุ่ม',
  switchStylePush: 'ปุ่มกด (Push)',
  switchStyleSelector: 'สวิตช์บิด (Selector)',
  switchStyleEmergency: 'ปุ่มฉุกเฉิน (E-Stop)',
  switchStylePushShort: 'ปุ่มกด',
  switchStyleSelectorShort: 'บิด',
  switchStyleEmergencyShort: 'E-Stop',
  addAirFilterBtn: 'ฟิลเตอร์อากาศ',
  fanFilterStyleLabel: 'ชุดพัดลม / ฟิลเตอร์อากาศ (MISUMI)',
  fanFilterOnly: 'พัดลมอย่างเดียว',
  fanWithFilter: 'พัดลม + ฟิลเตอร์',
  airFilterOnly: 'ฟิลเตอร์อากาศอย่างเดียว',
  equipTypeAirFilter: 'ฟิลเตอร์อากาศ (MISUMI E-SFG)',

  manualEditBtn: 'แก้ไข Manual',
  manualEditActiveHint:
    'โหมดแก้ไข Manual · ลากรูเจาะเพื่อย้ายตำแหน่ง หรือลากจุดจับขอบตู้เพื่อปรับขนาด กว้าง/สูง/ลึก',
  manualEditDoneBtn: 'เสร็จสิ้น',

  summaryBox: (w, d, h, total, cols, rows) =>
    `${w} × ${d} × ${h} mm · ${total} ช่อง (${cols}×${rows})`,
  summaryEnclosure: (w, h, d, plc, rect, fan, sw, cable) => {
    const parts = [`${w} × ${h} × ${d} mm`];
    if (plc > 0) parts.push(`PLC ${plc}`);
    if (rect > 0) parts.push(`ช่องเหลี่ยม ${rect}`);
    if (fan > 0) parts.push(`พัดลม ${fan}`);
    if (sw > 0) parts.push(`สวิตช์ ${sw} รู`);
    if (cable > 0) parts.push(`สายไฟ ${cable} รู`);
    return parts.join(' · ');
  },

  issueMessage: (_code, fallback) => fallback,
};

const EN: Translations = {
  navEnclosure: 'Control Box',
  navEnclosureShort: 'Control Box',
  navBox: 'Organizer Box',
  navBoxShort: 'Box',
  navReset: 'Reset Defaults',
  navResetShort: 'Reset',
  ctaExport: 'Export .STEP',
  ctaExportShort: 'STEP',
  langToggleAria: 'Switch language to Thai',
  themeToDarkAria: 'Switch to dark theme',
  themeToLightAria: 'Switch to light theme',
  themeLightLabel: 'Light',
  themeDarkLabel: 'Dark',

  boxTitleShort: 'Open-Top Organizer Box',
  enclosureTitleShort: 'Control Box (Monolithic · Hinged Door)',
  orbitHint: 'Left-drag to orbit · Scroll to zoom · Right-drag to pan (True 1:1 mm scale)',
  warningBadge: (c) => `${c} DFM issue${c > 1 ? 's' : ''}`,
  showDock: 'Show Controls',
  hideDock: 'Hide Controls',
  camIso: '3D Iso',
  camFront: 'Front',
  camRear: 'Rear',
  camSide: 'Side',
  camTop: 'Top',
  camResetAria: 'Reset camera view',
  modeSolidEdges: 'Edges',
  modeSolid: 'Shaded',
  modeWireframe: 'Wireframe',
  modeXray: 'X-Ray',
  toggleDimensions: 'Dimensions',
  openDoor: 'Open Door',
  closeDoor: 'Close Door',
  previewHardware: 'Components',
  webglErrorTitle: '3D WebGL preview is currently unavailable',
  webglErrorDesc: 'You can still configure dimensions and export CAD files.',

  boxInspectorTitle: 'Organizer Box Parameters',
  boxInspectorSubtitle: 'Process: FDM 3D Printing · Max 340×340×340 mm · STEP & STL',
  boxProcessLabel: 'Process: FDM 3D Printing · Monolithic · 45° base chamfer',
  enclosureInspectorTitle: 'Control Box Parameters',
  enclosureInspectorSubtitle: 'Process: Sheet Metal Bending · 1-piece folded body · customize any face',
  enclosureProcessLabel: (t, r) => `Process: Sheet Metal Bending · ${t} mm sheet · Bend R${r}`,
  dfmOk: 'Dimensions and clearances pass DFM checks (DFM Ready)',
  dfmTitle: (c) => `Engineering DFM Check (${c} item${c > 1 ? 's' : ''})`,

  materialSectionLabel: 'Material (affects weight & surface finish)',

  boxPresetsTitle: 'Quick Standard Presets',
  boxCompartmentTitle: 'Top Compartments (Open-Top, No Lid)',
  boxTotalCompartments: (n) => `${n} compartments`,
  boxColumns: 'Columns (along Width)',
  boxRows: 'Rows (along Depth)',
  boxPocketSize: 'Inner pocket size',
  boxOuterDimsTitle: 'Outer Dimensions (Max 340 × 340 × 340 mm)',
  boxWidth: 'Outer Width (W)',
  boxDepth: 'Outer Depth (D)',
  boxHeight: 'Outer Height (H)',
  boxStructureTitle: 'Wall Thickness, Fillet & Base Chamfer',
  boxWallThickness: 'Outer Wall Thickness',
  boxBottomThickness: 'Bottom Base Thickness',
  boxDividerThickness: 'Divider Thickness',
  boxDividerOffset: 'Divider Drop Below Rim',
  boxCornerFillet: 'Vertical Corner Fillet (R)',
  boxBaseChamfer: '45° Base Edge Chamfer (C)',
  boxTabStructure: 'Size & Slots',
  boxTabDecor: '3D Wall Decor',
  boxWallShort: {
    front: 'Front',
    back: 'Back',
    left: 'Left',
    right: 'Right',
  },
  boxWallFullName: {
    front: 'Front Box Wall',
    back: 'Back Box Wall',
    left: 'Left Box Wall',
    right: 'Right Box Wall',
  },
  boxDecorAddTitle: 'Add 3D Relief / Drawer Pull to This Wall',
  boxDecorEmptyHint:
    'No 3D decoration on this wall yet. Pick the 3D Lotus or 3D Cloud motif above to attach an embossed drawer handle.',
  boxDecorSize: 'Motif Size (Width / Ø)',
  boxDecorReliefDepth: '3D Relief Thickness',
  boxDecorStandoffDepth: 'Drawer Handle Standoff (0 = Flush)',
  boxDecorModeHandle: 'Drawer Pull',
  boxDecorModeRelief: 'Wall Relief',
  boxDecorRotation: 'Rotation Angle',
  boxDecorApplyOpposite: 'Mirror to Opposite Wall',
  unitSlot: 'pcs',
  unitHole: 'pcs',
  unitUnit: 'pcs',
  unitDeg: '°',

  tabBody: 'Body/Door',
  faceTabShort: {
    front: 'Front',
    rear: 'Rear',
    left: 'Left',
    right: 'Right',
    top: 'Top',
    bottom: 'Bot',
  },
  faceFullName: {
    front: 'Front Face',
    rear: 'Rear Door',
    left: 'Left Face',
    right: 'Right Face',
    top: 'Top Face',
    bottom: 'Bottom Face',
  },
  faceUsableArea: (w, h) => `Face area ${Math.round(w)} × ${Math.round(h)} mm`,
  faceFocusCamera: 'View Face',
  addEquipmentLabel: 'Add cutout / feature to this face',
  addPlcBtn: 'PLC Screen',
  addRectBtn: 'Rect Cutout',
  addFanBtn: 'Fan Hole',
  addSwitchBtn: 'Switches',
  addCableBtn: 'Cable Holes',
  emptyFaceHint:
    'No cutouts on this face yet. Use the buttons above to add a PLC, rect cutout, cooling fan, switches, or cable holes.',
  clearFaceCutoutsBtn: (count) => `Clear All on This Face (${count})`,
  moveToFaceLabel: 'Move to face',
  enableItemLabel: 'Enabled',
  deleteItemAria: 'Remove feature',
  equipTypePlc: 'PLC / HMI Screen',
  equipTypeRect: 'Rectangular Cutout',
  equipTypeFan: 'Cooling Fan + 4 Bolts',
  equipTypeSwitch: 'Switch Holes',
  equipTypeCable: 'Cable Holes',

  encPresetsTitle: 'Industrial Cabinet Presets',
  encOuterDimsTitle: 'Outer Cabinet Dimensions (W × H × D)',
  encWidth: 'Cabinet Width (W)',
  encHeight: 'Cabinet Height (H)',
  encDepth: 'Cabinet Depth (D)',
  encStructureTitle: '1-Piece Body, Edge Fillet & Rear Door',
  encEdgeFillet: 'Cabinet Edge Fillet (R)',
  encWallThickness: 'Body Wall Thickness (Monolithic)',
  encRearDoorThickness: 'Rear Door Thickness',
  encDoorAngle: 'Rear Door Open Angle',
  encIncludeRearDoor: 'Include rear door(s) in .STEP export',
  doorModeSingle: 'Single Hinged Door',
  doorModeDouble: 'Center Double Doors',
  doorModeNone: 'Open Back (No Rear Door)',
  doorInnerHingeNote: 'Inner Hinges',
  encRearDoorModeLabel: 'Rear Door Style',
  rearDoorModeAuto: 'Auto',
  rearDoorModeSingle: 'Single',
  rearDoorModeDouble: 'Double',
  rearDoorModeNone: 'None',
  encRearDoorHingeLabel: 'Hinge Side (Rear View)',
  rearDoorHingeLeft: 'Left Hinge',
  rearDoorHingeRight: 'Right Hinge',
  encRearDoorHandleLabel: 'Rear Handle / Latch',
  rearDoorHandleSwing: 'Swing',
  rearDoorHandleT: 'T-Handle',
  rearDoorHandleCam: 'Cam Lock',
  rearDoorHandleNone: 'None',
  rearDoorDisabledHint:
    'Rear door is currently disabled ("None"). Switch to Single or Double door to machine cutouts on the rear door.',
  rearDoorEnableSingleBtn: 'Enable Single Door',

  plcBrandLabel: 'PLC / HMI Brand',
  plcBrandCustom: 'Custom',
  plcModelPresetsLabel: (brand) => `${brand} Standard Cutouts`,
  plcWidth: 'PLC Panel Width (W)',
  plcHeight: 'PLC Panel Height (H)',
  plcClearance: 'Cutout Clearance (+mm easy fit)',
  plcActualCutout: (w, h, c) => `Actual cutout ${w} × ${h} mm (+${c} mm)`,
  rectWidth: 'Cutout Width (W)',
  rectHeight: 'Cutout Height (H)',
  rectCornerRadius: 'Corner Radius (R)',
  fanPresetLabel: 'Standard Cooling Fan Sizes (incl. 4 Bolt Holes)',
  fanCount: 'Fan Count',
  fanDiameter: 'Fan Opening Diameter (Ø)',
  fanBoltPitch: '4-Bolt Square Pitch',
  fanBoltDiameter: 'Mounting Screw Hole (Ø)',
  fanSpacing: 'Fan Center Spacing (X)',
  posOffsetX: 'Left–Right Position (X)',
  posOffsetY: 'Up–Down Position (Y)',

  swCount: 'Switch Hole Count',
  swStandardLabel: 'Standard Switch Sizes',
  swDiameter: 'Switch Hole Diameter (Ø)',
  swColumns: 'Switches per Row',
  swSpacingX: 'Horizontal Pitch (X)',
  swSpacingY: 'Vertical Row Pitch (Y)',

  cableCount: 'Cable Hole Count',
  cableStandardLabel: 'Standard Cable Hole Sizes',
  cableDiameter: 'Cable Hole Diameter (Ø)',
  cableColumns: 'Holes per Row',
  cableSpacingX: 'Horizontal Pitch (X)',
  cableSpacingY: 'Vertical Row Pitch (Y)',

  costEstimateTitle: 'Est. Cost (Cabinet Only)',
  costEstimateExclShort: 'Excl. hardware',
  costEstimateExclNote: 'Sheet-metal fabrication only — excludes PLC, switches, fans, hinges, handles & gasket.',
  costMaterialLabel: 'Sheet Metal Material (incl. 22% scrap)',
  costLaserLabel: (c) => (c > 0 ? `CNC Laser Blank & Cutouts (${c})` : 'CNC Laser Outer Blank'),
  costFabLabel: (door, dbl) =>
    door
      ? dbl
        ? 'Bending, Corner Weld & Finish (Double Door)'
        : 'Bending, Corner Weld & Finish (w/ Rear Door)'
      : 'Bending, Corner Weld & Finish (Body Only)',
  costDetailShow: 'Breakdown',
  costDetailHide: 'Hide',
  exportWarningHasErrors:
    'Design errors detected: overlapping or out-of-bounds cutouts are automatically skipped on export to keep the CAD solid watertight.',
  downloadStepPrimary: 'Download .STEP (ISO AP214 · 1:1 mm)',
  downloadStepShort: 'Download .STEP',
  downloadStlPrimary: 'Download .STL',
  openDrawingPrimary: '2D Drawing',
  drawingModalTitle: 'Control Box 2D Engineering Drawing',
  drawingFeaturesUnit: 'holes',
  drawingSheetLabel: (sheet, total) => `Sheet ${sheet}/${total}`,
  drawingTitleBlockBtn: 'Title Block',
  drawingTitleBlockHeading: 'Title Block Metadata',
  drawingTitleBlockDesc: 'Edit drawing metadata or upload a company logo — updates live on every sheet.',
  drawingPrintPdfBtn: 'Print / PDF',
  drawingCloseAria: 'Close drawing preview',
  drawingUploadLogoBtn: 'Upload Logo',
  drawingResetLogoBtn: 'Reset',
  exportSuccessPrefix: 'Exported:',
  exportErrorPrefix: 'Export failed:',
  receiptStepNote:
    'ISO 10303-21 STEP AP214 Solid B-Rep in mm — opens directly in SolidWorks, Fusion 360, Inventor, and FreeCAD.',
  receiptStlNote:
    'High-precision Binary STL in mm — ready for 3D printing slicers (Bambu Studio, Cura, PrusaSlicer).',

  confirmDownloadPrefix: 'Confirm',
  alreadyDownloadedShort: 'Downloaded · Click again',
  duplicateDownloadNotice: (filename) =>
    `Notice: You already downloaded this version (${filename}). Click the same button again to confirm re-download.`,
  confirmDownloadToast: (label) => `Click "${label}" again to confirm download`,
  redownloadSuccessToast: (filename, count) =>
    `Re-downloaded (#${count}): ${filename}`,
  downloadSuccessToast: (filename) => `Downloaded: ${filename}`,
  downloadedBadge: 'Downloaded',

  switchStyleLabel: 'Switch Style (MISUMI Ø22)',
  switchStyleAllHint: 'Apply to all',
  switchPerItemLabel: 'Per-Switch Type',
  switchStylePush: 'Push Switch',
  switchStyleSelector: 'Selector Switch',
  switchStyleEmergency: 'Emergency Stop',
  switchStylePushShort: 'Push',
  switchStyleSelectorShort: 'Selector',
  switchStyleEmergencyShort: 'E-Stop',
  addAirFilterBtn: 'Air Filter',
  fanFilterStyleLabel: 'Fan / Air Filter Assembly (MISUMI)',
  fanFilterOnly: 'Fan Only',
  fanWithFilter: 'Fan + Air Filter',
  airFilterOnly: 'Air Filter Only',
  equipTypeAirFilter: 'Air Filter (MISUMI E-SFG)',

  manualEditBtn: 'Manual Edit',
  manualEditActiveHint:
    'Manual Edit Mode · Drag cutouts to reposition or drag cabinet edge handles to resize W/H/D',
  manualEditDoneBtn: 'Done',

  summaryBox: (w, d, h, total, cols, rows) =>
    `${w} × ${d} × ${h} mm · ${total} slots (${cols}×${rows})`,
  summaryEnclosure: (w, h, d, plc, rect, fan, sw, cable) => {
    const parts = [`${w} × ${h} × ${d} mm`];
    if (plc > 0) parts.push(`${plc} PLC`);
    if (rect > 0) parts.push(`${rect} ${rect === 1 ? 'rect' : 'rects'}`);
    if (fan > 0) parts.push(`${fan} ${fan === 1 ? 'fan' : 'fans'}`);
    if (sw > 0) parts.push(`${sw} ${sw === 1 ? 'switch' : 'switches'}`);
    if (cable > 0) parts.push(`${cable} ${cable === 1 ? 'cable' : 'cables'}`);
    return parts.join(' · ');
  },

  issueMessage: (code, fallback) => {
    const map: Record<string, string> = {
      BOX_EXCEEDS_MAX_340: 'Organizer box outer dimensions cannot exceed 340 × 340 × 340 mm.',
      BOX_WALL_TOO_THICK: 'Wall thickness is too large for the current box footprint.',
      BOX_BOTTOM_TOO_THICK: 'Bottom thickness is too large relative to overall height.',
      POCKET_TOO_NARROW_X: 'Inner compartment width is too narrow; widen box or reduce columns.',
      POCKET_TOO_NARROW_Z: 'Inner compartment depth is too narrow; deepen box or reduce rows.',
      FILLET_CLAMPED: 'Vertical corner fillet exceeds safe limit and was clamped.',
      BASE_CHAMFER_CLAMPED: 'Base chamfer exceeds wall + bottom thickness and was clamped safely.',
      BOX_FDM_THIN_WALL: 'Wall, base, or divider thickness is below 1.2 mm (3 perimeters on a 0.4 mm FDM nozzle).',
      BOX_DECOR_OUT_OF_BOUNDS: 'One or more 3D wall decorations extend beyond the flat box wall edges.',
      ENC_BEND_RADIUS_TOO_TIGHT: 'Bend fillet radius is too tight for this sheet thickness and may crack during bending.',
      ENC_SHEET_TOO_THICK_FOR_BEND: 'Sheet thickness exceeds typical press-brake bending range (recommended 1.5–4.0 mm).',
      PLC_EXCEEDS_WIDTH: 'PLC screen cutout exceeds safe horizontal cabinet margin.',
      PLC_EXCEEDS_HEIGHT: 'PLC screen cutout exceeds safe vertical cabinet margin.',
      RECT_OUT_OF_BOUNDS: 'Rectangular cutout exceeds safe face margin.',
      FAN_BOLT_OVERLAP: 'Fan mounting bolt pitch is too small and intersects the center fan hole.',
      FAN_SPACING_TOO_TIGHT: 'Spacing between cooling fans is too tight.',
      FAN_OUT_OF_BOUNDS: 'Cooling fan or its mounting bolt holes exceed safe face margin.',
      SWITCH_OVERLAP_X: 'Horizontal switch pitch is smaller than switch hole diameter + 5 mm.',
      SWITCH_OVERLAP_Y: 'Vertical switch row pitch is smaller than switch hole diameter + 5 mm.',
      SWITCH_OUT_OF_BOUNDS: 'One or more switch holes fall outside safe face bounds.',
      SWITCH_PLC_COLLISION: 'Equipment holes collide with or are too close to a cutout.',
      CABLE_OVERLAP: 'Cable hole spacing is too tight for the selected hole diameter.',
      CABLE_OUT_OF_BOUNDS: 'Cable holes collide with cabinet edges or rear door seam.',
      FACE_FEATURE_COLLISION: 'Features on the same face overlap or are too close together.',
      REAR_DOOR_SEAM_CONFLICT:
        'Rear door cutout crosses the double-door center seam. Shift it onto the left or right leaf, or switch to Single Door.',
      REAR_DOOR_DISABLED_CUTOUTS:
        'Rear door has cutouts configured, but Rear Door Style is set to "None".',
    };
    return map[code] ?? fallback;
  },
};

export const TRANSLATIONS: Record<Language, Translations> = { th: TH, en: EN };

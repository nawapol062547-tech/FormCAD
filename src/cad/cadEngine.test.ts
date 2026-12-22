import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BOX_MATERIAL_IDS,
  BOX_MAX_DIM_MM,
  BOX_QUICK_PRESETS,
  DEFAULT_BOX_PARAMS,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  DEFAULT_ENCLOSURE_PARAMS,
  ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM,
  ENCLOSURE_MATERIAL_IDS,
  ENCLOSURE_QUICK_PRESETS,
  FAN_MODEL_PRESETS,
  MATERIAL_FINISHES,
  PLC_CUTOUT_CLEARANCE_MM,
  PLC_MODEL_PRESETS,
  createDefaultBoxDecoration,
  createDefaultEquipmentItem,
} from './presets';
import {
  computeBoxLayout,
  computeEnclosureLayout,
  estimateCabinetCost,
  fitAndPlaceEquipmentOnFace,
  formatMass,
  formatThb,
  rescaleBoxDecorations,
  rescaleEnclosureEquipment,
  resolveRearDoorConfig,
} from './validation';
import {
  buildElectricalEnclosureGroup,
  buildOrganizerBoxGroup,
  disposeObject3D,
  extractSolidBodies,
  extractTriangleMeshData,
} from './geometryBuilder';
import { createDefaultDrawingMeta, generateEnclosureDrawing } from './enclosureDrawing';
import { buildExportBaseName, generateBinarySTL, generateStepAP214 } from './exporters';
import {
  buildManualEditGizmos,
  computeDraggedEquipmentOffsets,
  computeResizedEnclosureParams,
  disposeManualEditGizmos,
  type EquipmentDragMeta,
} from './manualEditGizmos';
import type {
  EnclosureParams,
  FanFaceEquipment,
  MaterialFinishId,
  OrganizerBoxParams,
  RectCutoutFaceEquipment,
  SwitchFaceEquipment,
} from './types';

test('formatMass displays grams when < 1 kg and kilograms when >= 1 kg', () => {
  assert.equal(formatMass(0.485), '485 g');
  assert.equal(formatMass(0.052), '52 g');
  assert.equal(formatMass(0.0082), '8.2 g');
  assert.equal(formatMass(0.9994), '999 g');
  assert.equal(formatMass(0.9997), '1.00 kg');
  assert.equal(formatMass(1.0), '1.00 kg');
  assert.equal(formatMass(4.236), '4.24 kg');
  assert.equal(formatMass(0), '0 g');
});

test('all 6 engineering materials exist and are strictly partitioned by model type (cabinet vs box)', () => {
  const expectedIds: MaterialFinishId[] = ['a5052', 'sus304', 'ss400', 'abs', 'pla', 'acrylic'];
  assert.deepEqual(Object.keys(MATERIAL_FINISHES), expectedIds);
  assert.deepEqual([...ENCLOSURE_MATERIAL_IDS], ['a5052', 'sus304', 'ss400']);
  assert.deepEqual([...BOX_MATERIAL_IDS], ['abs', 'pla', 'acrylic']);
  for (const id of expectedIds) {
    assert.ok(MATERIAL_FINISHES[id].densityGcm3 > 0.8);
    assert.ok(MATERIAL_FINISHES[id].labelTh.length > 0);
    assert.ok(MATERIAL_FINISHES[id].labelEn.length > 0);
  }
  assert.equal(MATERIAL_FINISHES.acrylic.transparent, true);
  assert.ok((MATERIAL_FINISHES.acrylic.opacity ?? 1) < 0.7);
  assert.ok(MATERIAL_FINISHES.sus304.densityGcm3 > MATERIAL_FINISHES.a5052.densityGcm3);
  assert.equal(MATERIAL_FINISHES.ss400.densityGcm3, 7.85);
});

test('organizer box layout computes exact compartments, pocket sizes, and enforces 340x340x340 max envelope', () => {
  const layout = computeBoxLayout(DEFAULT_BOX_PARAMS, 'pla');
  assert.equal(layout.totalCompartments, 6);
  assert.equal(layout.innerWidth, 234);
  assert.equal(layout.innerDepth, 154);
  assert.ok(Math.abs(layout.pocketWidth - 230 / 3) < 0.01);
  assert.ok(Math.abs(layout.pocketDepth - 76) < 0.01);
  assert.equal(layout.xDividerPositions.length, 2);
  assert.equal(layout.zDividerPositions.length, 1);
  assert.equal(layout.zDividerPositions[0], 0);
  assert.equal(layout.issues.length, 0);
  assert.ok(layout.massKg > 0 && layout.massKg < 1, 'Default PLA box should be under 1 kg (shown in g)');
  assert.ok(formatMass(layout.massKg).endsWith(' g'));

  const oversized = computeBoxLayout(
    { ...DEFAULT_BOX_PARAMS, width: BOX_MAX_DIM_MM + 10 },
    'pla',
  );
  assert.ok(
    oversized.issues.some((i) => i.code === 'BOX_EXCEEDS_MAX_340' && i.severity === 'error'),
  );
});

test('organizer box base chamfer reduces volume and insets the bottom face by 45 degrees', () => {
  const noChamfer = computeBoxLayout({ ...DEFAULT_BOX_PARAMS, baseChamfer: 0 }, 'abs');
  const withChamfer = computeBoxLayout({ ...DEFAULT_BOX_PARAMS, baseChamfer: 5 }, 'abs');
  assert.ok(withChamfer.volumeCm3 < noChamfer.volumeCm3);

  for (const chamfer of [3, 6]) {
    const params = { ...DEFAULT_BOX_PARAMS, baseChamfer: chamfer };
    const group = buildOrganizerBoxGroup(params, 'acrylic');
    const mesh = extractTriangleMeshData(group);
    disposeObject3D(group);

    const w = mesh.boundsMax[0] - mesh.boundsMin[0];
    const h = mesh.boundsMax[1] - mesh.boundsMin[1];
    const d = mesh.boundsMax[2] - mesh.boundsMin[2];
    assert.ok(Math.abs(w - params.width) < 0.25, `W mismatch for C${chamfer}: ${w}`);
    assert.ok(Math.abs(h - params.height) < 0.25, `H mismatch for C${chamfer}: ${h}`);
    assert.ok(Math.abs(d - params.depth) < 0.25, `D mismatch for C${chamfer}: ${d}`);
    assert.ok(Math.abs(mesh.boundsMin[1]) < 0.01, 'Chamfered box must sit grounded at Y=0');

    let maxBottomX = 0;
    let maxBottomZ = 0;
    for (let i = 0; i < mesh.vertices.length; i += 3) {
      const vx = Math.abs(mesh.vertices[i]);
      const vy = mesh.vertices[i + 1];
      const vz = Math.abs(mesh.vertices[i + 2]);
      if (vy < 0.05) {
        if (vx > maxBottomX) maxBottomX = vx;
        if (vz > maxBottomZ) maxBottomZ = vz;
      }
    }
    const expectedHalfX = params.width / 2 - chamfer;
    const expectedHalfZ = params.depth / 2 - chamfer;
    assert.ok(
      Math.abs(maxBottomX - expectedHalfX) < 0.35,
      `Bottom X inset for C${chamfer}: expected ${expectedHalfX}, got ${maxBottomX}`,
    );
    assert.ok(
      Math.abs(maxBottomZ - expectedHalfZ) < 0.35,
      `Bottom Z inset for C${chamfer}: expected ${expectedHalfZ}, got ${maxBottomZ}`,
    );
  }
});

test('organizer box flags narrow pockets when too many compartments are requested', () => {
  const layout = computeBoxLayout(
    { ...DEFAULT_BOX_PARAMS, width: 100, columns: 8 },
    'abs',
  );
  assert.ok(layout.issues.some((i) => i.code === 'POCKET_TOO_NARROW_X'));
});

test('organizer box builds ONE single monolithic solid across stepped/flush/1x1/chamfered configs and exports valid Binary STL', () => {
  const configs = [
    { name: 'default_stepped_3x2', params: DEFAULT_BOX_PARAMS },
    {
      name: 'flush_3x3_max_cube',
      params: { ...DEFAULT_BOX_PARAMS, width: 340, depth: 340, height: 140, columns: 3, rows: 3, dividerHeightOffset: 0, baseChamfer: 3 },
    },
    {
      name: 'single_cavity_1x1_flat',
      params: { ...DEFAULT_BOX_PARAMS, columns: 1, rows: 1, baseChamfer: 0 },
    },
    {
      name: 'deep_chamfer_sharp_corners',
      params: { ...DEFAULT_BOX_PARAMS, cornerFillet: 0, baseChamfer: 5, bottomThickness: 3, dividerHeightOffset: 6 },
    },
  ];

  for (const cfg of configs) {
    const group = buildOrganizerBoxGroup(cfg.params, 'pla');
    const bodies = extractSolidBodies(group);
    const mesh = extractTriangleMeshData(group);
    disposeObject3D(group);

    assert.equal(
      bodies.length,
      1,
      `${cfg.name}: Organizer box MUST be 1 single monolithic solid, got ${bodies.map((b) => b.name).join(', ')}`,
    );
    assert.equal(bodies[0].name, 'box_monolithic_body');

    const stl = generateBinarySTL(mesh, `FormCAD_${cfg.name}`);
    assert.equal(stl.byteLength, 84 + mesh.triangleCount * 50);
    const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    assert.equal(dv.getUint32(80, true), mesh.triangleCount);
  }
});

test('cabinet supports default 2mm edge fillet, plain rect cutout, cooling fan with 4 mounting bolt holes, and bare cable holes (no glands)', () => {
  assert.equal(DEFAULT_ENCLOSURE_PARAMS.edgeFillet, DEFAULT_CABINET_EDGE_FILLET_MM);
  assert.equal(DEFAULT_CABINET_EDGE_FILLET_MM, 2);
  assert.ok(FAN_MODEL_PRESETS.length >= 5);

  const fanItem: FanFaceEquipment = {
    ...(createDefaultEquipmentItem('fan', 'right', 'fan_test_1') as FanFaceEquipment),
    offsetX: -40,
    offsetY: 60,
  };
  const rectItem: RectCutoutFaceEquipment = {
    ...(createDefaultEquipmentItem('rect', 'left', 'rect_test_1') as RectCutoutFaceEquipment),
    width: 90,
    height: 60,
    cornerRadius: 2,
    offsetX: 0,
    offsetY: 20,
  };
  const params: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    width: 400,
    depth: 260,
    height: 440,
    edgeFillet: 2,
    equipment: [...DEFAULT_ENCLOSURE_PARAMS.equipment, fanItem, rectItem],
  };

  const layout = computeEnclosureLayout(params, 'ss400');
  assert.equal(layout.totalFanCount, 1);
  assert.equal(layout.totalRectCount, 1);
  assert.equal(layout.faces.right.fanHoles.length, 1);
  assert.equal(layout.faces.right.fanBoltHoles.length, 4, 'Each cooling fan must generate 4 corner mounting bolt holes');
  assert.equal(layout.faces.left.rectCutouts.length, 1);
  assert.equal(layout.issues.length, 0);

  // Verify bolt hole overlap detection when bolt pitch is too small for main fan cutout
  const badFanParams: EnclosureParams = {
    ...params,
    equipment: [
      { ...fanItem, fanDiameter: 110, boltPitch: 70, boltHoleDiameter: 6 },
    ],
  };
  const badFanLayout = computeEnclosureLayout(badFanParams, 'ss400');
  assert.ok(badFanLayout.issues.some((i) => i.code === 'FAN_BOLT_OVERLAP'));

  // Verify cable holes do NOT generate cable gland hardware meshes even when showPreviewHardware=true
  const encGroup = buildElectricalEnclosureGroup(params, 'ss400', { showPreviewHardware: true });
  let glandMeshCount = 0;
  encGroup.traverse((obj) => {
    if (obj.name.toLowerCase().includes('gland') || obj.name.toLowerCase().includes('cable_nut')) {
      glandMeshCount++;
    }
  });
  assert.equal(glandMeshCount, 0, 'Cable holes must be bare through-holes with zero gland hardware meshes');
  disposeObject3D(encGroup);
});

test('electrical enclosure computes per-face PLC, switch, fan, cable cutouts and >500mm double-door flag', () => {
  const keyence10 = PLC_MODEL_PRESETS.find((p) => p.id === 'keyence_vt5_w10');
  assert.ok(keyence10, 'Keyence VT5-W10 preset should exist');

  const singleLayout = computeEnclosureLayout(
    { ...DEFAULT_ENCLOSURE_PARAMS, width: ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM },
    'a5052',
  );
  assert.equal(singleLayout.isDoubleDoor, false, 'Width == 500mm must remain single door');

  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600');
  assert.ok(widePreset, 'Wide 600mm preset must exist');

  const layout = computeEnclosureLayout(widePreset.params, 'sus304');
  assert.equal(layout.isDoubleDoor, true, 'Width > 500mm must enable center-opening double doors');
  assert.equal(layout.faces.front.plcRects.length, 1);
  assert.equal(layout.faces.front.plcRects[0].nominalWidth, keyence10.cutoutWidth);
  assert.equal(layout.faces.front.plcRects[0].nominalHeight, keyence10.cutoutHeight);
  assert.equal(layout.faces.front.plcRects[0].clearance, PLC_CUTOUT_CLEARANCE_MM);
  assert.equal(layout.faces.front.plcRects[0].width, keyence10.cutoutWidth + PLC_CUTOUT_CLEARANCE_MM);
  assert.equal(layout.faces.front.plcRects[0].height, keyence10.cutoutHeight + PLC_CUTOUT_CLEARANCE_MM);
  assert.equal(layout.faces.front.switchHoles.length, 6);
  assert.equal(layout.faces.left.fanHoles.length, 1);
  assert.equal(layout.faces.left.fanBoltHoles.length, 4);
  assert.equal(layout.faces.right.cableHoles.length, 3);
  assert.equal(layout.totalPlcCount, 1);
  assert.equal(layout.totalSwitchCount, 6);
  assert.equal(layout.totalFanCount, 1);
  assert.equal(layout.totalCableCount, 3);
  assert.equal(layout.issues.length, 0);
});

test('switch Left-Right offsetX shifts switch holes horizontally and detects same-face collisions only', () => {
  const baseLayout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'a5052');
  const baseXs = baseLayout.faces.front.switchHoles.map((h) => h.x);

  const shiftedLeftParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((item) =>
      item.type === 'switch' ? { ...item, offsetX: -55 } : item,
    ),
  };
  const leftLayout = computeEnclosureLayout(shiftedLeftParams, 'a5052');
  const leftXs = leftLayout.faces.front.switchHoles.map((h) => h.x);
  assert.equal(leftXs.length, baseXs.length);
  for (let i = 0; i < baseXs.length; i++) {
    assert.ok(Math.abs(leftXs[i] - (baseXs[i] - 55)) < 0.001, 'Left shift must move X by -55 mm');
  }
  assert.equal(leftLayout.issues.length, 0);

  const shiftedRightParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((item) =>
      item.type === 'switch' ? { ...item, offsetX: 55 } : item,
    ),
  };
  const rightLayout = computeEnclosureLayout(shiftedRightParams, 'a5052');
  const rightXs = rightLayout.faces.front.switchHoles.map((h) => h.x);
  for (let i = 0; i < baseXs.length; i++) {
    assert.ok(Math.abs(rightXs[i] - (baseXs[i] + 55)) < 0.001, 'Right shift must move X by +55 mm');
  }

  // Moving switches up to overlap front PLC triggers SWITCH_PLC_COLLISION on front face
  const collidingParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((item) =>
      item.type === 'switch' ? { ...item, offsetY: 96 } : item,
    ),
  };
  const collidingLayout = computeEnclosureLayout(collidingParams, 'a5052');
  assert.ok(collidingLayout.issues.some((i) => i.code === 'SWITCH_PLC_COLLISION'));

  // Moving those same switches to the TOP face at offsetY = 0 must NOT collide with front PLC
  const topSwitchParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((item) =>
      item.type === 'switch' ? { ...item, face: 'top' as const, offsetX: 0, offsetY: 0 } : item,
    ),
  };
  const topSwitchLayout = computeEnclosureLayout(topSwitchParams, 'a5052');
  assert.equal(topSwitchLayout.faces.front.switchHoles.length, 0);
  assert.equal(topSwitchLayout.faces.top.switchHoles.length, 2);
  assert.equal(topSwitchLayout.issues.length, 0);
});

test('single-door enclosure (<=500mm) is a 1-piece 5-sided monolithic body + 1 thick rear door with concealed internal hinges', () => {
  const params = DEFAULT_ENCLOSURE_PARAMS;
  assert.ok(params.width <= ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM);

  const encGroup = buildElectricalEnclosureGroup(params, 'a5052', {
    showPreviewHardware: true,
  });

  const bodies = extractSolidBodies(encGroup);
  assert.equal(
    bodies.length,
    2,
    `Single-door enclosure must export exactly 2 solids (1-piece body + 1 door), got ${bodies.map((b) => b.name).join(', ')}`,
  );
  assert.equal(bodies[0].name, 'enclosure_monolithic_body');
  assert.equal(bodies[1].name, 'enclosure_rear_door');

  const leftPivot = encGroup.getObjectByName('rear_door_left_pivot');
  const rightPivot = encGroup.getObjectByName('rear_door_right_pivot');
  assert.ok(leftPivot, 'rear_door_left_pivot must exist for single door');
  assert.equal(rightPivot, undefined, 'rear_door_right_pivot must not exist for <=500mm single door');

  encGroup.updateMatrixWorld(true);
  let hingeCount = 0;
  encGroup.traverse((obj) => {
    if (obj.name.startsWith('internal_hinge_')) {
      hingeCount++;
    }
  });
  assert.equal(hingeCount, 0, '3D hinge hardware meshes should be omitted while keeping door pivot');

  leftPivot.rotation.y = Math.PI / 2;
  encGroup.updateMatrixWorld(true);
  const swungPoint = new THREE.Vector3(params.width - 10, params.height / 2, 0).applyMatrix4(
    leftPivot.matrixWorld,
  );
  assert.ok(
    swungPoint.z < -params.depth / 2 - 200,
    `Swung single door must clear cabinet into -Z, got z=${swungPoint.z}`,
  );
  leftPivot.rotation.y = 0;

  const meshWithHw = extractTriangleMeshData(encGroup);
  disposeObject3D(encGroup);

  const encNoHw = buildElectricalEnclosureGroup(params, 'a5052', { showPreviewHardware: false });
  const meshNoHw = extractTriangleMeshData(encNoHw);
  disposeObject3D(encNoHw);

  assert.equal(meshWithHw.triangleCount, meshNoHw.triangleCount);

  const w = meshWithHw.boundsMax[0] - meshWithHw.boundsMin[0];
  const h = meshWithHw.boundsMax[1] - meshWithHw.boundsMin[1];
  const d = meshWithHw.boundsMax[2] - meshWithHw.boundsMin[2];
  assert.ok(Math.abs(w - params.width) < 0.25, `Expected W=${params.width}, got ${w}`);
  assert.ok(Math.abs(h - params.height) < 0.25, `Expected H=${params.height}, got ${h}`);
  assert.ok(Math.abs(d - params.depth) < 0.25, `Expected D=${params.depth}, got ${d}`);
});

test('wide enclosure (>500mm) auto-builds 1-piece body + center-opening double doors without hinge meshes', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const params = widePreset.params;

  const encGroup = buildElectricalEnclosureGroup(params, 'sus304', {
    showPreviewHardware: true,
  });

  const bodies = extractSolidBodies(encGroup);
  assert.equal(
    bodies.length,
    3,
    `Double-door enclosure must export exactly 3 solids (1-piece body + 2 doors), got ${bodies.map((b) => b.name).join(', ')}`,
  );
  assert.equal(bodies[0].name, 'enclosure_monolithic_body');
  assert.equal(bodies[1].name, 'enclosure_rear_door_left');
  assert.equal(bodies[2].name, 'enclosure_rear_door_right');

  const leftPivot = encGroup.getObjectByName('rear_door_left_pivot');
  const rightPivot = encGroup.getObjectByName('rear_door_right_pivot');
  assert.ok(leftPivot, 'rear_door_left_pivot must exist for double doors');
  assert.ok(rightPivot, 'rear_door_right_pivot must exist for double doors');

  encGroup.updateMatrixWorld(true);
  let hingeMeshes = 0;
  encGroup.traverse((obj) => {
    if (obj.name.startsWith('internal_hinge_')) {
      hingeMeshes++;
    }
  });
  assert.equal(hingeMeshes, 0, '3D hinge hardware meshes should be omitted on double doors');

  leftPivot.rotation.y = Math.PI / 2;
  rightPivot.rotation.y = -Math.PI / 2;
  encGroup.updateMatrixWorld(true);
  const leftCenterEdge = new THREE.Vector3(params.width / 2 - 10, params.height / 2, 0).applyMatrix4(
    leftPivot.matrixWorld,
  );
  const rightCenterEdge = new THREE.Vector3(-(params.width / 2 - 10), params.height / 2, 0).applyMatrix4(
    rightPivot.matrixWorld,
  );
  assert.ok(leftCenterEdge.z < -params.depth / 2 - 200, `Left door must swing into -Z, got z=${leftCenterEdge.z}`);
  assert.ok(rightCenterEdge.z < -params.depth / 2 - 200, `Right door must swing into -Z, got z=${rightCenterEdge.z}`);

  disposeObject3D(encGroup);
});

test('SolidWorks STEP AP214 MANIFOLD_SOLID_BREP is strictly watertight (badEdges === 0) across Monolithic Boxes, Filleted Enclosures, and ALL 5 Custom Faces', () => {
  const boxSteppedGroup = buildOrganizerBoxGroup(DEFAULT_BOX_PARAMS, 'pla');
  const boxSteppedBodies = extractSolidBodies(boxSteppedGroup);
  disposeObject3D(boxSteppedGroup);

  const boxFlushGroup = buildOrganizerBoxGroup(
    { ...DEFAULT_BOX_PARAMS, width: 340, depth: 340, height: 140, columns: 3, rows: 3, dividerHeightOffset: 0, baseChamfer: 3 },
    'abs',
  );
  const boxFlushBodies = extractSolidBodies(boxFlushGroup);
  disposeObject3D(boxFlushGroup);

  const boxDeepChamferGroup = buildOrganizerBoxGroup(
    { ...DEFAULT_BOX_PARAMS, cornerFillet: 0, baseChamfer: 5, bottomThickness: 3, dividerHeightOffset: 4 },
    'acrylic',
  );
  const boxDeepChamferBodies = extractSolidBodies(boxDeepChamferGroup);
  disposeObject3D(boxDeepChamferGroup);

  const singleEncR0Group = buildElectricalEnclosureGroup(
    { ...DEFAULT_ENCLOSURE_PARAMS, edgeFillet: 0 },
    'a5052',
    { showPreviewHardware: false },
  );
  const singleEncR0Bodies = extractSolidBodies(singleEncR0Group);
  disposeObject3D(singleEncR0Group);

  const singleEncR2Group = buildElectricalEnclosureGroup(
    { ...DEFAULT_ENCLOSURE_PARAMS, edgeFillet: 2 },
    'ss400',
    { showPreviewHardware: false },
  );
  const singleEncR2Bodies = extractSolidBodies(singleEncR2Group);
  disposeObject3D(singleEncR2Group);

  const singleEncR8Group = buildElectricalEnclosureGroup(
    { ...DEFAULT_ENCLOSURE_PARAMS, edgeFillet: 8 },
    'sus304',
    { showPreviewHardware: false },
  );
  const singleEncR8Bodies = extractSolidBodies(singleEncR8Group);
  disposeObject3D(singleEncR8Group);

  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const doubleEncGroup = buildElectricalEnclosureGroup(widePreset.params, 'sus304', {
    showPreviewHardware: false,
  });
  const doubleEncBodies = extractSolidBodies(doubleEncGroup);
  disposeObject3D(doubleEncGroup);

  // Stress test: PLC + Plain Rect + Fan (with 4 bolts) + Switch + Bare Cable simultaneously on ALL 5 faces with 2mm edge fillet
  const topSwitch = {
    ...(createDefaultEquipmentItem('switch', 'top', 't1') as SwitchFaceEquipment),
    offsetX: -75,
    offsetY: 0,
  };
  const leftRect = {
    ...(createDefaultEquipmentItem('rect', 'left', 'lr1') as RectCutoutFaceEquipment),
    width: 80,
    height: 55,
    offsetX: 0,
    offsetY: 75,
  };
  const rightFan = {
    ...(createDefaultEquipmentItem('fan', 'right', 'rf1') as FanFaceEquipment),
    offsetX: 0,
    offsetY: 85,
  };
  const bottomCable = createDefaultEquipmentItem('cable', 'bottom', 'b1');
  const topPlc = {
    ...createDefaultEquipmentItem('plc', 'top', 'p1'),
    offsetX: 65,
    offsetY: 0,
  };
  const fiveFaceParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    width: 440,
    height: 460,
    depth: 280,
    edgeFillet: 2,
    equipment: [
      ...DEFAULT_ENCLOSURE_PARAMS.equipment,
      topSwitch,
      leftRect,
      rightFan,
      bottomCable,
      topPlc,
    ],
  };
  const fiveFaceGroup = buildElectricalEnclosureGroup(fiveFaceParams, 'ss400', {
    showPreviewHardware: true,
  });
  const fiveFaceBodies = extractSolidBodies(fiveFaceGroup);
  disposeObject3D(fiveFaceGroup);

  for (const [label, bodies] of [
    ['OrganizerBox_Stepped_1Piece', boxSteppedBodies],
    ['OrganizerBox_Flush_3x3_1Piece', boxFlushBodies],
    ['OrganizerBox_DeepChamfer_1Piece', boxDeepChamferBodies],
    ['SingleDoorEnclosure_Fillet0', singleEncR0Bodies],
    ['SingleDoorEnclosure_Fillet2', singleEncR2Bodies],
    ['SingleDoorEnclosure_Fillet8', singleEncR8Bodies],
    ['DoubleDoorEnclosure_600mm_Fillet2', doubleEncBodies],
    ['FiveFaceCustom_WithFanAndRect', fiveFaceBodies],
  ] as const) {
    const stepText = generateStepAP214(bodies, `Test_${label}`, `FormCAD ${label}`);

    assert.ok(/^[\x09\x0A\x0D\x20-\x7E]+$/.test(stepText), `${label} STEP must be pure ASCII`);
    assert.ok(stepText.startsWith('ISO-10303-21;'));
    assert.ok(stepText.includes('SI_UNIT(.MILLI.,.METRE.)'));
    assert.ok(stepText.includes('PRODUCT_RELATED_PRODUCT_CATEGORY'));
    assert.ok(stepText.includes('ADVANCED_BREP_SHAPE_REPRESENTATION'));
    assert.ok(stepText.includes('MANIFOLD_SOLID_BREP'));
    assert.ok(stepText.includes('ADVANCED_FACE'));
    assert.ok(stepText.includes('PLANE'));
    assert.ok(stepText.includes('CLOSED_SHELL'));
    assert.ok(!stepText.includes('FACETED_BREP'), 'Must not emit unsupported FACETED_BREP');
    assert.ok(!stepText.includes('=FACE('), 'Must not emit abstract bare FACE entity');
    assert.ok(stepText.trim().endsWith('END-ISO-10303-21;'));

    const solidMatches = stepText.match(/=MANIFOLD_SOLID_BREP\(/g) ?? [];
    assert.equal(
      solidMatches.length,
      bodies.length,
      `${label}: expected ${bodies.length} MANIFOLD_SOLID_BREP entities, got ${solidMatches.length}`,
    );

    const definedIds = new Set<string>();
    const edgeUsage = new Map<string, { t: number; f: number }>();
    const dataSection = stepText.split('DATA;')[1].split('ENDSEC;')[0];
    const dataLines = dataSection.split(/\r?\n/).filter((l) => l.startsWith('#'));

    for (const line of dataLines) {
      const defMatch = line.match(/^#(\d+)=/);
      assert.ok(defMatch, `Invalid STEP entity line: ${line}`);
      definedIds.add(defMatch[1]);

      if (line.includes('=EDGE_CURVE(')) {
        edgeUsage.set(defMatch[1], { t: 0, f: 0 });
      }
      const oeMatch = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
      if (oeMatch) {
        const stats = edgeUsage.get(oeMatch[1]);
        assert.ok(stats, `ORIENTED_EDGE references unknown EDGE_CURVE #${oeMatch[1]}`);
        if (oeMatch[2] === 'T') stats.t++;
        else stats.f++;
      }
    }

    for (const line of dataLines) {
      const rhs = line.slice(line.indexOf('=') + 1);
      for (const m of rhs.matchAll(/#(\d+)/g)) {
        assert.ok(definedIds.has(m[1]), `${label}: dangling entity ref #${m[1]} in ${line}`);
      }
    }

    let badEdges = 0;
    for (const [, counts] of edgeUsage) {
      if (counts.t !== counts.f || counts.t < 1) {
        badEdges++;
      }
    }
    assert.equal(
      badEdges,
      0,
      `${label}: expected 0 open/unmatched manifold edges, found ${badEdges} out of ${edgeUsage.size}`,
    );
  }
});

test('organizer box 3D lotus and cloud wall decorations protrude cleanly on all 4 walls and export watertight STEP + STL', () => {
  const frontLotus = createDefaultBoxDecoration('lotus', 'front', 't1');
  frontLotus.size = 44;
  frontLotus.extrusionDepth = 9;
  frontLotus.standoffDepth = 8; // drawer pull protrusion = 17 mm on +Z

  const rightCloud = createDefaultBoxDecoration('cloud', 'right', 't2');
  rightCloud.size = 58;
  rightCloud.extrusionDepth = 8;
  rightCloud.standoffDepth = 8; // drawer pull protrusion = 16 mm on +X

  const leftLotusFlat = createDefaultBoxDecoration('lotus', 'left', 't3');
  leftLotusFlat.size = 40;
  leftLotusFlat.extrusionDepth = 7;
  leftLotusFlat.standoffDepth = 0; // flush embossed relief = 7 mm on -X

  const backCloud = createDefaultBoxDecoration('cloud', 'back', 't4');
  backCloud.size = 54;
  backCloud.extrusionDepth = 8;
  backCloud.standoffDepth = 6; // drawer pull protrusion = 14 mm on -Z

  const decoratedParams: OrganizerBoxParams = {
    ...DEFAULT_BOX_PARAMS,
    decorations: [frontLotus, rightCloud, leftLotusFlat, backCloud],
  };

  const baseLayout = computeBoxLayout(DEFAULT_BOX_PARAMS, 'pla');
  const decorLayout = computeBoxLayout(decoratedParams, 'pla');
  assert.equal(baseLayout.totalDecorations, 0);
  assert.equal(decorLayout.totalDecorations, 4);
  assert.ok(decorLayout.volumeCm3 > baseLayout.volumeCm3, 'Decorations must add solid volume');
  assert.equal(decorLayout.issues.length, 0, 'Well-sized wall decorations should produce 0 DFM warnings');

  // Oversized decoration triggers BOX_DECOR_OUT_OF_BOUNDS warning
  const oversizedLayout = computeBoxLayout(
    {
      ...DEFAULT_BOX_PARAMS,
      decorations: [{ ...frontLotus, size: 120 }],
    },
    'pla',
  );
  assert.ok(
    oversizedLayout.issues.some((i) => i.code === 'BOX_DECOR_OUT_OF_BOUNDS'),
    'Oversized decoration taller than box wall must emit BOX_DECOR_OUT_OF_BOUNDS warning',
  );

  const group = buildOrganizerBoxGroup(decoratedParams, 'pla');
  const bodies = extractSolidBodies(group);
  const mesh = extractTriangleMeshData(group);
  disposeObject3D(group);

  assert.ok(bodies.length > 10, `Expected box body + sculpted lotus/cloud solid parts, got ${bodies.length}`);
  assert.equal(bodies[0].name, 'box_monolithic_body');

  // Verify exact outward 3D protrusions on all 4 walls
  const halfW = decoratedParams.width / 2;
  const halfD = decoratedParams.depth / 2;
  assert.ok(
    Math.abs(mesh.boundsMax[2] - (halfD + 17)) < 0.25,
    `Front lotus knob must reach +Z=${halfD + 17}, got ${mesh.boundsMax[2].toFixed(2)}`,
  );
  assert.ok(
    Math.abs(mesh.boundsMin[2] - (-halfD - 14)) < 0.25,
    `Back cloud pull must reach -Z=${-halfD - 14}, got ${mesh.boundsMin[2].toFixed(2)}`,
  );
  assert.ok(
    Math.abs(mesh.boundsMax[0] - (halfW + 16)) < 0.25,
    `Right cloud pull must reach +X=${halfW + 16}, got ${mesh.boundsMax[0].toFixed(2)}`,
  );
  assert.ok(
    Math.abs(mesh.boundsMin[0] - (-halfW - 7)) < 0.25,
    `Left flush lotus relief must reach -X=${-halfW - 7}, got ${mesh.boundsMin[0].toFixed(2)}`,
  );

  // Verify Binary STL export integrity
  const stlBytes = generateBinarySTL(mesh, 'Test_Box_Decorated');
  assert.equal(stlBytes.byteLength, 84 + mesh.triangleCount * 50);

  // Verify STEP AP214 manifold watertightness (badEdges === 0 across EVERY sculpted part)
  const stepText = generateStepAP214(bodies, 'Test_Box_Decorated', 'Box with 3D lotus & cloud knobs');
  const solidMatches = stepText.match(/=MANIFOLD_SOLID_BREP\(/g) ?? [];
  assert.equal(solidMatches.length, bodies.length);

  const edgeUsage = new Map<string, { t: number; f: number }>();
  const dataSection = stepText.split('DATA;')[1].split('ENDSEC;')[0];
  for (const line of dataSection.split(/\r?\n/)) {
    const defMatch = line.match(/^#(\d+)=EDGE_CURVE\(/);
    if (defMatch) {
      edgeUsage.set(defMatch[1], { t: 0, f: 0 });
      continue;
    }
    const oeMatch = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
    if (oeMatch) {
      const stats = edgeUsage.get(oeMatch[1]);
      assert.ok(stats, `Missing EDGE_CURVE #${oeMatch[1]}`);
      if (oeMatch[2] === 'T') stats.t++;
      else stats.f++;
    }
  }
  let badEdges = 0;
  for (const [, counts] of edgeUsage) {
    if (counts.t !== counts.f || counts.t < 1) badEdges++;
  }
  assert.equal(
    badEdges,
    0,
    `Decorated box STEP must have 0 open/unmatched manifold edges, found ${badEdges} out of ${edgeUsage.size}`,
  );
});

test('cabinet sealing lip protrudes outward into rear door gasket, MISUMI hinge knuckles stay coaxial at 90 deg, and PLC cutout adds +3mm clearance', () => {
  const params = DEFAULT_ENCLOSURE_PARAMS;
  const layout = computeEnclosureLayout(params, 'a5052');

  // 1. Verify +3 mm PLC cutout clearance on default Seeku 4.3" (130x80 -> 133x83)
  assert.equal(PLC_CUTOUT_CLEARANCE_MM, 3);
  assert.equal(layout.faces.front.plcRects.length, 1);
  assert.equal(layout.faces.front.plcRects[0].width, 133);
  assert.equal(layout.faces.front.plcRects[0].height, 83);

  // 2. Verify protruding cabinet sealing lip extends OUTWARD (-Z) past rearBodyZ into door cavity
  const encGroup = buildElectricalEnclosureGroup(params, 'a5052', { showPreviewHardware: true });
  const bodies = extractSolidBodies(encGroup);
  const bodyMesh = bodies.find((b) => b.name === 'enclosure_monolithic_body')!.mesh;
  const doorMesh = bodies.find((b) => b.name === 'enclosure_rear_door')!.mesh;

  assert.ok(
    bodyMesh.boundsMin[2] < layout.rearBodyZ - 10,
    `Cabinet sealing lip must protrude outward (-Z) past rearBodyZ (${layout.rearBodyZ}), got minZ=${bodyMesh.boundsMin[2].toFixed(2)}`,
  );
  assert.ok(
    bodyMesh.boundsMin[2] > doorMesh.boundsMin[2] + params.wallThickness,
    `Protruding lip tip (${bodyMesh.boundsMin[2].toFixed(2)}) must nest inside closed rear door back wall (${(doorMesh.boundsMin[2] + params.wallThickness).toFixed(2)})`,
  );

  // 3. Verify rear door pivot rotates cleanly at 90° without emitting 3D hinge hardware meshes
  const leftPivot = encGroup.getObjectByName('rear_door_left_pivot')!;
  assert.ok(leftPivot, 'rear_door_left_pivot must exist for hinged door animation');
  assert.equal(encGroup.getObjectByName('internal_hinge_left_body_1'), undefined);
  assert.equal(encGroup.getObjectByName('internal_hinge_single_door_leaf_1'), undefined);

  leftPivot.rotation.y = Math.PI / 2;
  encGroup.updateMatrixWorld(true);

  const pivotAxisPt = new THREE.Vector3(0, params.height * 0.18, 0).applyMatrix4(
    leftPivot.matrixWorld,
  );
  const pivotWorld = new THREE.Vector3();
  leftPivot.getWorldPosition(pivotWorld);
  assert.ok(
    Math.hypot(pivotAxisPt.x - pivotWorld.x, pivotAxisPt.z - pivotWorld.z) < 0.05,
    'Door pivot axis must stay strictly stationary when opened to 90°',
  );

  disposeObject3D(encGroup);
});

test('preview hardware toggle hides hinges, handles, and gasket; rear rim bends flush; FDM and bending DFM rules trigger cleanly', () => {
  // 1. Single-door & double-door with showPreviewHardware: false must omit hinges, handles, gasket, and preview hardware
  for (const width of [DEFAULT_ENCLOSURE_PARAMS.width, 620]) {
    const params: EnclosureParams = { ...DEFAULT_ENCLOSURE_PARAMS, width };
    const bareGroup = buildElectricalEnclosureGroup(params, 'a5052', { showPreviewHardware: false });
    const forbiddenNames: string[] = [];
    bareGroup.traverse((obj) => {
      if (
        obj.name.startsWith('internal_hinge_') ||
        obj.name.startsWith('door_swing_handle_') ||
        obj.name.startsWith('door_gasket_') ||
        obj.name === 'preview_hardware_group'
      ) {
        forbiddenNames.push(obj.name);
      }
    });
    assert.deepEqual(
      forbiddenNames,
      [],
      `Expected no hinges, handles, gasket, or preview hardware when showPreviewHardware=false (W=${width}), found: ${forbiddenNames.join(', ')}`,
    );

    const bodies = extractSolidBodies(bareGroup);
    assert.ok(
      bodies.some((b) => b.name === 'enclosure_monolithic_body'),
      'Monolithic cabinet body must still be built when preview hardware is hidden',
    );
    assert.ok(
      bodies.some((b) => b.name.startsWith('enclosure_rear_door')),
      'Rear door(s) must still be built when preview hardware is hidden',
    );
    disposeObject3D(bareGroup);
  }

  // 2. FDM 3D Printing DFM rule for Organizer Box
  const defaultBoxLayout = computeBoxLayout(DEFAULT_BOX_PARAMS, 'pla');
  assert.ok(
    !defaultBoxLayout.issues.some((i) => i.code === 'BOX_FDM_THIN_WALL'),
    'Default organizer box must not trigger BOX_FDM_THIN_WALL',
  );
  const thinFdmBox = computeBoxLayout({ ...DEFAULT_BOX_PARAMS, wallThickness: 1.0 }, 'pla');
  assert.ok(
    thinFdmBox.issues.some((i) => i.code === 'BOX_FDM_THIN_WALL' && i.severity === 'warning'),
    'Wall < 1.2 mm must trigger BOX_FDM_THIN_WALL warning for FDM printing',
  );

  // 3. Sheet Metal Bending DFM rules for Electrical Cabinet
  const defaultEncLayout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'a5052');
  assert.ok(
    !defaultEncLayout.issues.some(
      (i) => i.code === 'ENC_BEND_RADIUS_TOO_TIGHT' || i.code === 'ENC_SHEET_TOO_THICK_FOR_BEND',
    ),
    'Default electrical cabinet must not trigger sheet-metal bending warnings',
  );
  const tightBendEnc = computeEnclosureLayout(
    { ...DEFAULT_ENCLOSURE_PARAMS, wallThickness: 4.0, edgeFillet: 1.0 },
    'sus304',
  );
  assert.ok(
    tightBendEnc.issues.some((i) => i.code === 'ENC_BEND_RADIUS_TOO_TIGHT' && i.severity === 'warning'),
    'Tight bend radius (R < 0.4 * t) must trigger ENC_BEND_RADIUS_TOO_TIGHT warning',
  );
  const thickSheetEnc = computeEnclosureLayout(
    { ...DEFAULT_ENCLOSURE_PARAMS, wallThickness: 7.0, edgeFillet: 4.0 },
    'ss400',
  );
  assert.ok(
    thickSheetEnc.issues.some((i) => i.code === 'ENC_SHEET_TOO_THICK_FOR_BEND' && i.severity === 'warning'),
    'Sheet thickness > 6 mm must trigger ENC_SHEET_TOO_THICK_FOR_BEND warning',
  );
});

test('thin rear door (10mm) keeps concealed MISUMI hinges strictly inside outer door skin with zero NaN vertices', () => {
  const thinDoorParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    width: 600,
    rearCoverThickness: 10,
    wallThickness: 2.0,
  };
  const group = buildElectricalEnclosureGroup(thinDoorParams, 'sus304', { showPreviewHardware: true });
  group.updateMatrixWorld(true);

  const outerDoorBackZ = -thinDoorParams.depth / 2;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const pos = obj.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count * 3; i++) {
        assert.ok(Number.isFinite(pos.array[i]), `Found NaN vertex in ${obj.name}`);
      }
      // Verify no hinge part pokes past the closed door outer back face (-D/2)
      let p: THREE.Object3D | null = obj;
      let isHinge = false;
      while (p) {
        if (p.name.startsWith('internal_hinge_')) {
          isHinge = true;
          break;
        }
        p = p.parent;
      }
      if (isHinge) {
        const box = new THREE.Box3().setFromObject(obj);
        assert.ok(
          box.min.z >= outerDoorBackZ + thinDoorParams.wallThickness - 0.5,
          `Hinge part under ${obj.parent?.name} pokes outside thin door back skin! minZ=${box.min.z.toFixed(2)}, doorInnerWallZ=${(outerDoorBackZ + thinDoorParams.wallThickness).toFixed(2)}`,
        );
      }
    }
  });
  disposeObject3D(group);
});

test('estimateCabinetCost calculates realistic enclosure-only fabrication pricing across materials, door configs, and cutouts', () => {
  assert.equal(formatThb(2050), '฿2,050');
  assert.equal(formatThb(0), '฿0');

  const baseA5052Layout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'a5052');
  const baseA5052 = estimateCabinetCost(DEFAULT_ENCLOSURE_PARAMS, baseA5052Layout, 'a5052');

  assert.equal(
    baseA5052.totalThb,
    baseA5052.materialCostThb + baseA5052.laserCostThb + baseA5052.fabricationCostThb,
    'Total cost must equal sum of material + laser + fabrication costs',
  );
  assert.ok(baseA5052.minThb < baseA5052.totalThb && baseA5052.totalThb < baseA5052.maxThb);
  assert.ok(baseA5052.totalThb >= 1200 && baseA5052.totalThb <= 4000, `Default A5052 cabinet cost should be realistic, got ${baseA5052.totalThb}`);
  assert.equal(baseA5052.totalCutoutFeatures, 5); // 1 PLC + 2 switches + 2 cable holes

  // SUS304 is heavier and more expensive per kg than SS400
  const susLayout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'sus304');
  const susCost = estimateCabinetCost(DEFAULT_ENCLOSURE_PARAMS, susLayout, 'sus304');
  const ssLayout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'ss400');
  const ssCost = estimateCabinetCost(DEFAULT_ENCLOSURE_PARAMS, ssLayout, 'ss400');
  assert.ok(susCost.totalThb > ssCost.totalThb, 'SUS304 cabinet must cost more than SS400');

  // Clearing all front-face cutouts lowers laser cutout cost while preserving sheet body cost
  const clearedFrontParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.filter((e) => e.face !== 'front'),
  };
  const clearedLayout = computeEnclosureLayout(clearedFrontParams, 'a5052');
  const clearedCost = estimateCabinetCost(clearedFrontParams, clearedLayout, 'a5052');
  assert.equal(clearedCost.totalCutoutFeatures, 2); // only right-face 2 cable holes remain
  assert.ok(
    clearedCost.laserCostThb < baseA5052.laserCostThb,
    'Clearing cutouts on a face must reduce CNC laser cutting cost',
  );

  // Wide double-door cabinet (>500 mm) costs more than standard single-door cabinet
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const wideLayout = computeEnclosureLayout(widePreset.params, 'a5052');
  const wideCost = estimateCabinetCost(widePreset.params, wideLayout, 'a5052');
  assert.equal(wideCost.isDoubleDoor, true);
  assert.ok(wideCost.totalThb > baseA5052.totalThb);
});

test('rescaleEnclosureEquipment proportionally tracks cabinet height/width/depth changes and prevents holes from dropping through the floor', () => {
  const base = DEFAULT_ENCLOSURE_PARAMS; // 340 x 440 x 220 (PLC +96, Switch -154, Right Cable -154)

  // 1. Growing height (440 -> 660, 1.5x) scales vertical offsets proportionally across all vertical faces
  const taller = rescaleEnclosureEquipment(base, { ...base, height: 660 });
  const tallerPlc = taller.equipment.find((e) => e.id === 'plc_front_default')!;
  const tallerSw = taller.equipment.find((e) => e.id === 'sw_front_default')!;
  const tallerCb = taller.equipment.find((e) => e.id === 'cable_right_default')!;
  assert.equal(tallerPlc.offsetY, 144);
  assert.equal(tallerSw.offsetY, -231);
  assert.equal(tallerCb.offsetY, -231);
  assert.equal(computeEnclosureLayout(taller, 'a5052').issues.length, 0);

  // 2. Shrinking height (440 -> 220 and all the way down to 160) keeps ALL holes inside cabinet with 0 DFM errors
  for (const targetH of [280, 220, 160]) {
    const shorter = rescaleEnclosureEquipment(base, { ...base, height: targetH });
    const shortLayout = computeEnclosureLayout(shorter, 'a5052');
    assert.equal(
      shortLayout.issues.length,
      0,
      `Shrunk cabinet H=${targetH} must have 0 DFM out-of-bounds issues, got: ${shortLayout.issues.map((i) => i.code).join(', ')}`,
    );
    // Verify holes are actually present inside the 3D cabinet mesh & preview hardware (never dropped below floor Y=0)
    const group = buildElectricalEnclosureGroup(shorter, 'a5052', { showPreviewHardware: true });
    group.updateMatrixWorld(true);
    const hw = group.getObjectByName('preview_hardware_group')!;
    const hwBox = new THREE.Box3().setFromObject(hw);
    assert.ok(
      hwBox.min.y > 0,
      `Preview hardware at H=${targetH} must stay strictly above floor (Y>0), got minY=${hwBox.min.y.toFixed(2)}`,
    );
    assert.ok(
      hwBox.max.y < targetH,
      `Preview hardware at H=${targetH} must stay strictly below roof (Y<${targetH}), got maxY=${hwBox.max.y.toFixed(2)}`,
    );
    disposeObject3D(group);
  }

  // 3. Round-trip back from anchor (440 -> 160 -> 440) restores exact original offsets with zero drift
  const restored = rescaleEnclosureEquipment(base, { ...base, height: 440 });
  assert.equal(restored.equipment.find((e) => e.id === 'plc_front_default')!.offsetY, 96);
  assert.equal(restored.equipment.find((e) => e.id === 'sw_front_default')!.offsetY, -154);

  // 4. Resizing width & depth scales off-center horizontal offsets proportionally and clamps safely when narrowed
  const offCenterParams: EnclosureParams = {
    ...base,
    equipment: base.equipment.map((e) =>
      e.id === 'sw_front_default'
        ? { ...e, offsetX: 80 }
        : e.id === 'cable_right_default'
          ? { ...e, offsetX: 40 }
          : e,
    ),
  };
  const wider = rescaleEnclosureEquipment(offCenterParams, { ...offCenterParams, width: 680 });
  assert.equal(wider.equipment.find((e) => e.id === 'sw_front_default')!.offsetX, 160);

  const narrower = rescaleEnclosureEquipment(offCenterParams, {
    ...offCenterParams,
    width: 220,
    depth: 150,
  });
  assert.equal(computeEnclosureLayout(narrower, 'a5052').issues.length, 0);
});

test('extreme organizer box dividers (60x60x25, wall=12, div=8, 8x6) still report DFM errors while exporting 100% watertight manifold STEP', () => {
  const extremeParams: OrganizerBoxParams = {
    ...DEFAULT_BOX_PARAMS,
    width: 60,
    depth: 60,
    height: 25,
    wallThickness: 12,
    bottomThickness: 6,
    dividerThickness: 8,
    columns: 8,
    rows: 6,
    cornerFillet: 15,
    baseChamfer: 6,
  };
  const layout = computeBoxLayout(extremeParams, 'pla');
  assert.ok(layout.issues.some((i) => i.code === 'POCKET_TOO_NARROW_X' && i.severity === 'error'));
  assert.ok(layout.issues.some((i) => i.code === 'POCKET_TOO_NARROW_Z' && i.severity === 'error'));

  const group = buildOrganizerBoxGroup(extremeParams, 'pla');
  const bodies = extractSolidBodies(group);
  disposeObject3D(group);
  assert.equal(bodies.length, 1);

  const stepText = generateStepAP214(bodies, 'Test_Extreme_Box', 'Extreme divider clamp');
  const edgeUsage = new Map<string, { t: number; f: number }>();
  const dataSection = stepText.split('DATA;')[1].split('ENDSEC;')[0];
  for (const line of dataSection.split(/\r?\n/)) {
    const defMatch = line.match(/^#(\d+)=EDGE_CURVE\(/);
    if (defMatch) {
      edgeUsage.set(defMatch[1], { t: 0, f: 0 });
      continue;
    }
    const oeMatch = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
    if (oeMatch) {
      const stats = edgeUsage.get(oeMatch[1]);
      assert.ok(stats);
      if (oeMatch[2] === 'T') stats.t++;
      else stats.f++;
    }
  }
  let badEdges = 0;
  for (const [, counts] of edgeUsage) {
    if (counts.t !== counts.f || counts.t < 1) badEdges++;
  }
  assert.equal(badEdges, 0, `Extreme organizer box must export 0 open/non-manifold STEP edges, got ${badEdges}`);
});

test('rescaleEnclosureEquipment keeps seeku_7_medium (H=200) and wide_double_door_600 (H=260) free of same-face PLC/switch collisions', () => {
  const seeku7 = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'seeku_7_medium')!.params;
  const shrunkSeeku7 = rescaleEnclosureEquipment(seeku7, { ...seeku7, height: 200 });
  const seeku7Layout = computeEnclosureLayout(shrunkSeeku7, 'a5052');
  assert.equal(
    seeku7Layout.issues.length,
    0,
    `seeku_7_medium at H=200 should have 0 collisions, got: ${seeku7Layout.issues.map((i) => i.code).join(', ')}`,
  );

  const wide600 = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!.params;
  const shrunkWide = rescaleEnclosureEquipment(wide600, { ...wide600, height: 260 });
  const wideLayout = computeEnclosureLayout(shrunkWide, 'sus304');
  assert.equal(
    wideLayout.issues.length,
    0,
    `wide_double_door_600 at H=260 should have 0 collisions, got: ${wideLayout.issues.map((i) => i.code).join(', ')}`,
  );
});

test('fitAndPlaceEquipmentOnFace auto-fits switches/cables onto shallow side walls and avoids collisions when moving items between faces', () => {
  // 1a. Adding default 2-switch group (82mm wide) onto D=120 side wall (usable 76mm) tightens spacing cleanly
  const shallow120: EnclosureParams = { ...DEFAULT_ENCLOSURE_PARAMS, depth: 120 };
  const rawSwitch120 = createDefaultEquipmentItem('switch', 'left', 'sw_shallow_120');
  const fitted120 = fitAndPlaceEquipmentOnFace(shallow120, rawSwitch120, 'left');
  const layout120 = computeEnclosureLayout(
    { ...shallow120, equipment: [...shallow120.equipment, fitted120] },
    'a5052',
  );
  assert.equal(
    layout120.issues.length,
    0,
    `Adding switch to D=120 left face must have 0 errors, got: ${layout120.issues.map((i) => i.code).join(', ')}`,
  );

  // 1b. Adding default 2-switch group onto ultra-shallow D=110 side wall (usable 66mm) stacks columns cleanly
  const shallow110: EnclosureParams = { ...DEFAULT_ENCLOSURE_PARAMS, depth: 110, equipment: [] };
  const rawSwitch110 = createDefaultEquipmentItem('switch', 'left', 'sw_shallow_110');
  const fitted110 = fitAndPlaceEquipmentOnFace(shallow110, rawSwitch110, 'left');
  const layout110 = computeEnclosureLayout({ ...shallow110, equipment: [fitted110] }, 'a5052');
  assert.equal(
    layout110.issues.length,
    0,
    `Adding switch to ultra-shallow D=110 left face must have 0 errors, got: ${layout110.issues.map((i) => i.code).join(', ')}`,
  );

  // 2. Moving right-face cable holes onto the already-occupied front face must find a free non-colliding slot
  const rightCable = DEFAULT_ENCLOSURE_PARAMS.equipment.find((e) => e.id === 'cable_right_default')!;
  const movedCable = fitAndPlaceEquipmentOnFace(
    DEFAULT_ENCLOSURE_PARAMS,
    { ...rightCable, offsetX: 0, offsetY: 0 },
    'front',
    rightCable.id,
  );
  const movedParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: DEFAULT_ENCLOSURE_PARAMS.equipment.map((e) => (e.id === rightCable.id ? movedCable : e)),
  };
  const movedLayout = computeEnclosureLayout(movedParams, 'a5052');
  assert.equal(
    movedLayout.issues.length,
    0,
    `Moving cable holes to occupied front face must have 0 collisions, got: ${movedLayout.issues.map((i) => i.code).join(', ')}`,
  );
});

test('rescaleBoxDecorations keeps 3D lotus/cloud wall knobs cleanly inside wall bounds when shrinking box and restores from anchor', () => {
  const lotus = { ...createDefaultBoxDecoration('lotus', 'front', 'd1'), size: 48, offsetX: 70, offsetY: 10 };
  const cloud = { ...createDefaultBoxDecoration('cloud', 'right', 'd2'), size: 54, offsetX: -30, offsetY: -8 };
  const anchorBox: OrganizerBoxParams = {
    ...DEFAULT_BOX_PARAMS,
    decorations: [lotus, cloud],
  };
  assert.equal(computeBoxLayout(anchorBox, 'pla').issues.length, 0);

  const shrunkBox = rescaleBoxDecorations(anchorBox, {
    ...anchorBox,
    width: 90,
    depth: 90,
    height: 36,
    baseChamfer: 4,
    cornerFillet: 8,
  });
  const shrunkLayout = computeBoxLayout(shrunkBox, 'pla');
  assert.ok(
    !shrunkLayout.issues.some((i) => i.code === 'BOX_DECOR_OUT_OF_BOUNDS'),
    `Shrunk box decorations must stay in bounds, got: ${shrunkLayout.issues.map((i) => i.code).join(', ')}`,
  );

  // Restoring back to original dimensions from anchor restores exact original size and offsets
  const restored = rescaleBoxDecorations(anchorBox, { ...anchorBox });
  assert.equal(restored.decorations[0].size, 48);
  assert.equal(restored.decorations[0].offsetX, 70);
  assert.equal(restored.decorations[1].size, 54);
});

test('interior cabinet omits DIN rail bar and black switch cubes, rendering cylindrical metal pushbutton switches instead', () => {
  const group = buildElectricalEnclosureGroup(DEFAULT_ENCLOSURE_PARAMS, 'a5052', {
    showPreviewHardware: true,
  });
  const hw = group.getObjectByName('preview_hardware_group');
  assert.ok(hw, 'preview_hardware_group must exist when showPreviewHardware=true');

  // Verify no direct DIN rail child mesh sits on preview_hardware_group (only per-face groups)
  const directMeshes = hw.children.filter((c) => c instanceof THREE.Mesh);
  assert.equal(
    directMeshes.length,
    0,
    'Interior floating DIN rail bar must not exist inside preview_hardware_group',
  );

  // Verify each switch is built as a cylindrical metal pushbutton switch group (no dark plastic cube)
  const switchGroups: THREE.Object3D[] = [];
  hw.traverse((obj) => {
    if (obj.name.startsWith('metal_pushbutton_switch_')) {
      switchGroups.push(obj);
    }
  });
  assert.equal(switchGroups.length, 2, 'Default cabinet must render 2 cylindrical metal pushbutton switches');

  for (const sw of switchGroups) {
    let cylinderCount = 0;
    let torusCount = 0;
    let bladePinCount = 0;
    sw.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        assert.equal(child.userData.exportable, false, 'Preview switch parts must never be exported');
        if (child.geometry instanceof THREE.CylinderGeometry) cylinderCount++;
        if (child.geometry instanceof THREE.TorusGeometry) torusCount++;
        if (child.geometry instanceof THREE.BoxGeometry) {
          // Only thin solder/quick-connect blade pins use BoxGeometry (never a big rear contact block!)
          const box = new THREE.Box3().setFromBufferAttribute(
            child.geometry.getAttribute('position') as THREE.BufferAttribute,
          );
          const size = new THREE.Vector3();
          box.getSize(size);
          assert.ok(
            Math.min(size.x, size.y) < 1.5,
            `Switch BoxGeometry must only be thin terminal pins, not a bulky block (size=${size.toArray().join(',')})`,
          );
          bladePinCount++;
        }
      }
    });
    assert.ok(cylinderCount >= 6, `Expected stainless bezel/cap/hex-nut/barrel/blue-body cylinders, got ${cylinderCount}`);
    assert.ok(torusCount >= 3, `Expected O-ring + thread ribs, got ${torusCount}`);
    assert.equal(bladePinCount, 5, `Expected 5 silver blade terminal pins per switch, got ${bladePinCount}`);
  }

  disposeObject3D(group);
});

test('double-door cabinet leaves apply smooth outer edge fillets and export strictly watertight STEP across R0, R2, R6, R10 and thin doors', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;

  const verifyStepWatertight = (label: string, bodies: ReturnType<typeof extractSolidBodies>) => {
    const stepText = generateStepAP214(bodies, `Test_${label}`, `FormCAD ${label}`);
    const edgeUsage = new Map<string, { t: number; f: number }>();
    const dataSection = stepText.split('DATA;')[1].split('ENDSEC;')[0];
    for (const line of dataSection.split(/\r?\n/)) {
      const defMatch = line.match(/^#(\d+)=EDGE_CURVE\(/);
      if (defMatch) {
        edgeUsage.set(defMatch[1], { t: 0, f: 0 });
        continue;
      }
      const oeMatch = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
      if (oeMatch) {
        const stats = edgeUsage.get(oeMatch[1]);
        assert.ok(stats);
        if (oeMatch[2] === 'T') stats.t++;
        else stats.f++;
      }
    }
    let badEdges = 0;
    for (const [, counts] of edgeUsage) {
      if (counts.t !== counts.f || counts.t < 1) badEdges++;
    }
    assert.equal(badEdges, 0, `${label}: expected 0 open STEP edges, got ${badEdges}`);
  };

  for (const cfg of [
    { label: 'DoubleDoor_R0', edgeFillet: 0, rearCoverThickness: 22 },
    { label: 'DoubleDoor_R2', edgeFillet: 2, rearCoverThickness: 22 },
    { label: 'DoubleDoor_R6', edgeFillet: 6, rearCoverThickness: 22 },
    { label: 'DoubleDoor_R10', edgeFillet: 10, rearCoverThickness: 22 },
    { label: 'DoubleDoor_Thin10_R4', edgeFillet: 4, rearCoverThickness: 10 },
  ]) {
    const params: EnclosureParams = {
      ...widePreset.params,
      edgeFillet: cfg.edgeFillet,
      rearCoverThickness: cfg.rearCoverThickness,
    };
    const group = buildElectricalEnclosureGroup(params, 'sus304', { showPreviewHardware: false });
    const bodies = extractSolidBodies(group);
    disposeObject3D(group);

    assert.equal(bodies.length, 3, `${cfg.label} must have body + left door + right door`);
    const leftDoor = bodies.find((b) => b.name === 'enclosure_rear_door_left')!.mesh;
    const rightDoor = bodies.find((b) => b.name === 'enclosure_rear_door_right')!.mesh;

    // When edgeFillet >= 2, neither double door should have a sharp un-filleted vertex at the exact outer top-back corner
    if (cfg.edgeFillet >= 2) {
      const halfW = params.width / 2;
      const halfD = params.depth / 2;
      const hasSharpCorner = (mesh: typeof leftDoor, signX: -1 | 1) => {
        for (let i = 0; i < mesh.vertices.length; i += 3) {
          const vx = mesh.vertices[i];
          const vy = mesh.vertices[i + 1];
          const vz = mesh.vertices[i + 2];
          if (
            Math.abs(vx - signX * halfW) < 0.2 &&
            Math.abs(vy - params.height) < 0.2 &&
            Math.abs(vz - -halfD) < 0.2
          ) {
            return true;
          }
        }
        return false;
      };
      assert.equal(
        hasSharpCorner(leftDoor, -1),
        false,
        `${cfg.label}: left double door outer top-back corner must be filleted`,
      );
      assert.equal(
        hasSharpCorner(rightDoor, 1),
        false,
        `${cfg.label}: right double door outer top-back corner must be filleted`,
      );
    }

    verifyStepWatertight(cfg.label, bodies);
  }
});

test('STEP AP214 exports mathematically smooth analytic B-Rep surfaces (CYLINDRICAL, SPHERICAL, CONICAL, CIRCLE, NURBS) passing strict Parasolid/OCCT geometry & orientation checks', () => {
  type V3 = [number, number, number];
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
  const norm = (a: V3): V3 => {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

  interface StepStats {
    planes: number;
    cylinders: number;
    spheres: number;
    cones: number;
    bsplines: number;
    circles: number;
    faces: number;
    maxGeomError: number;
    planesByZ: Map<string, number>;
    planesByY: Map<string, number>;
  }

  const verifyAnalyticStepGeometry = (label: string, stepText: string): StepStats => {
    const data = stepText.split('DATA;')[1].split('ENDSEC;')[0];
    const entities = new Map<string, string>();
    for (const line of data.split(/\r?\n/)) {
      const m = line.match(/^#(\d+)=(.+);$/);
      if (m) entities.set(m[1], m[2]);
    }

    const parsePt = (id: string): V3 => {
      const raw = entities.get(id)!;
      const m = raw.match(/CARTESIAN_POINT\('',\(([^,]+),([^,]+),([^)]+)\)\)/);
      assert.ok(m, `${label}: invalid CARTESIAN_POINT #${id}: ${raw}`);
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    };
    const parseDir = (id: string): V3 => {
      const raw = entities.get(id)!;
      const m = raw.match(/DIRECTION\('',\(([^,]+),([^,]+),([^)]+)\)\)/);
      assert.ok(m, `${label}: invalid DIRECTION #${id}: ${raw}`);
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    };
    const parseVertex = (id: string): V3 => {
      const raw = entities.get(id)!;
      const m = raw.match(/VERTEX_POINT\('',#(\d+)\)/);
      assert.ok(m, `${label}: invalid VERTEX_POINT #${id}: ${raw}`);
      return parsePt(m[1]);
    };
    const parseAxis2 = (id: string): { o: V3; z: V3; x: V3 } => {
      const raw = entities.get(id)!;
      const m = raw.match(/AXIS2_PLACEMENT_3D\('',#(\d+),#(\d+),#(\d+)\)/);
      assert.ok(m, `${label}: invalid AXIS2_PLACEMENT_3D #${id}: ${raw}`);
      const o = parsePt(m[1]);
      const z = parseDir(m[2]);
      const x = parseDir(m[3]);
      assert.ok(
        Math.abs(dot(z, x)) < 1e-4,
        `${label}: AXIS2_PLACEMENT_3D #${id} Z and X not orthogonal (dot=${dot(z, x)})`,
      );
      return { o, z, x };
    };

    const stats: StepStats = {
      planes: 0,
      cylinders: 0,
      spheres: 0,
      cones: 0,
      bsplines: 0,
      circles: 0,
      faces: 0,
      maxGeomError: 0,
      planesByZ: new Map<string, number>(),
      planesByY: new Map<string, number>(),
    };

    const sampleOrientedEdge = (
      oeId: string,
    ): { startV: string; endV: string; pts: V3[] } => {
      const oeRaw = entities.get(oeId)!;
      const oeM = oeRaw.match(/ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\)/);
      assert.ok(oeM, `${label}: invalid ORIENTED_EDGE #${oeId}`);
      const ecId = oeM[1];
      const oeFwd = oeM[2] === 'T';

      const ecRaw = entities.get(ecId)!;
      const ecM = ecRaw.match(/EDGE_CURVE\('',#(\d+),#(\d+),#(\d+),\.(T|F)\.\)/);
      assert.ok(ecM, `${label}: invalid EDGE_CURVE #${ecId}`);
      const v1Id = ecM[1];
      const v2Id = ecM[2];
      const curveId = ecM[3];
      const p1 = parseVertex(v1Id);
      const p2 = parseVertex(v2Id);

      const curveRaw = entities.get(curveId)!;
      let pts: V3[];
      if (curveRaw.startsWith('LINE(')) {
        const lm = curveRaw.match(/LINE\('',#(\d+),#(\d+)\)/)!;
        const lo = parsePt(lm[1]);
        const vecRaw = entities.get(lm[2])!;
        const vm = vecRaw.match(/VECTOR\('',#(\d+),([^)]+)\)/)!;
        const ldir = norm(parseDir(vm[1]));
        const seg = sub(p2, p1);
        const segLen = len(seg);
        assert.ok(segLen > 1e-6, `${label}: zero-length LINE edge #${ecId}`);
        assert.ok(
          dot(scale(seg, 1 / segLen), ldir) > 0.999,
          `${label}: LINE #${curveId} direction misaligned with vertices`,
        );
        const d1 = len(cross(sub(p1, lo), ldir));
        const d2 = len(cross(sub(p2, lo), ldir));
        stats.maxGeomError = Math.max(stats.maxGeomError, d1, d2);
        assert.ok(d1 < 1e-3 && d2 < 1e-3, `${label}: vertex off LINE #${ecId}: ${d1}, ${d2}`);
        pts = [p1, scale(add(p1, p2), 0.5), p2];
      } else {
        assert.ok(curveRaw.startsWith('CIRCLE('), `${label}: unexpected curve ${curveRaw}`);
        const cm = curveRaw.match(/CIRCLE\('',#(\d+),([^)]+)\)/)!;
        const ax = parseAxis2(cm[1]);
        const r = Number(cm[2]);
        const r1 = sub(p1, ax.o);
        const r2 = sub(p2, ax.o);
        const planeErr1 = Math.abs(dot(r1, ax.z));
        const planeErr2 = Math.abs(dot(r2, ax.z));
        const radErr1 = Math.abs(len(r1) - r);
        const radErr2 = Math.abs(len(r2) - r);
        stats.maxGeomError = Math.max(stats.maxGeomError, planeErr1, planeErr2, radErr1, radErr2);
        assert.ok(
          planeErr1 < 1e-3 && planeErr2 < 1e-3 && radErr1 < 1e-3 && radErr2 < 1e-3,
          `${label}: CIRCLE #${ecId} endpoint error plane=(${planeErr1},${planeErr2}) rad=(${radErr1},${radErr2})`,
        );
        const xA = norm(r1);
        const yA = norm(cross(ax.z, xA));
        const cosA = Math.max(-1, Math.min(1, dot(norm(r2), xA)));
        const sinA = dot(norm(r2), yA);
        let sweep = Math.atan2(sinA, cosA);
        if (sweep <= 1e-7) sweep += Math.PI * 2;
        pts = [];
        const samples = 4;
        for (let k = 0; k <= samples; k++) {
          const ang = (sweep * k) / samples;
          const dir = add(scale(xA, Math.cos(ang)), scale(yA, Math.sin(ang)));
          pts.push(add(ax.o, scale(dir, r)));
        }
      }

      if (!oeFwd) {
        pts.reverse();
        return { startV: v2Id, endV: v1Id, pts };
      }
      return { startV: v1Id, endV: v2Id, pts };
    };

    for (const [, raw] of entities) {
      if (raw.startsWith('CIRCLE(')) stats.circles++;
      if (!raw.startsWith('ADVANCED_FACE(')) continue;
      stats.faces++;

      const fm = raw.match(/ADVANCED_FACE\('',\(([^)]+)\),#(\d+),\.(T|F)\.\)/);
      assert.ok(fm, `${label}: invalid ADVANCED_FACE: ${raw}`);
      const boundIds = fm[1].split(',').map((s) => s.replace('#', ''));
      const surfId = fm[2];
      const sameSense = fm[3] === 'T';
      const surfRaw = entities.get(surfId)!;

      // Classify surface and point-to-surface distance + intrinsic normal evaluator
      let distToSurf: (p: V3) => number;
      let intrinsicNormalAt: (p: V3) => V3;
      if (surfRaw.startsWith('PLANE(')) {
        stats.planes++;
        const pm = surfRaw.match(/PLANE\('',#(\d+)\)/)!;
        const ax = parseAxis2(pm[1]);
        distToSurf = (p) => Math.abs(dot(sub(p, ax.o), ax.z));
        intrinsicNormalAt = () => ax.z;
      } else if (surfRaw.startsWith('CYLINDRICAL_SURFACE(')) {
        stats.cylinders++;
        const cm = surfRaw.match(/CYLINDRICAL_SURFACE\('',#(\d+),([^)]+)\)/)!;
        const ax = parseAxis2(cm[1]);
        const r = Number(cm[2]);
        distToSurf = (p) => {
          const d = sub(p, ax.o);
          const axial = scale(ax.z, dot(d, ax.z));
          const radial = sub(d, axial);
          return Math.abs(len(radial) - r);
        };
        intrinsicNormalAt = (p) => {
          const d = sub(p, ax.o);
          const radial = sub(d, scale(ax.z, dot(d, ax.z)));
          return norm(radial);
        };
      } else if (surfRaw.startsWith('SPHERICAL_SURFACE(')) {
        stats.spheres++;
        const sm = surfRaw.match(/SPHERICAL_SURFACE\('',#(\d+),([^)]+)\)/)!;
        const ax = parseAxis2(sm[1]);
        const r = Number(sm[2]);
        distToSurf = (p) => Math.abs(len(sub(p, ax.o)) - r);
        intrinsicNormalAt = (p) => norm(sub(p, ax.o));
      } else if (surfRaw.startsWith('CONICAL_SURFACE(')) {
        stats.cones++;
        const km = surfRaw.match(/CONICAL_SURFACE\('',#(\d+),([^,]+),([^)]+)\)/)!;
        const ax = parseAxis2(km[1]);
        const r0 = Number(km[2]);
        const semi = Number(km[3]);
        distToSurf = (p) => {
          const d = sub(p, ax.o);
          const zVal = dot(d, ax.z);
          const radial = sub(d, scale(ax.z, zVal));
          const expectedR = r0 + zVal * Math.tan(semi);
          return Math.abs(len(radial) - expectedR) * Math.cos(semi);
        };
        intrinsicNormalAt = (p) => {
          const d = sub(p, ax.o);
          const radial = norm(sub(d, scale(ax.z, dot(d, ax.z))));
          return norm(sub(scale(radial, Math.cos(semi)), scale(ax.z, Math.sin(semi))));
        };
      } else {
        assert.ok(
          surfRaw.includes('RATIONAL_B_SPLINE_SURFACE'),
          `${label}: unexpected surface type ${surfRaw}`,
        );
        stats.bsplines++;
        distToSurf = () => 0;
        intrinsicNormalAt = () => [0, 0, 0];
      }

      for (const bId of boundIds) {
        const bRaw = entities.get(bId)!;
        const isOuter = bRaw.startsWith('FACE_OUTER_BOUND(');
        const bm = bRaw.match(/FACE_(?:OUTER_)?BOUND\('',#(\d+),\.(T|F)\.\)/)!;
        const loopRaw = entities.get(bm[1])!;
        const lm = loopRaw.match(/EDGE_LOOP\('',\(([^)]+)\)\)/)!;
        const oeIds = lm[1].split(',').map((s) => s.replace('#', ''));

        const sampledEdges = oeIds.map(sampleOrientedEdge);
        const polyPts: V3[] = [];
        for (let i = 0; i < sampledEdges.length; i++) {
          const cur = sampledEdges[i];
          const nxt = sampledEdges[(i + 1) % sampledEdges.length];
          assert.equal(
            cur.endV,
            nxt.startV,
            `${label}: discontinuous EDGE_LOOP #${bm[1]} (edge ${i} ends at #${cur.endV}, next starts at #${nxt.startV})`,
          );
          for (let k = 0; k < cur.pts.length - 1; k++) {
            const p = cur.pts[k];
            const err = distToSurf(p);
            stats.maxGeomError = Math.max(stats.maxGeomError, err);
            assert.ok(
              err < 1e-3,
              `${label}: point on EDGE_LOOP #${bm[1]} deviates ${err.toFixed(6)} mm from surface #${surfId} (${surfRaw.slice(0, 32)})`,
            );
            polyPts.push(p);
          }
        }

        // Verify Newell polygon normal orientation agrees with outward surface normal!
        let nx = 0;
        let ny = 0;
        let nz = 0;
        let cx = 0;
        let cy = 0;
        let cz = 0;
        for (let i = 0; i < polyPts.length; i++) {
          const a = polyPts[i];
          const b = polyPts[(i + 1) % polyPts.length];
          nx += (a[1] - b[1]) * (a[2] + b[2]);
          ny += (a[2] - b[2]) * (a[0] + b[0]);
          nz += (a[0] - b[0]) * (a[1] + b[1]);
          cx += a[0];
          cy += a[1];
          cz += a[2];
        }
        const loopN: V3 = [nx, ny, nz];
        if (!surfRaw.includes('RATIONAL_B_SPLINE_SURFACE') && len(loopN) > 1e-6) {
          const centroid: V3 = [cx / polyPts.length, cy / polyPts.length, cz / polyPts.length];
          const surfN = intrinsicNormalAt(centroid);
          const outwardN = sameSense ? surfN : scale(surfN, -1);
          const alignment = dot(norm(loopN), outwardN);
          if (isOuter) {
            assert.ok(
              alignment > 0.25,
              `${label}: FACE_OUTER_BOUND on #${surfId} (${surfRaw.slice(0, 24)}) has inverted winding (alignment=${alignment.toFixed(3)}, sameSense=${sameSense})`,
            );
          } else {
            assert.ok(
              alignment < -0.25,
              `${label}: inner FACE_BOUND on #${surfId} has inverted winding (alignment=${alignment.toFixed(3)})`,
            );
          }
        }
      }
    }

    // Check strict SolidWorks/Parasolid invariants:
    //  - ZERO collinear consecutive LINE edges in any EDGE_LOOP
    //  - ZERO CONICAL_SURFACEs with radius <= 0
    let collinearEdges = 0;
    let zeroRadiusCones = 0;
    for (const [, raw] of entities) {
      if (raw.startsWith('CONICAL_SURFACE(')) {
        const cm = raw.match(/CONICAL_SURFACE\([^,]*,#\d+,([^,]+),([^)]+)\)/);
        if (cm && Number(cm[1]) <= 1e-6) zeroRadiusCones++;
      }
      if (!raw.startsWith('EDGE_LOOP(')) continue;
      const lm = raw.match(/EDGE_LOOP\('',\(([^)]+)\)\)/);
      if (!lm) continue;
      const oeIds = lm[1].split(',').map((s) => s.trim().slice(1));
      const segs = oeIds.map((oeId) => {
        const oeM = (entities.get(oeId) ?? '').match(/ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\)/)!;
        const ecM = (entities.get(oeM[1]) ?? '').match(
          /EDGE_CURVE\('',#(\d+),#(\d+),#(\d+),\.(T|F)\.\)/,
        )!;
        const fwd = oeM[2] === 'T';
        const p1 = parseVertex(fwd ? ecM[1] : ecM[2]);
        const p2 = parseVertex(fwd ? ecM[2] : ecM[1]);
        const isLine = (entities.get(ecM[3]) ?? '').startsWith('LINE(');
        const dir = norm(sub(p2, p1));
        return { isLine, dir };
      });
      for (let i = 0; i < segs.length; i++) {
        const a = segs[i];
        const b = segs[(i + 1) % segs.length];
        if (a.isLine && b.isLine && Math.abs(dot(a.dir, b.dir)) > 0.9999) {
          collinearEdges++;
        }
      }
    }
    assert.equal(
      collinearEdges,
      0,
      `${label}: expected 0 collinear consecutive LINE edges in EDGE_LOOPs, got ${collinearEdges}`,
    );
    assert.equal(
      zeroRadiusCones,
      0,
      `${label}: expected 0 zero-radius CONICAL_SURFACEs (SolidWorks requires radius > 0), got ${zeroRadiusCones}`,
    );

    // Count PLANE faces grouped by exact axis-aligned coordinate for seam-merge verification
    const planesByZ = new Map<string, number>();
    const planesByY = new Map<string, number>();
    for (const [, raw] of entities) {
      const fm = raw.match(/ADVANCED_FACE\('',\([^)]+\),#(\d+),\.([TF])\.\)/);
      if (!fm) continue;
      const surfRaw = entities.get(fm[1]) ?? '';
      const pm = surfRaw.match(/PLANE\('',#(\d+)\)/);
      if (!pm) continue;
      const ax = parseAxis2(pm[1]);
      if (Math.abs(Math.abs(ax.z[2]) - 1) < 1e-5) {
        const key = `${ax.z[2] > 0 ? '+Z' : '-Z'}@${ax.o[2].toFixed(2)}`;
        planesByZ.set(key, (planesByZ.get(key) ?? 0) + 1);
      } else if (Math.abs(Math.abs(ax.z[1]) - 1) < 1e-5) {
        const key = `${ax.z[1] > 0 ? '+Y' : '-Y'}@${ax.o[1].toFixed(2)}`;
        planesByY.set(key, (planesByY.get(key) ?? 0) + 1);
      }
    }

    return { ...stats, planesByZ, planesByY };
  };

  // 1. Default Single-Door Cabinet (R2 fillet + PLC + 2 circular switches + rear sealing lip)
  const encSingleGroup = buildElectricalEnclosureGroup(DEFAULT_ENCLOSURE_PARAMS, 'a5052', {
    showPreviewHardware: false,
  });
  const encSingleBodies = extractSolidBodies(encSingleGroup);
  disposeObject3D(encSingleGroup);
  const singleStep = generateStepAP214(encSingleBodies, 'SingleEnc_R2', 'Smooth Single Cabinet');
  const singleStats = verifyAnalyticStepGeometry('SingleEnc_R2', singleStep);
  assert.ok(singleStats.cylinders >= 20, `Expected >=20 CYLINDRICAL_SURFACEs, got ${singleStats.cylinders}`);
  assert.ok(singleStats.spheres >= 8, `Expected >=8 SPHERICAL_SURFACEs, got ${singleStats.spheres}`);
  assert.equal(singleStats.cones, 0, `Expected 0 CONICAL_SURFACE bevels on square-edged sealing lip, got ${singleStats.cones}`);
  assert.ok(singleStats.circles >= 40, `Expected >=40 CIRCLE curves, got ${singleStats.circles}`);
  assert.ok(
    singleStats.faces < 140,
    `Merged smooth analytic cabinet should have <140 faces, got ${singleStats.faces}`,
  );
  // Every flat Z-plane on cabinet rear & door rim must be ONE continuous PLANE (zero split corner sectors!)
  for (const [k, count] of singleStats.planesByZ) {
    assert.equal(
      count,
      1,
      `SingleEnc_R2: coplanar Z-plane ${k} should be merged into 1 PLANE face (zero corner seams), got ${count}`,
    );
  }

  // 2. Wide Double-Door Cabinet with R6 fillet (both astragal & overlap_notch leaves + cabinet)
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const encDoubleGroup = buildElectricalEnclosureGroup(
    { ...widePreset.params, edgeFillet: 6 },
    'sus304',
    { showPreviewHardware: false },
  );
  const encDoubleBodies = extractSolidBodies(encDoubleGroup);
  disposeObject3D(encDoubleGroup);
  const doubleStep = generateStepAP214(encDoubleBodies, 'DoubleEnc_R6', 'Smooth Double Cabinet');
  const doubleStats = verifyAnalyticStepGeometry('DoubleEnc_R6', doubleStep);
  assert.ok(doubleStats.cylinders >= 40, `Expected >=40 CYLINDRICAL_SURFACEs on double-door cabinet, got ${doubleStats.cylinders}`);
  assert.ok(doubleStats.spheres >= 24, `Expected >=24 SPHERICAL_SURFACEs (body + 2 double doors), got ${doubleStats.spheres}`);
  assert.ok(doubleStats.maxGeomError < 5e-4, `Max geometry error too high: ${doubleStats.maxGeomError}`);
  // Check each double-door leaf independently has ONLY 1 merged PLANE face on its rear rim
  // (the astragal leaf legitimately has 2 disjoint inner pocket floors at z=t: main pan + rebate)
  for (const body of encDoubleBodies.filter((b) => b.name.includes('door'))) {
    const leafStep = generateStepAP214([body], body.name, body.name);
    const leafStats = verifyAnalyticStepGeometry(body.name, leafStep);
    const maxPosZEntry = [...leafStats.planesByZ.entries()]
      .filter(([k]) => k.startsWith('+Z@'))
      .sort((a, b) => Number(b[0].slice(3)) - Number(a[0].slice(3)))[0];
    assert.ok(maxPosZEntry, `${body.name}: expected a +Z rear rim PLANE`);
    assert.equal(
      maxPosZEntry[1],
      1,
      `${body.name}: rear rim ${maxPosZEntry[0]} must be 1 merged PLANE (zero corner seams), got ${maxPosZEntry[1]}`,
    );
  }

  // 3. Organizer Box (standard R6 fillet + C3 chamfer -> CYLINDRICAL + CONICAL, zero split seams)
  const boxStdGroup = buildOrganizerBoxGroup(DEFAULT_BOX_PARAMS, 'pla');
  const boxStdBodies = extractSolidBodies(boxStdGroup);
  disposeObject3D(boxStdGroup);
  const boxStdStep = generateStepAP214(boxStdBodies, 'Box_Std', 'Smooth Organizer Box');
  const boxStdStats = verifyAnalyticStepGeometry('Box_Std', boxStdStep);
  assert.equal(boxStdStats.cylinders, 8, `Expected 8 continuous vertical CYLINDRICAL_SURFACE fillets (4 outer + 4 inner), got ${boxStdStats.cylinders}`);
  assert.equal(boxStdStats.cones, 4, `Expected 4 exact CONICAL_SURFACE chamfer corners, got ${boxStdStats.cones}`);
  assert.equal(boxStdStats.bsplines, 0, 'Standard organizer box must emit 0 B-spline faces');
  assert.ok(boxStdStats.faces <= 52, `Merged smooth analytic organizer box should have <=52 faces, got ${boxStdStats.faces}`);
  assert.equal(boxStdStats.planesByY.get('+Y@75.00'), 1, 'Box top rim at y=75 must be 1 continuous PLANE');
  assert.equal(boxStdStats.planesByY.get('+Y@71.00'), 1, 'Box stepped divider top at y=71 must be 1 merged PLANE');

  // 4. Equal-Chamfer & Deep-Chamfer Organizer Boxes (chamfer === fillet & chamfer > fillet)
  //    Must emit 4 strictly positive-radius 45-deg CONICAL_SURFACEs and 0 collapsed-pole B-splines!
  for (const [label, cornerFillet, baseChamfer] of [
    ['Box_EqualChamfer', 3, 3],
    ['Box_DeepChamfer', 3, 6],
  ] as const) {
    const g = buildOrganizerBoxGroup(
      { ...DEFAULT_BOX_PARAMS, cornerFillet, baseChamfer, wallThickness: 5, bottomThickness: 6 },
      'abs',
    );
    const bodies = extractSolidBodies(g);
    disposeObject3D(g);
    const step = generateStepAP214(bodies, label, label);
    const stats = verifyAnalyticStepGeometry(label, step);
    assert.equal(stats.cones, 4, `${label}: expected 4 positive-radius CONICAL_SURFACE corners`);
    assert.equal(stats.bsplines, 0, `${label}: expected 0 collapsed-pole B-spline surfaces for SolidWorks compatibility`);
  }

  // 5. Standard 100x100x100 mm, 4 mm thick, single-compartment preset
  const std100 = BOX_QUICK_PRESETS.find((p) => p.id === 'standard_cube_100');
  assert.ok(std100, 'Expected standard_cube_100 preset in BOX_QUICK_PRESETS');
  assert.equal(std100.params.width, 100);
  assert.equal(std100.params.depth, 100);
  assert.equal(std100.params.height, 100);
  assert.equal(std100.params.wallThickness, 4);
  assert.equal(std100.params.bottomThickness, 4);
  assert.equal(std100.params.dividerThickness, 4);
  assert.equal(std100.params.columns, 1);
  assert.equal(std100.params.rows, 1);

  const std100Layout = computeBoxLayout(std100.params, 'pla');
  assert.equal(std100Layout.issues.length, 0, `Standard 100mm preset should have 0 DFM issues, got: ${std100Layout.issues.map((i) => i.code).join(', ')}`);
  assert.equal(std100Layout.totalCompartments, 1);
  assert.equal(std100Layout.pocketWidth, 92);
  assert.equal(std100Layout.pocketDepth, 92);
  assert.equal(std100Layout.innerHeight, 96);

  const std100Group = buildOrganizerBoxGroup(std100.params, 'pla');
  const std100Bodies = extractSolidBodies(std100Group);
  disposeObject3D(std100Group);
  const std100Step = generateStepAP214(std100Bodies, 'Box_Std100', 'Standard 100mm Single-Slot Box');
  const std100Stats = verifyAnalyticStepGeometry('Box_Std100', std100Step);
  assert.equal(std100Stats.cylinders, 8, `Box_Std100: expected 8 CYLINDRICAL_SURFACEs (4 outer + 4 inner), got ${std100Stats.cylinders}`);
  assert.equal(std100Stats.cones, 4, `Box_Std100: expected 4 CONICAL_SURFACE chamfer corners, got ${std100Stats.cones}`);
  assert.equal(std100Stats.bsplines, 0, 'Box_Std100: expected 0 B-spline surfaces');
  assert.equal(std100Stats.planesByY.get('+Y@100.00'), 1, 'Box_Std100: top rim at y=100 must be 1 continuous PLANE');
});

test('createDefaultEquipmentItem and createDefaultBoxDecoration produce collision-free IDs in rapid succession', () => {
  const equipIds = new Set<string>();
  const decorIds = new Set<string>();
  for (let i = 0; i < 50; i++) {
    equipIds.add(createDefaultEquipmentItem('switch', 'front').id);
    decorIds.add(createDefaultBoxDecoration('lotus', 'front').id);
  }
  assert.equal(equipIds.size, 50, 'Expected 50 unique equipment IDs');
  assert.equal(decorIds.size, 50, 'Expected 50 unique box decoration IDs');
});

test('fitAndPlaceEquipmentOnFace downsizes fans using exact FAN_MODEL_PRESETS specs (no drift)', () => {
  const shallowCabinet: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    depth: 120,
    rearCoverThickness: 20,
    wallThickness: 2.0,
    edgeFillet: 2.0,
    equipment: [],
  };
  const largeFan: FanFaceEquipment = {
    ...(createDefaultEquipmentItem('fan', 'left', 'fan_drift_check') as FanFaceEquipment),
    presetId: 'fan_120',
    fanDiameter: 114,
    boltPitch: 105,
    boltHoleDiameter: 4.5,
    spacing: 136,
  };
  const fitted = fitAndPlaceEquipmentOnFace(shallowCabinet, largeFan, 'left');
  const expectedPreset = FAN_MODEL_PRESETS.find((p) => p.id === fitted.presetId);
  assert.ok(expectedPreset, `Fitted fan preset ${fitted.presetId} must exist in FAN_MODEL_PRESETS`);
  assert.equal(fitted.fanDiameter, expectedPreset.cutoutDiameter);
  assert.equal(fitted.boltPitch, expectedPreset.boltPitch);
  assert.equal(fitted.boltHoleDiameter, expectedPreset.boltHoleDiameter);
  assert.equal(fitted.spacing, expectedPreset.frameSizeMm + 16);
});

test('buildOrganizerBoxGroup and buildElectricalEnclosureGroup support includeAnalyticBrep=false and includeEdges=false', () => {
  const boxPreview = buildOrganizerBoxGroup(DEFAULT_BOX_PARAMS, 'pla', {
    includeAnalyticBrep: false,
    includeEdges: true,
  });
  const boxPreviewBodies = extractSolidBodies(boxPreview);
  assert.equal(boxPreviewBodies.length, 1);
  assert.equal(boxPreviewBodies[0].analyticBrep, undefined);
  disposeObject3D(boxPreview);

  const boxExport = buildOrganizerBoxGroup(DEFAULT_BOX_PARAMS, 'pla', {
    includeAnalyticBrep: true,
    includeEdges: false,
  });
  let boxEdgeCount = 0;
  boxExport.traverse((obj) => {
    if (obj instanceof THREE.LineSegments) boxEdgeCount++;
  });
  assert.equal(boxEdgeCount, 0, 'Export build with includeEdges=false should emit 0 LineSegments');
  disposeObject3D(boxExport);

  const encPreview = buildElectricalEnclosureGroup(DEFAULT_ENCLOSURE_PARAMS, 'a5052', {
    showPreviewHardware: false,
    includeAnalyticBrep: false,
    includeEdges: false,
  });
  let encEdgeCount = 0;
  encPreview.traverse((obj) => {
    if (obj instanceof THREE.LineSegments) encEdgeCount++;
  });
  assert.equal(encEdgeCount, 0);
  const encPreviewBodies = extractSolidBodies(encPreview);
  assert.ok(encPreviewBodies.every((b) => b.analyticBrep === undefined));
  disposeObject3D(encPreview);
});

test('computeEnclosureLayout reports same DFM error code independently across multiple faces', () => {
  const frontRect: RectCutoutFaceEquipment = {
    ...(createDefaultEquipmentItem('rect', 'front', 'oob_front') as RectCutoutFaceEquipment),
    width: 120,
    height: 80,
    offsetX: 160,
    offsetY: 0,
  };
  const leftRect: RectCutoutFaceEquipment = {
    ...(createDefaultEquipmentItem('rect', 'left', 'oob_left') as RectCutoutFaceEquipment),
    width: 120,
    height: 80,
    offsetX: 160,
    offsetY: 0,
  };
  const layout = computeEnclosureLayout({
    ...DEFAULT_ENCLOSURE_PARAMS,
    width: 300,
    height: 360,
    depth: 220,
    equipment: [frontRect, leftRect],
  });
  const rectIssues = layout.issues.filter((i) => i.code === 'RECT_OUT_OF_BOUNDS');
  assert.equal(rectIssues.length, 2, 'Expected RECT_OUT_OF_BOUNDS reported for both front and left faces');
  const faces = new Set(rectIssues.map((i) => i.face));
  assert.ok(faces.has('front'), 'Expected front face tagged on DFM issue');
  assert.ok(faces.has('left'), 'Expected left face tagged on DFM issue');
});

test('computeBoxLayout subtracts vertical corner fillet volume from volumeCm3 and massKg', () => {
  const sharp = computeBoxLayout({ ...DEFAULT_BOX_PARAMS, cornerFillet: 0, baseChamfer: 0 }, 'pla');
  const rounded = computeBoxLayout({ ...DEFAULT_BOX_PARAMS, cornerFillet: 12, baseChamfer: 0 }, 'pla');
  assert.ok(
    rounded.volumeCm3 < sharp.volumeCm3,
    `Expected rounded box volume (${rounded.volumeCm3}) < sharp box volume (${sharp.volumeCm3})`,
  );
  assert.ok(
    rounded.massKg < sharp.massKg,
    `Expected rounded box mass (${rounded.massKg}) < sharp box mass (${sharp.massKg})`,
  );
});

test('buildElectricalEnclosureGroup keeps isCadSolid=true on rear door even when excluded from STEP export', () => {
  const group = buildElectricalEnclosureGroup(
    { ...DEFAULT_ENCLOSURE_PARAMS, includeRearCoverInExport: false },
    'a5052',
    { showPreviewHardware: false, includeAnalyticBrep: false },
  );
  const nonExportableSolids: THREE.Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData.exportable === false && obj.userData.isCadSolid === true) {
      nonExportableSolids.push(obj);
    }
  });
  assert.ok(
    nonExportableSolids.length >= 1,
    'Rear door excluded from STEP export must still have userData.isCadSolid === true for Wireframe/X-Ray modes',
  );
  const exportedBodies = extractSolidBodies(group);
  assert.equal(exportedBodies.length, 1, 'Only cabinet body should be exported when includeRearCoverInExport=false');
  disposeObject3D(group);
});

test('generateEnclosureDrawing renders reference Title Block, overall dimensions, thickness, and every hole coordinate', () => {
  const doc = generateEnclosureDrawing(DEFAULT_ENCLOSURE_PARAMS, 'a5052', {
    drawingNumber: 'Draw1',
    machineName: 'PLC Control Box',
    division: 'Automation',
    drawnBy: 'N.Tech',
    checkedBy: 'Eng.Lead',
    approvedBy: 'Mgr',
    date: '2026-12-16',
    quantity: 2,
    sheetSize: 'A4',
  });

  assert.ok(doc.sheets.length >= 2, 'Enclosure with cutouts should produce overview + hole detail sheets');
  assert.ok(doc.holes.length > 0, 'Expected extracted cutout/hole entries');
  assert.ok(doc.approxWeightGrams > 0, 'Expected positive approximate weight in grams');

  const sheet1 = doc.sheets[0].svg;
  // Verify exact reference Title Block fields & tolerances
  for (const required of [
    'Material:',
    'A5052',
    'Hardness:',
    'Machine name:',
    'PLC Control Box',
    'Drawn by:',
    'Date:',
    'Finish:',
    'Approx Weight:',
    'Division:',
    'Checked by:',
    'Tolerances',
    '1-5',
    '± 0.05',
    '5-30',
    '± 0.1',
    '30-150',
    '± 0.3',
    '150-300',
    '± 0.5',
    '300-500',
    '± 0.6',
    'Unless Otherwise Stated',
    'Sheet Size:',
    'A4',
    'Drawing Scale:',
    'third-angle-symbol',
    'Sheet:',
    'Approved by:',
    'Drawing Number:',
    'Draw1',
    "Q'ty:",
    'Pcs.',
  ]) {
    assert.ok(sheet1.includes(required), `Sheet 1 SVG missing required Title Block element: ${required}`);
  }

  // Verify overall dimensions, wall thickness, and edge-to-hole/rect ordinates appear on Sheet 1
  const { width, height, depth, wallThickness } = DEFAULT_ENCLOSURE_PARAMS;
  assert.ok(!sheet1.includes('CABINET SPECIFICATIONS'), 'Sheet 1 should not include right sidebar specification box');
  assert.ok(!sheet1.includes('CUTOUT SUMMARY BY FACE'), 'Sheet 1 should not include right sidebar cutout summary box');
  assert.ok(sheet1.includes(`>${width}<`), 'Sheet 1 must show overall cabinet width');
  assert.ok(sheet1.includes(`>${height}<`), 'Sheet 1 must show overall cabinet height');
  assert.ok(sheet1.includes(`>${depth}<`), 'Sheet 1 must show overall cabinet depth');
  assert.ok(sheet1.includes(`t=${wallThickness} mm`), 'Sheet 1 must show sheet wall thickness');
  assert.ok(sheet1.includes('2-Ø22'), 'Sheet 1 must show front switch hole size callout (2-Ø22)');
  assert.ok(sheet1.includes('2-Ø20.5'), 'Sheet 1 must show side cable hole size callout (2-Ø20.5)');
  assert.ok(!sheet1.includes('>133×83<'), 'Sheet 1 must not render WxH label inside rectangular cutouts');
  // Cutout outlines must use fill="none" (with background fills drawn before witness lines)
  // so vertical/horizontal ordinate witness lines pass continuously through rectangular & circular cutouts
  const frontViewSvg = sheet1.split('<g id="view-front">')[1]?.split('</g>')[0] ?? '';
  assert.ok(
    frontViewSvg.includes('fill="#F8FAFC" stroke="none"') &&
      frontViewSvg.includes('fill="none" stroke="#111111" stroke-width="1.4"'),
    'Front View cutouts must draw light fill underneath witness lines and stroke-only outlines on top',
  );
  assert.ok(
    !frontViewSvg.includes('fill="#F8FAFC" stroke="#111111"'),
    'Front View cutouts must not use opaque fill+stroke on top of ordinate witness lines',
  );

  // Verify every hole's tag, size, and datum coordinates appear across the generated sheets
  const allSvg = doc.sheets.map((s) => s.svg).join('\n');
  for (const s of doc.sheets) {
    assert.equal(
      /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(s.svg),
      false,
      `Sheet ${s.sheetNumber} SVG must not contain unescaped XML ampersands`,
    );
  }
  for (const h of doc.holes) {
    assert.ok(allSvg.includes(h.tag), `Missing hole tag ${h.tag} in drawing SVG`);
    assert.ok(allSvg.includes(h.sizeText), `Missing hole size ${h.sizeText} for ${h.tag}`);
    assert.ok(h.xFromLeft >= 0 && h.yFromBottom >= 0, `Datum coords for ${h.tag} must be non-negative`);
  }
});

test('generateEnclosureDrawing paginates multi-face wide cabinet and collapses zero-cutout cabinet to 1 sheet', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600');
  assert.ok(widePreset, 'wide_double_door_600 preset should exist');
  const wideDoc = generateEnclosureDrawing(widePreset.params, 'sus304', { sheetSize: 'A3' });
  assert.ok(wideDoc.sheets.length >= 3, '3-face wide cabinet should paginate into Overview + Face Details + Hole Table');
  assert.ok(wideDoc.sheets[0].svg.includes('A3'), 'Sheet size A3 should be rendered in Title Block');
  wideDoc.sheets.forEach((s, idx) => {
    assert.ok(
      s.svg.includes(`${idx + 1} of ${wideDoc.sheets.length}`),
      `Sheet ${idx + 1} must display "${idx + 1} of ${wideDoc.sheets.length}"`,
    );
  });

  const blankDoc = generateEnclosureDrawing(
    { ...DEFAULT_ENCLOSURE_PARAMS, equipment: [] },
    'ss400',
  );
  assert.equal(blankDoc.sheets.length, 1, 'Zero-cutout cabinet should generate exactly 1 sheet');
  assert.equal(blankDoc.holes.length, 0);
  assert.ok(blankDoc.sheets[0].svg.includes('1 of 1'), 'Single sheet should show "1 of 1"');
});

test('custom rear door modes (single/double/none), hinge side (left/right), and handle types build cleanly and affect cost/DFM', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;

  // 1. Force single door on wide 600mm cabinet
  const forcedSingle: EnclosureParams = {
    ...widePreset.params,
    rearDoorMode: 'single',
  };
  const singleCfg = resolveRearDoorConfig(forcedSingle);
  assert.equal(singleCfg.hasDoor, true);
  assert.equal(singleCfg.isDoubleDoor, false);
  const singleLayout = computeEnclosureLayout(forcedSingle, 'sus304');
  assert.equal(singleLayout.hasRearDoor, true);
  assert.equal(singleLayout.isDoubleDoor, false);
  const singleGroup = buildElectricalEnclosureGroup(forcedSingle, 'sus304', {
    showPreviewHardware: true,
  });
  assert.equal(extractSolidBodies(singleGroup).length, 2, 'Forced single door on 600mm cabinet must yield 2 solid bodies');
  assert.ok(singleGroup.getObjectByName('rear_door_left_pivot'), 'Default right-hinge single door mounts on rear_door_left_pivot');
  assert.equal(singleGroup.getObjectByName('rear_door_right_pivot'), undefined);
  disposeObject3D(singleGroup);

  // 2. Force double door on narrow 340mm cabinet
  const forcedDouble: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    rearDoorMode: 'double',
  };
  const doubleLayout = computeEnclosureLayout(forcedDouble, 'a5052');
  assert.equal(doubleLayout.hasRearDoor, true);
  assert.equal(doubleLayout.isDoubleDoor, true);
  const doubleGroup = buildElectricalEnclosureGroup(forcedDouble, 'a5052', {
    showPreviewHardware: true,
  });
  assert.equal(extractSolidBodies(doubleGroup).length, 3, 'Forced double door on 340mm cabinet must yield 3 solid bodies');
  assert.ok(doubleGroup.getObjectByName('rear_door_left_pivot'));
  assert.ok(doubleGroup.getObjectByName('rear_door_right_pivot'));
  disposeObject3D(doubleGroup);

  // 3. Open-back mode (rearDoorMode: 'none')
  const rearSwitch = createDefaultEquipmentItem('switch', 'rear', 'sw_rear_disabled');
  const openBack: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    rearDoorMode: 'none',
    equipment: [...DEFAULT_ENCLOSURE_PARAMS.equipment, rearSwitch],
  };
  const openLayout = computeEnclosureLayout(openBack, 'a5052');
  assert.equal(openLayout.hasRearDoor, false);
  assert.equal(openLayout.isDoubleDoor, false);
  assert.equal(openLayout.bodyDepth, openBack.depth, 'Open-back bodyDepth must equal full cabinet depth');
  assert.ok(
    openLayout.issues.some((i) => i.code === 'REAR_DOOR_DISABLED_CUTOUTS' && i.severity === 'warning'),
    'Open-back cabinet with equipment on rear face must emit REAR_DOOR_DISABLED_CUTOUTS warning',
  );
  const openGroup = buildElectricalEnclosureGroup(openBack, 'a5052', { showPreviewHardware: true });
  const openBodies = extractSolidBodies(openGroup);
  assert.equal(openBodies.length, 1, 'Open-back cabinet must export only 1 solid body (enclosure_monolithic_body)');
  assert.equal(openBodies[0].name, 'enclosure_monolithic_body');
  assert.equal(openGroup.getObjectByName('rear_door_left_pivot'), undefined);
  assert.equal(openGroup.getObjectByName('rear_door_right_pivot'), undefined);
  disposeObject3D(openGroup);

  // Cost of open-back cabinet must be strictly lower than single-door cabinet
  const defaultLayout = computeEnclosureLayout(DEFAULT_ENCLOSURE_PARAMS, 'a5052');
  const openNoRearParams: EnclosureParams = { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode: 'none' };
  const openNoRearLayout = computeEnclosureLayout(openNoRearParams, 'a5052');
  const costSingle = estimateCabinetCost(DEFAULT_ENCLOSURE_PARAMS, defaultLayout, 'a5052');
  const costOpen = estimateCabinetCost(openNoRearParams, openNoRearLayout, 'a5052');
  assert.ok(
    costOpen.totalThb < costSingle.totalThb,
    `Open-back cost (${costOpen.totalThb}) should be lower than single-door cost (${costSingle.totalThb})`,
  );

  // 4. Single-door hinge side toggle ('left' vs 'right')
  const leftHingeGroup = buildElectricalEnclosureGroup(
    { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode: 'single', rearDoorHingeSide: 'left' },
    'a5052',
    { showPreviewHardware: true },
  );
  assert.ok(
    leftHingeGroup.getObjectByName('rear_door_right_pivot'),
    'Viewer-facing left hinge must mount on world +X (rear_door_right_pivot)',
  );
  assert.equal(
    leftHingeGroup.getObjectByName('rear_door_left_pivot'),
    undefined,
    'Viewer-facing left hinge must not create rear_door_left_pivot',
  );
  disposeObject3D(leftHingeGroup);

  // 5. Rear door emits zero door handle/lock meshes across single and double doors
  for (const rearDoorMode of ['single', 'double'] as const) {
    for (const handleType of ['none', 'swing_handle', 't_handle', 'cam_lock'] as const) {
      const g = buildElectricalEnclosureGroup(
        { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode, rearDoorHandleType: handleType },
        'a5052',
        { showPreviewHardware: true, includeAnalyticBrep: false },
      );
      const handleObjects: string[] = [];
      g.traverse((o) => {
        if (o.name.startsWith('door_swing_handle_')) {
          handleObjects.push(o.name);
        }
      });
      assert.deepEqual(
        handleObjects,
        [],
        `Expected zero door handle/lock meshes (${rearDoorMode}, ${handleType}), found: ${handleObjects.join(', ')}`,
      );
      disposeObject3D(g);
    }
  }
});

test('custom rear door cutouts across single pan, thin slab, and double doors export strictly watertight STEP AP214 & valid analytic B-Rep and swing with hinges', () => {
  const verifyStepWatertightAndOrient = (label: string, bodies: ReturnType<typeof extractSolidBodies>) => {
    const stepText = generateStepAP214(bodies, `RearCut_${label}`, `FormCAD ${label}`);
    const dataSection = stepText.split('DATA;')[1].split('ENDSEC;')[0];
    const edgeUsage = new Map<string, { t: number; f: number }>();
    const entities = new Map<string, string>();
    for (const line of dataSection.split(/\r?\n/)) {
      const m = line.match(/^#(\d+)=(.+);$/);
      if (m) entities.set(m[1], m[2]);
      const defMatch = line.match(/^#(\d+)=EDGE_CURVE\(/);
      if (defMatch) {
        edgeUsage.set(defMatch[1], { t: 0, f: 0 });
        continue;
      }
      const oeMatch = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
      if (oeMatch) {
        const stats = edgeUsage.get(oeMatch[1]);
        assert.ok(stats, `${label}: unknown EDGE_CURVE #${oeMatch[1]}`);
        if (oeMatch[2] === 'T') stats.t++;
        else stats.f++;
      }
    }
    let badEdges = 0;
    for (const [, counts] of edgeUsage) {
      if (counts.t !== counts.f || counts.t < 1) badEdges++;
    }
    assert.equal(badEdges, 0, `${label}: expected 0 non-manifold/open STEP edges, got ${badEdges}`);

    // Also verify every EDGE_LOOP is strictly closed and every PLANE/CYLINDRICAL/SPHERICAL vertex sits on its surface
    let innerBounds = 0;
    let cylCount = 0;
    for (const [, raw] of entities) {
      if (raw.startsWith('CYLINDRICAL_SURFACE(')) cylCount++;
      if (raw.startsWith('FACE_BOUND(')) innerBounds++;
      if (!raw.startsWith('EDGE_LOOP(')) continue;
      const lm = raw.match(/EDGE_LOOP\('',\(([^)]+)\)\)/)!;
      const oeIds = lm[1].split(',').map((s) => s.trim().slice(1));
      const verts = oeIds.map((oeId) => {
        const oeM = entities.get(oeId)!.match(/ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\)/)!;
        const ecM = entities.get(oeM[1])!.match(/EDGE_CURVE\('',#(\d+),#(\d+),#(\d+),\.(T|F)\.\)/)!;
        return oeM[2] === 'T' ? { s: ecM[1], e: ecM[2] } : { s: ecM[2], e: ecM[1] };
      });
      for (let i = 0; i < verts.length; i++) {
        assert.equal(
          verts[i].e,
          verts[(i + 1) % verts.length].s,
          `${label}: discontinuous EDGE_LOOP`,
        );
      }
    }
    assert.ok(innerBounds >= 2, `${label}: expected inner FACE_BOUND loops for rear door cutouts, got ${innerBounds}`);
    assert.ok(cylCount >= 2, `${label}: expected CYLINDRICAL_SURFACE bores for circular/rounded rear cutouts, got ${cylCount}`);
    return stepText;
  };

  // Case A: Single folded-pan rear door (doorT=22, R=2) with PLC + 2 switches + fan + cable
  const rearPlc = {
    ...createDefaultEquipmentItem('plc', 'rear', 'rear_plc_1'),
    offsetX: 0,
    offsetY: 55,
  };
  const rearSwitches: SwitchFaceEquipment = {
    ...(createDefaultEquipmentItem('switch', 'rear', 'rear_sw_1') as SwitchFaceEquipment),
    offsetX: -65,
    offsetY: -80,
    count: 2,
    spacingX: 42,
  };
  const rearFan: FanFaceEquipment = {
    ...(createDefaultEquipmentItem('fan', 'rear', 'rear_fan_1') as FanFaceEquipment),
    presetId: 'fan_80',
    fanDiameter: 76,
    boltPitch: 71.5,
    boltHoleDiameter: 4.5,
    offsetX: 65,
    offsetY: -80,
  };
  const singleRearParams: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    rearDoorMode: 'single',
    rearCoverThickness: 22,
    edgeFillet: 2,
    equipment: [rearPlc, rearSwitches, rearFan],
  };
  const singleRearLayout = computeEnclosureLayout(singleRearParams, 'a5052');
  assert.equal(
    singleRearLayout.issues.length,
    0,
    `Single rear door layout should have 0 issues, got: ${singleRearLayout.issues.map((i) => `${i.code}:${i.message}`).join('; ')}`,
  );
  const singleRearGroup = buildElectricalEnclosureGroup(singleRearParams, 'a5052', {
    showPreviewHardware: true,
  });
  const pivot = singleRearGroup.getObjectByName('rear_door_left_pivot')!;
  assert.ok(pivot, 'Single rear door pivot must exist');
  let rearSwitchPreviewCount = 0;
  pivot.traverse((o) => {
    if (o.name.startsWith('metal_pushbutton_switch_')) rearSwitchPreviewCount++;
  });
  assert.equal(
    rearSwitchPreviewCount,
    2,
    'Rear-door preview pushbutton switches must be parented inside the hinged door pivot so they rotate with the door',
  );
  const singleRearBodies = extractSolidBodies(singleRearGroup);
  const singleDoorBody = singleRearBodies.find((b) => b.name === 'enclosure_rear_door')!;
  assert.ok(singleDoorBody, 'Expected enclosure_rear_door solid body');
  verifyStepWatertightAndOrient('SinglePan_R2', [singleDoorBody]);
  // Also verify triangle-mesh watertightness (includeAnalyticBrep: false) for STL/mesh integrity
  const meshOnlyDoorBody = { ...singleDoorBody, analyticBrep: undefined };
  const meshStep = generateStepAP214([meshOnlyDoorBody], 'MeshOnly_SinglePan', 'MeshOnly');
  {
    const edgeUsage = new Map<string, { t: number; f: number }>();
    for (const line of meshStep.split('DATA;')[1].split('ENDSEC;')[0].split(/\r?\n/)) {
      const dm = line.match(/^#(\d+)=EDGE_CURVE\(/);
      if (dm) { edgeUsage.set(dm[1], { t: 0, f: 0 }); continue; }
      const om = line.match(/=ORIENTED_EDGE\('',\*,\*,#(\d+),\.(T|F)\.\);$/);
      if (om) { const s = edgeUsage.get(om[1])!; if (om[2] === 'T') s.t++; else s.f++; }
    }
    let bad = 0;
    for (const [, c] of edgeUsage) if (c.t !== c.f || c.t < 1) bad++;
    assert.equal(bad, 0, `SinglePan_R2 triangle mesh must be strictly watertight (badEdges=0), got ${bad}`);
  }
  const stlBuf = generateBinarySTL(extractTriangleMeshData(singleRearGroup));
  assert.ok(stlBuf.byteLength > 84, 'Binary STL with rear door cutouts must be non-empty');
  disposeObject3D(singleRearGroup);

  // Case B: Thin solid slab rear door (doorT=4, R=0 and R=1.5) with rect + switch
  for (const [tag, edgeFillet] of [
    ['ThinSlab_R0', 0],
    ['ThinSlab_R1_5', 1.5],
  ] as const) {
    const thinParams: EnclosureParams = {
      ...DEFAULT_ENCLOSURE_PARAMS,
      rearDoorMode: 'single',
      rearCoverThickness: 4,
      wallThickness: 2,
      edgeFillet,
      equipment: [
        {
          ...(createDefaultEquipmentItem('rect', 'rear', `thin_rect_${tag}`) as RectCutoutFaceEquipment),
          width: 80,
          height: 50,
          cornerRadius: 4,
          offsetX: 0,
          offsetY: 50,
        },
        {
          ...(createDefaultEquipmentItem('switch', 'rear', `thin_sw_${tag}`) as SwitchFaceEquipment),
          count: 2,
          offsetX: 0,
          offsetY: -50,
        },
      ],
    };
    const thinGroup = buildElectricalEnclosureGroup(thinParams, 'a5052', { showPreviewHardware: false });
    const thinDoor = extractSolidBodies(thinGroup).find((b) => b.name === 'enclosure_rear_door')!;
    verifyStepWatertightAndOrient(tag, [thinDoor]);
    disposeObject3D(thinGroup);
  }

  // Case C: Double rear doors (W=600, R=4) with cutouts on BOTH leaves + seam conflict check
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const seamCrossingRect: RectCutoutFaceEquipment = {
    ...(createDefaultEquipmentItem('rect', 'rear', 'seam_crossing') as RectCutoutFaceEquipment),
    width: 100,
    height: 60,
    offsetX: 0,
    offsetY: 0,
  };
  const seamLayout = computeEnclosureLayout(
    { ...widePreset.params, equipment: [seamCrossingRect] },
    'sus304',
  );
  assert.ok(
    seamLayout.issues.some((i) => i.code === 'REAR_DOOR_SEAM_CONFLICT' && i.severity === 'error'),
    'Cutout crossing x=0 on double rear door must trigger REAR_DOOR_SEAM_CONFLICT error',
  );

  // Auto-placement via fitAndPlaceEquipmentOnFace avoids the center seam cleanly
  const autoPlacedRear = fitAndPlaceEquipmentOnFace(
    { ...widePreset.params, equipment: [] },
    seamCrossingRect,
    'rear',
  );
  const autoLayout = computeEnclosureLayout(
    { ...widePreset.params, equipment: [autoPlacedRear] },
    'sus304',
  );
  assert.equal(
    autoLayout.issues.length,
    0,
    `fitAndPlaceEquipmentOnFace on double rear door must avoid seam cleanly, got: ${autoLayout.issues.map((i) => i.code).join(', ')}`,
  );

  // Cutouts on BOTH left & right double-door leaves export watertight STEP AP214
  const doubleRearParams: EnclosureParams = {
    ...widePreset.params,
    edgeFillet: 4,
    equipment: [
      {
        ...createDefaultEquipmentItem('plc', 'rear', 'dbl_left_plc'),
        offsetX: -155,
        offsetY: 40,
      },
      {
        ...(createDefaultEquipmentItem('switch', 'rear', 'dbl_left_sw') as SwitchFaceEquipment),
        count: 2,
        offsetX: -155,
        offsetY: -75,
      },
      {
        ...(createDefaultEquipmentItem('fan', 'rear', 'dbl_right_fan') as FanFaceEquipment),
        presetId: 'fan_92',
        fanDiameter: 88,
        boltPitch: 82.5,
        boltHoleDiameter: 4.5,
        offsetX: 155,
        offsetY: 30,
      },
      {
        ...createDefaultEquipmentItem('cable', 'rear', 'dbl_right_cable'),
        offsetX: 155,
        offsetY: -85,
      },
    ],
  };
  const doubleRearLayout = computeEnclosureLayout(doubleRearParams, 'sus304');
  assert.equal(
    doubleRearLayout.issues.length,
    0,
    `Double rear door cutouts on both leaves should have 0 DFM issues, got: ${doubleRearLayout.issues.map((i) => `${i.code}:${i.message}`).join('; ')}`,
  );
  const doubleRearGroup = buildElectricalEnclosureGroup(doubleRearParams, 'sus304', {
    showPreviewHardware: true,
  });
  const doubleRearBodies = extractSolidBodies(doubleRearGroup);
  const leftDoorBody = doubleRearBodies.find((b) => b.name === 'enclosure_rear_door_left')!;
  const rightDoorBody = doubleRearBodies.find((b) => b.name === 'enclosure_rear_door_right')!;
  assert.ok(leftDoorBody && rightDoorBody, 'Expected both double door solid bodies');
  verifyStepWatertightAndOrient('DoubleLeaf_Left_OverlapNotch', [leftDoorBody]);
  verifyStepWatertightAndOrient('DoubleLeaf_Right_Astragal', [rightDoorBody]);
  disposeObject3D(doubleRearGroup);
});

test('generateEnclosureDrawing renders REAR DOOR DETAIL (BK), double-door seam line, and omits rear door in open-back mode', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const doubleWithRear: EnclosureParams = {
    ...widePreset.params,
    equipment: [
      ...widePreset.params.equipment,
      {
        ...(createDefaultEquipmentItem('switch', 'rear', 'dwg_rear_sw') as SwitchFaceEquipment),
        count: 2,
        offsetX: -150,
        offsetY: 0,
      },
      {
        ...(createDefaultEquipmentItem('rect', 'rear', 'dwg_rear_rect') as RectCutoutFaceEquipment),
        width: 90,
        height: 60,
        offsetX: 150,
        offsetY: 20,
      },
    ],
  };
  const doc = generateEnclosureDrawing(doubleWithRear, 'sus304', { sheetSize: 'A3' });
  const allSvg = doc.sheets.map((s) => s.svg).join('\n');
  assert.ok(allSvg.includes('REAR DOOR DETAIL (BK)'), 'Drawing must render REAR DOOR DETAIL (BK) panel');
  assert.ok(
    doc.holes.some((h) => h.face === 'rear' && h.tag.startsWith('BK-')),
    'Drawing hole table must include BK- tagged rear door cutouts',
  );
  assert.ok(allSvg.includes('id="rear-door-center-seam"'), 'Double rear door detail must draw rear-door-center-seam dashed line');

  // Open-back mode omits REAR DOOR label on Sheet 1 and suppresses REAR DOOR DETAIL even if stale rear items exist
  const openDoc = generateEnclosureDrawing(
    {
      ...DEFAULT_ENCLOSURE_PARAMS,
      rearDoorMode: 'none',
      equipment: [
        {
          ...(createDefaultEquipmentItem('switch', 'rear', 'stale_rear_sw') as SwitchFaceEquipment),
          count: 1,
          offsetX: 0,
          offsetY: 0,
        },
      ],
    },
    'a5052',
  );
  assert.equal(openDoc.holes.length, 0, 'Open-back drawing must exclude disabled rear-door cutouts');
  assert.equal(openDoc.sheets.length, 1, 'Open-back cabinet with only disabled rear cutouts collapses to 1 sheet');
  assert.ok(!openDoc.sheets[0].svg.includes('REAR DOOR'), 'Open-back Sheet 1 must not show REAR DOOR label');
});

test('TAKIGEN B-1057-1 corner hinges swing rear doors 0..110 deg with ZERO clipping into cabinet body across single, double, left/right hinge, and thin doors', () => {
  const widePreset = ENCLOSURE_QUICK_PRESETS.find((p) => p.id === 'wide_double_door_600')!;
  const configs: Array<{ label: string; params: EnclosureParams }> = [
    { label: 'Single_RightHinge_22mm', params: { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode: 'single', rearDoorHingeSide: 'right' } },
    { label: 'Single_LeftHinge_22mm', params: { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode: 'single', rearDoorHingeSide: 'left' } },
    { label: 'Single_Thin10mm', params: { ...DEFAULT_ENCLOSURE_PARAMS, rearDoorMode: 'single', rearCoverThickness: 10 } },
    { label: 'Double_600mm', params: { ...widePreset.params, rearDoorMode: 'double' } },
  ];

  const v = new THREE.Vector3();
  for (const cfg of configs) {
    const layout = computeEnclosureLayout(cfg.params, 'a5052');
    const group = buildElectricalEnclosureGroup(cfg.params, 'a5052', {
      showPreviewHardware: true,
      includeAnalyticBrep: false,
    });
    const leftPivot = group.getObjectByName('rear_door_left_pivot');
    const rightPivot = group.getObjectByName('rear_door_right_pivot');
    const doorMeshes: THREE.Mesh[] = [];
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name.startsWith('enclosure_rear_door')) {
        doorMeshes.push(obj);
      }
    });
    assert.ok(doorMeshes.length >= 1, `${cfg.label}: expected rear door solid mesh`);

    const halfW = cfg.params.width / 2;
    const rearBodyZ = layout.rearBodyZ;

    for (const deg of [0, 15, 30, 45, 60, 75, 90, 110]) {
      const rad = THREE.MathUtils.degToRad(deg);
      if (leftPivot) leftPivot.rotation.y = rad;
      if (rightPivot) rightPivot.rotation.y = -rad;
      group.updateMatrixWorld(true);

      for (const dm of doorMeshes) {
        const pos = dm.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(dm.matrixWorld);
          const penetratesCabinet =
            v.x > -halfW + 0.15 && v.x < halfW - 0.15 && v.z > rearBodyZ + 0.15;
          assert.equal(
            penetratesCabinet,
            false,
            `${cfg.label} at ${deg}°: door vertex (${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}) penetrated cabinet body (|x|<${halfW}, z>${rearBodyZ})`,
          );
        }
      }
    }
    disposeObject3D(group);
  }
});

test('MISUMI switch styles (push/selector/emergency), air filter (E-SFG), and Control Box naming build cleanly and appear in 2D Drawing', () => {
  // 1. Verify Control Box default drawing machine name & export filename prefix
  const defaultMeta = createDefaultDrawingMeta('a5052');
  assert.equal(defaultMeta.machineName, 'Control Box');
  const exportName = buildExportBaseName({
    modelType: 'electrical_enclosure',
    materialId: 'a5052',
    box: DEFAULT_BOX_PARAMS,
    enclosure: DEFAULT_ENCLOSURE_PARAMS,
  });
  assert.ok(exportName.startsWith('FormCAD_ControlBox_'), `Expected FormCAD_ControlBox_ prefix, got ${exportName}`);

  // 2. Build cabinet with Push, Selector, Emergency switches + Fan+AirFilter + AirFilterOnly
  const pushSw: SwitchFaceEquipment = {
    ...(createDefaultEquipmentItem('switch', 'front', 'sw_push') as SwitchFaceEquipment),
    switchStyle: 'push',
    count: 1,
    offsetX: -80,
    offsetY: -120,
  };
  const selectorSw: SwitchFaceEquipment = {
    ...(createDefaultEquipmentItem('switch', 'front', 'sw_sel') as SwitchFaceEquipment),
    switchStyle: 'selector',
    count: 1,
    offsetX: 0,
    offsetY: -120,
  };
  const estopSw: SwitchFaceEquipment = {
    ...(createDefaultEquipmentItem('switch', 'front', 'sw_estop') as SwitchFaceEquipment),
    switchStyle: 'emergency',
    count: 1,
    offsetX: 80,
    offsetY: -120,
  };
  const fanWithFilter: FanFaceEquipment = {
    ...(createDefaultEquipmentItem('fan', 'left', 'fan_flt') as FanFaceEquipment),
    filterStyle: 'fan_with_filter',
    offsetX: 0,
    offsetY: 60,
  };
  const airFilterOnly: FanFaceEquipment = {
    ...(createDefaultEquipmentItem('fan', 'right', 'flt_only') as FanFaceEquipment),
    filterStyle: 'air_filter_only',
    offsetX: 0,
    offsetY: 60,
  };

  const params: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: [pushSw, selectorSw, estopSw, fanWithFilter, airFilterOnly],
  };
  const layout = computeEnclosureLayout(params, 'a5052');
  assert.equal(
    layout.issues.length,
    0,
    `MISUMI switches & air filters should have 0 DFM issues, got: ${layout.issues.map((i) => i.code).join(', ')}`,
  );

  const group = buildElectricalEnclosureGroup(params, 'a5052', {
    showPreviewHardware: true,
    includeAnalyticBrep: false,
  });
  let foundPush = false;
  let foundSelector = false;
  let foundEmergency = false;
  let foundFanFilter = false;
  let foundAirFilterOnly = false;
  group.traverse((obj) => {
    if (obj.name.startsWith('metal_pushbutton_switch_')) foundPush = true;
    if (obj.name.startsWith('misumi_selector_switch_')) foundSelector = true;
    if (obj.name.startsWith('misumi_emergency_switch_')) foundEmergency = true;
    if (obj.name.startsWith('misumi_fan_assembly_')) foundFanFilter = true;
    if (obj.name.startsWith('misumi_air_filter_')) foundAirFilterOnly = true;
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const pos = obj.geometry.getAttribute('position');
      if (pos) {
        for (let i = 0; i < pos.count * 3; i++) {
          assert.ok(Number.isFinite(pos.array[i]), `Found NaN vertex in ${obj.name}`);
        }
      }
    }
  });
  assert.ok(foundPush && foundSelector && foundEmergency, 'Expected Push, Selector, and Emergency switch 3D assemblies');
  assert.ok(foundFanFilter && foundAirFilterOnly, 'Expected MISUMI Fan+Filter and Air Filter Only 3D assemblies');
  disposeObject3D(group);

  // 3. Verify 2D Drawing hole table labels
  const doc = generateEnclosureDrawing(params, 'a5052');
  const labels = new Set(doc.holes.map((h) => h.typeLabel));
  assert.ok(labels.has('Push Switch'), 'Expected Push Switch in 2D drawing hole table');
  assert.ok(labels.has('Selector Switch'), 'Expected Selector Switch in 2D drawing hole table');
  assert.ok(labels.has('Emergency Stop'), 'Expected Emergency Stop in 2D drawing hole table');
  assert.ok(labels.has('Fan + Air Filter'), 'Expected Fan + Air Filter in 2D drawing hole table');
  assert.ok(labels.has('Air Filter Vent'), 'Expected Air Filter Vent in 2D drawing hole table');
});

test('3D Manual Edit gizmos build drag handles for all cutouts + 5 cabinet resize handles and compute accurate drag/resize transforms', () => {
  const { group, interactiveMeshes } = buildManualEditGizmos(DEFAULT_ENCLOSURE_PARAMS, null);
  const equipIds = new Set<string>();
  const resizeAxes = new Set<string>();
  for (const m of interactiveMeshes) {
    const meta = m.userData.manualDrag;
    if (meta?.kind === 'equipment') equipIds.add(meta.equipmentId);
    if (meta?.kind === 'resize') resizeAxes.add(`${meta.axis}:${meta.sign}`);
  }
  const enabledCount = DEFAULT_ENCLOSURE_PARAMS.equipment.filter((e) => e.enabled).length;
  assert.equal(equipIds.size, enabledCount, 'Every enabled equipment item must have a 3D drag handle');
  assert.equal(resizeAxes.size, 5, 'Expected 5 cabinet resize handles (+X/-X, +Y, +Z/-Z)');

  // Test cutout drag projection math on Front face (+X right, +Y up)
  const frontHandleMesh = interactiveMeshes.find(
    (m) => m.userData.manualDrag?.kind === 'equipment' && m.userData.manualDrag.face === 'front',
  )!;
  const frontMeta = frontHandleMesh.userData.manualDrag as EquipmentDragMeta;
  const moved = computeDraggedEquipmentOffsets(
    frontMeta,
    new THREE.Vector3(0, 200, 110),
    new THREE.Vector3(24.4, 215.2, 110),
    10,
    -20,
  );
  assert.equal(moved.offsetX, 34);
  assert.equal(moved.offsetY, -5);

  // Test cabinet resize math (+2*delta for symmetric W/D, +1*delta for H)
  const wider = computeResizedEnclosureParams(DEFAULT_ENCLOSURE_PARAMS, 'width', 30);
  assert.equal(wider.width, DEFAULT_ENCLOSURE_PARAMS.width + 60);
  const taller = computeResizedEnclosureParams(DEFAULT_ENCLOSURE_PARAMS, 'height', 40);
  assert.equal(taller.height, DEFAULT_ENCLOSURE_PARAMS.height + 40);
  const deeper = computeResizedEnclosureParams(DEFAULT_ENCLOSURE_PARAMS, 'depth', 20);
  assert.equal(deeper.depth, DEFAULT_ENCLOSURE_PARAMS.depth + 40);

  disposeManualEditGizmos(group);
});

test('single SwitchFaceEquipment group supports mixed per-switch styles (push, selector, emergency) in 3D and 2D Drawing', () => {
  const mixedGroup: SwitchFaceEquipment = {
    ...(createDefaultEquipmentItem('switch', 'front', 'sw_mixed_group') as SwitchFaceEquipment),
    count: 3,
    columns: 3,
    spacingX: 60,
    offsetX: 0,
    offsetY: -120,
    switchStyle: 'push',
    switchStyles: ['push', 'selector', 'emergency'],
  };
  const params: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: [mixedGroup],
  };

  const layout = computeEnclosureLayout(params, 'a5052');
  assert.equal(layout.issues.length, 0);
  const holes = layout.faces.front.switchHoles;
  assert.equal(holes.length, 3);
  assert.equal(holes[0].switchStyle, 'push');
  assert.equal(holes[1].switchStyle, 'selector');
  assert.equal(holes[2].switchStyle, 'emergency');

  const group = buildElectricalEnclosureGroup(params, 'a5052', {
    showPreviewHardware: true,
    includeAnalyticBrep: false,
  });
  let pushCnt = 0;
  let selectorCnt = 0;
  let emergencyCnt = 0;
  group.traverse((o) => {
    if (o.name.startsWith('metal_pushbutton_switch_')) pushCnt++;
    if (o.name.startsWith('misumi_selector_switch_')) selectorCnt++;
    if (o.name.startsWith('misumi_emergency_switch_')) emergencyCnt++;
  });
  assert.equal(pushCnt, 1, 'Expected 1 Push switch from mixed 3-switch group');
  assert.equal(selectorCnt, 1, 'Expected 1 Selector switch from mixed 3-switch group');
  assert.equal(emergencyCnt, 1, 'Expected 1 Emergency Stop switch from mixed 3-switch group');
  disposeObject3D(group);

  const doc = generateEnclosureDrawing(params, 'a5052');
  const swLabels = doc.holes.filter((h) => h.category === 'switch').map((h) => h.typeLabel);
  assert.deepEqual(swLabels, ['Push Switch', 'Selector Switch', 'Emergency Stop']);
});

test('Cooling Fan (guardless, top) and Air Filter (louvered, bottom) are visually distinct and respect top/bottom placement', () => {
  // 1. Default Fan item is guardless ('fan_only') and placed in upper zone (offsetY > 0) on vertical faces
  const defaultLeftFan = createDefaultEquipmentItem('fan', 'left', 'fan_top') as FanFaceEquipment;
  assert.equal(defaultLeftFan.filterStyle, 'fan_only', 'Default fan must be guardless fan_only');
  assert.ok(defaultLeftFan.offsetY > 0, `Default fan on left wall must be in upper zone, got ${defaultLeftFan.offsetY}`);

  // 2. Adding Air Filter to vertical faces places it in lower zone (offsetY < 0), even on right wall with bottom cables
  for (const face of ['left', 'right', 'rear'] as const) {
    const rawFilter: FanFaceEquipment = {
      ...(createDefaultEquipmentItem('fan', face, `flt_${face}`) as FanFaceEquipment),
      filterStyle: 'air_filter_only',
      offsetY: -120,
    };
    const placedFilter = fitAndPlaceEquipmentOnFace(DEFAULT_ENCLOSURE_PARAMS, rawFilter, face);
    assert.ok(
      placedFilter.offsetY < 0,
      `Air Filter placed on ${face} wall must be in bottom half (offsetY < 0), got ${placedFilter.offsetY}`,
    );

    const rawFan: FanFaceEquipment = {
      ...(createDefaultEquipmentItem('fan', face, `fan_${face}`) as FanFaceEquipment),
      filterStyle: 'fan_only',
      offsetY: 120,
    };
    const placedFan = fitAndPlaceEquipmentOnFace(
      { ...DEFAULT_ENCLOSURE_PARAMS, equipment: [...DEFAULT_ENCLOSURE_PARAMS.equipment, placedFilter] },
      rawFan,
      face,
    );
    assert.ok(
      placedFan.offsetY > 0,
      `Cooling Fan placed on ${face} wall must be in top half (offsetY > 0), got ${placedFan.offsetY}`,
    );
    assert.ok(
      placedFan.offsetY > placedFilter.offsetY,
      `Cooling Fan (${placedFan.offsetY}) must sit above Air Filter (${placedFilter.offsetY}) on ${face} wall`,
    );
  }

  // 3. 3D preview hardware for Fan (fan_only) has open fan body and NO louver/guard hood;
  //    Air Filter (air_filter_only) has louver hood and NO fan body
  const topFan = fitAndPlaceEquipmentOnFace(
    DEFAULT_ENCLOSURE_PARAMS,
    {
      ...(createDefaultEquipmentItem('fan', 'left', 'top_fan') as FanFaceEquipment),
      filterStyle: 'fan_only',
      offsetY: 120,
    },
    'left',
  );
  const bottomFilter = fitAndPlaceEquipmentOnFace(
    { ...DEFAULT_ENCLOSURE_PARAMS, equipment: [...DEFAULT_ENCLOSURE_PARAMS.equipment, topFan] },
    {
      ...(createDefaultEquipmentItem('fan', 'left', 'bot_flt') as FanFaceEquipment),
      filterStyle: 'air_filter_only',
      offsetY: -120,
    },
    'left',
  );
  const params: EnclosureParams = {
    ...DEFAULT_ENCLOSURE_PARAMS,
    equipment: [...DEFAULT_ENCLOSURE_PARAMS.equipment, topFan, bottomFilter],
  };
  const group = buildElectricalEnclosureGroup(params, 'a5052', {
    showPreviewHardware: true,
    includeAnalyticBrep: false,
  });
  const fanAssembly = group.getObjectByName('misumi_fan_assembly_FAN-1');
  const fltAssembly = group.getObjectByName('misumi_air_filter_FLT-1');
  assert.ok(fanAssembly, 'Expected misumi_fan_assembly_FAN-1 in 3D scene');
  assert.ok(fltAssembly, 'Expected misumi_air_filter_FLT-1 in 3D scene');
  assert.ok(
    fanAssembly!.getObjectByName('cooling_fan_body_FAN-1'),
    'Guardless Cooling Fan must render open cooling_fan_body',
  );
  assert.equal(
    fanAssembly!.getObjectByName('air_filter_louver_hood_FAN-1'),
    undefined,
    'Guardless Cooling Fan must NOT render any louver/filter guard hood',
  );
  assert.ok(
    fltAssembly!.getObjectByName('air_filter_louver_hood_FLT-1'),
    'Air Filter must render louvered air_filter_louver_hood',
  );
  assert.equal(
    fltAssembly!.getObjectByName('cooling_fan_body_FLT-1'),
    undefined,
    'Air Filter must NOT render a cooling fan body',
  );
  disposeObject3D(group);

  // 4. 2D Drawing clearly labels them distinctly as Fan Opening vs Air Filter Vent
  const doc = generateEnclosureDrawing(params, 'a5052');
  const labels = new Set(doc.holes.map((h) => h.typeLabel));
  assert.ok(labels.has('Fan Opening'), '2D Drawing must label guardless fan as Fan Opening');
  assert.ok(labels.has('Air Filter Vent'), '2D Drawing must label air filter as Air Filter Vent');
});







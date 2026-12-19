import * as THREE from 'three';
import type { CabinetFaceId, EnclosureParams, FaceEquipmentItem } from './types';
import {
  getCabinetFaceDimensions,
  rescaleEnclosureEquipment,
  resolveRearDoorConfig,
} from './validation';

export interface EquipmentDragMeta {
  kind: 'equipment';
  handleKey: string;
  equipmentId: string;
  face: CabinetFaceId;
  label: string;
  originMm: THREE.Vector3;
  uAxis: THREE.Vector3;
  vAxis: THREE.Vector3;
  nAxis: THREE.Vector3;
  faceWidth: number;
  faceHeight: number;
}

export interface ResizeDragMeta {
  kind: 'resize';
  handleKey: string;
  axis: 'width' | 'height' | 'depth';
  sign: 1 | -1;
  label: string;
  anchorMm: THREE.Vector3;
  axisDir: THREE.Vector3;
}

export type ManualDragMeta = EquipmentDragMeta | ResizeDragMeta;

function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function getCabinetFaceBasisMm(
  face: CabinetFaceId,
  params: EnclosureParams,
): {
  originMm: THREE.Vector3;
  uAxis: THREE.Vector3;
  vAxis: THREE.Vector3;
  nAxis: THREE.Vector3;
  faceWidth: number;
  faceHeight: number;
} {
  const W = params.width;
  const H = params.height;
  const D = params.depth;
  const rearCfg = resolveRearDoorConfig(params);
  const doorGap = 2.0;
  const doorT = rearCfg.hasDoor ? clampNum(params.rearCoverThickness, 3, Math.min(35, D * 0.3)) : 0;
  const rearBodyZ = rearCfg.hasDoor ? -D / 2 + doorT + doorGap : -D / 2;
  const zFront = D / 2;
  const zMid = (rearBodyZ + zFront) / 2;
  const dims = getCabinetFaceDimensions(params, face);

  switch (face) {
    case 'front':
      return {
        originMm: new THREE.Vector3(0, H / 2, zFront),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 1, 0),
        nAxis: new THREE.Vector3(0, 0, 1),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
    case 'rear':
      return {
        originMm: new THREE.Vector3(0, H / 2, -D / 2),
        uAxis: new THREE.Vector3(-1, 0, 0),
        vAxis: new THREE.Vector3(0, 1, 0),
        nAxis: new THREE.Vector3(0, 0, -1),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
    case 'left':
      return {
        originMm: new THREE.Vector3(-W / 2, H / 2, zMid),
        uAxis: new THREE.Vector3(0, 0, 1),
        vAxis: new THREE.Vector3(0, 1, 0),
        nAxis: new THREE.Vector3(-1, 0, 0),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
    case 'right':
      return {
        originMm: new THREE.Vector3(W / 2, H / 2, zMid),
        uAxis: new THREE.Vector3(0, 0, -1),
        vAxis: new THREE.Vector3(0, 1, 0),
        nAxis: new THREE.Vector3(1, 0, 0),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
    case 'top':
      return {
        originMm: new THREE.Vector3(0, H, zMid),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 0, -1),
        nAxis: new THREE.Vector3(0, 1, 0),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
    case 'bottom':
      return {
        originMm: new THREE.Vector3(0, 0, zMid),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 0, 1),
        nAxis: new THREE.Vector3(0, -1, 0),
        faceWidth: dims.faceWidth,
        faceHeight: dims.faceHeight,
      };
  }
}

function getEquipmentFootprintMm(item: FaceEquipmentItem): { spanW: number; spanH: number; label: string } {
  if (item.type === 'plc') {
    const clr = item.clearance ?? 3;
    return { spanW: item.width + clr, spanH: item.height + clr, label: `PLC (${item.face.toUpperCase()})` };
  }
  if (item.type === 'rect') {
    return { spanW: item.width, spanH: item.height, label: `Rect (${item.face.toUpperCase()})` };
  }
  if (item.type === 'fan') {
    const unitSpan = Math.max(item.fanDiameter, item.boltPitch + item.boltHoleDiameter);
    const count = Math.max(1, Math.round(item.count));
    const spanW = (count - 1) * item.spacing + unitSpan;
    const tag = item.filterStyle === 'air_filter_only' ? 'Air Filter' : 'Fan';
    return { spanW, spanH: unitSpan, label: `${tag} (${item.face.toUpperCase()})` };
  }
  const count = Math.max(1, Math.round(item.count));
  const cols = Math.max(1, Math.min(count, Math.round(item.columns)));
  const rows = Math.ceil(count / cols);
  const spanW = Math.max(item.diameter, (cols - 1) * item.spacingX + item.diameter);
  const spanH = Math.max(item.diameter, (rows - 1) * item.spacingY + item.diameter);
  const tag =
    item.type === 'switch'
      ? item.switchStyle === 'emergency'
        ? 'E-Stop'
        : item.switchStyle === 'selector'
          ? 'Selector'
          : 'Switch'
      : 'Cable';
  return { spanW, spanH, label: `${tag} (${item.face.toUpperCase()})` };
}

export function computeDraggedEquipmentOffsets(
  meta: EquipmentDragMeta,
  startHitMm: THREE.Vector3,
  curHitMm: THREE.Vector3,
  initialOffsetX: number,
  initialOffsetY: number,
): { offsetX: number; offsetY: number } {
  const delta = new THREE.Vector3().subVectors(curHitMm, startHitMm);
  const du = delta.dot(meta.uAxis);
  const dv = delta.dot(meta.vAxis);
  const maxU = Math.max(10, Math.floor(meta.faceWidth / 2 - 12));
  const maxV = Math.max(10, Math.floor(meta.faceHeight / 2 - 12));
  return {
    offsetX: Math.round(clampNum(initialOffsetX + du, -maxU, maxU)),
    offsetY: Math.round(clampNum(initialOffsetY + dv, -maxV, maxV)),
  };
}

export function computeResizedEnclosureParams(
  anchorParams: EnclosureParams,
  axis: 'width' | 'height' | 'depth',
  deltaAlongAxisMm: number,
): EnclosureParams {
  // Width and Depth are symmetric about X=0 / Z=0, so dragging one side moves the face by delta -> total dim changes by 2*delta.
  // Height sits on Y=0..H, so dragging +Y top face changes H directly by 1*delta.
  const snap2 = (val: number) => Math.round(val / 2) * 2;
  const next: EnclosureParams = { ...anchorParams };
  if (axis === 'width') {
    next.width = clampNum(snap2(anchorParams.width + deltaAlongAxisMm * 2), 160, 1200);
  } else if (axis === 'height') {
    next.height = clampNum(snap2(anchorParams.height + deltaAlongAxisMm), 180, 1200);
  } else {
    next.depth = clampNum(snap2(anchorParams.depth + deltaAlongAxisMm * 2), 100, 500);
  }
  return rescaleEnclosureEquipment(anchorParams, next);
}

export function buildManualEditGizmos(
  params: EnclosureParams,
  activeHandleKey: string | null,
): { group: THREE.Group; interactiveMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  group.name = 'manual_edit_gizmos';
  const interactiveMeshes: THREE.Mesh[] = [];
  const rearCfg = resolveRearDoorConfig(params);

  // 1. Interactive Cutout Drag Handles on ALL enabled equipment across ALL active faces
  for (const item of params.equipment) {
    if (!item.enabled) continue;
    if (item.face === 'rear' && !rearCfg.hasDoor) continue;

    const basis = getCabinetFaceBasisMm(item.face, params);
    const { spanW, spanH, label } = getEquipmentFootprintMm(item);
    const handleKey = `equip:${item.id}`;
    const isActive = activeHandleKey === handleKey;

    const meta: EquipmentDragMeta = {
      kind: 'equipment',
      handleKey,
      equipmentId: item.id,
      face: item.face,
      label,
      originMm: basis.originMm,
      uAxis: basis.uAxis,
      vAxis: basis.vAxis,
      nAxis: basis.nAxis,
      faceWidth: basis.faceWidth,
      faceHeight: basis.faceHeight,
    };

    // Position a local frame centered on the equipment item, hovered slightly outside the wall
    const itemCenter = basis.originMm
      .clone()
      .addScaledVector(basis.uAxis, item.offsetX)
      .addScaledVector(basis.vAxis, item.offsetY)
      .addScaledVector(basis.nAxis, 4.5);

    const rotMat = new THREE.Matrix4().makeBasis(basis.uAxis, basis.vAxis, basis.nAxis);
    const holder = new THREE.Group();
    holder.position.copy(itemCenter);
    holder.quaternion.setFromRotationMatrix(rotMat);

    const hitW = Math.max(26, spanW + 8);
    const hitH = Math.max(26, spanH + 8);

    // Translucent cyan drag pad
    const padGeo = new THREE.PlaneGeometry(hitW, hitH);
    const padMat = new THREE.MeshBasicMaterial({
      color: isActive ? 0x2563eb : 0x0ea5e9,
      transparent: true,
      opacity: isActive ? 0.28 : 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.userData.manualDrag = meta;
    padMesh.userData.exportable = false;
    padMesh.renderOrder = 8;
    holder.add(padMesh);
    interactiveMeshes.push(padMesh);

    // Crisp outline rectangle
    const hw = hitW / 2;
    const hh = hitH / 2;
    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-hw, -hh, 0.4),
      new THREE.Vector3(hw, -hh, 0.4),
      new THREE.Vector3(hw, hh, 0.4),
      new THREE.Vector3(-hw, hh, 0.4),
      new THREE.Vector3(-hw, -hh, 0.4),
    ]);
    const borderMat = new THREE.LineBasicMaterial({
      color: isActive ? 0x1d4ed8 : 0x0284c7,
    });
    const borderLine = new THREE.Line(borderGeo, borderMat);
    borderLine.renderOrder = 9;
    holder.add(borderLine);

    // Central high-visibility grab sphere (easy click target even over hardware)
    const knobR = isActive ? 7.2 : 5.8;
    const knobGeo = new THREE.SphereGeometry(knobR, 16, 12);
    const knobMat = new THREE.MeshBasicMaterial({
      color: isActive ? 0x1d4ed8 : 0x0ea5e9,
    });
    const knobMesh = new THREE.Mesh(knobGeo, knobMat);
    knobMesh.position.set(0, 0, 2.2);
    knobMesh.userData.manualDrag = meta;
    knobMesh.userData.exportable = false;
    knobMesh.renderOrder = 10;
    holder.add(knobMesh);
    interactiveMeshes.push(knobMesh);

    group.add(holder);
  }

  // 2. Cabinet Outer-Face Resize Handles (Width +X/-X, Height +Y, Depth +Z/-Z)
  const W = params.width;
  const H = params.height;
  const D = params.depth;
  const offsetOut = 28;

  const resizeSpecs: Array<{
    axis: 'width' | 'height' | 'depth';
    sign: 1 | -1;
    label: string;
    color: number;
    activeColor: number;
    wallPt: THREE.Vector3;
    axisDir: THREE.Vector3;
  }> = [
    {
      axis: 'width',
      sign: 1,
      label: 'Width (W)',
      color: 0xef4444,
      activeColor: 0xdc2626,
      wallPt: new THREE.Vector3(W / 2, H / 2, 0),
      axisDir: new THREE.Vector3(1, 0, 0),
    },
    {
      axis: 'width',
      sign: -1,
      label: 'Width (W)',
      color: 0xef4444,
      activeColor: 0xdc2626,
      wallPt: new THREE.Vector3(-W / 2, H / 2, 0),
      axisDir: new THREE.Vector3(-1, 0, 0),
    },
    {
      axis: 'height',
      sign: 1,
      label: 'Height (H)',
      color: 0x10b981,
      activeColor: 0x059669,
      wallPt: new THREE.Vector3(0, H, 0),
      axisDir: new THREE.Vector3(0, 1, 0),
    },
    {
      axis: 'depth',
      sign: 1,
      label: 'Depth (D)',
      color: 0x2563eb,
      activeColor: 0x1d4ed8,
      wallPt: new THREE.Vector3(0, H / 2, D / 2),
      axisDir: new THREE.Vector3(0, 0, 1),
    },
    {
      axis: 'depth',
      sign: -1,
      label: 'Depth (D)',
      color: 0x2563eb,
      activeColor: 0x1d4ed8,
      wallPt: new THREE.Vector3(0, H / 2, -D / 2),
      axisDir: new THREE.Vector3(0, 0, -1),
    },
  ];

  for (const spec of resizeSpecs) {
    const handleKey = `resize:${spec.axis}:${spec.sign}`;
    const isActive = activeHandleKey === handleKey;
    const anchorMm = spec.wallPt.clone().addScaledVector(spec.axisDir, offsetOut);

    const meta: ResizeDragMeta = {
      kind: 'resize',
      handleKey,
      axis: spec.axis,
      sign: spec.sign,
      label: spec.label,
      anchorMm,
      axisDir: spec.axisDir,
    };

    const color = isActive ? spec.activeColor : spec.color;
    const mat = new THREE.MeshBasicMaterial({ color });

    // Stem connecting cabinet wall face to resize handle
    const stemGeo = new THREE.BufferGeometry().setFromPoints([spec.wallPt, anchorMm]);
    const stemMat = new THREE.LineBasicMaterial({ color });
    group.add(new THREE.Line(stemGeo, stemMat));

    // Grab handle assembly aligned along spec.axisDir (double-cone arrow + central sphere)
    const handleGroup = new THREE.Group();
    handleGroup.position.copy(anchorMm);
    handleGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), spec.axisDir);

    const sphereGeo = new THREE.SphereGeometry(isActive ? 9.5 : 8.0, 18, 14);
    const sphere = new THREE.Mesh(sphereGeo, mat);
    sphere.userData.manualDrag = meta;
    sphere.userData.exportable = false;
    sphere.renderOrder = 12;
    handleGroup.add(sphere);
    interactiveMeshes.push(sphere);

    const coneOutGeo = new THREE.ConeGeometry(5.8, 12, 14);
    const coneOut = new THREE.Mesh(coneOutGeo, mat);
    coneOut.position.set(0, 12.5, 0);
    coneOut.userData.manualDrag = meta;
    coneOut.userData.exportable = false;
    coneOut.renderOrder = 12;
    handleGroup.add(coneOut);
    interactiveMeshes.push(coneOut);

    const coneInGeo = new THREE.ConeGeometry(5.8, 12, 14);
    coneInGeo.rotateX(Math.PI);
    const coneIn = new THREE.Mesh(coneInGeo, mat);
    coneIn.position.set(0, -12.5, 0);
    coneIn.userData.manualDrag = meta;
    coneIn.userData.exportable = false;
    coneIn.renderOrder = 12;
    handleGroup.add(coneIn);
    interactiveMeshes.push(coneIn);

    group.add(handleGroup);
  }

  return { group, interactiveMeshes };
}

export function disposeManualEditGizmos(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

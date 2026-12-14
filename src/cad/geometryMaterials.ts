import * as THREE from 'three';
import type { AnalyticBrepSolid } from './analyticBrep';
import { MATERIAL_FINISHES } from './presets';
import { clampNum } from './validation';
import type { MaterialFinishId, PlcBrand } from './types';

/**
 * Samples a rounded rectangle CCW in 2D (u, v) with a fixed deterministic vertex count
 * per corner so bottom & top contours pair 1-to-1 for watertight chamfer lofting.
 */
export function sampleRoundedRectCCW(
  width: number,
  depth: number,
  radius: number,
  cornerSegs = 8,
): Array<[number, number]> {
  const r = clampNum(radius, 0, Math.min(width, depth) / 2 - 0.1);
  const hw = width / 2;
  const hd = depth / 2;
  const pts: Array<[number, number]> = [];

  const corners: Array<{ cx: number; cy: number; start: number; end: number }> = [
    { cx: hw - r, cy: -hd + r, start: -Math.PI / 2, end: 0 }, // front-right
    { cx: hw - r, cy: hd - r, start: 0, end: Math.PI / 2 }, // back-right
    { cx: -hw + r, cy: hd - r, start: Math.PI / 2, end: Math.PI }, // back-left
    { cx: -hw + r, cy: -hd + r, start: Math.PI, end: Math.PI * 1.5 }, // front-left
  ];

  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = c.start + (c.end - c.start) * (i / cornerSegs);
      pts.push([c.cx + r * Math.cos(a), c.cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

export function createRectHolePath(
  cx: number,
  cy: number,
  w: number,
  h: number,
  cornerR = 1.5,
): THREE.Path {
  const r = clampNum(cornerR, 0, Math.min(w, h) / 4);
  const hw = w / 2;
  const hh = h / 2;
  const path = new THREE.Path();
  if (r <= 0.1) {
    path.moveTo(cx - hw, cy - hh);
    path.lineTo(cx - hw, cy + hh);
    path.lineTo(cx + hw, cy + hh);
    path.lineTo(cx + hw, cy - hh);
    path.closePath();
    return path;
  }
  path.moveTo(cx - hw + r, cy - hh);
  path.absarc(cx - hw + r, cy - hh + r, r, -Math.PI / 2, -Math.PI, true);
  path.lineTo(cx - hw, cy + hh - r);
  path.absarc(cx - hw + r, cy + hh - r, r, Math.PI, Math.PI / 2, true);
  path.lineTo(cx + hw - r, cy + hh);
  path.absarc(cx + hw - r, cy + hh - r, r, Math.PI / 2, 0, true);
  path.lineTo(cx + hw, cy - hh + r);
  path.absarc(cx + hw - r, cy - hh + r, r, 0, -Math.PI / 2, true);
  path.closePath();
  return path;
}

export interface BuildMaterials {
  primary: THREE.MeshStandardMaterial;
  rearCover: THREE.MeshStandardMaterial;
  edgeLine: THREE.LineBasicMaterial;
  gasket: THREE.MeshStandardMaterial;
  fastener: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  darkPlastic: THREE.MeshStandardMaterial;
  hingeMetal: THREE.MeshStandardMaterial;
}

export function createDefaultMaterials(materialId: MaterialFinishId): BuildMaterials {
  const finish = MATERIAL_FINISHES[materialId] ?? MATERIAL_FINISHES.a5052;
  const isClear = Boolean(finish.transparent);
  const baseOpacity = finish.opacity ?? 1.0;

  const primary = new THREE.MeshStandardMaterial({
    color: new THREE.Color(finish.color),
    roughness: finish.roughness,
    metalness: finish.metalness,
    transparent: isClear,
    opacity: baseOpacity,
    depthWrite: !isClear,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  primary.userData.baseTransparent = isClear;
  primary.userData.baseOpacity = baseOpacity;

  const rearColor = new THREE.Color(finish.color).multiplyScalar(isClear ? 0.98 : 0.95);
  const rearCover = new THREE.MeshStandardMaterial({
    color: rearColor,
    roughness: Math.min(1, finish.roughness + 0.03),
    metalness: finish.metalness,
    transparent: isClear,
    opacity: baseOpacity,
    depthWrite: !isClear,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  rearCover.userData.baseTransparent = isClear;
  rearCover.userData.baseOpacity = baseOpacity;

  const edgeLine = new THREE.LineBasicMaterial({
    color: isClear ? 0x2c6485 : 0x333b48,
    transparent: true,
    opacity: isClear ? 0.48 : 0.28,
  });

  const gasket = new THREE.MeshStandardMaterial({
    color: 0x1e232a,
    roughness: 0.88,
    metalness: 0.04,
  });

  const fastener = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    roughness: 0.2,
    metalness: 0.92,
  });

  const chrome = new THREE.MeshStandardMaterial({
    color: 0xe6ebf0,
    roughness: 0.16,
    metalness: 0.94,
  });

  const darkPlastic = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.56,
    metalness: 0.08,
  });

  const hingeMetal = new THREE.MeshStandardMaterial({
    color: 0x9aa3b0,
    roughness: 0.28,
    metalness: 0.88,
  });

  return {
    primary,
    rearCover,
    edgeLine,
    gasket,
    fastener,
    chrome,
    darkPlastic,
    hingeMetal,
  };
}

export function createHmiScreenTexture(
  brand: PlcBrand,
  widthMm: number,
  heightMm: number,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0D1726';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#162844';
  ctx.fillRect(0, 0, canvas.width, 54);

  const brandText =
    brand === 'seeku'
      ? 'SEEKU HMI / PLC'
      : brand === 'keyence'
        ? 'KEYENCE VT5'
        : 'INDUSTRIAL HMI';

  ctx.fillStyle = '#E2ECFA';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(brandText, 22, 35);

  ctx.fillStyle = '#6FA6F7';
  ctx.font = '16px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${widthMm.toFixed(0)}x${heightMm.toFixed(0)} mm`, 490, 34);
  ctx.textAlign = 'left';

  ctx.strokeStyle = '#253C5E';
  ctx.lineWidth = 2;
  ctx.strokeRect(22, 74, 220, 120);
  ctx.strokeRect(264, 74, 226, 120);
  ctx.strokeRect(22, 214, 468, 120);

  ctx.fillStyle = '#8FA8C8';
  ctx.font = '15px monospace';
  ctx.fillText('SPINDLE RPM', 36, 102);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px monospace';
  ctx.fillText('1,480', 36, 148);

  ctx.fillStyle = '#8FA8C8';
  ctx.font = '15px monospace';
  ctx.fillText('MOTOR LOAD', 280, 102);
  ctx.fillStyle = '#38BDF8';
  ctx.font = 'bold 34px monospace';
  ctx.fillText('64.2 %', 280, 148);

  ctx.fillStyle = '#1A2D4A';
  ctx.fillRect(38, 250, 434, 22);
  ctx.fillStyle = '#2563EB';
  ctx.fillRect(38, 250, 290, 22);

  ctx.fillStyle = '#9BB4D4';
  ctx.font = '15px monospace';
  ctx.fillText('LINE 01 · AUTO MODE · I/O READY', 38, 308);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function addCadMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  edgeMaterial: THREE.LineBasicMaterial,
  options: {
    name: string;
    exportable: boolean;
    isCadSolid?: boolean;
    castShadow?: boolean;
    receiveShadow?: boolean;
    showEdges?: boolean;
    edgeThreshold?: number;
    analyticBrep?: AnalyticBrepSolid;
  },
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = options.name;
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  mesh.userData.exportable = options.exportable;
  mesh.userData.isCadSolid = options.isCadSolid ?? true;
  if (options.analyticBrep) {
    mesh.userData.analyticBrep = options.analyticBrep;
  }

  if (options.showEdges !== false) {
    const edgesGeo = new THREE.EdgesGeometry(geometry, options.edgeThreshold ?? 22);
    const edgeLines = new THREE.LineSegments(edgesGeo, edgeMaterial);
    edgeLines.name = `${options.name}_edges`;
    edgeLines.userData.isCadEdge = true;
    mesh.add(edgeLines);
  }

  parent.add(mesh);
  return mesh;
}

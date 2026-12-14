import * as THREE from 'three';
import { transformAnalyticBrepSolid, type AnalyticBrepSolid } from './analyticBrep';
import {
  buildDoorLeafAnalyticBrep,
  buildFiveSidedCabinetAnalyticBrep,
  buildOrganizerBoxAnalyticBrep,
} from './analyticBrepBuilders';
import { buildBoxDecorationParts, getBoxWallTransform } from './boxDecorations';
import {
  BOX_MAX_DIM_MM,
  CABINET_FACE_ORDER,
  ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM,
  MATERIAL_FINISHES,
} from './presets';
import { clampNum, computeBoxLayout, computeEnclosureLayout } from './validation';
import type {
  CabinetFaceId,
  EnclosureParams,
  Hole2D,
  MaterialFinishId,
  NamedSolidMesh,
  OrganizerBoxParams,
  PlcBrand,
  RectCutout2D,
  TriangleMeshData,
} from './types';

/**
 * Samples a rounded rectangle CCW in 2D (u, v) with a fixed deterministic vertex count
 * per corner so bottom & top contours pair 1-to-1 for watertight chamfer lofting.
 */
function sampleRoundedRectCCW(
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

function createRectHolePath(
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

function createDefaultMaterials(materialId: MaterialFinishId): BuildMaterials {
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

function createHmiScreenTexture(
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

function addCadMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  edgeMaterial: THREE.LineBasicMaterial,
  options: {
    name: string;
    exportable: boolean;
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
  mesh.userData.isCadSolid = options.exportable;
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

/**
 * Triangulates a 2D CCW contour with optional CW holes, eliminating collinear zero-area
 * Earcut slivers by splitting the adjacent triangle at the middle vertex so manifold
 * topology stays 100% watertight with zero unmatched half-edges.
 */
function triangulateCCW(
  contour: THREE.Vector2[],
  holes: THREE.Vector2[][],
): Array<[THREE.Vector2, THREE.Vector2, THREE.Vector2]> {
  const allPts: THREE.Vector2[] = [...contour];
  for (const h of holes) allPts.push(...h);
  const rawFaces = THREE.ShapeUtils.triangulateShape(contour, holes);

  const triArea2 = (ia: number, ib: number, ic: number): number => {
    const pA = allPts[ia];
    const pB = allPts[ib];
    const pC = allPts[ic];
    return (pB.x - pA.x) * (pC.y - pA.y) - (pB.y - pA.y) * (pC.x - pA.x);
  };

  const dist2 = (ia: number, ib: number): number => {
    const pA = allPts[ia];
    const pB = allPts[ib];
    return (pA.x - pB.x) ** 2 + (pA.y - pB.y) ** 2;
  };

  const tris: Array<[number, number, number]> = rawFaces.map(([ia, ib, ic]) =>
    triArea2(ia, ib, ic) >= 0 ? [ia, ib, ic] : [ia, ic, ib],
  );

  const EPS_AREA = 1e-7;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let i = tris.length - 1; i >= 0; i--) {
      const [a, b, c] = tris[i];
      if (Math.abs(triArea2(a, b, c)) >= EPS_AREA) continue;

      const dAB = dist2(a, b);
      const dBC = dist2(b, c);
      const dCA = dist2(c, a);
      let u = a;
      let v = b;
      let w = c;
      if (dBC >= dAB && dBC >= dCA) {
        u = b;
        v = c;
        w = a;
      } else if (dCA >= dAB && dCA >= dBC) {
        u = c;
        v = a;
        w = b;
      }

      tris.splice(i, 1);
      changed = true;

      if (dist2(u, w) < 1e-10 || dist2(v, w) < 1e-10) continue;

      for (let j = 0; j < tris.length; j++) {
        const [t0, t1, t2] = tris[j];
        const edges: Array<[number, number, number]> = [
          [t0, t1, t2],
          [t1, t2, t0],
          [t2, t0, t1],
        ];
        let splitDone = false;
        for (const [e0, e1, opp] of edges) {
          if ((e0 === u && e1 === v) || (e0 === v && e1 === u)) {
            tris.splice(j, 1, [e0, w, opp], [w, e1, opp]);
            splitDone = true;
            break;
          }
        }
        if (splitDone) break;
      }
    }
    if (!changed) break;
  }

  const result: Array<[THREE.Vector2, THREE.Vector2, THREE.Vector2]> = [];
  for (const [ia, ib, ic] of tris) {
    const a2 = triArea2(ia, ib, ic);
    if (Math.abs(a2) < EPS_AREA) continue;
    if (a2 > 0) {
      result.push([allPts[ia], allPts[ib], allPts[ic]]);
    } else {
      result.push([allPts[ia], allPts[ic], allPts[ib]]);
    }
  }
  return result;
}

function dedupeLoop2D(pts: THREE.Vector2[], eps = 1e-5): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (const p of pts) {
    if (out.length === 0 || out[out.length - 1].distanceToSquared(p) > eps * eps) {
      out.push(p);
    }
  }
  if (out.length > 1 && out[0].distanceToSquared(out[out.length - 1]) <= eps * eps) {
    out.pop();
  }
  return out;
}

function appendCornerArcCCW(
  out: THREE.Vector2[],
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  segs: number,
): void {
  for (let i = 0; i <= segs; i++) {
    const a = startAngle + (endAngle - startAngle) * (i / segs);
    out.push(new THREE.Vector2(cx + radius * Math.cos(a), cy + radius * Math.sin(a)));
  }
}

/**
 * Builds ONE single, 100% watertight, monolithic Open-Top Multi-Compartment Organizer Box
 * solid (`MANIFOLD_SOLID_BREP` / 3D-print-ready STL) where the bottom base, 45-deg chamfered
 * skirt, rounded outer walls, and all internal cross-grid dividers are fused into one
 * continuous zero-seam solid body with zero T-junctions and zero intersecting faces.
 */
function createMonolithicOrganizerBoxGeometry(
  W: number,
  D: number,
  H: number,
  wallT: number,
  baseT: number,
  divT: number,
  outerFillet: number,
  chamfer: number,
  xDivs: number[],
  zDivs: number[],
  divH: number,
): THREE.BufferGeometry {
  const innerW = Math.max(4, W - 2 * wallT);
  const innerD = Math.max(4, D - 2 * wallT);
  const hw = innerW / 2;
  const hd = innerD / 2;
  const yFloor = baseT;
  const yDiv = clampNum(baseT + divH, yFloor + 0.5, H);
  const isFlushDividers = H - yDiv <= 0.05;
  // Map 2D (u, v) -> 3D (u, y, -v) so e_u x e_v = +Y (upward).
  // Sanitize divider positions so every pocket interval stays strictly positive (>= 1.5 mm)
  // and disjoint, guaranteeing a 100% manifold watertight mesh even under extreme DFM-invalid inputs.
  const sanitizeDividers = (rawDivs: number[], span: number): number[] => {
    const minPocket = 1.5;
    const maxCols = Math.max(1, Math.floor((span + divT) / (divT + minPocket)));
    const targetCount = Math.min(rawDivs.length, Math.max(0, maxCols - 1));
    if (targetCount === 0) return [];

    const sorted = [...rawDivs].sort((a, b) => a - b);
    const halfSpan = span / 2;
    let valid = sorted.length === targetCount;
    if (valid) {
      let prev = -halfSpan;
      for (const c of sorted) {
        if (c - divT / 2 - prev < minPocket - 1e-4) {
          valid = false;
          break;
        }
        prev = c + divT / 2;
      }
      if (halfSpan - prev < minPocket - 1e-4) valid = false;
    }
    if (valid) return sorted;

    // Fallback: evenly distribute the maximum physically buildable dividers inside the inner cavity
    const colsSafe = targetCount + 1;
    const pSpan = (span - targetCount * divT) / colsSafe;
    const rebuilt: number[] = [];
    for (let i = 1; i < colsSafe; i++) {
      rebuilt.push(Number((-halfSpan + i * pSpan + (i - 0.5) * divT).toFixed(3)));
    }
    return rebuilt;
  };

  const sortedXDivs = sanitizeDividers(xDivs, innerW);
  const sortedVDivs = sanitizeDividers(
    zDivs.map((z) => -z),
    innerD,
  );
  const hasDividers = sortedXDivs.length > 0 || sortedVDivs.length > 0;

  // Build exact disjoint pocket intervals along u (columns) and v (rows)
  const uEdges: number[] = [-hw];
  for (const xc of sortedXDivs) {
    uEdges.push(xc - divT / 2, xc + divT / 2);
  }
  uEdges.push(hw);

  const vEdges: number[] = [-hd];
  for (const vc of sortedVDivs) {
    vEdges.push(vc - divT / 2, vc + divT / 2);
  }
  vEdges.push(hd);

  const cols = sortedXDivs.length + 1;
  const rows = sortedVDivs.length + 1;
  const pocketW = Math.max(1, uEdges[1] - uEdges[0]);
  const pocketD = Math.max(1, vEdges[1] - vEdges[0]);

  // Clamp inner corner fillet so it remains strictly inside the 4 corner pockets
  const maxInnerFillet = Math.max(
    0,
    Math.min(
      cols === 1 ? innerW / 2 - 0.5 : pocketW - 0.5,
      rows === 1 ? innerD / 2 - 0.5 : pocketD - 0.5,
    ),
  );
  const rIn = clampNum(Math.max(0, outerFillet - wallT), 0, maxInnerFillet);
  const cornerSegs = 8;

  const positions: number[] = [];
  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };
  const pt3 = (p: THREE.Vector2, y: number): [number, number, number] => [p.x, y, -p.y];

  // ── 1. OUTER SHELL (Bottom cap at y=0, optional 45-deg chamfer y=0->C, outer wall y->H) ──
  const outerRaw = sampleRoundedRectCCW(W, D, outerFillet, cornerSegs).map(
    ([u, v]) => new THREE.Vector2(u, v),
  );
  const outerLoop = dedupeLoop2D(outerRaw);

  if (chamfer > 0.05) {
    const botW = Math.max(4, W - 2 * chamfer);
    const botD = Math.max(4, D - 2 * chamfer);
    const botR = Math.max(0, outerFillet - chamfer);
    const botRaw = sampleRoundedRectCCW(botW, botD, botR, cornerSegs).map(
      ([u, v]) => new THREE.Vector2(u, v),
    );
    const botLoop = dedupeLoop2D(botRaw);

    // Bottom cap at y = 0 (normal -Y)
    for (const [a, b, c] of triangulateCCW(botLoop, [])) {
      pushTri(pt3(a, 0), pt3(c, 0), pt3(b, 0));
    }

    // 45-deg chamfer skirt (y = 0 -> chamfer), skipping zero-length degenerate triangles
    const nRaw = botRaw.length;
    for (let i = 0; i < nRaw; i++) {
      const j = (i + 1) % nRaw;
      const b0 = botRaw[i];
      const b1 = botRaw[j];
      const t0 = outerRaw[i];
      const t1 = outerRaw[j];
      const hasBotEdge = b0.distanceToSquared(b1) > 1e-10;
      const hasTopEdge = t0.distanceToSquared(t1) > 1e-10;
      if (hasBotEdge) {
        pushTri(pt3(b0, 0), pt3(b1, 0), pt3(t1, chamfer));
      }
      if (hasTopEdge) {
        pushTri(pt3(b0, 0), pt3(t1, chamfer), pt3(t0, chamfer));
      }
    }

    // Vertical outer wall (y = chamfer -> H)
    for (let i = 0; i < outerLoop.length; i++) {
      const j = (i + 1) % outerLoop.length;
      const a = outerLoop[i];
      const b = outerLoop[j];
      pushQuad(pt3(a, chamfer), pt3(b, chamfer), pt3(b, H), pt3(a, H));
    }
  } else {
    // Flat bottom cap at y = 0 (normal -Y)
    for (const [a, b, c] of triangulateCCW(outerLoop, [])) {
      pushTri(pt3(a, 0), pt3(c, 0), pt3(b, 0));
    }
    // Vertical outer wall (y = 0 -> H)
    for (let i = 0; i < outerLoop.length; i++) {
      const j = (i + 1) % outerLoop.length;
      const a = outerLoop[i];
      const b = outerLoop[j];
      pushQuad(pt3(a, 0), pt3(b, 0), pt3(b, H), pt3(a, H));
    }
  }

  // ── 2. BUILD EXACT POCKET CONTOURS (inheriting exact inner corner arcs) ──
  const buildPocketCCW = (c: number, r: number): THREE.Vector2[] => {
    const u0 = uEdges[2 * c];
    const u1 = uEdges[2 * c + 1];
    const v0 = vEdges[2 * r];
    const v1 = vEdges[2 * r + 1];
    const rBR = c === cols - 1 && r === 0 ? rIn : 0;
    const rTR = c === cols - 1 && r === rows - 1 ? rIn : 0;
    const rTL = c === 0 && r === rows - 1 ? rIn : 0;
    const rBL = c === 0 && r === 0 ? rIn : 0;

    const pts: THREE.Vector2[] = [];
    if (rBR > 0.05) {
      appendCornerArcCCW(pts, u1 - rBR, v0 + rBR, rBR, -Math.PI / 2, 0, cornerSegs);
    } else {
      pts.push(new THREE.Vector2(u1, v0));
    }
    if (rTR > 0.05) {
      appendCornerArcCCW(pts, u1 - rTR, v1 - rTR, rTR, 0, Math.PI / 2, cornerSegs);
    } else {
      pts.push(new THREE.Vector2(u1, v1));
    }
    if (rTL > 0.05) {
      appendCornerArcCCW(pts, u0 + rTL, v1 - rTL, rTL, Math.PI / 2, Math.PI, cornerSegs);
    } else {
      pts.push(new THREE.Vector2(u0, v1));
    }
    if (rBL > 0.05) {
      appendCornerArcCCW(pts, u0 + rBL, v0 + rBL, rBL, Math.PI, Math.PI * 1.5, cornerSegs);
    } else {
      pts.push(new THREE.Vector2(u0, v0));
    }
    return dedupeLoop2D(pts);
  };

  // Helper to emit vertical inward-facing pocket walls (yFloor -> yTop) and flat floor at yFloor
  const emitPocketWallsAndFloor = (pocketCCW: THREE.Vector2[], yTop: number) => {
    const pocketCW = [...pocketCCW].reverse();
    for (let i = 0; i < pocketCW.length; i++) {
      const j = (i + 1) % pocketCW.length;
      const a = pocketCW[i];
      const b = pocketCW[j];
      pushQuad(pt3(a, yFloor), pt3(b, yFloor), pt3(b, yTop), pt3(a, yTop));
    }
    for (const [a, b, c] of triangulateCCW(pocketCCW, [])) {
      pushTri(pt3(a, yFloor), pt3(b, yFloor), pt3(c, yFloor));
    }
  };

  // ── 3. TOP RIM + UNIFIED DIVIDER GRID + POCKETS ──
  if (!hasDividers) {
    // Single 1x1 open cavity (no internal dividers)
    const cavityCCW = buildPocketCCW(0, 0);
    const cavityCW = [...cavityCCW].reverse();
    for (const [a, b, c] of triangulateCCW(outerLoop, [cavityCW])) {
      pushTri(pt3(a, H), pt3(b, H), pt3(c, H));
    }
    emitPocketWallsAndFloor(cavityCCW, H);
  } else {
    // Both flush (yDiv === H) and stepped (yDiv < H) dividers share one exact analytic
    // topology: subdivided inner perimeter loop + non-overlapping '+'-grid divider top quads
    // (zero multi-hole Earcut slivers, exact 1-to-1 half-edge matching everywhere).
    const dividerTopY = isFlushDividers ? H : yDiv;
    const xCuts: number[] = [];
    for (const xc of sortedXDivs) xCuts.push(xc - divT / 2, xc + divT / 2);
    const vCuts: number[] = [];
    for (const vc of sortedVDivs) vCuts.push(vc - divT / 2, vc + divT / 2);

    const innerPts: THREE.Vector2[] = [];
    // Bottom straight edge (-u -> +u)
    for (const x of xCuts) innerPts.push(new THREE.Vector2(x, -hd));
    // BR corner
    if (rIn > 0.05) {
      appendCornerArcCCW(innerPts, hw - rIn, -hd + rIn, rIn, -Math.PI / 2, 0, cornerSegs);
    } else {
      innerPts.push(new THREE.Vector2(hw, -hd));
    }
    // Right straight edge (-v -> +v)
    for (const v of vCuts) innerPts.push(new THREE.Vector2(hw, v));
    // TR corner
    if (rIn > 0.05) {
      appendCornerArcCCW(innerPts, hw - rIn, hd - rIn, rIn, 0, Math.PI / 2, cornerSegs);
    } else {
      innerPts.push(new THREE.Vector2(hw, hd));
    }
    // Top straight edge (+u -> -u)
    for (let i = xCuts.length - 1; i >= 0; i--) innerPts.push(new THREE.Vector2(xCuts[i], hd));
    // TL corner
    if (rIn > 0.05) {
      appendCornerArcCCW(innerPts, -hw + rIn, hd - rIn, rIn, Math.PI / 2, Math.PI, cornerSegs);
    } else {
      innerPts.push(new THREE.Vector2(-hw, hd));
    }
    // Left straight edge (+v -> -v)
    for (let i = vCuts.length - 1; i >= 0; i--) innerPts.push(new THREE.Vector2(-hw, vCuts[i]));
    // BL corner
    if (rIn > 0.05) {
      appendCornerArcCCW(innerPts, -hw + rIn, -hd + rIn, rIn, Math.PI, Math.PI * 1.5, cornerSegs);
    } else {
      innerPts.push(new THREE.Vector2(-hw, -hd));
    }

    const innerSubCCW = dedupeLoop2D(innerPts);
    const innerSubCW = [...innerSubCCW].reverse();

    // 3a. Top rim at y = H (outerLoop minus innerSubCW)
    for (const [a, b, c] of triangulateCCW(outerLoop, [innerSubCW])) {
      pushTri(pt3(a, H), pt3(b, H), pt3(c, H));
    }

    // 3b. Upper inner perimeter wall (dividerTopY -> H), only when dividers are stepped down
    if (!isFlushDividers) {
      for (let i = 0; i < innerSubCW.length; i++) {
        const j = (i + 1) % innerSubCW.length;
        const a = innerSubCW[i];
        const b = innerSubCW[j];
        pushQuad(pt3(a, dividerTopY), pt3(b, dividerTopY), pt3(b, H), pt3(a, H));
      }
    }

    // 3c. Unified monolithic '+'-grid divider top surface at y = dividerTopY (+Y normal)
    //     Decomposed into exact non-overlapping quads with 1-to-1 shared junction vertices.
    const emitDivTopQuad = (u0: number, u1: number, v0: number, v1: number) => {
      pushQuad(
        [u0, dividerTopY, -v0],
        [u1, dividerTopY, -v0],
        [u1, dividerTopY, -v1],
        [u0, dividerTopY, -v1],
      );
    };

    // Intersection squares (X-dividers x Z-dividers)
    for (const xc of sortedXDivs) {
      const u0 = xc - divT / 2;
      const u1 = xc + divT / 2;
      for (const vc of sortedVDivs) {
        emitDivTopQuad(u0, u1, vc - divT / 2, vc + divT / 2);
      }
    }
    // X-divider top strips spanning each row interval
    for (const xc of sortedXDivs) {
      const u0 = xc - divT / 2;
      const u1 = xc + divT / 2;
      for (let r = 0; r < rows; r++) {
        emitDivTopQuad(u0, u1, vEdges[2 * r], vEdges[2 * r + 1]);
      }
    }
    // Z-divider top strips spanning each column interval
    for (const vc of sortedVDivs) {
      const v0 = vc - divT / 2;
      const v1 = vc + divT / 2;
      for (let c = 0; c < cols; c++) {
        emitDivTopQuad(uEdges[2 * c], uEdges[2 * c + 1], v0, v1);
      }
    }

    // 3d. Pocket walls (yFloor -> dividerTopY) and flat pocket floors (y = yFloor)
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        emitPocketWallsAndFloor(buildPocketCCW(c, r), dividerTopY);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the Open-Top Multi-Compartment Organizer Box in 1:1 millimeter coordinates
 * as ONE SINGLE MONOLITHIC WATERTIGHT SOLID (base + 45-deg chamfer + outer walls +
 * seamlessly fused internal divider grid).
 * Max envelope: 340 x 340 x 340 mm. Grounded with bottom at y = 0, centered on X and Z.
 */
export function buildOrganizerBoxGroup(
  params: OrganizerBoxParams,
  materialId: MaterialFinishId,
  customMaterials?: BuildMaterials,
): THREE.Group {
  const mats = customMaterials ?? createDefaultMaterials(materialId);
  const layout = computeBoxLayout(params, materialId);
  const root = new THREE.Group();
  root.name = 'organizer_box_root';

  const W = clampNum(params.width, 30, BOX_MAX_DIM_MM);
  const D = clampNum(params.depth, 30, BOX_MAX_DIM_MM);
  const H = clampNum(params.height, 15, BOX_MAX_DIM_MM);
  const wallT = clampNum(params.wallThickness, 1, Math.min(W, D) * 0.25);
  const baseT = clampNum(params.bottomThickness, 1, H * 0.5);
  const divT = clampNum(params.dividerThickness, 0.8, 20);
  const maxFillet = Math.min(W, D) * 0.25;
  const outerFillet = clampNum(params.cornerFillet, 0, maxFillet);
  const wallH = Math.max(2, H - baseT);

  const maxSafeChamfer = Math.max(0, Math.min(12, baseT + wallT - 1.2, wallH * 0.6));
  const chamfer = clampNum(params.baseChamfer, 0, maxSafeChamfer);
  const divH = clampNum(layout.dividerHeight, 1, wallH);

  const monolithicGeo = createMonolithicOrganizerBoxGeometry(
    W,
    D,
    H,
    wallT,
    baseT,
    divT,
    outerFillet,
    chamfer,
    layout.xDividerPositions,
    layout.zDividerPositions,
    divH,
  );

  const monolithicBrep = buildOrganizerBoxAnalyticBrep(
    W,
    D,
    H,
    wallT,
    baseT,
    divT,
    outerFillet,
    chamfer,
    layout.xDividerPositions,
    layout.zDividerPositions,
    divH,
  );

  addCadMesh(root, monolithicGeo, mats.primary, mats.edgeLine, {
    name: 'box_monolithic_body',
    exportable: true,
    edgeThreshold: 20,
    analyticBrep: monolithicBrep,
  });

  // Attach optional 3D embossed / drawer-handle wall decorations on any of the 4 outer walls
  const activeDecorations = (params.decorations ?? []).filter((d) => d.enabled);
  activeDecorations.forEach((decor, idx) => {
    const tf = getBoxWallTransform(
      decor.face,
      W,
      H,
      D,
      decor.offsetX,
      decor.offsetY,
      decor.rotationDeg,
    );
    const wallGroup = new THREE.Group();
    wallGroup.name = `box_decor_wall_${decor.id}`;
    wallGroup.position.set(tf.position[0], tf.position[1], tf.position[2]);
    wallGroup.rotation.y = tf.rotationY;

    const spinGroup = new THREE.Group();
    spinGroup.name = `box_decor_spin_${decor.id}`;
    spinGroup.rotation.z = tf.rotationZ;
    wallGroup.add(spinGroup);

    const parts = buildBoxDecorationParts(decor, idx);
    for (const part of parts) {
      addCadMesh(spinGroup, part.geometry, mats.primary, mats.edgeLine, {
        name: part.name,
        exportable: true,
        edgeThreshold: 44,
      });
    }

    root.add(wallGroup);
  });

  return root;
}

/**
 * Samples a rounded rectangular hole contour in strict CW order (no duplicate closing point)
 * for THREE.ShapeUtils.triangulateShape.
 */
function sampleRectHoleCW(
  cx: number,
  cy: number,
  w: number,
  h: number,
  cornerR = 1.5,
  cornerSegs = 4,
): THREE.Vector2[] {
  const r = clampNum(cornerR, 0, Math.min(w, h) / 4);
  const hw = w / 2;
  const hh = h / 2;
  if (r <= 0.15) {
    return [
      new THREE.Vector2(cx - hw, cy - hh),
      new THREE.Vector2(cx - hw, cy + hh),
      new THREE.Vector2(cx + hw, cy + hh),
      new THREE.Vector2(cx + hw, cy - hh),
    ];
  }
  const pts: THREE.Vector2[] = [];
  // CW order: bottom-left -> top-left -> top-right -> bottom-right
  const corners: Array<{ ox: number; oy: number; start: number; end: number }> = [
    { ox: cx - hw + r, oy: cy - hh + r, start: -Math.PI / 2, end: -Math.PI },
    { ox: cx - hw + r, oy: cy + hh - r, start: Math.PI, end: Math.PI / 2 },
    { ox: cx + hw - r, oy: cy + hh - r, start: Math.PI / 2, end: 0 },
    { ox: cx + hw - r, oy: cy - hh + r, start: 0, end: -Math.PI / 2 },
  ];
  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = c.start + (c.end - c.start) * (i / cornerSegs);
      pts.push(new THREE.Vector2(c.ox + r * Math.cos(a), c.oy + r * Math.sin(a)));
    }
  }
  return pts;
}

/**
 * Samples a circular hole contour in strict CW order (no duplicate closing point).
 */
function sampleCircleHoleCW(
  cx: number,
  cy: number,
  radius: number,
  segs = 24,
): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (-i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector2(cx + radius * Math.cos(a), cy + radius * Math.sin(a)));
  }
  return pts;
}

/**
 * Builds ONE single, 100% watertight, zero-T-junction manifold 5-sided hollow cabinet solid
 * spanning X in [-W/2, +W/2], Y in [0, H], Z in [zRear, zFront] (open at zRear),
 * with wall thickness t and optional through-hole cutouts on ALL 5 faces:
 * Front (+Z), Left (-X), Right (+X), Top (+Y), and Bottom (-Y).
 *
 * All 5 faces use a consistent right-handed (u, v, +n) local frame centered on each face
 * so e_u x e_v = outward normal +n. Every shared seam edge has exact 1-to-1 vertex
 * correspondence and opposing half-edge winding -> single MANIFOLD_SOLID_BREP in STEP AP214.
 */
function createMonolithicFiveSidedCabinetGeometry(
  W: number,
  H: number,
  zRear: number,
  zFront: number,
  t: number,
  faceHoles: Record<CabinetFaceId, THREE.Vector2[][]>,
  edgeFillet = 0,
  withGutterLip = false,
  lipProtrusion = 0,
): THREE.BufferGeometry {
  const xL = -W / 2;
  const xR = W / 2;
  const xInL = xL + t;
  const xInR = xR - t;
  const yB = 0;
  const yT = H;
  const yInB = t;
  const yInT = H - t;
  const zInF = zFront - t;
  const bodyDepth = zFront - zRear;
  const bodyCenterZ = (zRear + zFront) / 2;
  const halfH = H / 2;

  const useGutter =
    withGutterLip && bodyDepth >= 45 && W >= 120 && H >= 120 && lipProtrusion >= 2.0;
  const gWidth = useGutter ? clampNum(Math.min(18.5, W * 0.065, H * 0.065), 13.5, 18.5) : 0;
  const lipT = useGutter ? clampNum(Math.max(2.6, t), 2.6, 4.2) : 0;
  const effLipProj = useGutter ? clampNum(lipProtrusion, 2.0, 32.0) : 0;
  const zInnerRear = useGutter ? zRear + t : zRear;

  const rOut = clampNum(
    edgeFillet,
    0,
    Math.min(12, W * 0.12, H * 0.12, bodyDepth * 0.18),
  );
  const rIn = rOut > t + 0.1 ? rOut - t : 0;
  const seg = 4;

  const positions: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  // Uses module-level triangulateCCW for sliver-free manifold triangulation.

  // Emits a complete 5-sided open-back shell (either outer or inner cavity) with optional
  // uniform edge fillet radius r, returning the 4 CCW rear corner vertex chains at z = zRearPlane.
  const emitOpenBackShell = (
    xMin: number,
    xMax: number,
    yMin: number,
    yMax: number,
    zRearPlane: number,
    zFrontFace: number,
    r: number,
    flipWinding: boolean,
  ): Array<Array<[number, number, number]>> => {
    const emitTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
    ) => {
      if (!flipWinding) pushTri(a, b, c);
      else pushTri(a, c, b);
    };
    const emitQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number],
    ) => {
      emitTri(a, b, c);
      emitTri(a, c, d);
    };

    const hasFillet = r >= 0.05;
    const effR = hasFillet ? r : 0;
    const x0 = xMin + effR;
    const x1 = xMax - effR;
    const y0 = yMin + effR;
    const y1 = yMax - effR;
    const z1 = zFrontFace - effR;

    const emitFlatFace = (
      contour: THREE.Vector2[],
      holes: THREE.Vector2[][],
      to3D: (u: number, v: number) => [number, number, number],
    ) => {
      for (const [pA, pB, pC] of triangulateCCW(contour, holes)) {
        emitTri(to3D(pA.x, pA.y), to3D(pB.x, pB.y), to3D(pC.x, pC.y));
      }
    };

    // 1. FRONT (+Z): u = x, v = y - halfH
    emitFlatFace(
      [
        new THREE.Vector2(x0, y0 - halfH),
        new THREE.Vector2(x1, y0 - halfH),
        new THREE.Vector2(x1, y1 - halfH),
        new THREE.Vector2(x0, y1 - halfH),
      ],
      faceHoles.front,
      (u, v) => [u, halfH + v, zFrontFace],
    );

    // 2. RIGHT (+X): u = bodyCenterZ - z, v = y - halfH
    emitFlatFace(
      [
        new THREE.Vector2(bodyCenterZ - z1, y0 - halfH),
        new THREE.Vector2(bodyCenterZ - zRearPlane, y0 - halfH),
        new THREE.Vector2(bodyCenterZ - zRearPlane, y1 - halfH),
        new THREE.Vector2(bodyCenterZ - z1, y1 - halfH),
      ],
      faceHoles.right,
      (u, v) => [xMax, halfH + v, bodyCenterZ - u],
    );

    // 3. LEFT (-X): u = z - bodyCenterZ, v = y - halfH
    emitFlatFace(
      [
        new THREE.Vector2(zRearPlane - bodyCenterZ, y0 - halfH),
        new THREE.Vector2(z1 - bodyCenterZ, y0 - halfH),
        new THREE.Vector2(z1 - bodyCenterZ, y1 - halfH),
        new THREE.Vector2(zRearPlane - bodyCenterZ, y1 - halfH),
      ],
      faceHoles.left,
      (u, v) => [xMin, halfH + v, bodyCenterZ + u],
    );

    // 4. TOP (+Y): u = x, v = bodyCenterZ - z
    emitFlatFace(
      [
        new THREE.Vector2(x0, bodyCenterZ - z1),
        new THREE.Vector2(x1, bodyCenterZ - z1),
        new THREE.Vector2(x1, bodyCenterZ - zRearPlane),
        new THREE.Vector2(x0, bodyCenterZ - zRearPlane),
      ],
      faceHoles.top,
      (u, v) => [u, yMax, bodyCenterZ - v],
    );

    // 5. BOTTOM (-Y): u = x, v = z - bodyCenterZ
    emitFlatFace(
      [
        new THREE.Vector2(x0, zRearPlane - bodyCenterZ),
        new THREE.Vector2(x1, zRearPlane - bodyCenterZ),
        new THREE.Vector2(x1, z1 - bodyCenterZ),
        new THREE.Vector2(x0, z1 - bodyCenterZ),
      ],
      faceHoles.bottom,
      (u, v) => [u, yMin, bodyCenterZ + v],
    );

    if (!hasFillet) {
      // 4 single corner points at z = zRearPlane in CCW order: BR, TR, TL, BL
      return [
        [[xMax, yMin, zRearPlane]],
        [[xMax, yMax, zRearPlane]],
        [[xMin, yMax, zRearPlane]],
        [[xMin, yMin, zRearPlane]],
      ];
    }

    // Filleted corners in CCW XY order: 0=BR, 1=TR, 2=TL, 3=BL
    const cornerDefs = [
      { cx: x1, cy: y0, a0: -Math.PI / 2, a1: 0, startDir: [0, -1], endDir: [1, 0] },
      { cx: x1, cy: y1, a0: 0, a1: Math.PI / 2, startDir: [1, 0], endDir: [0, 1] },
      { cx: x0, cy: y1, a0: Math.PI / 2, a1: Math.PI, startDir: [0, 1], endDir: [-1, 0] },
      { cx: x0, cy: y0, a0: Math.PI, a1: 1.5 * Math.PI, startDir: [-1, 0], endDir: [0, -1] },
    ] as const;

    // Precompute exact spherical octant grids S[corner][i][j] and rear corner chains B[corner][i]
    const S: Array<Array<Array<[number, number, number]>>> = [];
    const rearChains: Array<Array<[number, number, number]>> = [];

    for (let c = 0; c < 4; c++) {
      const def = cornerDefs[c];
      const grid: Array<Array<[number, number, number]>> = [];
      const rearChain: Array<[number, number, number]> = [];

      for (let i = 0; i <= seg; i++) {
        let dirX: number;
        let dirY: number;
        if (i === 0) {
          dirX = def.startDir[0];
          dirY = def.startDir[1];
        } else if (i === seg) {
          dirX = def.endDir[0];
          dirY = def.endDir[1];
        } else {
          const theta = def.a0 + (i / seg) * (def.a1 - def.a0);
          dirX = Math.cos(theta);
          dirY = Math.sin(theta);
        }

        rearChain.push([def.cx + effR * dirX, def.cy + effR * dirY, zRearPlane]);

        const col: Array<[number, number, number]> = [];
        for (let j = 0; j <= seg; j++) {
          let cosP: number;
          let sinP: number;
          if (j === 0) {
            cosP = 1;
            sinP = 0;
          } else if (j === seg) {
            cosP = 0;
            sinP = 1;
          } else {
            const phi = (j / seg) * (Math.PI / 2);
            cosP = Math.cos(phi);
            sinP = Math.sin(phi);
          }
          col.push([
            def.cx + effR * cosP * dirX,
            def.cy + effR * cosP * dirY,
            z1 + effR * sinP,
          ]);
        }
        grid.push(col);
      }
      S.push(grid);
      rearChains.push(rearChain);
    }

    // Emit 4 Longitudinal Z-Fillet strips & 4 Front Corner Spherical Octants
    for (let c = 0; c < 4; c++) {
      const def = cornerDefs[c];
      const apex: [number, number, number] = [def.cx, def.cy, zFrontFace];
      for (let i = 0; i < seg; i++) {
        emitQuad(rearChains[c][i], rearChains[c][i + 1], S[c][i + 1][0], S[c][i][0]);
        for (let j = 0; j < seg - 1; j++) {
          emitQuad(S[c][i][j], S[c][i + 1][j], S[c][i + 1][j + 1], S[c][i][j + 1]);
        }
        emitTri(S[c][i][seg - 1], S[c][i + 1][seg - 1], apex);
      }
    }

    // Emit 4 Front Edge Fillet strips connecting each corner's end to the next corner's start
    for (let c = 0; c < 4; c++) {
      const cNext = (c + 1) % 4;
      for (let j = 0; j < seg; j++) {
        emitQuad(S[c][seg][j], S[cNext][0][j], S[cNext][0][j + 1], S[c][seg][j + 1]);
      }
    }

    return rearChains;
  };

  // Helper to build a CCW 4-corner chain at any inset from outer wall and Z plane
  const buildPerimeterChains = (
    inset: number,
    zPlane: number,
    rCorner: number,
  ): Array<Array<[number, number, number]>> => {
    const xMin = xL + inset;
    const xMax = xR - inset;
    const yMin = yB + inset;
    const yMax = yT - inset;
    const effR = clampNum(rCorner, 0, Math.min(xMax - xMin, yMax - yMin) * 0.25);
    if (effR < 0.05) {
      return [
        [[xMax, yMin, zPlane]],
        [[xMax, yMax, zPlane]],
        [[xMin, yMax, zPlane]],
        [[xMin, yMin, zPlane]],
      ];
    }
    const x0 = xMin + effR;
    const x1 = xMax - effR;
    const y0 = yMin + effR;
    const y1 = yMax - effR;
    const cornerDefs = [
      { cx: x1, cy: y0, a0: -Math.PI / 2, a1: 0, startDir: [0, -1], endDir: [1, 0] },
      { cx: x1, cy: y1, a0: 0, a1: Math.PI / 2, startDir: [1, 0], endDir: [0, 1] },
      { cx: x0, cy: y1, a0: Math.PI / 2, a1: Math.PI, startDir: [0, 1], endDir: [-1, 0] },
      { cx: x0, cy: y0, a0: Math.PI, a1: 1.5 * Math.PI, startDir: [-1, 0], endDir: [0, -1] },
    ] as const;
    return cornerDefs.map((def) => {
      const chain: Array<[number, number, number]> = [];
      for (let i = 0; i <= seg; i++) {
        const dirX =
          i === 0
            ? def.startDir[0]
            : i === seg
              ? def.endDir[0]
              : Math.cos(def.a0 + (i / seg) * (def.a1 - def.a0));
        const dirY =
          i === 0
            ? def.startDir[1]
            : i === seg
              ? def.endDir[1]
              : Math.sin(def.a0 + (i / seg) * (def.a1 - def.a0));
        chain.push([def.cx + effR * dirX, def.cy + effR * dirY, zPlane]);
      }
      return chain;
    });
  };

  // Watertight bridge between two consecutive 4-corner perimeter chains A -> B
  const bridgePerimeterChains = (
    chainsA: Array<Array<[number, number, number]>>,
    chainsB: Array<Array<[number, number, number]>>,
  ) => {
    for (let c = 0; c < 4; c++) {
      const cNext = (c + 1) % 4;
      const aC = chainsA[c];
      const bC = chainsB[c];
      const aNext = chainsA[cNext];
      const bNext = chainsB[cNext];

      // Straight side quad from corner c end -> corner cNext start
      pushQuad(aC[aC.length - 1], bC[bC.length - 1], bNext[0], aNext[0]);

      // Corner bridge (1-to-1 quads if both filleted, clean fan if one is sharp)
      if (aC.length > 1 && bC.length > 1) {
        for (let i = 0; i < aC.length - 1; i++) {
          pushQuad(aC[i], bC[i], bC[i + 1], aC[i + 1]);
        }
      } else if (aC.length > 1 && bC.length === 1) {
        for (let i = 0; i < aC.length - 1; i++) {
          pushTri(aC[i], bC[0], aC[i + 1]);
        }
      } else if (aC.length === 1 && bC.length > 1) {
        for (let i = 0; i < bC.length - 1; i++) {
          pushTri(aC[0], bC[i], bC[i + 1]);
        }
      }
    }
  };

  // Emit outer shell (outward normal) and inner cavity shell (inward normal)
  const outerRearChains = emitOpenBackShell(xL, xR, yB, yT, zRear, zFront, rOut, false);
  const innerRearChains = emitOpenBackShell(
    xInL,
    xInR,
    yInB,
    yInT,
    zInnerRear,
    zInF,
    rIn,
    true,
  );

  // Emit through-hole cylinder/rect side bores connecting outer flat wall to inner flat wall
  const emitHoleBores = (
    holes: THREE.Vector2[][],
    toOuter: (u: number, v: number) => [number, number, number],
    toInner: (u: number, v: number) => [number, number, number],
  ) => {
    for (const hole of holes) {
      const n = hole.length;
      for (let i = 0; i < n; i++) {
        const p0 = hole[i];
        const p1 = hole[(i + 1) % n];
        const o0 = toOuter(p0.x, p0.y);
        const o1 = toOuter(p1.x, p1.y);
        const i0 = toInner(p0.x, p0.y);
        const i1 = toInner(p1.x, p1.y);
        pushTri(o0, i1, o1);
        pushTri(o0, i0, i1);
      }
    }
  };

  emitHoleBores(
    faceHoles.front,
    (u, v) => [u, halfH + v, zFront],
    (u, v) => [u, halfH + v, zInF],
  );
  emitHoleBores(
    faceHoles.right,
    (u, v) => [xR, halfH + v, bodyCenterZ - u],
    (u, v) => [xInR, halfH + v, bodyCenterZ - u],
  );
  emitHoleBores(
    faceHoles.left,
    (u, v) => [xL, halfH + v, bodyCenterZ + u],
    (u, v) => [xInL, halfH + v, bodyCenterZ + u],
  );
  emitHoleBores(
    faceHoles.top,
    (u, v) => [u, yT, bodyCenterZ - v],
    (u, v) => [u, yInT, bodyCenterZ - v],
  );
  emitHoleBores(
    faceHoles.bottom,
    (u, v) => [u, yB, bodyCenterZ + v],
    (u, v) => [u, yInB, bodyCenterZ + v],
  );

  // Emit Rear Opening Perimeter (Press-Brake Folded Sheet Metal):
  // - With protruding sealing lip: outer wall bends 90 deg FLUSH right at z = zRear (zero sunken step),
  //   runs inward to gWidth, then folds 90 deg OUTWARD (-Z) to form the raised sealing collar
  //   that mates flush into the rear door's PU foam gasket!
  // - Plain pan (door leaf): direct flat rim bridge connecting outer -> inner
  if (useGutter) {
    const lipOuterR = clampNum(Math.max(4.5, lipT + 1.2), lipT + 0.6, Math.min(W, H) * 0.08);
    const zLipTip = zRear - effLipProj;
    const rInnerLip = Math.max(0.5, lipOuterR - lipT);
    const stations: Array<Array<Array<[number, number, number]>>> = [
      outerRearChains,
      buildPerimeterChains(gWidth, zRear, lipOuterR),
      buildPerimeterChains(gWidth, zLipTip, lipOuterR),
      buildPerimeterChains(gWidth + lipT, zLipTip, rInnerLip),
      buildPerimeterChains(gWidth + lipT, zInnerRear, rInnerLip),
      innerRearChains,
    ];
    for (let k = 0; k < stations.length - 1; k++) {
      bridgePerimeterChains(stations[k], stations[k + 1]);
    }
  } else {
    bridgePerimeterChains(outerRearChains, innerRearChains);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Extracts a 100% watertight, zero-T-junction manifold boundary mesh from an orthogonal
 * 3D cell grid (xs x ys x zs). Every shared edge pairs 1-to-1 -> guaranteed badEdges === 0.
 */
function createCellGridSolidGeometry(
  xs: number[],
  ys: number[],
  zs: number[],
  isSolid: (ix: number, iy: number, iz: number) => boolean,
): THREE.BufferGeometry {
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const nz = zs.length - 1;
  const filled = (ix: number, iy: number, iz: number): boolean => {
    if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) return false;
    return isSolid(ix, iy, iz);
  };

  const positions: number[] = [];
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    positions.push(
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      c[0], c[1], c[2],
      a[0], a[1], a[2],
      c[0], c[1], c[2],
      d[0], d[1], d[2],
    );
  };

  for (let ix = 0; ix < nx; ix++) {
    const x0 = xs[ix];
    const x1 = xs[ix + 1];
    for (let iy = 0; iy < ny; iy++) {
      const y0 = ys[iy];
      const y1 = ys[iy + 1];
      for (let iz = 0; iz < nz; iz++) {
        if (!filled(ix, iy, iz)) continue;
        const z0 = zs[iz];
        const z1 = zs[iz + 1];

        // -X face
        if (!filled(ix - 1, iy, iz)) {
          pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
        }
        // +X face
        if (!filled(ix + 1, iy, iz)) {
          pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
        }
        // -Y face
        if (!filled(ix, iy - 1, iz)) {
          pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
        }
        // +Y face
        if (!filled(ix, iy + 1, iz)) {
          pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
        }
        // -Z face
        if (!filled(ix, iy, iz - 1)) {
          pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
        }
        // +Z face
        if (!filled(ix, iy, iz + 1)) {
          pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges sorted 1D grid coordinates with clean arc-angle subdivisions inside fillet bands,
 * skipping any point within minGap of an existing structural plane to prevent slivers.
 */
function buildFilletedAxisCoords(
  structural: number[],
  bands: Array<{ edge: number; radius: number; dir: 1 | -1 }>,
  halfSegs = 3,
): number[] {
  const coords = [...structural];
  for (const { edge, radius, dir } of bands) {
    if (radius <= 0.15) continue;
    coords.push(edge + dir * radius);
    for (let k = 1; k < halfSegs; k++) {
      const theta = (k / halfSegs) * (Math.PI / 4);
      const offset = radius * (1 - Math.tan(theta));
      coords.push(edge + dir * offset);
    }
  }
  coords.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const v of coords) {
    if (deduped.length === 0 || v - deduped[deduped.length - 1] > 0.12) {
      deduped.push(v);
    }
  }
  return deduped;
}

/**
 * Applies a strictly bijective (watertight, zero-T-junction) outer edge & corner fillet
 * projection to a cell-grid door BufferGeometry in-place:
 *   p -> core + (p - core) * (L_inf_norm / L_2_norm)
 * Every outer edge maps to an exact circular/ellipsoidal arc and every corner to a smooth
 * quarter-sphere, while keeping flat faces and attached astragal geometry untouched.
 */
function applyDoorCellGridFillet(
  geo: THREE.BufferGeometry,
  xL: number,
  xR: number,
  H: number,
  rLeft: number,
  rRight: number,
  rY: number,
  rZ: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return geo;

  const coreXL = xL + rLeft;
  const coreXR = xR - rRight;
  const coreYB = rY;
  const coreYT = H - rY;
  const coreZ0 = rZ;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    let cx = x;
    let dx = 0;
    let rx = 1;
    if (rLeft > 0.15 && x < coreXL) {
      cx = coreXL;
      dx = x - coreXL;
      rx = rLeft;
    } else if (rRight > 0.15 && x > coreXR) {
      cx = coreXR;
      dx = x - coreXR;
      rx = rRight;
    }

    let cy = y;
    let dy = 0;
    if (rY > 0.15) {
      if (y < coreYB) {
        cy = coreYB;
        dy = y - coreYB;
      } else if (y > coreYT) {
        cy = coreYT;
        dy = y - coreYT;
      }
    }

    let cz = z;
    let dz = 0;
    if (rZ > 0.15 && z < coreZ0) {
      cz = coreZ0;
      dz = z - coreZ0;
    }

    const nx = dx !== 0 ? dx / rx : 0;
    const ny = dy !== 0 ? dy / rY : 0;
    const nz = dz !== 0 ? dz / rZ : 0;
    const l2 = Math.hypot(nx, ny, nz);
    if (l2 > 1e-9) {
      const linf = Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz));
      if (linf < l2 - 1e-9) {
        const scale = linf / l2;
        pos.setXYZ(i, cx + dx * scale, cy + dy * scale, cz + dz * scale);
      }
    }
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single thick hollow folded-pan rear door leaf:
 * - 'plain': 1-piece filleted hollow folded box-pan door (open cavity facing +Z into cabinet)
 * - 'astragal': Double-door receiving leaf (viewer's left) with integral stepped center
 *   astragal sealing channel, top/bottom stop blocks, and smooth outer edge fillet
 * - 'overlap_notch': Double-door overlapping leaf (viewer's right) with crisp top & bottom
 *   corner relief notches on its center return flange and smooth outer edge fillet
 * Output main body sits in x in [-leafW/2, +leafW/2], y in [0, H], z in [0, doorT].
 */
function createThickDoorLeafGeometry(
  leafW: number,
  H: number,
  doorT: number,
  wallT: number,
  edgeFillet = 0,
  centerStyle: 'plain' | 'astragal' | 'overlap_notch' = 'plain',
): THREE.BufferGeometry {
  const panWall = clampNum(wallT, 1.2, Math.min(doorT * 0.35, leafW * 0.15));
  const xL = -leafW / 2;
  const xR = leafW / 2;

  if (doorT <= panWall * 2.2) {
    const slabFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.42, leafW * 0.2, H * 0.2));
    if (slabFillet <= 0.15) {
      const slab = new THREE.BoxGeometry(leafW, H, doorT);
      slab.translate(0, H / 2, doorT / 2);
      return slab;
    }
    const xs = buildFilletedAxisCoords(
      [xL, xR],
      [
        { edge: xL, radius: slabFillet, dir: 1 },
        { edge: xR, radius: slabFillet, dir: -1 },
      ],
      3,
    );
    const ys = buildFilletedAxisCoords(
      [0, H],
      [
        { edge: 0, radius: slabFillet, dir: 1 },
        { edge: H, radius: slabFillet, dir: -1 },
      ],
      3,
    );
    const zs = buildFilletedAxisCoords([0, doorT], [{ edge: 0, radius: slabFillet, dir: 1 }], 3);
    const slabGeo = createCellGridSolidGeometry(xs, ys, zs, () => true);
    return applyDoorCellGridFillet(slabGeo, xL, xR, H, slabFillet, slabFillet, slabFillet, slabFillet);
  }

  if (centerStyle === 'plain') {
    const emptyHoles: Record<CabinetFaceId, THREE.Vector2[][]> = {
      front: [],
      left: [],
      right: [],
      top: [],
      bottom: [],
    };
    const doorFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.32));
    const pan = createMonolithicFiveSidedCabinetGeometry(
      leafW,
      H,
      0,
      doorT,
      panWall,
      emptyHoles,
      doorFillet,
      false,
    );
    pan.rotateY(Math.PI);
    pan.translate(0, 0, doorT);
    return pan;
  }

  const t = panWall;
  const doorFillet = clampNum(
    edgeFillet,
    0,
    Math.min(8, doorT * 0.32, Math.max(0, doorT - t - 2.6), (leafW - 2 * t) * 0.25, (H - 2 * t) * 0.2),
  );
  // Uniform press-brake bend radius on all 4 door edges so outer/inner bends remain true cylinders & spheres
  const centerFillet = doorFillet;

  const stopClearY = Math.max(t + 2.0, doorFillet + 1.2);
  const stopH = Math.min(H * 0.18, 28);
  const stopY0 = stopClearY;
  const stopY1 = stopY0 + stopH;
  const stopY2 = H - stopY1;
  const stopY3 = H - stopY0;
  const astragalW = clampNum(Math.min(14, leafW * 0.08), 8, 15);
  const stopZ = clampNum(Math.max(t + 1.5, doorFillet + 0.6), t + 1.0, doorT - t - 2.0);
  const chanZ = clampNum(
    Math.min(doorT - t - 1.5, Math.max(stopZ + 4.5, doorT * 0.56)),
    stopZ + 2.0,
    doorT - t - 0.8,
  );

  if (centerStyle === 'astragal') {
    // Center meeting edge is at x = xL (-X side -> viewer's left door when viewed from rear)
    // Outer hinge edge is at x = xR (+X side) -> matches cabinet edgeFillet flush.
    const baseXs = [xL - astragalW, xL - astragalW + t, xL, xL + t, xR - t, xR];
    const baseYs = [0, t, stopY0, stopY1, stopY2, stopY3, H - t, H];
    const baseZs = [0, t, stopZ, chanZ, chanZ + t, doorT];

    const xs =
      doorFillet > 0.15
        ? buildFilletedAxisCoords(
            baseXs,
            [
              { edge: xL, radius: centerFillet, dir: 1 },
              { edge: xR, radius: doorFillet, dir: -1 },
            ],
            3,
          )
        : baseXs;
    const ys =
      doorFillet > 0.15
        ? buildFilletedAxisCoords(
            baseYs,
            [
              { edge: 0, radius: doorFillet, dir: 1 },
              { edge: H, radius: doorFillet, dir: -1 },
            ],
            3,
          )
        : baseYs;
    const zs =
      doorFillet > 0.15
        ? buildFilletedAxisCoords(baseZs, [{ edge: 0, radius: doorFillet, dir: 1 }], 3)
        : baseZs;

    const geo = createCellGridSolidGeometry(xs, ys, zs, (ix, iy, iz) => {
      const mx = (xs[ix] + xs[ix + 1]) / 2;
      const my = (ys[iy] + ys[iy + 1]) / 2;
      const mz = (zs[iz] + zs[iz + 1]) / 2;

      if (mx > xL) {
        // Outer sheet-metal skin (z in [0, t])
        if (mz < t) return true;
        // Top & bottom folded pan skirts (y in [0, t] or [H-t, H])
        if (my < t || my > H - t) return true;
        // Hinge side (+X) & center side (-X) folded pan skirts
        if (mx < xL + t || mx > xR - t) return true;
        return false;
      }

      // Integral astragal protrusion (x in [xL - astragalW, xL])
      // Top & bottom solid/boxed stop blocks
      if ((my > stopY0 && my < stopY1) || (my > stopY2 && my < stopY3)) {
        return mz > stopZ;
      }
      // Middle recessed astragal rebate channel
      if (my > stopY1 && my < stopY2) {
        if (mz > chanZ && mz < chanZ + t) return true;
        if (mx < xL - astragalW + t && mz > chanZ) return true;
        return false;
      }
      return false;
    });

    if (doorFillet > 0.15) {
      applyDoorCellGridFillet(geo, xL, xR, H, centerFillet, doorFillet, doorFillet, doorFillet);
    }
    return geo;
  }

  // centerStyle === 'overlap_notch':
  // Center meeting edge is at x = xR (+X side -> viewer's right door when viewed from rear)
  // Outer hinge edge is at x = xL (-X side) -> matches cabinet edgeFillet flush.
  const notchY0 = stopY1 + 3.0;
  const notchY1 = H - notchY0;
  const midReturnZ = clampNum(chanZ - 2.0, t + 2.5, doorT - 2.0);
  const baseXs = [xL, xL + t, xR - t, xR];
  const baseYs = [0, t, notchY0, notchY1, H - t, H];
  const baseZs = [0, t, midReturnZ, doorT];

  const xs =
    doorFillet > 0.15
      ? buildFilletedAxisCoords(
          baseXs,
          [
            { edge: xL, radius: doorFillet, dir: 1 },
            { edge: xR, radius: centerFillet, dir: -1 },
          ],
          3,
        )
      : baseXs;
  const ys =
    doorFillet > 0.15
      ? buildFilletedAxisCoords(
          baseYs,
          [
            { edge: 0, radius: doorFillet, dir: 1 },
            { edge: H, radius: doorFillet, dir: -1 },
          ],
          3,
        )
      : baseYs;
  const zs =
    doorFillet > 0.15
      ? buildFilletedAxisCoords(baseZs, [{ edge: 0, radius: doorFillet, dir: 1 }], 3)
      : baseZs;

  const geo = createCellGridSolidGeometry(xs, ys, zs, (ix, iy, iz) => {
    const mx = (xs[ix] + xs[ix + 1]) / 2;
    const my = (ys[iy] + ys[iy + 1]) / 2;
    const mz = (zs[iz] + zs[iz + 1]) / 2;

    // Outer flat sheet-metal skin (z in [0, t])
    if (mz < t) return true;
    // Top & bottom folded horizontal skirts (y in [0, t] and [H-t, H])
    if (my < t || my > H - t) return true;
    // Left hinge-side folded vertical skirt (x in [xL, xL + t])
    if (mx < xL + t) return true;
    // Center meeting edge vertical return lip: present ONLY in middle band up to midReturnZ
    if (mx > xR - t && my > notchY0 && my < notchY1 && mz < midReturnZ) return true;
    return false;
  });

  if (doorFillet > 0.15) {
    applyDoorCellGridFillet(geo, xL, xR, H, doorFillet, centerFillet, doorFillet, doorFillet);
  }
  return geo;
}

/**
 * Computes the right-handed world basis (origin, uAxis, vAxis, nAxis) for any of the 5
 * monolithic cabinet faces, matching createMonolithicFiveSidedCabinetGeometry exactly.
 */
function createFaceBasisGroup(
  face: CabinetFaceId,
  W: number,
  H: number,
  zRear: number,
  zFront: number,
): THREE.Group {
  const bodyCenterZ = (zRear + zFront) / 2;
  const g = new THREE.Group();
  g.name = `face_hw_${face}`;

  let origin: THREE.Vector3;
  let uAxis: THREE.Vector3;
  let vAxis: THREE.Vector3;
  let nAxis: THREE.Vector3;

  switch (face) {
    case 'front':
      origin = new THREE.Vector3(0, H / 2, zFront);
      uAxis = new THREE.Vector3(1, 0, 0);
      vAxis = new THREE.Vector3(0, 1, 0);
      nAxis = new THREE.Vector3(0, 0, 1);
      break;
    case 'right':
      origin = new THREE.Vector3(W / 2, H / 2, bodyCenterZ);
      uAxis = new THREE.Vector3(0, 0, -1);
      vAxis = new THREE.Vector3(0, 1, 0);
      nAxis = new THREE.Vector3(1, 0, 0);
      break;
    case 'left':
      origin = new THREE.Vector3(-W / 2, H / 2, bodyCenterZ);
      uAxis = new THREE.Vector3(0, 0, 1);
      vAxis = new THREE.Vector3(0, 1, 0);
      nAxis = new THREE.Vector3(-1, 0, 0);
      break;
    case 'top':
      origin = new THREE.Vector3(0, H, bodyCenterZ);
      uAxis = new THREE.Vector3(1, 0, 0);
      vAxis = new THREE.Vector3(0, 0, -1);
      nAxis = new THREE.Vector3(0, 1, 0);
      break;
    case 'bottom':
      origin = new THREE.Vector3(0, 0, bodyCenterZ);
      uAxis = new THREE.Vector3(1, 0, 0);
      vAxis = new THREE.Vector3(0, 0, 1);
      nAxis = new THREE.Vector3(0, -1, 0);
      break;
  }

  const m = new THREE.Matrix4().makeBasis(uAxis, vAxis, nAxis);
  g.quaternion.setFromRotationMatrix(m);
  g.position.copy(origin);
  return g;
}

/**
 * Builds the Machine Electrical Control Enclosure in 1:1 millimeter coordinates:
 * - 1 single monolithic 5-sided cabinet solid with adjustable outer edge fillet (default 2 mm)
 * - Customizable PLC, Plain Rect, Switch, Bare Cable, and Cooling Fan (+ 4 corner bolt holes)
 *   cutouts on ANY of the 5 monolithic faces
 * - Thick folded-pan rear hinged door separated by a crisp 2 mm perimeter reveal gap
 * - Automatic center-opening DOUBLE DOORS when width > 500 mm
 * - Concealed internal hinges mounted strictly INSIDE the cabinet
 */
export function buildElectricalEnclosureGroup(
  params: EnclosureParams,
  materialId: MaterialFinishId,
  options: {
    showPreviewHardware?: boolean;
    customMaterials?: BuildMaterials;
  } = {},
): THREE.Group {
  const mats = options.customMaterials ?? createDefaultMaterials(materialId);
  const layout = computeEnclosureLayout(params, materialId);
  const showHardware = options.showPreviewHardware ?? true;

  const root = new THREE.Group();
  root.name = 'electrical_enclosure_root';

  const W = Math.max(100, params.width);
  const H = Math.max(100, params.height);
  const D = Math.max(80, params.depth);
  const t = clampNum(params.wallThickness, 1.0, 12);
  const doorGap = 2.0;
  const centerGap = 2.0;
  const doorT = clampNum(params.rearCoverThickness, 2.0, Math.min(45, D * 0.35));
  const isDoubleDoor = W > ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM;

  const zFront = D / 2;
  const frontInnerZ = zFront - t;
  const rearBodyZ = -D / 2 + doorT + doorGap;
  const bodyDepth = Math.max(20, zFront - rearBodyZ);
  const sideDepth = Math.max(20, frontInnerZ - rearBodyZ);
  const innerH = Math.max(10, H - 2 * t);

  const edgeFillet = clampNum(
    params.edgeFillet ?? 2.0,
    0,
    Math.min(12, W * 0.12, H * 0.12, bodyDepth * 0.18),
  );

  // --- 1. PROTRUDING SEALING LIP & CUTOUT CONTOURS ACROSS ALL 5 MONOLITHIC FACES ---
  const gasketThick = clampNum(Math.min(6.0, doorT - t - 2.5), 2.5, 6.0);
  const zGasketFace = -D / 2 + t + 0.15 + gasketThick;
  const rawLipProj = rearBodyZ - (zGasketFace + 0.35);
  const lipProtrusion = clampNum(rawLipProj, 0, Math.max(0, doorT + doorGap - t - 3.0));
  const useGutter = bodyDepth >= 45 && W >= 120 && H >= 120 && lipProtrusion >= 2.0;
  const gWidth = useGutter ? clampNum(Math.min(18.5, W * 0.065, H * 0.065), 13.5, 18.5) : 0;
  const lipT = useGutter ? clampNum(Math.max(2.6, t), 2.6, 4.2) : 0;
  const rearGutterMargin = t + 3;
  const safeMargin = Math.max(t + 3, edgeFillet + 2.5);
  const faceHoleContours: Record<CabinetFaceId, THREE.Vector2[][]> = {
    front: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };

  const acceptedRectsByFace: Record<CabinetFaceId, RectCutout2D[]> = {
    front: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const acceptedHolesByFace: Record<CabinetFaceId, Hole2D[]> = {
    front: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };

  for (const face of CABINET_FACE_ORDER) {
    const faceData = layout.faces[face];
    const halfU = faceData.faceWidth / 2;
    const halfV = faceData.faceHeight / 2;
    // Keep cutouts strictly clear of the rear rain-gutter channel on side/top/bottom walls
    const minU = -halfU + (face === 'left' ? Math.max(safeMargin, rearGutterMargin) : safeMargin);
    const maxU = halfU - (face === 'right' ? Math.max(safeMargin, rearGutterMargin) : safeMargin);
    const minV = -halfV + (face === 'bottom' ? Math.max(safeMargin, rearGutterMargin) : safeMargin);
    const maxV = halfV - (face === 'top' ? Math.max(safeMargin, rearGutterMargin) : safeMargin);

    const allFaceRects = [...faceData.plcRects, ...faceData.rectCutouts];
    for (const r of allFaceRects) {
      if (
        r.width <= 8 ||
        r.height <= 8 ||
        r.left <= minU ||
        r.right >= maxU ||
        r.bottom <= minV ||
        r.top >= maxV
      ) {
        continue;
      }

      let overlapsPrev = false;
      for (const prev of acceptedRectsByFace[face]) {
        if (
          r.left - 1.5 < prev.right &&
          r.right + 1.5 > prev.left &&
          r.bottom - 1.5 < prev.top &&
          r.top + 1.5 > prev.bottom
        ) {
          overlapsPrev = true;
          break;
        }
      }
      if (overlapsPrev) continue;

      acceptedRectsByFace[face].push(r);
      faceHoleContours[face].push(
        sampleRectHoleCW(r.centerX, r.centerY, r.width, r.height, r.cornerRadius, 4),
      );
    }

    const allFaceHoles = [
      ...faceData.switchHoles,
      ...faceData.cableHoles,
      ...faceData.fanHoles,
      ...faceData.fanBoltHoles,
    ];
    for (const h of allFaceHoles) {
      const rad = h.diameter / 2;
      if (
        h.x - rad <= minU ||
        h.x + rad >= maxU ||
        h.y - rad <= minV ||
        h.y + rad >= maxV
      ) {
        continue;
      }

      let collidesRect = false;
      for (const r of acceptedRectsByFace[face]) {
        const cx = clampNum(h.x, r.left, r.right);
        const cy = clampNum(h.y, r.bottom, r.top);
        if (Math.hypot(h.x - cx, h.y - cy) < rad + 1.2) {
          collidesRect = true;
          break;
        }
      }
      if (collidesRect) continue;

      let collidesHole = false;
      for (const prev of acceptedHolesByFace[face]) {
        if (Math.hypot(h.x - prev.x, h.y - prev.y) < rad + prev.diameter / 2 + 0.8) {
          collidesHole = true;
          break;
        }
      }
      if (collidesHole) continue;

      acceptedHolesByFace[face].push(h);
      const circleSegs = h.kind === 'fan' ? 32 : h.kind === 'fan_bolt' ? 14 : 24;
      faceHoleContours[face].push(sampleCircleHoleCW(h.x, h.y, rad, circleSegs));
    }
  }

  // Build ONE SINGLE MONOLITHIC 5-SIDED SOLID BODY with outer edgeFillet & outward-protruding sealing lip
  const bodyGeo = createMonolithicFiveSidedCabinetGeometry(
    W,
    H,
    rearBodyZ,
    zFront,
    t,
    faceHoleContours,
    edgeFillet,
    useGutter,
    lipProtrusion,
  );
  const bodyBrep = buildFiveSidedCabinetAnalyticBrep({
    width: W,
    height: H,
    zRear: rearBodyZ,
    zFront,
    wallThickness: t,
    edgeFillet,
    useGutter,
    gWidth,
    lipT,
    lipProtrusion,
    acceptedRectsByFace,
    acceptedHolesByFace,
  });
  addCadMesh(root, bodyGeo, mats.primary, mats.edgeLine, {
    name: 'enclosure_monolithic_body',
    exportable: true,
    edgeThreshold: 24,
    analyticBrep: bodyBrep,
  });

  // --- 2. REALISTIC MISUMI / TAKIGEN B-1071 CONCEALED PULL-PIN CABINET HINGES ---
  // Coaxially aligned on the exact door rotation pivot axis (pivotX, hy, pivotZ) so the
  // door leaf rotates smoothly around the stationary stainless pin with zero separation.
  // Shown only when showHardware (อุปกรณ์จำลอง) is ON so toggling OFF reveals pure bent sheet metal.
  const hingeYs = H >= 340 ? [H * 0.18, H * 0.5, H * 0.82] : [H * 0.24, H * 0.76];
  const doorInnerClearZ = Math.max(2.0, doorT - t);
  const knuckleR = clampNum((doorInnerClearZ - 1.2) * 0.42, 1.5, 3.5);
  const pinInsetX = clampNum(t + Math.max(3.0, knuckleR + 1.1), 4.6, Math.max(5.8, (useGutter ? gWidth : 16) * 0.42));
  const minSafePinOffsetZ = t + knuckleR + 0.65;
  const maxSafePinOffsetZ = Math.max(minSafePinOffsetZ, doorT + doorGap - knuckleR - 0.6);
  const pinOffsetZ = clampNum(
    doorT - Math.max(5.4, pinInsetX - 0.4),
    minSafePinOffsetZ,
    maxSafePinOffsetZ,
  );
  const hingePivotZ = -D / 2 + pinOffsetZ;
  const hingePlateH = 54;
  const hingePlateT = 2.2;
  const gutterSpanW = useGutter ? Math.max(8, gWidth - t - 1.6) : 10;
  const sideFlangeDepth = Math.max(3.5, Math.min(11, Math.max(3.5, rearBodyZ - hingePivotZ)));
  const doorFlangeH = 44;
  const maxDoorFlangeD = Math.max(2.2, pinOffsetZ - t - 0.8);
  const doorFlangeD = clampNum(
    pinOffsetZ - t - 1.5,
    Math.min(3.5, maxDoorFlangeD),
    Math.min(12.0, maxDoorFlangeD),
  );
  const doorArmLenX = Math.max(2.0, pinInsetX - t - hingePlateT * 0.5);
  const doorArmZLen = Math.max(2.0, Math.min(7.5, doorFlangeD * 0.65, pinOffsetZ - t - 0.8));

  // Lazily allocate MISUMI B-1071 hardware geometries & materials ONLY when showHardware is true
  // so turning off preview hardware or running STEP/STL export never leaks unattached GPU buffers.
  const hingeAssets = showHardware
    ? (() => {
        const brassWasherMat = new THREE.MeshStandardMaterial({
          color: 0xc89e48,
          roughness: 0.3,
          metalness: 0.84,
        });
        const screwSocketMat = new THREE.MeshStandardMaterial({
          color: 0x3b4350,
          roughness: 0.4,
          metalness: 0.72,
        });
        const baseBackGeo = new THREE.BoxGeometry(gutterSpanW, hingePlateH, hingePlateT);
        const baseSideFlangeGeo = new THREE.BoxGeometry(hingePlateT, hingePlateH, sideFlangeDepth);
        const armZSpan = Math.max(3.0, Math.abs(rearBodyZ - hingePivotZ));
        const clevisArmGeo = new THREE.BoxGeometry(Math.min(3.4, knuckleR * 0.95), 9.5, armZSpan);
        const bodyKnuckleGeo = new THREE.CylinderGeometry(knuckleR, knuckleR, 10.5, 16);
        const pinShaftGeo = new THREE.CylinderGeometry(knuckleR * 0.54, knuckleR * 0.54, 50, 14);
        const pinCapGeo = new THREE.CylinderGeometry(knuckleR * 0.8, knuckleR * 0.8, 4.5, 14);
        const pinPullTabGeo = new THREE.BoxGeometry(
          Math.min(3.0, knuckleR * 0.85),
          2.2,
          Math.min(7.5, Math.max(3.5, rearBodyZ - hingePivotZ + 2)),
        );
        const circlipGeo = new THREE.CylinderGeometry(knuckleR * 0.82, knuckleR * 0.82, 1.4, 14);
        const washerGeo = new THREE.CylinderGeometry(knuckleR + 0.25, knuckleR + 0.25, 1.2, 16);
        const screwWasherGeo = new THREE.CylinderGeometry(3.8, 3.8, 0.9, 14);
        screwWasherGeo.rotateX(Math.PI / 2);
        const screwHeadGeo = new THREE.CylinderGeometry(2.8, 2.8, 2.2, 14);
        screwHeadGeo.rotateX(Math.PI / 2);
        const screwHexGeo = new THREE.CylinderGeometry(1.4, 1.4, 2.4, 6);
        screwHexGeo.rotateX(Math.PI / 2);

        const doorKnuckleGeo = new THREE.CylinderGeometry(knuckleR + 0.05, knuckleR + 0.05, 13.6, 16);
        const doorFlangeGeo = new THREE.BoxGeometry(hingePlateT, doorFlangeH, doorFlangeD);
        const doorArmXGeo = new THREE.BoxGeometry(doorArmLenX, 13.2, Math.min(2.4, knuckleR * 0.7));
        const doorArmZGeo = new THREE.BoxGeometry(2.2, 13.2, doorArmZLen);
        const doorHexNutGeo = new THREE.CylinderGeometry(
          Math.min(3.1, doorFlangeD * 0.45),
          Math.min(3.1, doorFlangeD * 0.45),
          2.4,
          6,
        );
        doorHexNutGeo.rotateZ(Math.PI / 2);
        const doorStudGeo = new THREE.CylinderGeometry(1.4, 1.4, 3.8, 10);
        doorStudGeo.rotateZ(Math.PI / 2);

        return {
          brassWasherMat,
          screwSocketMat,
          baseBackGeo,
          baseSideFlangeGeo,
          clevisArmGeo,
          bodyKnuckleGeo,
          pinShaftGeo,
          pinCapGeo,
          pinPullTabGeo,
          circlipGeo,
          washerGeo,
          screwWasherGeo,
          screwHeadGeo,
          screwHexGeo,
          doorKnuckleGeo,
          doorFlangeGeo,
          doorArmXGeo,
          doorArmZGeo,
          doorHexNutGeo,
          doorStudGeo,
        };
      })()
    : null;

  const addMisumiCabinetHinge = (side: 'left' | 'right', hy: number, idx: number) => {
    if (!hingeAssets) return;
    const sign = side === 'left' ? -1 : 1;
    const pivotX = sign * (W / 2 - pinInsetX);
    const zShelf = rearBodyZ;
    const hGroup = new THREE.Group();
    hGroup.name = `internal_hinge_${side}_body_${idx + 1}`;

    // 1. Stamped SUS304 mounting plate seated flat on flush rear cabinet flange (z = rearBodyZ)
    const baseBack = new THREE.Mesh(hingeAssets.baseBackGeo, mats.hingeMetal);
    const baseCenterX = sign * (W / 2 - t - gutterSpanW / 2 - 0.6);
    baseBack.position.set(baseCenterX, hy, zShelf - hingePlateT / 2);
    baseBack.userData.exportable = false;
    hGroup.add(baseBack);

    // 2. Side stiffening flange bracing cleanly against the protruding sealing lip wall
    if (useGutter) {
      const baseFlange = new THREE.Mesh(hingeAssets.baseSideFlangeGeo, mats.hingeMetal);
      baseFlange.position.set(
        sign * (W / 2 - gWidth + hingePlateT / 2 + 0.15),
        hy,
        zShelf - sideFlangeDepth / 2,
      );
      baseFlange.userData.exportable = false;
      hGroup.add(baseFlange);
    }

    // 3. 2x M5 Socket-Head Stainless Mounting Screws + Washers
    const screwX = sign * (W / 2 - t - Math.min(gutterSpanW * 0.56, 7.5));
    for (const dy of [-18.5, 18.5]) {
      const sw = new THREE.Mesh(hingeAssets.screwWasherGeo, mats.fastener);
      sw.position.set(screwX, hy + dy, zShelf - hingePlateT - 0.45);
      sw.userData.exportable = false;
      hGroup.add(sw);

      const sh = new THREE.Mesh(hingeAssets.screwHeadGeo, mats.chrome);
      sh.position.set(screwX, hy + dy, zShelf - hingePlateT - 1.9);
      sh.userData.exportable = false;
      hGroup.add(sh);

      const hex = new THREE.Mesh(hingeAssets.screwHexGeo, hingeAssets.screwSocketMat);
      hex.position.set(screwX, hy + dy, zShelf - hingePlateT - 1.95);
      hex.userData.exportable = false;
      hGroup.add(hex);
    }

    // 4. Dual Upper & Lower Clevis Arms + Rolled Barrel Knuckles coaxially on (pivotX, hingePivotZ)
    for (const dy of [-13.5, 13.5]) {
      const arm = new THREE.Mesh(hingeAssets.clevisArmGeo, mats.hingeMetal);
      arm.position.set(pivotX, hy + dy, (zShelf + hingePivotZ) / 2);
      arm.userData.exportable = false;
      hGroup.add(arm);

      const knuckle = new THREE.Mesh(hingeAssets.bodyKnuckleGeo, mats.hingeMetal);
      knuckle.position.set(pivotX, hy + dy, hingePivotZ);
      knuckle.userData.exportable = false;
      hGroup.add(knuckle);
    }

    // 5. 2x Brass Anti-Friction Thrust Washers separating body knuckles from door center knuckle
    for (const dy of [-7.5, 7.5]) {
      const thrust = new THREE.Mesh(hingeAssets.washerGeo, hingeAssets.brassWasherMat);
      thrust.position.set(pivotX, hy + dy, hingePivotZ);
      thrust.userData.exportable = false;
      hGroup.add(thrust);
    }

    // 6. Coaxial MISUMI B-1071 Pull-Style Stainless Pin + Top Lift-Off Pull Tab + Bottom Circlip
    const pin = new THREE.Mesh(hingeAssets.pinShaftGeo, mats.chrome);
    pin.position.set(pivotX, hy, hingePivotZ);
    pin.userData.exportable = false;
    hGroup.add(pin);

    const pinCap = new THREE.Mesh(hingeAssets.pinCapGeo, mats.chrome);
    pinCap.position.set(pivotX, hy + 23.5, hingePivotZ);
    pinCap.userData.exportable = false;
    hGroup.add(pinCap);

    const pullTab = new THREE.Mesh(hingeAssets.pinPullTabGeo, mats.chrome);
    pullTab.position.set(pivotX, hy + 24.8, hingePivotZ + 2.8);
    pullTab.userData.exportable = false;
    hGroup.add(pullTab);

    const circlip = new THREE.Mesh(hingeAssets.circlipGeo, hingeAssets.screwSocketMat);
    circlip.position.set(pivotX, hy - 21.5, hingePivotZ);
    circlip.userData.exportable = false;
    hGroup.add(circlip);

    root.add(hGroup);
  };

  if (showHardware) {
    hingeYs.forEach((hy, idx) => {
      addMisumiCabinetHinge('left', hy, idx);
      if (isDoubleDoor) {
        addMisumiCabinetHinge('right', hy, idx);
      }
    });
  }

  // Helper: Industrial Recessed Chrome Swing-Handle Latch (outer bezel + L-lever + inner cam)
  const addIndustrialSwingHandle = (
    pivot: THREE.Group,
    hx: number,
    hy: number,
    outerZ: number,
    innerZ: number,
    leverDirX: number,
    namePrefix: string,
  ) => {
    const handleGroup = new THREE.Group();
    handleGroup.name = namePrefix;

    // Brushed chrome rectangular recessed escutcheon bezel
    const bezelGeo = new THREE.BoxGeometry(24, 72, 3.0);
    const bezel = new THREE.Mesh(bezelGeo, mats.chrome);
    bezel.position.set(hx, hy, outerZ - 1.2);
    bezel.userData.exportable = false;
    handleGroup.add(bezel);

    // Recessed inner dark pocket
    const pocketGeo = new THREE.BoxGeometry(16, 60, 1.4);
    const pocket = new THREE.Mesh(pocketGeo, mats.darkPlastic);
    pocket.position.set(hx, hy, outerZ - 2.3);
    pocket.userData.exportable = false;
    handleGroup.add(pocket);

    // Cylinder key-lock boss at lower half of escutcheon
    const lockGeo = new THREE.CylinderGeometry(5.5, 5.5, 3.2, 16);
    lockGeo.rotateX(Math.PI / 2);
    const lockCyl = new THREE.Mesh(lockGeo, mats.chrome);
    lockCyl.position.set(hx, hy - 16, outerZ - 2.8);
    lockCyl.userData.exportable = false;
    handleGroup.add(lockCyl);

    // Chrome L-shaped swing handle stem & grip lever
    const stemGeo = new THREE.BoxGeometry(10, 12, 16);
    const stem = new THREE.Mesh(stemGeo, mats.chrome);
    stem.position.set(hx, hy + 10, outerZ - 9.5);
    stem.userData.exportable = false;
    handleGroup.add(stem);

    const gripLen = 46;
    const gripGeo = new THREE.BoxGeometry(gripLen, 11, 8.5);
    const grip = new THREE.Mesh(gripGeo, mats.chrome);
    grip.position.set(hx + leverDirX * (gripLen * 0.42), hy + 10, outerZ - 16.5);
    grip.userData.exportable = false;
    handleGroup.add(grip);

    // Interior galvanized steel locking cam-latch tongue (visible when door opens)
    const camHubGeo = new THREE.CylinderGeometry(5, 5, 10, 14);
    camHubGeo.rotateX(Math.PI / 2);
    const camHub = new THREE.Mesh(camHubGeo, mats.fastener);
    camHub.position.set(hx, hy, innerZ + 5);
    camHub.userData.exportable = false;
    handleGroup.add(camHub);

    const camTongueGeo = new THREE.BoxGeometry(28, 12, 3.0);
    const camTongue = new THREE.Mesh(camTongueGeo, mats.fastener);
    camTongue.position.set(hx - leverDirX * 10, hy, innerZ + 10);
    camTongue.userData.exportable = false;
    handleGroup.add(camTongue);

    pivot.add(handleGroup);
  };

  // --- 3. THICK FOLDED-PAN REAR DOOR(S) WITH ASTRAGAL / NOTCHED OVERLAP & PU GASKET ---
  // Pivot is positioned EXACTLY on the coaxial MISUMI hinge pin axis (pivotX, 0, hingePivotZ)
  const addDoorLeaf = (side: 'single' | 'left' | 'right', leafW: number) => {
    const isRight = side === 'right';
    const pivot = new THREE.Group();
    pivot.name = isRight ? 'rear_door_right_pivot' : 'rear_door_left_pivot';
    const pivotX = isRight ? W / 2 - pinInsetX : -W / 2 + pinInsetX;
    const pivotZ = hingePivotZ;
    pivot.position.set(pivotX, 0, pivotZ);

    // When viewed from rear (-Z looking toward +Z):
    // - 'right' (+X side) is on viewer's LEFT -> integral astragal rebate + top/bottom stop blocks
    // - 'left' (-X side) is on viewer's RIGHT -> overlapping pan with top/bottom relief notches
    const centerStyle: 'plain' | 'astragal' | 'overlap_notch' =
      side === 'single' ? 'plain' : side === 'right' ? 'astragal' : 'overlap_notch';

    const doorGeo = createThickDoorLeafGeometry(leafW, H, doorT, t, edgeFillet, centerStyle);
    const localCenterX = isRight ? -leafW / 2 + pinInsetX : leafW / 2 - pinInsetX;
    doorGeo.translate(localCenterX, 0, -pinOffsetZ);

    const doorName =
      side === 'single'
        ? 'enclosure_rear_door'
        : side === 'left'
          ? 'enclosure_rear_door_left'
          : 'enclosure_rear_door_right';

    const doorBrepLocal = buildDoorLeafAnalyticBrep(leafW, H, doorT, t, edgeFillet, centerStyle);
    const doorBrep = transformAnalyticBrepSolid(
      doorBrepLocal,
      new THREE.Matrix4().makeTranslation(localCenterX, 0, -pinOffsetZ),
    );

    addCadMesh(pivot, doorGeo, mats.rearCover, mats.edgeLine, {
      name: doorName,
      exportable: params.includeRearCoverInExport,
      edgeThreshold: 24,
      analyticBrep: doorBrep,
    });

    // Door-side preview hardware (MISUMI hinge leaves, PU foam gasket, chrome swing handle)
    // Only rendered when showHardware (อุปกรณ์จำลอง) is enabled
    if (showHardware && hingeAssets) {
      const wallSideSign = isRight ? 1 : -1;
      const doorWallInnerLocalX = wallSideSign * (pinInsetX - t);
      const doorFlangeCenterX = doorWallInnerLocalX - wallSideSign * (hingePlateT / 2 + 0.15);
      const doorFlangeCenterZ = -(pinOffsetZ - t - doorFlangeD / 2 - 0.5);

      hingeYs.forEach((hy, idx) => {
        const dLeafGroup = new THREE.Group();
        dLeafGroup.name = `internal_hinge_${side}_door_leaf_${idx + 1}`;

        // Center barrel knuckle strictly coaxial with stationary pin at (0, hy, 0)
        const centerKnuckle = new THREE.Mesh(hingeAssets.doorKnuckleGeo, mats.hingeMetal);
        centerKnuckle.position.set(0, hy, 0);
        centerKnuckle.userData.exportable = false;
        dLeafGroup.add(centerKnuckle);

        // Cranked Z-offset stamped arm bridging from center knuckle to door inner sidewall
        const armX = new THREE.Mesh(hingeAssets.doorArmXGeo, mats.hingeMetal);
        armX.position.set(wallSideSign * (doorArmLenX / 2), hy, -1.0);
        armX.userData.exportable = false;
        dLeafGroup.add(armX);

        const armZ = new THREE.Mesh(hingeAssets.doorArmZGeo, mats.hingeMetal);
        armZ.position.set(doorFlangeCenterX, hy, -doorArmZLen / 2);
        armZ.userData.exportable = false;
        dLeafGroup.add(armZ);

        // Door-side vertical mounting flange bolted to inner return skirt of door pan
        const dFlange = new THREE.Mesh(hingeAssets.doorFlangeGeo, mats.hingeMetal);
        dFlange.position.set(doorFlangeCenterX, hy, doorFlangeCenterZ);
        dFlange.userData.exportable = false;
        dLeafGroup.add(dFlange);

        // 2x M5 Stainless Hex Nuts + Weld Studs securing door hinge flange
        for (const dy of [-14.5, 14.5]) {
          const nut = new THREE.Mesh(hingeAssets.doorHexNutGeo, mats.chrome);
          nut.position.set(
            doorFlangeCenterX - wallSideSign * (hingePlateT / 2 + 1.3),
            hy + dy,
            doorFlangeCenterZ,
          );
          nut.userData.exportable = false;
          dLeafGroup.add(nut);

          const stud = new THREE.Mesh(hingeAssets.doorStudGeo, mats.fastener);
          stud.position.set(
            doorFlangeCenterX - wallSideSign * (hingePlateT / 2 + 2.0),
            hy + dy,
            doorFlangeCenterZ,
          );
          stud.userData.exportable = false;
          dLeafGroup.add(stud);
        }

        pivot.add(dLeafGroup);
      });

      // Continuous Black PU Foam Gasket seated inside the folded door pan, dead-center on the protruding cabinet lip!
      const gasketBandW = 11;
      const gasketOuterInset = useGutter
        ? Math.max(t + 3.5, gWidth + lipT / 2 - gasketBandW / 2)
        : t + 5;
      const gOuterLeft = localCenterX - leafW / 2 + (side === 'right' ? t + 3 : gasketOuterInset);
      const gOuterRight = localCenterX + leafW / 2 - (side === 'left' ? t + 3 : gasketOuterInset);
      const gOuterBot = gasketOuterInset;
      const gOuterTop = H - gasketOuterInset;
      const gW = gOuterRight - gOuterLeft;
      const gH = gOuterTop - gOuterBot;

      if (gW > gasketBandW * 2 + 6 && gH > gasketBandW * 2 + 6) {
        const gCx = (gOuterLeft + gOuterRight) / 2;
        const gCy = (gOuterBot + gOuterTop) / 2;
        const gasketFrame = new THREE.Shape();
        gasketFrame.moveTo(gOuterLeft, gOuterBot);
        gasketFrame.lineTo(gOuterRight, gOuterBot);
        gasketFrame.lineTo(gOuterRight, gOuterTop);
        gasketFrame.lineTo(gOuterLeft, gOuterTop);
        gasketFrame.closePath();
        gasketFrame.holes.push(
          createRectHolePath(gCx, gCy, gW - gasketBandW * 2, gH - gasketBandW * 2, 1.5),
        );
        const gasketGeo = new THREE.ExtrudeGeometry(gasketFrame, {
          depth: gasketThick,
          bevelEnabled: false,
        });
        gasketGeo.translate(0, 0, t - pinOffsetZ + 0.15);
        const gasketMesh = new THREE.Mesh(gasketGeo, mats.gasket);
        gasketMesh.name = `door_gasket_${side}`;
        gasketMesh.userData.exportable = false;
        pivot.add(gasketMesh);
      }

      // Industrial Recessed Chrome Swing-Handle Latches
      const outerFaceZ = -pinOffsetZ;
      const innerFaceZ = t - pinOffsetZ;
      if (side === 'single') {
        const handleX = leafW - pinInsetX - Math.min(44, leafW * 0.16);
        addIndustrialSwingHandle(
          pivot,
          handleX,
          H * 0.46,
          outerFaceZ,
          innerFaceZ,
          -1,
          'door_swing_handle_single',
        );
      } else {
        const handleOffsetFromCenter = Math.min(44, leafW * 0.22);
        const handleX = isRight
          ? -leafW + pinInsetX + handleOffsetFromCenter
          : leafW - pinInsetX - handleOffsetFromCenter;
        // Lever points outward away from center seam (matching real double-door industrial handles)
        const leverDirX = isRight ? 1 : -1;
        addIndustrialSwingHandle(
          pivot,
          handleX,
          H * 0.44,
          outerFaceZ,
          innerFaceZ,
          leverDirX,
          `door_swing_handle_${side}`,
        );
      }
    }

    root.add(pivot);
  };

  if (isDoubleDoor) {
    const leafW = (W - centerGap) / 2;
    addDoorLeaf('left', leafW);
    addDoorLeaf('right', leafW);
  } else {
    addDoorLeaf('single', W);
  }

  // --- 4. OPTIONAL PREVIEW-ONLY INDUSTRIAL HARDWARE ON ALL 5 FACES (NEVER EXPORTED) ---
  // Note: Cable holes, plain rectangular cutouts, and fan mounting bolt holes intentionally
  // show NO protruding hardware so users see clean machined through-holes.
  if (showHardware) {
    const hardwareGroup = new THREE.Group();
    hardwareGroup.name = 'preview_hardware_group';

    // Anti-vandal stainless steel pushbutton switch shared materials (HBDS1-AGQ style)
    const hasAnySwitch = CABINET_FACE_ORDER.some((face) =>
      acceptedHolesByFace[face].some((h) => h.kind === 'switch'),
    );
    const switchMats = hasAnySwitch
      ? {
          buttonMetal: new THREE.MeshStandardMaterial({
            color: 0xdce2ea,
            roughness: 0.24,
            metalness: 0.88,
          }),
          threadMetal: new THREE.MeshStandardMaterial({
            color: 0xc8d0da,
            roughness: 0.26,
            metalness: 0.9,
          }),
          blueBody: new THREE.MeshStandardMaterial({
            color: 0x5d8ef0,
            roughness: 0.24,
            metalness: 0.08,
            transparent: true,
            opacity: 0.72,
          }),
          innerCore: new THREE.MeshStandardMaterial({
            color: 0x2c487c,
            roughness: 0.45,
            metalness: 0.2,
          }),
          engrave: new THREE.MeshStandardMaterial({
            color: 0x242c37,
            roughness: 0.55,
            metalness: 0.3,
          }),
        }
      : null;

    const ledRingPalette = [0x22c55e, 0xef4444, 0x3b82f6, 0xf59e0b, 0x06b6d4, 0xe2e8f0];
    let switchColorIdx = 0;

    for (const face of CABINET_FACE_ORDER) {
      const plcs = acceptedRectsByFace[face].filter((r) => r.kind === 'plc');
      const switches = acceptedHolesByFace[face].filter((h) => h.kind === 'switch');
      const fans = acceptedHolesByFace[face].filter((h) => h.kind === 'fan');
      if (plcs.length === 0 && switches.length === 0 && fans.length === 0) continue;

      // Local frame: +X = u, +Y = v, +Z = outward normal (+n)
      const faceGroup = createFaceBasisGroup(face, W, H, rearBodyZ, zFront);

      for (const r of plcs) {
        const nomW = r.nominalWidth ?? r.width;
        const nomH = r.nominalHeight ?? r.height;
        const bezelGeo = new THREE.BoxGeometry(Math.max(nomW + 14, r.width + 11), Math.max(nomH + 14, r.height + 11), 6);
        const bezelMesh = new THREE.Mesh(bezelGeo, mats.darkPlastic);
        bezelMesh.position.set(r.centerX, r.centerY, 2.8);
        bezelMesh.userData.exportable = false;
        faceGroup.add(bezelMesh);

        const screenTex = createHmiScreenTexture(r.brand ?? 'seeku', nomW, nomH);
        const screenMat = new THREE.MeshStandardMaterial({
          color: screenTex ? 0xffffff : 0x102036,
          map: screenTex,
          roughness: 0.14,
          metalness: 0.1,
        });
        const screenGeo = new THREE.PlaneGeometry(nomW - 4, nomH - 4);
        const screenMesh = new THREE.Mesh(screenGeo, screenMat);
        screenMesh.position.set(r.centerX, r.centerY, 6.0);
        screenMesh.userData.exportable = false;
        faceGroup.add(screenMesh);

        const backDepth = Math.min(30, Math.max(12, sideDepth * 0.25));
        const plcBackGeo = new THREE.BoxGeometry(nomW, nomH, backDepth);
        const plcBackMat = new THREE.MeshStandardMaterial({
          color: 0x3b4452,
          roughness: 0.48,
          metalness: 0.35,
        });
        const plcBackMesh = new THREE.Mesh(plcBackGeo, plcBackMat);
        plcBackMesh.position.set(r.centerX, r.centerY, -(t + backDepth / 2));
        plcBackMesh.userData.exportable = false;
        faceGroup.add(plcBackMesh);
      }

      // Cylindrical Stainless Anti-Vandal Pushbutton Switch (HBDS1-AGQ style):
      // Front chamfered collar + black O-ring + LED halo ring + brushed cap w/ power symbol,
      // Rear stainless hex nut + threaded barrel + translucent blue polycarbonate body + 5 silver blade pins
      for (const h of switches) {
        if (!switchMats) continue;
        const r = h.diameter / 2;
        const swGroup = new THREE.Group();
        swGroup.name = `metal_pushbutton_switch_${switchColorIdx + 1}`;
        swGroup.position.set(h.x, h.y, 0);

        const ledColor = ledRingPalette[switchColorIdx % ledRingPalette.length];
        switchColorIdx++;

        // 1. Exterior black rubber sealing O-ring seated against outer panel face
        const oRingGeo = new THREE.TorusGeometry(r * 1.08, Math.max(0.65, r * 0.08), 10, 28);
        const oRing = new THREE.Mesh(oRingGeo, mats.gasket);
        oRing.position.set(0, 0, 0.55);
        oRing.userData.exportable = false;
        swGroup.add(oRing);

        // 2. Chamfered polished stainless outer bezel collar (lower step + tapered rim)
        const collarBaseGeo = new THREE.CylinderGeometry(r * 1.15, r * 1.18, 1.6, 28);
        collarBaseGeo.rotateX(Math.PI / 2);
        const collarBase = new THREE.Mesh(collarBaseGeo, mats.chrome);
        collarBase.position.set(0, 0, 1.5);
        collarBase.userData.exportable = false;
        swGroup.add(collarBase);

        const collarRimGeo = new THREE.CylinderGeometry(r * 1.0, r * 1.15, 1.4, 28);
        collarRimGeo.rotateX(Math.PI / 2);
        const collarRim = new THREE.Mesh(collarRimGeo, mats.chrome);
        collarRim.position.set(0, 0, 3.0);
        collarRim.userData.exportable = false;
        swGroup.add(collarRim);

        // 3. Illuminated LED ring halo recessed around the flat metallic actuator
        const ledRingGeo = new THREE.RingGeometry(r * 0.72, r * 0.88, 28);
        const ledRingMat = new THREE.MeshStandardMaterial({
          color: ledColor,
          emissive: ledColor,
          emissiveIntensity: 0.45,
          roughness: 0.22,
          metalness: 0.05,
        });
        const ledRing = new THREE.Mesh(ledRingGeo, ledRingMat);
        ledRing.position.set(0, 0, 3.74);
        ledRing.userData.exportable = false;
        swGroup.add(ledRing);

        // 4. Flat brushed stainless actuator cap + engraved power symbol (⏻)
        const capGeo = new THREE.CylinderGeometry(r * 0.70, r * 0.72, 1.3, 28);
        capGeo.rotateX(Math.PI / 2);
        const cap = new THREE.Mesh(capGeo, switchMats.buttonMetal);
        cap.position.set(0, 0, 3.45);
        cap.userData.exportable = false;
        swGroup.add(cap);

        const iconArcGeo = new THREE.RingGeometry(
          r * 0.25,
          r * 0.33,
          24,
          1,
          Math.PI * 0.72,
          Math.PI * 1.56,
        );
        const iconArc = new THREE.Mesh(iconArcGeo, switchMats.engrave);
        iconArc.position.set(0, -r * 0.02, 4.13);
        iconArc.userData.exportable = false;
        swGroup.add(iconArc);

        const iconStemGeo = new THREE.PlaneGeometry(Math.max(0.85, r * 0.095), r * 0.34);
        const iconStem = new THREE.Mesh(iconStemGeo, switchMats.engrave);
        iconStem.position.set(0, r * 0.21, 4.14);
        iconStem.userData.exportable = false;
        swGroup.add(iconStem);

        // 5. Interior sealing washer + 6-sided stainless hexagonal locking nut behind panel wall
        const nutThick = Math.max(3.4, r * 0.38);
        const washerGeo = new THREE.CylinderGeometry(r * 1.18, r * 1.18, 0.9, 24);
        washerGeo.rotateX(Math.PI / 2);
        const washer = new THREE.Mesh(washerGeo, mats.fastener);
        washer.position.set(0, 0, -(t + 0.45));
        washer.userData.exportable = false;
        swGroup.add(washer);

        const hexNutGeo = new THREE.CylinderGeometry(r * 1.28, r * 1.28, nutThick, 6);
        hexNutGeo.rotateX(Math.PI / 2);
        const hexNut = new THREE.Mesh(hexNutGeo, mats.chrome);
        hexNut.position.set(0, 0, -(t + 0.9 + nutThick / 2));
        hexNut.userData.exportable = false;
        swGroup.add(hexNut);

        // 6. Machined threaded cylindrical stainless barrel extending into the cabinet
        const barrelLen = Math.max(10, r * 1.15);
        const barrelGeo = new THREE.CylinderGeometry(r * 0.94, r * 0.94, t + barrelLen, 24);
        barrelGeo.rotateX(Math.PI / 2);
        const barrel = new THREE.Mesh(barrelGeo, switchMats.threadMetal);
        barrel.position.set(0, 0, -(t + barrelLen) / 2);
        barrel.userData.exportable = false;
        swGroup.add(barrel);

        // Fine machined thread ribs along exposed barrel behind hex nut
        const threadStartZ = -(t + 0.9 + nutThick + 1.1);
        const threadEndZ = -(t + barrelLen - 0.8);
        const threadSpan = Math.max(0, threadStartZ - threadEndZ);
        const threadCount = threadSpan > 2.0 ? 5 : 2;
        const threadGeo = new THREE.TorusGeometry(r * 0.955, Math.max(0.28, r * 0.032), 6, 24);
        for (let ti = 0; ti < threadCount; ti++) {
          const frac = threadCount > 1 ? ti / (threadCount - 1) : 0.5;
          const rib = new THREE.Mesh(threadGeo, mats.chrome);
          rib.position.set(0, 0, threadStartZ - frac * threadSpan);
          rib.userData.exportable = false;
          swGroup.add(rib);
        }

        // 7. Translucent cobalt-blue polycarbonate rear contact housing cylinder + inner core
        const blueBodyLen = Math.max(11, r * 1.22);
        const blueCenterZ = -(t + barrelLen + blueBodyLen / 2);
        const blueBodyGeo = new THREE.CylinderGeometry(r * 0.91, r * 0.89, blueBodyLen, 24);
        blueBodyGeo.rotateX(Math.PI / 2);
        const blueBody = new THREE.Mesh(blueBodyGeo, switchMats.blueBody);
        blueBody.position.set(0, 0, blueCenterZ);
        blueBody.userData.exportable = false;
        swGroup.add(blueBody);

        const innerCoreGeo = new THREE.CylinderGeometry(r * 0.60, r * 0.60, blueBodyLen * 0.8, 16);
        innerCoreGeo.rotateX(Math.PI / 2);
        const innerCore = new THREE.Mesh(innerCoreGeo, switchMats.innerCore);
        innerCore.position.set(0, 0, blueCenterZ + 0.5);
        innerCore.userData.exportable = false;
        swGroup.add(innerCore);

        // 8. 5x Silver-plated flat solder/quick-connect blade terminal pins
        const pinLen = Math.max(5.8, r * 0.62);
        const pinZ = -(t + barrelLen + blueBodyLen + pinLen / 2 - 0.4);
        const pinW = Math.max(2.0, r * 0.24);
        const pinT = Math.max(0.55, r * 0.062);
        const pinGeo = new THREE.BoxGeometry(pinW, pinT, pinLen);

        const pinLayout: Array<{ x: number; y: number; rotZ: number }> = [
          { x: -r * 0.54, y: 0, rotZ: Math.PI / 2 }, // LED +
          { x: r * 0.54, y: 0, rotZ: Math.PI / 2 }, // LED -
          { x: 0, y: r * 0.38, rotZ: 0 }, // Common (C)
          { x: -r * 0.25, y: -r * 0.34, rotZ: 0 }, // NO
          { x: r * 0.25, y: -r * 0.34, rotZ: 0 }, // NC
        ];
        for (const p of pinLayout) {
          const pin = new THREE.Mesh(pinGeo, mats.chrome);
          pin.position.set(p.x, p.y, pinZ);
          pin.rotation.z = p.rotZ;
          pin.userData.exportable = false;
          swGroup.add(pin);
        }

        faceGroup.add(swGroup);
      }

      // Subtle recessed internal cooling fan impeller behind the opening (leaves the cutout & 4 corner bolt holes fully clear!)
      for (const f of fans) {
        const rad = f.diameter / 2;
        const fanSub = new THREE.Group();
        fanSub.position.set(f.x, f.y, -(t + 10));

        const hubGeo = new THREE.CylinderGeometry(rad * 0.28, rad * 0.28, 12, 20);
        hubGeo.rotateX(Math.PI / 2);
        const hub = new THREE.Mesh(hubGeo, mats.darkPlastic);
        hub.userData.exportable = false;
        fanSub.add(hub);

        const bladeCount = 7;
        const bladeGeo = new THREE.BoxGeometry(rad * 0.72, rad * 0.22, 2.2);
        for (let b = 0; b < bladeCount; b++) {
          const angle = (b / bladeCount) * Math.PI * 2;
          const bladeHolder = new THREE.Group();
          bladeHolder.rotation.z = angle;
          const blade = new THREE.Mesh(bladeGeo, mats.darkPlastic);
          blade.position.set(rad * 0.52, 0, 0);
          blade.rotation.x = 0.42;
          blade.userData.exportable = false;
          bladeHolder.add(blade);
          fanSub.add(bladeHolder);
        }

        faceGroup.add(fanSub);
      }

      hardwareGroup.add(faceGroup);
    }

    root.add(hardwareGroup);
  }

  return root;
}

/**
 * Extracts all exportable CAD solid meshes from a built Three.js Group
 * into a flat triangle buffer in exact 1:1 millimeter coordinates.
 */
export function extractTriangleMeshData(group: THREE.Group): TriangleMeshData {
  group.updateMatrixWorld(true);

  let totalTriangles = 0;
  const exportMeshes: THREE.Mesh[] = [];

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData.exportable === true) {
      const geo = obj.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) return;
      const index = geo.getIndex();
      const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
      if (triCount > 0) {
        totalTriangles += triCount;
        exportMeshes.push(obj);
      }
    }
  });

  const vertices = new Float32Array(totalTriangles * 9);
  const normals = new Float32Array(totalTriangles * 3);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  let vOffset = 0;
  let nOffset = 0;

  for (const mesh of exportMeshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    const index = geo.getIndex();
    const matrix = mesh.matrixWorld;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(matrix);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(matrix);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(matrix);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      n.crossVectors(e1, e2);
      const len = n.length();
      if (len > 1e-8) {
        n.divideScalar(len);
      } else {
        n.set(0, 0, 1);
      }

      vertices[vOffset++] = vA.x;
      vertices[vOffset++] = vA.y;
      vertices[vOffset++] = vA.z;
      vertices[vOffset++] = vB.x;
      vertices[vOffset++] = vB.y;
      vertices[vOffset++] = vB.z;
      vertices[vOffset++] = vC.x;
      vertices[vOffset++] = vC.y;
      vertices[vOffset++] = vC.z;

      normals[nOffset++] = n.x;
      normals[nOffset++] = n.y;
      normals[nOffset++] = n.z;

      for (const v of [vA, vB, vC]) {
        if (v.x < minX) minX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.z < minZ) minZ = v.z;
        if (v.x > maxX) maxX = v.x;
        if (v.y > maxY) maxY = v.y;
        if (v.z > maxZ) maxZ = v.z;
      }
    }
  }

  return {
    vertices,
    normals,
    triangleCount: totalTriangles,
    boundsMin: totalTriangles > 0 ? [minX, minY, minZ] : [0, 0, 0],
    boundsMax: totalTriangles > 0 ? [maxX, maxY, maxZ] : [0, 0, 0],
  };
}

/**
 * Extracts each exportable CAD solid mesh as an independent watertight NamedSolidMesh
 * in exact 1:1 millimeter world coordinates so STEP AP214 produces clean multi-body
 * MANIFOLD_SOLID_BREP solids for SolidWorks, Fusion 360, Inventor, and FreeCAD.
 */
export function extractSolidBodies(group: THREE.Group): NamedSolidMesh[] {
  group.updateMatrixWorld(true);
  const bodies: NamedSolidMesh[] = [];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData.exportable !== true) return;
    const geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
    if (triCount <= 0) return;

    const vertices = new Float32Array(triCount * 9);
    const normals = new Float32Array(triCount * 3);
    const matrix = obj.matrixWorld;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    let vOffset = 0;
    let nOffset = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(matrix);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(matrix);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(matrix);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      n.crossVectors(e1, e2);
      const len = n.length();
      if (len > 1e-8) {
        n.divideScalar(len);
      } else {
        n.set(0, 0, 1);
      }

      vertices[vOffset++] = vA.x;
      vertices[vOffset++] = vA.y;
      vertices[vOffset++] = vA.z;
      vertices[vOffset++] = vB.x;
      vertices[vOffset++] = vB.y;
      vertices[vOffset++] = vB.z;
      vertices[vOffset++] = vC.x;
      vertices[vOffset++] = vC.y;
      vertices[vOffset++] = vC.z;

      normals[nOffset++] = n.x;
      normals[nOffset++] = n.y;
      normals[nOffset++] = n.z;

      for (const v of [vA, vB, vC]) {
        if (v.x < minX) minX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.z < minZ) minZ = v.z;
        if (v.x > maxX) maxX = v.x;
        if (v.y > maxY) maxY = v.y;
        if (v.z > maxZ) maxZ = v.z;
      }
    }

    const localBrep = obj.userData.analyticBrep as AnalyticBrepSolid | undefined;
    const worldBrep = localBrep ? transformAnalyticBrepSolid(localBrep, matrix) : undefined;

    bodies.push({
      name: obj.name || `Solid_${bodies.length + 1}`,
      mesh: {
        vertices,
        normals,
        triangleCount: triCount,
        boundsMin: [minX, minY, minZ],
        boundsMax: [maxX, maxY, maxZ],
      },
      analyticBrep: worldBrep,
    });
  });

  return bodies;
}

export function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry?.dispose();
      const mat = child.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
          m.dispose();
        });
      } else if (mat) {
        if ('map' in mat && mat.map) (mat.map as THREE.Texture).dispose();
        mat.dispose();
      }
    }
  });
}

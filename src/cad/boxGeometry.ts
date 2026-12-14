import * as THREE from 'three';
import { buildOrganizerBoxAnalyticBrep } from './boxAnalyticBrep';
import { buildBoxDecorationParts, getBoxWallTransform } from './boxDecorations';
import {
  addCadMesh,
  createDefaultMaterials,
  sampleRoundedRectCCW,
  type BuildMaterials,
} from './geometryMaterials';
import { BOX_MAX_DIM_MM } from './presets';
import { dedupeLoop2D, triangulateCCW } from './triangulation';
import { clampNum, computeBoxLayout } from './validation';
import type { MaterialFinishId, OrganizerBoxParams } from './types';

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
export interface BuildBoxOptions {
  customMaterials?: BuildMaterials;
  includeAnalyticBrep?: boolean;
  includeEdges?: boolean;
}

export function buildOrganizerBoxGroup(
  params: OrganizerBoxParams,
  materialId: MaterialFinishId,
  optionsOrMaterials?: BuildMaterials | BuildBoxOptions,
): THREE.Group {
  const isLegacyMaterials =
    optionsOrMaterials !== undefined && 'primary' in optionsOrMaterials;
  const opts: BuildBoxOptions = isLegacyMaterials
    ? { customMaterials: optionsOrMaterials }
    : (optionsOrMaterials ?? {});
  const includeAnalyticBrep = opts.includeAnalyticBrep ?? true;
  const includeEdges = opts.includeEdges ?? true;

  const mats = opts.customMaterials ?? createDefaultMaterials(materialId);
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

  const monolithicBrep = includeAnalyticBrep
    ? buildOrganizerBoxAnalyticBrep(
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
      )
    : undefined;

  addCadMesh(root, monolithicGeo, mats.primary, mats.edgeLine, {
    name: 'box_monolithic_body',
    exportable: true,
    showEdges: includeEdges,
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
        showEdges: includeEdges,
        edgeThreshold: 44,
      });
    }

    root.add(wallGroup);
  });

  return root;
}

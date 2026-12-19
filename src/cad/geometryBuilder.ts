import * as THREE from 'three';
import { transformAnalyticBrepSolid } from './analyticBrep';
import {
  buildDoorLeafAnalyticBrep,
  buildFiveSidedCabinetAnalyticBrep,
} from './analyticBrepBuilders';
import { createThickDoorLeafGeometry } from './doorGeometry';
import {
  addCadMesh,
  createDefaultMaterials,
  createHmiScreenTexture,
  createRectHolePath,
  type BuildMaterials,
} from './geometryMaterials';
import { CABINET_FACE_ORDER } from './presets';
import { dedupeLoop2D, triangulateCCW } from './triangulation';
import { clampNum, computeEnclosureLayout, resolveRearDoorConfig } from './validation';
import type {
  CabinetFaceId,
  EnclosureParams,
  Hole2D,
  MaterialFinishId,
  RectCutout2D,
} from './types';

export type { BuildMaterials } from './geometryMaterials';
export { buildOrganizerBoxGroup, type BuildBoxOptions } from './boxGeometry';
export {
  disposeObject3D,
  extractSolidBodies,
  extractTriangleMeshData,
} from './meshExtract';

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
    case 'rear':
      origin = new THREE.Vector3(0, H / 2, zRear);
      uAxis = new THREE.Vector3(-1, 0, 0);
      vAxis = new THREE.Vector3(0, 1, 0);
      nAxis = new THREE.Vector3(0, 0, -1);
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
 *   cutouts on ALL 6 faces including the hinged Rear Door
 * - Thick folded-pan rear hinged door separated by a crisp 2 mm perimeter reveal gap
 * - Configurable Single / Double / Auto (>500 mm) / None rear door mode, hinge side, and handle style
 * - Concealed internal hinges mounted strictly INSIDE the cabinet
 */
export function buildElectricalEnclosureGroup(
  params: EnclosureParams,
  materialId: MaterialFinishId,
  options: {
    showPreviewHardware?: boolean;
    customMaterials?: BuildMaterials;
    includeAnalyticBrep?: boolean;
    includeEdges?: boolean;
  } = {},
): THREE.Group {
  const mats = options.customMaterials ?? createDefaultMaterials(materialId);
  const layout = computeEnclosureLayout(params, materialId);
  const showHardware = options.showPreviewHardware ?? true;
  const includeAnalyticBrep = options.includeAnalyticBrep ?? true;
  const includeEdges = options.includeEdges ?? true;

  const root = new THREE.Group();
  root.name = 'electrical_enclosure_root';

  const W = Math.max(100, params.width);
  const H = Math.max(100, params.height);
  const D = Math.max(80, params.depth);
  const t = clampNum(params.wallThickness, 1.0, 12);
  const doorGap = 2.0;
  const centerGap = 2.0;
  const doorT = clampNum(params.rearCoverThickness, 2.0, Math.min(45, D * 0.35));
  const rearCfg = resolveRearDoorConfig(params);
  const hasRearDoor = rearCfg.hasDoor;
  const isDoubleDoor = rearCfg.isDoubleDoor;

  const zFront = D / 2;
  const frontInnerZ = zFront - t;
  const rearBodyZ = hasRearDoor ? -D / 2 + doorT + doorGap : -D / 2;
  const bodyDepth = Math.max(20, zFront - rearBodyZ);
  const sideDepth = Math.max(20, frontInnerZ - rearBodyZ);
  const innerH = Math.max(10, H - 2 * t);

  const edgeFillet = clampNum(
    params.edgeFillet ?? 2.0,
    0,
    Math.min(12, W * 0.12, H * 0.12, bodyDepth * 0.18),
  );

  // --- 1. PROTRUDING SEALING LIP & CUTOUT CONTOURS ACROSS ALL 6 FACES (5 BODY + REAR DOOR) ---
  const gasketThick = clampNum(Math.min(6.0, doorT - t - 2.5), 2.5, 6.0);
  const zGasketFace = -D / 2 + t + 0.15 + gasketThick;
  const rawLipProj = rearBodyZ - (zGasketFace + 0.35);
  const lipProtrusion = hasRearDoor
    ? clampNum(rawLipProj, 0, Math.max(0, doorT + doorGap - t - 3.0))
    : 0;
  const useGutter = hasRearDoor && bodyDepth >= 45 && W >= 120 && H >= 120 && lipProtrusion >= 2.0;
  const gWidth = useGutter ? clampNum(Math.min(18.5, W * 0.065, H * 0.065), 13.5, 18.5) : 0;
  const lipT = useGutter ? clampNum(Math.max(2.6, t), 2.6, 4.2) : 0;
  const rearGutterMargin = useGutter ? t + 3 : 0;
  const safeMargin = Math.max(t + 3, edgeFillet + 2.5);
  const faceHoleContours: Record<CabinetFaceId, THREE.Vector2[][]> = {
    front: [],
    rear: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };

  const acceptedRectsByFace: Record<CabinetFaceId, RectCutout2D[]> = {
    front: [],
    rear: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const acceptedHolesByFace: Record<CabinetFaceId, Hole2D[]> = {
    front: [],
    rear: [],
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
  const bodyBrep = includeAnalyticBrep
    ? buildFiveSidedCabinetAnalyticBrep({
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
      })
    : undefined;
  addCadMesh(root, bodyGeo, mats.primary, mats.edgeLine, {
    name: 'enclosure_monolithic_body',
    exportable: true,
    showEdges: includeEdges,
    edgeThreshold: 24,
    analyticBrep: bodyBrep,
  });

  // --- 2. REALISTIC MISUMI / TAKIGEN B-1057-1 / B-1075 CORNER LIFT-OFF CABINET HINGES ---
  // Coaxially aligned on the exact non-interference outer-corner pin axis (pivotX, hy, hingePivotZ)
  // centered in the 2 mm door-to-body reveal gap, just outside |x| = W/2:
  //   - Stationary cabinet bracket bolts flush to cabinet outer sidewall (z >= rearBodyZ + 1.5)
  //   - Upper & lower stationary clevis knuckles sit at dy = ±13.5 mm
  //   - Rotating door center knuckle sits strictly in the middle band (dy = 0) and mounts flush
  //     on the door outer side return (local z <= -doorGap/2 - 0.8)
  // Mathematically guarantees ZERO clipping/overlap between cabinet body, sealing lip, door pan,
  // stationary hinge, and rotating hinge leaf across 0°..115° and ALL door thicknesses (4..40 mm).
  const hingeYs = H >= 340 ? [H * 0.18, H * 0.5, H * 0.82] : [H * 0.24, H * 0.76];
  const knuckleR = clampNum(doorT * 0.16, 2.2, 3.3);
  const pinOutX = knuckleR + 0.5;
  const pinOffsetZ = doorT + doorGap / 2;
  const hingePivotZ = -D / 2 + pinOffsetZ; // = rearBodyZ - doorGap / 2
  const hingePlateH = 48;
  const hingePlateT = 2.4;
  const bodyPlateDepth = Math.min(20, Math.max(10, sideDepth * 0.22));
  const doorPlateDepth = clampNum(doorT - t - 2.2, 3.2, 17.5);
  const doorFlangeH = 38;
  const bodyArmZLen = Math.max(3.0, doorGap / 2 + 2.5);
  const doorArmZLen = Math.max(2.4, doorGap / 2 + 1.8);

  // Lazily allocate MISUMI/TAKIGEN B-1057-1 hinge geometries & materials ONLY when showHardware is true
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
        const baseSidePlateGeo = new THREE.BoxGeometry(hingePlateT, hingePlateH, bodyPlateDepth);
        const clevisArmGeo = new THREE.BoxGeometry(
          Math.max(2.6, pinOutX - hingePlateT * 0.25),
          9.4,
          bodyArmZLen,
        );
        const bodyKnuckleGeo = new THREE.CylinderGeometry(knuckleR, knuckleR, 10.4, 18);
        const pinShaftGeo = new THREE.CylinderGeometry(knuckleR * 0.56, knuckleR * 0.56, 48, 16);
        const pinCapGeo = new THREE.CylinderGeometry(knuckleR * 0.92, knuckleR * 0.92, 4.0, 16);
        const circlipGeo = new THREE.CylinderGeometry(knuckleR * 0.88, knuckleR * 0.88, 1.5, 16);
        const washerGeo = new THREE.CylinderGeometry(knuckleR + 0.3, knuckleR + 0.3, 1.2, 18);

        const screwWasherGeo = new THREE.CylinderGeometry(3.5, 3.5, 0.8, 14);
        screwWasherGeo.rotateZ(Math.PI / 2);
        const screwHeadGeo = new THREE.CylinderGeometry(2.6, 2.6, 2.0, 14);
        screwHeadGeo.rotateZ(Math.PI / 2);
        const screwHexGeo = new THREE.CylinderGeometry(1.3, 1.3, 2.2, 6);
        screwHexGeo.rotateZ(Math.PI / 2);

        const doorKnuckleGeo = new THREE.CylinderGeometry(knuckleR + 0.05, knuckleR + 0.05, 13.4, 18);
        const doorFlangeGeo = new THREE.BoxGeometry(hingePlateT, doorFlangeH, doorPlateDepth);
        const doorArmGeo = new THREE.BoxGeometry(
          Math.max(2.6, pinOutX - hingePlateT * 0.25),
          13.0,
          doorArmZLen,
        );
        const doorScrewHeadGeo = new THREE.CylinderGeometry(
          Math.min(2.5, doorPlateDepth * 0.36),
          Math.min(2.5, doorPlateDepth * 0.36),
          1.8,
          14,
        );
        doorScrewHeadGeo.rotateZ(Math.PI / 2);

        return {
          brassWasherMat,
          screwSocketMat,
          baseSidePlateGeo,
          clevisArmGeo,
          bodyKnuckleGeo,
          pinShaftGeo,
          pinCapGeo,
          circlipGeo,
          washerGeo,
          screwWasherGeo,
          screwHeadGeo,
          screwHexGeo,
          doorKnuckleGeo,
          doorFlangeGeo,
          doorArmGeo,
          doorScrewHeadGeo,
        };
      })()
    : null;

  const addMisumiCabinetHinge = (side: 'left' | 'right', hy: number, idx: number) => {
    if (!hingeAssets) return;
    const sign = side === 'left' ? -1 : 1;
    const pivotX = sign * (W / 2 + pinOutX);
    const bodyPlateX = sign * (W / 2 + hingePlateT / 2 + 0.08);
    const bodyPlateStartZ = rearBodyZ + 1.5;
    const bodyPlateCenterZ = bodyPlateStartZ + bodyPlateDepth / 2;

    const hGroup = new THREE.Group();
    hGroup.name = `internal_hinge_${side}_body_${idx + 1}`;

    // 1. Stamped SUS304 cabinet mounting plate seated flush on outer cabinet sidewall (z >= rearBodyZ + 1.5)
    const basePlate = new THREE.Mesh(hingeAssets.baseSidePlateGeo, mats.hingeMetal);
    basePlate.position.set(bodyPlateX, hy, bodyPlateCenterZ);
    basePlate.userData.exportable = false;
    hGroup.add(basePlate);

    // 2. 2x M5 Stainless Socket-Head Mounting Screws + Washers on outer cabinet plate
    const screwZ = bodyPlateStartZ + bodyPlateDepth * 0.56;
    for (const dy of [-15.5, 15.5]) {
      const sw = new THREE.Mesh(hingeAssets.screwWasherGeo, mats.fastener);
      sw.position.set(bodyPlateX + sign * (hingePlateT / 2 + 0.4), hy + dy, screwZ);
      sw.userData.exportable = false;
      hGroup.add(sw);

      const sh = new THREE.Mesh(hingeAssets.screwHeadGeo, mats.chrome);
      sh.position.set(bodyPlateX + sign * (hingePlateT / 2 + 1.4), hy + dy, screwZ);
      sh.userData.exportable = false;
      hGroup.add(sh);

      const hex = new THREE.Mesh(hingeAssets.screwHexGeo, hingeAssets.screwSocketMat);
      hex.position.set(bodyPlateX + sign * (hingePlateT / 2 + 1.45), hy + dy, screwZ);
      hex.userData.exportable = false;
      hGroup.add(hex);
    }

    // 3. Dual Upper & Lower Clevis Arms + Rolled Barrel Knuckles coaxially on (pivotX, hingePivotZ)
    const armCenterX = sign * (W / 2 + (hingePlateT + pinOutX) * 0.5);
    const armCenterZ = (bodyPlateStartZ + hingePivotZ) / 2;
    for (const dy of [-13.5, 13.5]) {
      const arm = new THREE.Mesh(hingeAssets.clevisArmGeo, mats.hingeMetal);
      arm.position.set(armCenterX, hy + dy, armCenterZ);
      arm.userData.exportable = false;
      hGroup.add(arm);

      const knuckle = new THREE.Mesh(hingeAssets.bodyKnuckleGeo, mats.hingeMetal);
      knuckle.position.set(pivotX, hy + dy, hingePivotZ);
      knuckle.userData.exportable = false;
      hGroup.add(knuckle);
    }

    // 4. 2x Brass Anti-Friction Thrust Washers separating stationary knuckles from door center knuckle
    for (const dy of [-7.5, 7.5]) {
      const thrust = new THREE.Mesh(hingeAssets.washerGeo, hingeAssets.brassWasherMat);
      thrust.position.set(pivotX, hy + dy, hingePivotZ);
      thrust.userData.exportable = false;
      hGroup.add(thrust);
    }

    // 5. Coaxial SUS304 Lift-Off Pin + Top Cap + Bottom Circlip
    const pin = new THREE.Mesh(hingeAssets.pinShaftGeo, mats.chrome);
    pin.position.set(pivotX, hy, hingePivotZ);
    pin.userData.exportable = false;
    hGroup.add(pin);

    const pinCap = new THREE.Mesh(hingeAssets.pinCapGeo, mats.chrome);
    pinCap.position.set(pivotX, hy + 23.2, hingePivotZ);
    pinCap.userData.exportable = false;
    hGroup.add(pinCap);

    const circlip = new THREE.Mesh(hingeAssets.circlipGeo, hingeAssets.screwSocketMat);
    circlip.position.set(pivotX, hy - 21.5, hingePivotZ);
    circlip.userData.exportable = false;
    hGroup.add(circlip);

    root.add(hGroup);
  };

  const singleDoorWorldHingeSide: 'left' | 'right' =
    rearCfg.hingeSide === 'left' ? 'right' : 'left';

  if (showHardware && hasRearDoor) {
    hingeYs.forEach((hy, idx) => {
      if (isDoubleDoor) {
        addMisumiCabinetHinge('left', hy, idx);
        addMisumiCabinetHinge('right', hy, idx);
      } else {
        addMisumiCabinetHinge(singleDoorWorldHingeSide, hy, idx);
      }
    });
  }

  // Helper: Configurable Rear Door Handle / Latch Hardware (preview only, never exported)
  const addDoorHandleHardware = (
    pivot: THREE.Group,
    hx: number,
    hy: number,
    outerZ: number,
    innerZ: number,
    leverDirX: number,
    namePrefix: string,
  ) => {
    if (rearCfg.handleType === 'none') return;

    const handleGroup = new THREE.Group();
    handleGroup.name = namePrefix;

    if (rearCfg.handleType === 't_handle') {
      // MISUMI / IMAO Industrial Chrome T-Handle Compression Latch with EPDM Gasket
      const gasketGeo = new THREE.CylinderGeometry(20.5, 20.5, 1.4, 24);
      gasketGeo.rotateX(Math.PI / 2);
      const gasket = new THREE.Mesh(gasketGeo, mats.gasket);
      gasket.position.set(hx, hy, outerZ - 0.6);
      gasket.userData.exportable = false;
      handleGroup.add(gasket);

      const cupGeo = new THREE.CylinderGeometry(18, 19.2, 3.4, 24);
      cupGeo.rotateX(Math.PI / 2);
      const cup = new THREE.Mesh(cupGeo, mats.chrome);
      cup.position.set(hx, hy, outerZ - 2.2);
      cup.userData.exportable = false;
      handleGroup.add(cup);

      const recessGeo = new THREE.CylinderGeometry(14, 14, 1.6, 24);
      recessGeo.rotateX(Math.PI / 2);
      const recess = new THREE.Mesh(recessGeo, mats.darkPlastic);
      recess.position.set(hx, hy, outerZ - 3.6);
      recess.userData.exportable = false;
      handleGroup.add(recess);

      const stemGeo = new THREE.CylinderGeometry(5.2, 5.6, 17, 18);
      stemGeo.rotateX(Math.PI / 2);
      const stem = new THREE.Mesh(stemGeo, mats.chrome);
      stem.position.set(hx, hy, outerZ - 11.5);
      stem.userData.exportable = false;
      handleGroup.add(stem);

      const tBarGeo = new THREE.BoxGeometry(64, 11.5, 9.5);
      const tBar = new THREE.Mesh(tBarGeo, mats.chrome);
      tBar.position.set(hx, hy, outerZ - 20.5);
      tBar.userData.exportable = false;
      handleGroup.add(tBar);

      // End caps + dust-proof keyhole on T-handle center
      const keyCoreGeo = new THREE.CylinderGeometry(4.2, 4.2, 1.2, 16);
      keyCoreGeo.rotateX(Math.PI / 2);
      const keyCore = new THREE.Mesh(keyCoreGeo, mats.hingeMetal);
      keyCore.position.set(hx, hy, outerZ - 25.4);
      keyCore.userData.exportable = false;
      handleGroup.add(keyCore);
    } else if (rearCfg.handleType === 'cam_lock') {
      // TAKIGEN C-193-1-TAK60 Waterproof Chrome Cylinder Cam Lock (MISUMI Thailand)
      const oRingGeo = new THREE.TorusGeometry(14.6, 1.0, 10, 26);
      const oRing = new THREE.Mesh(oRingGeo, mats.gasket);
      oRing.position.set(hx, hy, outerZ - 0.6);
      oRing.userData.exportable = false;
      handleGroup.add(oRing);

      const flangeGeo = new THREE.CylinderGeometry(13.2, 14.4, 3.0, 26);
      flangeGeo.rotateX(Math.PI / 2);
      const flange = new THREE.Mesh(flangeGeo, mats.chrome);
      flange.position.set(hx, hy, outerZ - 1.7);
      flange.userData.exportable = false;
      handleGroup.add(flange);

      const coreGeo = new THREE.CylinderGeometry(9.0, 9.2, 3.8, 22);
      coreGeo.rotateX(Math.PI / 2);
      const core = new THREE.Mesh(coreGeo, mats.hingeMetal);
      core.position.set(hx, hy, outerZ - 3.0);
      core.userData.exportable = false;
      handleGroup.add(core);

      // Dust-proof stainless shutter + key slot
      const shutterGeo = new THREE.CylinderGeometry(6.8, 6.8, 0.8, 18);
      shutterGeo.rotateX(Math.PI / 2);
      const shutter = new THREE.Mesh(shutterGeo, mats.chrome);
      shutter.position.set(hx, hy, outerZ - 5.0);
      shutter.userData.exportable = false;
      handleGroup.add(shutter);

      const slotGeo = new THREE.BoxGeometry(8.5, 1.8, 1.0);
      const slot = new THREE.Mesh(slotGeo, mats.darkPlastic);
      slot.position.set(hx, hy, outerZ - 5.2);
      slot.userData.exportable = false;
      handleGroup.add(slot);
    } else {
      // TAKIGEN A-446-3-1 Slim Flat Waterproof Swing Handle (MISUMI Thailand)
      const sealGeo = new THREE.BoxGeometry(30, 108, 1.4);
      const seal = new THREE.Mesh(sealGeo, mats.gasket);
      seal.position.set(hx, hy, outerZ - 0.6);
      seal.userData.exportable = false;
      handleGroup.add(seal);

      const bezelGeo = new THREE.BoxGeometry(27, 104, 3.4);
      const bezel = new THREE.Mesh(bezelGeo, mats.darkPlastic);
      bezel.position.set(hx, hy, outerZ - 2.4);
      bezel.userData.exportable = false;
      handleGroup.add(bezel);

      const pocketGeo = new THREE.BoxGeometry(19, 88, 1.6);
      const pocket = new THREE.Mesh(pocketGeo, mats.hingeMetal);
      pocket.position.set(hx, hy, outerZ - 3.8);
      pocket.userData.exportable = false;
      handleGroup.add(pocket);

      // Upper TAK60 chrome cylinder lock with dust-proof shutter
      const lockCollarGeo = new THREE.CylinderGeometry(7.2, 7.6, 3.2, 20);
      lockCollarGeo.rotateX(Math.PI / 2);
      const lockCollar = new THREE.Mesh(lockCollarGeo, mats.chrome);
      lockCollar.position.set(hx, hy + 28, outerZ - 5.0);
      lockCollar.userData.exportable = false;
      handleGroup.add(lockCollar);

      const keySlotGeo = new THREE.BoxGeometry(7.0, 1.6, 0.8);
      const keySlot = new THREE.Mesh(keySlotGeo, mats.darkPlastic);
      keySlot.position.set(hx, hy + 28, outerZ - 6.7);
      keySlot.userData.exportable = false;
      handleGroup.add(keySlot);

      // Flush-seated contoured matte-satin swing handle paddle + pivot boss
      const pivotBossGeo = new THREE.BoxGeometry(14, 14, 7.5);
      const pivotBoss = new THREE.Mesh(pivotBossGeo, mats.chrome);
      pivotBoss.position.set(hx, hy - 34, outerZ - 6.2);
      pivotBoss.userData.exportable = false;
      handleGroup.add(pivotBoss);

      const paddleGeo = new THREE.BoxGeometry(14.5, 58, 5.2);
      const paddle = new THREE.Mesh(paddleGeo, mats.chrome);
      paddle.position.set(hx, hy - 8, outerZ - 7.4);
      paddle.userData.exportable = false;
      handleGroup.add(paddle);

      // Finger pull lip at top of paddle
      const pullLipGeo = new THREE.BoxGeometry(14.5, 7, 3.2);
      const pullLip = new THREE.Mesh(pullLipGeo, mats.darkPlastic);
      pullLip.position.set(hx, hy + 18, outerZ - 8.6);
      pullLip.userData.exportable = false;
      handleGroup.add(pullLip);
    }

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

  // Track rear door pivots + their leaf-local hardware so PLC/switches/fans rotate WITH the hinged door
  const rearLeafHardwareTargets: Array<{
    pivot: THREE.Group;
    localCenterX: number;
    plcs: RectCutout2D[];
    switches: Hole2D[];
    fans: Hole2D[];
  }> = [];

  // --- 3. THICK FOLDED-PAN REAR DOOR(S) WITH ASTRAGAL / NOTCHED OVERLAP, CUTOUTS & PU GASKET ---
  // Pivot is positioned EXACTLY on the coaxial MISUMI hinge pin axis (pivotX, 0, hingePivotZ)
  const addDoorLeaf = (
    side: 'single' | 'left' | 'right',
    leafW: number,
    worldHingeSide: 'left' | 'right',
  ) => {
    const isRight = worldHingeSide === 'right';
    const pivot = new THREE.Group();
    pivot.name = isRight ? 'rear_door_right_pivot' : 'rear_door_left_pivot';
    const pivotX = isRight ? W / 2 + pinOutX : -W / 2 - pinOutX;
    const pivotZ = hingePivotZ;
    pivot.position.set(pivotX, 0, pivotZ);

    // When viewed from rear (-Z looking toward +Z):
    // - 'right' (+X side) is on viewer's LEFT -> integral astragal rebate + top/bottom stop blocks
    // - 'left' (-X side) is on viewer's RIGHT -> overlapping pan with top/bottom relief notches
    const centerStyle: 'plain' | 'astragal' | 'overlap_notch' =
      side === 'single' ? 'plain' : side === 'right' ? 'astragal' : 'overlap_notch';

    // Partition accepted rear-face cutouts onto this door leaf in leaf-local (u, v) coordinates
    const leafCenterU =
      side === 'single' ? 0 : side === 'right' ? -(centerGap / 2 + leafW / 2) : centerGap / 2 + leafW / 2;
    const doorPanWall = clampNum(t, 1.2, Math.min(doorT * 0.35, leafW * 0.15));
    const leafEffFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.32));
    const leafSafeEdge = Math.max(doorPanWall + 2.5, leafEffFillet + 2.0);
    const leafMinU = -leafW / 2 + leafSafeEdge;
    const leafMaxU = leafW / 2 - leafSafeEdge;
    const leafMinV = -H / 2 + leafSafeEdge;
    const leafMaxV = H / 2 - leafSafeEdge;

    const leafRects: RectCutout2D[] = [];
    const leafHoles: Hole2D[] = [];
    const leafContours: THREE.Vector2[][] = [];

    for (const r of acceptedRectsByFace.rear) {
      const lu = r.centerX - leafCenterU;
      const lLeft = lu - r.width / 2;
      const lRight = lu + r.width / 2;
      if (lLeft > leafMinU && lRight < leafMaxU && r.bottom > leafMinV && r.top < leafMaxV) {
        leafRects.push({
          ...r,
          centerX: lu,
          left: lLeft,
          right: lRight,
        });
        leafContours.push(sampleRectHoleCW(lu, r.centerY, r.width, r.height, r.cornerRadius, 4));
      }
    }
    for (const h of acceptedHolesByFace.rear) {
      const lu = h.x - leafCenterU;
      const rad = h.diameter / 2;
      if (
        lu - rad > leafMinU &&
        lu + rad < leafMaxU &&
        h.y - rad > leafMinV &&
        h.y + rad < leafMaxV
      ) {
        leafHoles.push({ ...h, x: lu });
        const circleSegs = h.kind === 'fan' ? 32 : h.kind === 'fan_bolt' ? 14 : 24;
        leafContours.push(sampleCircleHoleCW(lu, h.y, rad, circleSegs));
      }
    }

    const doorGeo = createThickDoorLeafGeometry(
      leafW,
      H,
      doorT,
      t,
      edgeFillet,
      centerStyle,
      (w, h, depth, panT, fillet, frontHoleContours) =>
        createMonolithicFiveSidedCabinetGeometry(
          w,
          h,
          0,
          depth,
          panT,
          { front: frontHoleContours, rear: [], left: [], right: [], top: [], bottom: [] },
          fillet,
          false,
        ),
      leafContours,
    );
    const localCenterX = isRight ? -(leafW / 2 + pinOutX) : leafW / 2 + pinOutX;
    doorGeo.translate(localCenterX, 0, -pinOffsetZ);

    const doorName =
      side === 'single'
        ? 'enclosure_rear_door'
        : side === 'left'
          ? 'enclosure_rear_door_left'
          : 'enclosure_rear_door_right';

    const doorBrep = includeAnalyticBrep
      ? transformAnalyticBrepSolid(
          buildDoorLeafAnalyticBrep(
            leafW,
            H,
            doorT,
            t,
            edgeFillet,
            centerStyle,
            leafRects,
            leafHoles,
          ),
          new THREE.Matrix4().makeTranslation(localCenterX, 0, -pinOffsetZ),
        )
      : undefined;

    addCadMesh(pivot, doorGeo, mats.rearCover, mats.edgeLine, {
      name: doorName,
      exportable: params.includeRearCoverInExport,
      showEdges: includeEdges,
      edgeThreshold: 24,
      analyticBrep: doorBrep,
    });

    // Door-side preview hardware (TAKIGEN B-1057-1 outer-corner door hinge leaf, PU gasket, handle, door equipment)
    if (showHardware && hingeAssets) {
      const wallSideSign = isRight ? 1 : -1;
      // Door outer hinge sidewall sits at local x = -wallSideSign * pinOutX; mount door plate flush outside it
      const doorFlangeCenterX = -wallSideSign * (pinOutX - hingePlateT / 2 - 0.08);
      const doorPlateEndZ = -(doorGap / 2 + 0.8);
      const doorFlangeCenterZ = doorPlateEndZ - doorPlateDepth / 2;
      const doorArmCenterX = -wallSideSign * ((pinOutX - hingePlateT * 0.5) * 0.5);
      const doorArmCenterZ = doorPlateEndZ * 0.5;

      hingeYs.forEach((hy, idx) => {
        const dLeafGroup = new THREE.Group();
        dLeafGroup.name = `internal_hinge_${side}_door_leaf_${idx + 1}`;

        // Center barrel knuckle strictly coaxial with stationary pin at (0, hy, 0)
        const centerKnuckle = new THREE.Mesh(hingeAssets.doorKnuckleGeo, mats.hingeMetal);
        centerKnuckle.position.set(0, hy, 0);
        centerKnuckle.userData.exportable = false;
        dLeafGroup.add(centerKnuckle);

        // Middle-band bridging arm strictly between dy = ±6.5 mm (never touches stationary ±13.5 mm arms!)
        const arm = new THREE.Mesh(hingeAssets.doorArmGeo, mats.hingeMetal);
        arm.position.set(doorArmCenterX, hy, doorArmCenterZ);
        arm.userData.exportable = false;
        dLeafGroup.add(arm);

        // Door-side vertical mounting plate bolted flush to outer return skirt of door pan
        const dFlange = new THREE.Mesh(hingeAssets.doorFlangeGeo, mats.hingeMetal);
        dFlange.position.set(doorFlangeCenterX, hy, doorFlangeCenterZ);
        dFlange.userData.exportable = false;
        dLeafGroup.add(dFlange);

        // 2x M5 Stainless Mounting Screws securing door hinge flange
        for (const dy of [-12.5, 12.5]) {
          const screw = new THREE.Mesh(hingeAssets.doorScrewHeadGeo, mats.chrome);
          screw.position.set(
            doorFlangeCenterX + wallSideSign * (hingePlateT / 2 + 0.9),
            hy + dy,
            doorFlangeCenterZ,
          );
          screw.userData.exportable = false;
          dLeafGroup.add(screw);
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

      // Configurable Rear Door Handle / Latch
      const outerFaceZ = -pinOffsetZ;
      const innerFaceZ = t - pinOffsetZ;
      if (side === 'single') {
        const handleInset = Math.min(44, leafW * 0.16);
        const handleX = isRight
          ? localCenterX - leafW / 2 + handleInset
          : localCenterX + leafW / 2 - handleInset;
        const leverDirX = isRight ? 1 : -1;
        addDoorHandleHardware(
          pivot,
          handleX,
          H * 0.46,
          outerFaceZ,
          innerFaceZ,
          leverDirX,
          'door_swing_handle_single',
        );
      } else {
        const handleOffsetFromCenter = Math.min(44, leafW * 0.22);
        const handleX = isRight
          ? localCenterX - leafW / 2 + handleOffsetFromCenter
          : localCenterX + leafW / 2 - handleOffsetFromCenter;
        // Lever points outward away from center seam (matching real double-door industrial handles)
        const leverDirX = isRight ? 1 : -1;
        addDoorHandleHardware(
          pivot,
          handleX,
          H * 0.44,
          outerFaceZ,
          innerFaceZ,
          leverDirX,
          `door_swing_handle_${side}`,
        );
      }

      const leafPlcs = leafRects.filter((r) => r.kind === 'plc');
      const leafSwitches = leafHoles.filter((h) => h.kind === 'switch');
      const leafFans = leafHoles.filter((h) => h.kind === 'fan');
      if (leafPlcs.length > 0 || leafSwitches.length > 0 || leafFans.length > 0) {
        rearLeafHardwareTargets.push({
          pivot,
          localCenterX,
          plcs: leafPlcs,
          switches: leafSwitches,
          fans: leafFans,
        });
      }
    }

    root.add(pivot);
  };

  if (hasRearDoor) {
    if (isDoubleDoor) {
      const leafW = (W - centerGap) / 2;
      addDoorLeaf('left', leafW, 'left');
      addDoorLeaf('right', leafW, 'right');
    } else {
      addDoorLeaf('single', W, singleDoorWorldHingeSide);
    }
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

    const hardwareTargets: Array<{
      parent: THREE.Group;
      faceGroup: THREE.Group;
      plcs: RectCutout2D[];
      switches: Hole2D[];
      fans: Hole2D[];
    }> = [];

    for (const face of CABINET_FACE_ORDER) {
      if (face === 'rear') continue;
      const plcs = acceptedRectsByFace[face].filter((r) => r.kind === 'plc');
      const switches = acceptedHolesByFace[face].filter((h) => h.kind === 'switch');
      const fans = acceptedHolesByFace[face].filter((h) => h.kind === 'fan');
      if (plcs.length === 0 && switches.length === 0 && fans.length === 0) continue;
      hardwareTargets.push({
        parent: hardwareGroup,
        faceGroup: createFaceBasisGroup(face, W, H, rearBodyZ, zFront),
        plcs,
        switches,
        fans,
      });
    }

    for (const leaf of rearLeafHardwareTargets) {
      const doorFaceGroup = new THREE.Group();
      doorFaceGroup.name = `face_hw_rear_${leaf.pivot.name}`;
      doorFaceGroup.position.set(leaf.localCenterX, H / 2, -pinOffsetZ);
      doorFaceGroup.rotation.y = Math.PI; // +X = u_leaf (-worldX), +Y = v_leaf, +Z = outward (-Z)
      hardwareTargets.push({
        parent: leaf.pivot,
        faceGroup: doorFaceGroup,
        plcs: leaf.plcs,
        switches: leaf.switches,
        fans: leaf.fans,
      });
    }

    for (const { parent, faceGroup, plcs, switches, fans } of hardwareTargets) {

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

      // MISUMI Ø22 Switch Series:
      // - 'push' (default, IDEC YW / HBDS1-AGQ): Cylindrical stainless illuminated pushbutton
      // - 'selector' (MISUMI SB1R3226 / SCHNEIDER XB2BD21C): Stepped black bezel + 45° rotary lever knob w/ white pointer
      // - 'emergency' (MISUMI EBB2201 / IDEC XW1E): High-vis yellow collar + Ø40 crimson mushroom head w/ reset markers
      const selectorWhiteMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.3,
        metalness: 0.05,
      });
      const estopYellowMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.35,
        metalness: 0.06,
      });
      const estopRedMat = new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        roughness: 0.25,
        metalness: 0.08,
      });
      const filterFrameMat = new THREE.MeshStandardMaterial({
        color: 0x3f4652,
        roughness: 0.55,
        metalness: 0.14,
      });
      const filterFoamMat = new THREE.MeshStandardMaterial({
        color: 0x1b1f27,
        roughness: 0.96,
        metalness: 0.02,
      });

      for (const h of switches) {
        if (!switchMats) continue;
        const r = h.diameter / 2;
        const swStyle = h.switchStyle ?? 'push';
        const swGroup = new THREE.Group();
        swGroup.name =
          swStyle === 'selector'
            ? `misumi_selector_switch_${switchColorIdx + 1}`
            : swStyle === 'emergency'
              ? `misumi_emergency_switch_${switchColorIdx + 1}`
              : `metal_pushbutton_switch_${switchColorIdx + 1}`;
        swGroup.position.set(h.x, h.y, 0);

        const ledColor = ledRingPalette[switchColorIdx % ledRingPalette.length];
        switchColorIdx++;

        // 1. Exterior black rubber sealing O-ring seated against outer panel face
        const oRingGeo = new THREE.TorusGeometry(r * 1.08, Math.max(0.65, r * 0.08), 10, 28);
        const oRing = new THREE.Mesh(oRingGeo, mats.gasket);
        oRing.position.set(0, 0, 0.55);
        oRing.userData.exportable = false;
        swGroup.add(oRing);

        if (swStyle === 'selector') {
          // MISUMI SB1R3226 / SCHNEIDER XB2BD21C Ø22 Rotary Selector Switch
          const bezelBaseGeo = new THREE.CylinderGeometry(r * 1.32, r * 1.36, 3.2, 28);
          bezelBaseGeo.rotateX(Math.PI / 2);
          const bezelBase = new THREE.Mesh(bezelBaseGeo, mats.darkPlastic);
          bezelBase.position.set(0, 0, 2.2);
          bezelBase.userData.exportable = false;
          swGroup.add(bezelBase);

          const chromeTrimGeo = new THREE.TorusGeometry(r * 1.24, 0.65, 8, 28);
          const chromeTrim = new THREE.Mesh(chromeTrimGeo, mats.chrome);
          chromeTrim.position.set(0, 0, 3.9);
          chromeTrim.userData.exportable = false;
          swGroup.add(chromeTrim);

          const drumGeo = new THREE.CylinderGeometry(r * 0.94, r * 1.04, 4.6, 26);
          drumGeo.rotateX(Math.PI / 2);
          const drum = new THREE.Mesh(drumGeo, mats.darkPlastic);
          drum.position.set(0, 0, 6.0);
          drum.userData.exportable = false;
          swGroup.add(drum);

          // 45° angled ergonomic rotary lever handle + crisp white position indicator stripe
          const leverHolder = new THREE.Group();
          leverHolder.position.set(0, 0, 8.2);
          leverHolder.rotation.z = -Math.PI / 4; // 2-position ON/AUTO detent angle

          const leverGeo = new THREE.BoxGeometry(r * 0.44, r * 2.25, 11.5);
          const lever = new THREE.Mesh(leverGeo, mats.darkPlastic);
          lever.position.set(0, 0, 5.2);
          lever.userData.exportable = false;
          leverHolder.add(lever);

          const stripeGeo = new THREE.BoxGeometry(r * 0.14, r * 1.05, 1.4);
          const stripe = new THREE.Mesh(stripeGeo, selectorWhiteMat);
          stripe.position.set(0, r * 0.55, 10.7);
          stripe.userData.exportable = false;
          leverHolder.add(stripe);

          swGroup.add(leverHolder);
        } else if (swStyle === 'emergency') {
          // MISUMI EBB2201 / IDEC XW1E Ø22 Emergency Stop Switch (Ø40 Red Mushroom + Safety Yellow Collar)
          const yellowCollarGeo = new THREE.CylinderGeometry(r * 2.1, r * 2.15, 2.0, 32);
          yellowCollarGeo.rotateX(Math.PI / 2);
          const yellowCollar = new THREE.Mesh(yellowCollarGeo, estopYellowMat);
          yellowCollar.position.set(0, 0, 1.2);
          yellowCollar.userData.exportable = false;
          swGroup.add(yellowCollar);

          const lockNeckGeo = new THREE.CylinderGeometry(r * 1.15, r * 1.22, 6.8, 28);
          lockNeckGeo.rotateX(Math.PI / 2);
          const lockNeck = new THREE.Mesh(lockNeckGeo, mats.darkPlastic);
          lockNeck.position.set(0, 0, 5.4);
          lockNeck.userData.exportable = false;
          swGroup.add(lockNeck);

          const stemGeo = new THREE.CylinderGeometry(r * 0.78, r * 0.85, 6.2, 24);
          stemGeo.rotateX(Math.PI / 2);
          const stem = new THREE.Mesh(stemGeo, estopRedMat);
          stem.position.set(0, 0, 11.0);
          stem.userData.exportable = false;
          swGroup.add(stem);

          // Iconic Ø40 crimson mushroom head (flared skirt + gently domed spherical cap)
          const mushroomR = Math.max(18.5, r * 1.82);
          const skirtGeo = new THREE.CylinderGeometry(mushroomR, mushroomR * 0.84, 7.2, 32);
          skirtGeo.rotateX(Math.PI / 2);
          const skirt = new THREE.Mesh(skirtGeo, estopRedMat);
          skirt.position.set(0, 0, 16.5);
          skirt.userData.exportable = false;
          swGroup.add(skirt);

          const domeGeo = new THREE.SphereGeometry(
            mushroomR,
            28,
            14,
            0,
            Math.PI * 2,
            0,
            Math.PI * 0.36,
          );
          domeGeo.rotateX(Math.PI / 2);
          domeGeo.scale(1, 1, 0.32);
          const dome = new THREE.Mesh(domeGeo, estopRedMat);
          dome.position.set(0, 0, 18.6);
          dome.userData.exportable = false;
          swGroup.add(dome);

          // Molded white turn-to-reset directional indicator arcs on top face
          for (const startAng of [0.25, Math.PI + 0.25]) {
            const arcGeo = new THREE.RingGeometry(
              mushroomR * 0.48,
              mushroomR * 0.58,
              18,
              1,
              startAng,
              Math.PI * 0.65,
            );
            const arc = new THREE.Mesh(arcGeo, selectorWhiteMat);
            arc.position.set(0, 0, 24.75);
            arc.userData.exportable = false;
            swGroup.add(arc);
          }
        } else {
          // Default 'push': Cylindrical Stainless Anti-Vandal Pushbutton Switch (IDEC YW / HBDS1-AGQ)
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
        }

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

        // 7. Rear contact housing cylinder + inner core
        const blueBodyLen = Math.max(11, r * 1.22);
        const blueCenterZ = -(t + barrelLen + blueBodyLen / 2);
        const blueBodyGeo = new THREE.CylinderGeometry(r * 0.91, r * 0.89, blueBodyLen, 24);
        blueBodyGeo.rotateX(Math.PI / 2);
        const blueBody = new THREE.Mesh(
          blueBodyGeo,
          swStyle === 'emergency' ? estopRedMat : switchMats.blueBody,
        );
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

      // MISUMI Axial Cooling Fan (OMRON R87F / MISUMI E-1238) & Louvered Air Filter (MISUMI E-SFG)
      for (const f of fans) {
        const rad = f.diameter / 2;
        const filterStyle = f.filterStyle ?? 'fan_with_filter';
        const showFanBody = filterStyle !== 'air_filter_only';
        const showAirFilter = filterStyle === 'fan_with_filter' || filterStyle === 'air_filter_only';
        const boltPitch = f.boltPitch ?? Math.round(f.diameter * 0.94);
        const frameSpan = Math.max(f.diameter + 8, boltPitch + 10);

        const fanAssembly = new THREE.Group();
        fanAssembly.name =
          filterStyle === 'air_filter_only'
            ? `misumi_air_filter_${f.label}`
            : `misumi_fan_assembly_${f.label}`;
        fanAssembly.position.set(f.x, f.y, 0);

        // 4x Exterior M4 stainless mounting screws seated on the 4 corner bolt holes
        const halfP = boltPitch / 2;
        const screwGeo = new THREE.CylinderGeometry(3.2, 3.2, 1.8, 14);
        screwGeo.rotateX(Math.PI / 2);
        for (const [bx, by] of [
          [-halfP, -halfP],
          [halfP, -halfP],
          [halfP, halfP],
          [-halfP, halfP],
        ] as const) {
          const sc = new THREE.Mesh(screwGeo, mats.chrome);
          sc.position.set(bx, by, showAirFilter ? 6.2 : 1.0);
          sc.userData.exportable = false;
          fanAssembly.add(sc);
        }

        if (showFanBody) {
          // Internal Die-Cast Axial Cooling Fan (OMRON R87F / MISUMI E-1238):
          // Recessed neatly behind the panel wall so it never blocks the cutout geometry!
          const fanDepth = Math.min(25, Math.max(14, sideDepth * 0.22));
          const fanZ = -(t + fanDepth / 2 + 0.5);
          const fanSub = new THREE.Group();
          fanSub.position.set(0, 0, fanZ);

          // Square outer frame walls (4 perimeter rails leaving circular bore open)
          const railT = Math.max(3.5, (frameSpan - f.diameter) * 0.55);
          const hRailGeo = new THREE.BoxGeometry(frameSpan, railT, fanDepth);
          const vRailGeo = new THREE.BoxGeometry(railT, frameSpan - railT * 2, fanDepth);
          for (const sy of [-1, 1]) {
            const rMesh = new THREE.Mesh(hRailGeo, mats.darkPlastic);
            rMesh.position.set(0, sy * (frameSpan / 2 - railT / 2), 0);
            rMesh.userData.exportable = false;
            fanSub.add(rMesh);
          }
          for (const sx of [-1, 1]) {
            const rMesh = new THREE.Mesh(vRailGeo, mats.darkPlastic);
            rMesh.position.set(sx * (frameSpan / 2 - railT / 2), 0, 0);
            rMesh.userData.exportable = false;
            fanSub.add(rMesh);
          }

          // Central brushless motor hub + 4 stator spider struts
          const hubGeo = new THREE.CylinderGeometry(rad * 0.30, rad * 0.30, fanDepth * 0.72, 22);
          hubGeo.rotateX(Math.PI / 2);
          const hub = new THREE.Mesh(hubGeo, mats.darkPlastic);
          hub.userData.exportable = false;
          fanSub.add(hub);

          const strutGeo = new THREE.BoxGeometry(rad * 1.9, 2.2, 2.0);
          for (const ang of [Math.PI / 4, -Math.PI / 4]) {
            const strut = new THREE.Mesh(strutGeo, mats.darkPlastic);
            strut.position.set(0, 0, -fanDepth * 0.38);
            strut.rotation.z = ang;
            strut.userData.exportable = false;
            fanSub.add(strut);
          }

          // 7 swept axial impeller blades
          const bladeCount = 7;
          const bladeGeo = new THREE.BoxGeometry(rad * 0.68, rad * 0.24, 2.0);
          for (let b = 0; b < bladeCount; b++) {
            const angle = (b / bladeCount) * Math.PI * 2;
            const bladeHolder = new THREE.Group();
            bladeHolder.rotation.z = angle;
            const blade = new THREE.Mesh(bladeGeo, mats.darkPlastic);
            blade.position.set(rad * 0.56, 0, 1.2);
            blade.rotation.x = 0.44;
            blade.userData.exportable = false;
            bladeHolder.add(blade);
            fanSub.add(bladeHolder);
          }

          fanAssembly.add(fanSub);
        }

        if (showAirFilter) {
          // MISUMI E-SFG Snap-On Louvered Shutter Air Filter Assembly:
          // Outer chamfered ABS bezel frame + recessed dust-filter foam media + downward-angled louver slats
          const hoodOuter = frameSpan + 6;
          const hoodDepth = 7.2;
          const borderW = Math.max(5.5, (hoodOuter - f.diameter * 0.9) * 0.5);
          const innerSpan = Math.max(20, hoodOuter - borderW * 2);

          // 4 outer bezel bars (top, bottom, left, right) seated flush on exterior panel face
          const topBarGeo = new THREE.BoxGeometry(hoodOuter, borderW, hoodDepth);
          const sideBarGeo = new THREE.BoxGeometry(borderW, innerSpan, hoodDepth);
          for (const sy of [-1, 1]) {
            const bar = new THREE.Mesh(topBarGeo, filterFrameMat);
            bar.position.set(0, sy * (hoodOuter / 2 - borderW / 2), hoodDepth / 2);
            bar.userData.exportable = false;
            fanAssembly.add(bar);
          }
          for (const sx of [-1, 1]) {
            const bar = new THREE.Mesh(sideBarGeo, filterFrameMat);
            bar.position.set(sx * (hoodOuter / 2 - borderW / 2), 0, hoodDepth / 2);
            bar.userData.exportable = false;
            fanAssembly.add(bar);
          }

          // Dark reticulated polyurethane dust-filter media pad seated inside the bezel
          const foamGeo = new THREE.BoxGeometry(innerSpan, innerSpan, 2.0);
          const foam = new THREE.Mesh(foamGeo, filterFoamMat);
          foam.position.set(0, 0, 1.4);
          foam.userData.exportable = false;
          fanAssembly.add(foam);

          // Angled downward-sloping weather/dust louver slats across the intake opening
          const slatCount = Math.max(5, Math.min(9, Math.round(innerSpan / 11)));
          const slatPitch = innerSpan / (slatCount + 0.5);
          const slatGeo = new THREE.BoxGeometry(innerSpan - 1.0, Math.min(7.5, slatPitch * 0.78), 1.6);
          for (let s = 0; s < slatCount; s++) {
            const sy = -innerSpan / 2 + slatPitch * (s + 0.75);
            const slat = new THREE.Mesh(slatGeo, filterFrameMat);
            slat.position.set(0, sy, 4.8);
            slat.rotation.x = 0.52; // sloped downward outward to shed dust & water spray
            slat.userData.exportable = false;
            fanAssembly.add(slat);
          }
        }

        faceGroup.add(fanAssembly);
      }

      parent.add(faceGroup);
    }

    root.add(hardwareGroup);
  }

  return root;
}

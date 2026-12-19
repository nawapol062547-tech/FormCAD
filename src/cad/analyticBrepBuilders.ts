import * as THREE from 'three';
import {
  buildCircularHoleLoop3D,
  buildRectHoleLoop3D,
  circleEdge,
  emitCircularHoleBoreFaces,
  emitRectHoleBoreFaces,
  lineEdge,
  makePlanarPolygonFace,
  makePlaneFace,
  reverseLoop,
  transformAnalyticBrepSolid,
  v3Add,
  v3Cross,
  v3Dist,
  v3Dot,
  v3Neg,
  v3Norm,
  v3Scale,
  v3Sub,
  type AnalyticBrepSolid,
  type AnalyticEdge,
  type AnalyticFace,
  type Vec3,
} from './analyticBrep';
import { clampNum } from './validation';
import type { CabinetFaceId, Hole2D, RectCutout2D } from './types';

interface PerimeterCorner {
  isArc: boolean;
  startPt: Vec3;
  endPt: Vec3;
  center: Vec3;
  radius: number;
  startDir: [number, number];
  endDir: [number, number];
}

interface PerimeterStation {
  inset: number;
  zPlane: number;
  radius: number;
  corners: [PerimeterCorner, PerimeterCorner, PerimeterCorner, PerimeterCorner];
}

const XY_CORNER_DIRS: ReadonlyArray<{
  startDir: [number, number];
  endDir: [number, number];
}> = [
  { startDir: [0, -1], endDir: [1, 0] }, // 0 = BR
  { startDir: [1, 0], endDir: [0, 1] }, // 1 = TR
  { startDir: [0, 1], endDir: [-1, 0] }, // 2 = TL
  { startDir: [-1, 0], endDir: [0, -1] }, // 3 = BL
];

function buildPerimeterStation(
  xL: number,
  xR: number,
  yB: number,
  yT: number,
  inset: number,
  zPlane: number,
  rCorner: number,
): PerimeterStation {
  const xMin = xL + inset;
  const xMax = xR - inset;
  const yMin = yB + inset;
  const yMax = yT - inset;
  const effR = clampNum(rCorner, 0, Math.min(xMax - xMin, yMax - yMin) * 0.25);

  if (effR < 0.05) {
    const pts: [Vec3, Vec3, Vec3, Vec3] = [
      [xMax, yMin, zPlane],
      [xMax, yMax, zPlane],
      [xMin, yMax, zPlane],
      [xMin, yMin, zPlane],
    ];
    const corners = pts.map((p, idx) => ({
      isArc: false,
      startPt: p,
      endPt: p,
      center: p,
      radius: 0,
      startDir: XY_CORNER_DIRS[idx].startDir,
      endDir: XY_CORNER_DIRS[idx].endDir,
    })) as [PerimeterCorner, PerimeterCorner, PerimeterCorner, PerimeterCorner];
    return { inset, zPlane, radius: 0, corners };
  }

  const x0 = xMin + effR;
  const x1 = xMax - effR;
  const y0 = yMin + effR;
  const y1 = yMax - effR;
  const centers: [number, number][] = [
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];

  const corners = centers.map(([cx, cy], idx) => {
    const { startDir, endDir } = XY_CORNER_DIRS[idx];
    return {
      isArc: true,
      startPt: [cx + effR * startDir[0], cy + effR * startDir[1], zPlane] as Vec3,
      endPt: [cx + effR * endDir[0], cy + effR * endDir[1], zPlane] as Vec3,
      center: [cx, cy, zPlane] as Vec3,
      radius: effR,
      startDir,
      endDir,
    };
  }) as [PerimeterCorner, PerimeterCorner, PerimeterCorner, PerimeterCorner];

  return { inset, zPlane, radius: effR, corners };
}

/**
 * Builds the exact closed boundary edge loop of a 4-corner perimeter station
 * (alternating 90-deg CIRCLE arcs and LINE sides).
 */
function buildStationLoop(
  st: PerimeterStation,
  ccwAroundPosZ: boolean,
): AnalyticEdge[] {
  const zPos: Vec3 = [0, 0, 1];
  const ccw: AnalyticEdge[] = [];
  for (let c = 0; c < 4; c++) {
    const cur = st.corners[c];
    const nxt = st.corners[(c + 1) % 4];
    if (cur.isArc) {
      ccw.push(circleEdge(cur.startPt, cur.endPt, cur.center, zPos, cur.radius));
    }
    if (v3Dist(cur.endPt, nxt.startPt) > 1e-6) {
      ccw.push(lineEdge(cur.endPt, nxt.startPt));
    }
  }
  return ccwAroundPosZ ? ccw : reverseLoop(ccw);
}

/**
 * Emits exact analytic bridge faces (PLANE, CYLINDRICAL_SURFACE, CONICAL_SURFACE)
 * connecting two consecutive 4-corner perimeter stations A -> B.
 * Station A is traversed CW around +Z (opposite to preceding faces) and B is traversed CCW.
 * When both stations lie on the same flat Z-plane, the entire annular ring is emitted as
 * ONE single continuous PLANE face (outer bound + inner hole bound, zero corner seam lines).
 */
function bridgePerimeterStations(
  faces: AnalyticFace[],
  stA: PerimeterStation,
  stB: PerimeterStation,
): void {
  const zPos: Vec3 = [0, 0, 1];
  const zNeg: Vec3 = [0, 0, -1];
  const sameZ = Math.abs(stA.zPlane - stB.zPlane) < 1e-6;
  const sameInset = Math.abs(stA.inset - stB.inset) < 1e-6;

  if (sameZ) {
    const spanA = stA.corners[0].endPt[0] - stA.corners[2].endPt[0];
    const spanB = stB.corners[0].endPt[0] - stB.corners[2].endPt[0];
    if (Math.abs(spanB - spanA) < 1e-6) return;
    if (spanB < spanA) {
      // Stepping inward (e.g., cabinet rear rim, sealing lip tip, single-door rim): outward normal = -Z
      const outerLoop = buildStationLoop(stA, false); // CW around +Z = CCW around -Z
      const innerLoop = buildStationLoop(stB, true); // CCW around +Z = CW around -Z
      faces.push(makePlaneFace(stA.corners[0].startPt, zNeg, outerLoop, [innerLoop]));
    } else {
      // Stepping outward (e.g., cabinet inner rear step): outward normal = +Z
      const outerLoop = buildStationLoop(stB, true); // CCW around +Z
      const innerLoop = buildStationLoop(stA, false); // CW around +Z
      faces.push(makePlaneFace(stB.corners[0].startPt, zPos, outerLoop, [innerLoop]));
    }
    return;
  }

  for (let c = 0; c < 4; c++) {
    const cNext = (c + 1) % 4;
    const aC = stA.corners[c];
    const bC = stB.corners[c];
    const aNext = stA.corners[cNext];
    const bNext = stB.corners[cNext];

    // 1. Straight side quad between corner c end and corner cNext start
    //    Edge along A runs aNext.startPt -> aC.endPt (CW around +Z),
    //    Edge along B runs bC.endPt -> bNext.startPt (CCW around +Z).
    const sideFace = makePlanarPolygonFace([
      aNext.startPt,
      aC.endPt,
      bC.endPt,
      bNext.startPt,
    ]);
    if (sideFace) faces.push(sideFace);

    // 2. Corner transition (cylinder or coaxial cone)
    if (!aC.isArc && !bC.isArc) continue;

    if (sameInset && aC.isArc && bC.isArc && Math.abs(aC.radius - bC.radius) < 1e-6) {
      // Pure axial extrusion along Z -> exact 90-deg CYLINDRICAL_SURFACE
      const loop: AnalyticEdge[] = [
        circleEdge(aC.endPt, aC.startPt, aC.center, zNeg, aC.radius),
        lineEdge(aC.startPt, bC.startPt),
        circleEdge(bC.startPt, bC.endPt, bC.center, zPos, bC.radius),
        lineEdge(bC.endPt, aC.endPt),
      ];
      // Outward solid normal is radially outward if zB < zA, radially inward if zB > zA
      const sameSense = stB.zPlane < stA.zPlane;
      faces.push({
        surface: {
          kind: 'cylinder',
          origin: aC.center,
          axisZ: zPos,
          refX: [aC.startDir[0], aC.startDir[1], 0],
          radius: aC.radius,
        },
        sameSense,
        outerLoop: loop,
      });
      continue;
    }

    // Beveled corner where both inset and Z change (concentric centers -> exact CONICAL_SURFACE)
    if (aC.isArc && bC.isArc) {
      const rA = aC.radius;
      const rB = bC.radius;
      const zA = stA.zPlane;
      const zB = stB.zPlane;
      const dr = rB - rA;
      const dz = zB - zA;
      const radialMid = v3Norm([
        aC.startDir[0] + aC.endDir[0],
        aC.startDir[1] + aC.endDir[1],
        0,
      ]);
      // Loop outward normal: N_loop = dr * Z - dz * radialOut
      const loopNormal: Vec3 = [
        -dz * radialMid[0],
        -dz * radialMid[1],
        dr,
      ];

      const aIsSmaller = rA < rB;
      const smallCenter = aIsSmaller ? aC.center : bC.center;
      const smallR = aIsSmaller ? rA : rB;
      const largeR = aIsSmaller ? rB : rA;
      const axisDir: Vec3 = (aIsSmaller ? dz > 0 : dz < 0) ? [0, 0, 1] : [0, 0, -1];
      const semiAngle = Math.atan2(largeR - smallR, Math.abs(dz));
      // Intrinsic normal of CONICAL_SURFACE = cos(semi)*radialOut - sin(semi)*axisDir
      const intrinsicNormal = v3Sub(
        v3Scale(radialMid, Math.cos(semiAngle)),
        v3Scale(axisDir, Math.sin(semiAngle)),
      );
      const sameSense = v3Dot(intrinsicNormal, loopNormal) >= 0;

      faces.push({
        surface: {
          kind: 'cone',
          origin: smallCenter,
          axisZ: axisDir,
          refX: [aC.startDir[0], aC.startDir[1], 0],
          radius: smallR,
          semiAngle,
        },
        sameSense,
        outerLoop: [
          circleEdge(aC.endPt, aC.startPt, aC.center, zNeg, rA),
          lineEdge(aC.startPt, bC.startPt),
          circleEdge(bC.startPt, bC.endPt, bC.center, zPos, rB),
          lineEdge(bC.endPt, aC.endPt),
        ],
      });
    }
  }
}

export interface FiveSidedAnalyticOptions {
  width: number;
  height: number;
  zRear: number;
  zFront: number;
  wallThickness: number;
  edgeFillet: number;
  useGutter: boolean;
  gWidth: number;
  lipT: number;
  lipProtrusion: number;
  acceptedRectsByFace: Record<CabinetFaceId, RectCutout2D[]>;
  acceptedHolesByFace: Record<CabinetFaceId, Hole2D[]>;
}

/**
 * Emits a complete analytic 5-sided open-back shell (5 flat PLANE walls with optional exact
 * CIRCLE & rounded-rect hole bounds, 4 longitudinal Z-fillet CYLINDRICAL_SURFACEs, 4 front
 * edge fillet CYLINDRICAL_SURFACEs, and 4 front corner octant SPHERICAL_SURFACEs).
 */
function emitOpenBackAnalyticShell(
  faces: AnalyticFace[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  zRearPlane: number,
  zFrontFace: number,
  halfH: number,
  bodyCenterZ: number,
  r: number,
  isInner: boolean,
  acceptedRectsByFace: Record<CabinetFaceId, RectCutout2D[]>,
  acceptedHolesByFace: Record<CabinetFaceId, Hole2D[]>,
  skipFace?: Partial<Record<CabinetFaceId, boolean>>,
): PerimeterStation {
  const hasFillet = r >= 0.05;
  const effR = hasFillet ? r : 0;
  const x0 = xMin + effR;
  const x1 = xMax - effR;
  const y0 = yMin + effR;
  const y1 = yMax - effR;
  const z1 = zFrontFace - effR;

  const buildFaceInnerLoops = (
    face: CabinetFaceId,
    to3D: (u: number, v: number) => Vec3,
    outerNormal: Vec3,
  ): AnalyticEdge[][] => {
    const loops: AnalyticEdge[][] = [];
    // On outer wall, hole winds CW around +outerNormal; on inner wall, CCW around +outerNormal
    // (which is CW around the inner wall's outward-from-solid normal = -outerNormal).
    const cwAroundOuterN = !isInner;
    for (const rect of acceptedRectsByFace[face]) {
      loops.push(
        buildRectHoleLoop3D(
          rect.centerX,
          rect.centerY,
          rect.width,
          rect.height,
          rect.cornerRadius,
          to3D,
          outerNormal,
          cwAroundOuterN,
        ),
      );
    }
    for (const hole of acceptedHolesByFace[face]) {
      loops.push(
        buildCircularHoleLoop3D(
          hole.x,
          hole.y,
          hole.diameter / 2,
          to3D,
          outerNormal,
          cwAroundOuterN,
        ),
      );
    }
    return loops;
  };

  const emitRectWall = (
    face: CabinetFaceId,
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    outerNormal: Vec3,
    to3D: (u: number, v: number) => Vec3,
  ) => {
    if (skipFace?.[face]) return;
    const baseLoop: AnalyticEdge[] = [
      lineEdge(p0, p1),
      lineEdge(p1, p2),
      lineEdge(p2, p3),
      lineEdge(p3, p0),
    ];
    const outerLoop = isInner ? reverseLoop(baseLoop) : baseLoop;
    const innerLoops = buildFaceInnerLoops(face, to3D, outerNormal);
    const faceNormal = isInner ? v3Neg(outerNormal) : outerNormal;
    faces.push(makePlaneFace(p0, faceNormal, outerLoop, innerLoops));
  };

  // 1. FRONT (+Z)
  emitRectWall(
    'front',
    [x0, y0, zFrontFace],
    [x1, y0, zFrontFace],
    [x1, y1, zFrontFace],
    [x0, y1, zFrontFace],
    [0, 0, 1],
    (u, v) => [u, halfH + v, zFrontFace],
  );
  // 2. RIGHT (+X)
  emitRectWall(
    'right',
    [xMax, y0, z1],
    [xMax, y0, zRearPlane],
    [xMax, y1, zRearPlane],
    [xMax, y1, z1],
    [1, 0, 0],
    (u, v) => [xMax, halfH + v, bodyCenterZ - u],
  );
  // 3. LEFT (-X)
  emitRectWall(
    'left',
    [xMin, y0, zRearPlane],
    [xMin, y0, z1],
    [xMin, y1, z1],
    [xMin, y1, zRearPlane],
    [-1, 0, 0],
    (u, v) => [xMin, halfH + v, bodyCenterZ + u],
  );
  // 4. TOP (+Y)
  emitRectWall(
    'top',
    [x0, yMax, z1],
    [x1, yMax, z1],
    [x1, yMax, zRearPlane],
    [x0, yMax, zRearPlane],
    [0, 1, 0],
    (u, v) => [u, yMax, bodyCenterZ - v],
  );
  // 5. BOTTOM (-Y)
  emitRectWall(
    'bottom',
    [x0, yMin, zRearPlane],
    [x1, yMin, zRearPlane],
    [x1, yMin, z1],
    [x0, yMin, z1],
    [0, -1, 0],
    (u, v) => [u, yMin, bodyCenterZ + v],
  );

  const rearStation = buildPerimeterStation(xMin, xMax, yMin, yMax, 0, zRearPlane, effR);
  if (!hasFillet) {
    return rearStation;
  }

  const wAxis: Vec3 = [0, 0, 1];
  const wNeg: Vec3 = [0, 0, -1];

  const cornerMeta = [
    { cx: x1, cy: y0, u0: [0, -1, 0] as Vec3, u1: [1, 0, 0] as Vec3 }, // BR
    { cx: x1, cy: y1, u0: [1, 0, 0] as Vec3, u1: [0, 1, 0] as Vec3 }, // TR
    { cx: x0, cy: y1, u0: [0, 1, 0] as Vec3, u1: [-1, 0, 0] as Vec3 }, // TL
    { cx: x0, cy: y0, u0: [-1, 0, 0] as Vec3, u1: [0, -1, 0] as Vec3 }, // BL
  ];

  // Precompute sphere centers and 3 octant boundary points A, B, C per corner
  const cornerPts = cornerMeta.map((m) => {
    const O: Vec3 = [m.cx, m.cy, z1];
    const Or: Vec3 = [m.cx, m.cy, zRearPlane];
    const A = v3Add(O, v3Scale(m.u0, effR));
    const B = v3Add(O, v3Scale(m.u1, effR));
    const C = v3Add(O, v3Scale(wAxis, effR));
    const Ar = v3Add(Or, v3Scale(m.u0, effR));
    const Br = v3Add(Or, v3Scale(m.u1, effR));
    return { ...m, O, Or, A, B, C, Ar, Br };
  });

  // 4 Longitudinal Z-Fillet cylinders + 4 Front Corner Spherical Octants
  for (let c = 0; c < 4; c++) {
    const k = cornerPts[c];
    const zCylLoop: AnalyticEdge[] = [
      circleEdge(k.Ar, k.Br, k.Or, wAxis, effR),
      lineEdge(k.Br, k.B),
      circleEdge(k.B, k.A, k.O, wNeg, effR),
      lineEdge(k.A, k.Ar),
    ];
    faces.push({
      surface: {
        kind: 'cylinder',
        origin: k.Or,
        axisZ: wAxis,
        refX: k.u0,
        radius: effR,
      },
      sameSense: !isInner,
      outerLoop: isInner ? reverseLoop(zCylLoop) : zCylLoop,
    });

    const sphereLoop: AnalyticEdge[] = [
      circleEdge(k.A, k.B, k.O, wAxis, effR),
      circleEdge(k.B, k.C, k.O, k.u0, effR),
      circleEdge(k.C, k.A, k.O, k.u1, effR),
    ];
    faces.push({
      surface: {
        kind: 'sphere',
        center: k.O,
        axisZ: wAxis,
        refX: k.u0,
        radius: effR,
      },
      sameSense: !isInner,
      outerLoop: isInner ? reverseLoop(sphereLoop) : sphereLoop,
    });
  }

  // 4 Front Edge Fillet cylinders connecting corner c -> corner cNext
  for (let c = 0; c < 4; c++) {
    const k = cornerPts[c];
    const kn = cornerPts[(c + 1) % 4];
    const axisDir = v3Neg(k.u0); // points from k.O to kn.O
    const frontEdgeLoop: AnalyticEdge[] = [
      lineEdge(k.B, kn.A),
      circleEdge(kn.A, kn.C, kn.O, k.u0, effR),
      lineEdge(kn.C, k.C),
      circleEdge(k.C, k.B, k.O, axisDir, effR),
    ];
    faces.push({
      surface: {
        kind: 'cylinder',
        origin: k.O,
        axisZ: axisDir,
        refX: k.u1,
        radius: effR,
      },
      sameSense: !isInner,
      outerLoop: isInner ? reverseLoop(frontEdgeLoop) : frontEdgeLoop,
    });
  }

  return rearStation;
}

/**
 * Builds the exact smooth analytic STEP AP214 B-Rep for a 5-sided sheet-metal cabinet
 * (enclosure_body) OR a single-door folded pan (enclosure_rear_door).
 * Every fillet edge is a true CYLINDRICAL_SURFACE, every 3-way corner is a true
 * SPHERICAL_SURFACE, every sealing lip bevel is a true CONICAL_SURFACE, and every
 * circular/rounded-rect cutout has true CIRCLE + CYLINDRICAL_SURFACE bores.
 */
export function buildFiveSidedCabinetAnalyticBrep(
  opts: FiveSidedAnalyticOptions,
): AnalyticBrepSolid {
  const {
    width: W,
    height: H,
    zRear,
    zFront,
    wallThickness: t,
    edgeFillet,
    useGutter,
    gWidth,
    lipT,
    lipProtrusion,
    acceptedRectsByFace,
    acceptedHolesByFace,
  } = opts;

  const halfW = W / 2;
  const halfH = H / 2;
  const bodyDepth = Math.max(10, zFront - zRear);
  const bodyCenterZ = (zRear + zFront) / 2;

  const xL = -halfW;
  const xR = halfW;
  const yB = 0;
  const yT = H;
  const xInL = xL + t;
  const xInR = xR - t;
  const yInB = yB + t;
  const yInT = yT - t;
  const zInF = zFront - t;

  const maxFillet = Math.max(0, Math.min(12, W * 0.12, H * 0.12, bodyDepth * 0.18));
  const rOut = clampNum(edgeFillet, 0, maxFillet);
  const rIn = rOut > t + 0.15 ? rOut - t : 0;

  const effLipProj = useGutter ? Math.max(0, lipProtrusion) : 0;
  const zInnerRear = useGutter ? zRear + t : zRear;

  const faces: AnalyticFace[] = [];

  const outerRear = emitOpenBackAnalyticShell(
    faces,
    xL,
    xR,
    yB,
    yT,
    zRear,
    zFront,
    halfH,
    bodyCenterZ,
    rOut,
    false,
    acceptedRectsByFace,
    acceptedHolesByFace,
  );
  const innerRear = emitOpenBackAnalyticShell(
    faces,
    xInL,
    xInR,
    yInB,
    yInT,
    zInnerRear,
    zInF,
    halfH,
    bodyCenterZ,
    rIn,
    true,
    acceptedRectsByFace,
    acceptedHolesByFace,
  );

  // Through-hole bores across all 5 walls (exact CIRCLE + CYLINDRICAL_SURFACE + PLANE)
  const faceMaps: Array<{
    face: CabinetFaceId;
    toOuter: (u: number, v: number) => Vec3;
    toInner: (u: number, v: number) => Vec3;
    normal: Vec3;
  }> = [
    {
      face: 'front',
      toOuter: (u, v) => [u, halfH + v, zFront],
      toInner: (u, v) => [u, halfH + v, zInF],
      normal: [0, 0, 1],
    },
    {
      face: 'right',
      toOuter: (u, v) => [xR, halfH + v, bodyCenterZ - u],
      toInner: (u, v) => [xInR, halfH + v, bodyCenterZ - u],
      normal: [1, 0, 0],
    },
    {
      face: 'left',
      toOuter: (u, v) => [xL, halfH + v, bodyCenterZ + u],
      toInner: (u, v) => [xInL, halfH + v, bodyCenterZ + u],
      normal: [-1, 0, 0],
    },
    {
      face: 'top',
      toOuter: (u, v) => [u, yT, bodyCenterZ - v],
      toInner: (u, v) => [u, yInT, bodyCenterZ - v],
      normal: [0, 1, 0],
    },
    {
      face: 'bottom',
      toOuter: (u, v) => [u, yB, bodyCenterZ + v],
      toInner: (u, v) => [u, yInB, bodyCenterZ + v],
      normal: [0, -1, 0],
    },
  ];

  for (const fm of faceMaps) {
    for (const rect of acceptedRectsByFace[fm.face]) {
      emitRectHoleBoreFaces(
        faces,
        rect.centerX,
        rect.centerY,
        rect.width,
        rect.height,
        rect.cornerRadius,
        fm.toOuter,
        fm.toInner,
        fm.normal,
      );
    }
    for (const hole of acceptedHolesByFace[fm.face]) {
      emitCircularHoleBoreFaces(
        faces,
        hole.x,
        hole.y,
        hole.diameter / 2,
        fm.toOuter,
        fm.toInner,
        fm.normal,
      );
    }
  }

  // Rear opening perimeter: either square-edged sealing lip collar (no tip chamfers) or flat rim bridge
  if (useGutter) {
    const lipOuterR = clampNum(Math.max(4.5, lipT + 1.2), lipT + 0.6, Math.min(W, H) * 0.08);
    const zLipTip = zRear - effLipProj;
    const rInnerLip = Math.max(0.5, lipOuterR - lipT);

    const stations: PerimeterStation[] = [
      outerRear,
      buildPerimeterStation(xL, xR, yB, yT, gWidth, zRear, lipOuterR),
      buildPerimeterStation(xL, xR, yB, yT, gWidth, zLipTip, lipOuterR),
      buildPerimeterStation(xL, xR, yB, yT, gWidth + lipT, zLipTip, rInnerLip),
      buildPerimeterStation(xL, xR, yB, yT, gWidth + lipT, zInnerRear, rInnerLip),
      innerRear,
    ];
    for (let k = 0; k < stations.length - 1; k++) {
      bridgePerimeterStations(faces, stations[k], stations[k + 1]);
    }
  } else {
    bridgePerimeterStations(faces, outerRear, innerRear);
  }

  return { faces };
}

/**
 * Builds the exact smooth analytic STEP AP214 B-Rep for any rear door leaf:
 * - 'plain': single-door folded pan (same 5-sided filleted pan rotated 180 deg around Y)
 * - thin slab (doorT <= panWall * 2.2): solid filleted slab with CYLINDRICAL + SPHERICAL corners
 * - 'astragal': double-door receiving leaf (viewer's left) with smooth CYLINDRICAL/SPHERICAL
 *   outer & inner bends + integral stepped center astragal stop blocks & rebate channel
 * - 'overlap_notch': double-door overlapping leaf (viewer's right) with smooth CYLINDRICAL/SPHERICAL
 *   outer & inner bends + crisp top & bottom corner relief notches
 *
 * Output coordinates match createThickDoorLeafGeometry:
 *   x in [-leafW/2, +leafW/2], y in [0, H], z in [0, doorT].
 */
export function buildDoorLeafAnalyticBrep(
  leafW: number,
  H: number,
  doorT: number,
  wallT: number,
  edgeFillet = 0,
  centerStyle: 'plain' | 'astragal' | 'overlap_notch' = 'plain',
  leafRects: RectCutout2D[] = [],
  leafHoles: Hole2D[] = [],
): AnalyticBrepSolid {
  const panWall = clampNum(wallT, 1.2, Math.min(doorT * 0.35, leafW * 0.15));
  const xL = -leafW / 2;
  const xR = leafW / 2;
  const emptyRects: Record<CabinetFaceId, RectCutout2D[]> = {
    front: leafRects,
    rear: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const emptyHoles: Record<CabinetFaceId, Hole2D[]> = {
    front: leafHoles,
    rear: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };

  const emitFrontThroughBores = (
    targetFaces: AnalyticFace[],
    zOuter: number,
    zInner: number,
  ) => {
    const toOuter = (u: number, v: number): Vec3 => [u, H / 2 + v, zOuter];
    const toInner = (u: number, v: number): Vec3 => [u, H / 2 + v, zInner];
    for (const rect of leafRects) {
      emitRectHoleBoreFaces(
        targetFaces,
        rect.centerX,
        rect.centerY,
        rect.width,
        rect.height,
        rect.cornerRadius,
        toOuter,
        toInner,
        [0, 0, 1],
      );
    }
    for (const hole of leafHoles) {
      emitCircularHoleBoreFaces(
        targetFaces,
        hole.x,
        hole.y,
        hole.diameter / 2,
        toOuter,
        toInner,
        [0, 0, 1],
      );
    }
  };

  // Transform taking a +Z-facing open-back shell (z in [0, doorT], front at z=doorT, open at z=0)
  // to door-leaf local coordinates (outer back at z=0, open cavity at z=doorT):
  // rotateY(PI) then translate(0, 0, doorT) -> (x, y, z) -> (-x, y, doorT - z).
  const flipToDoorFrame = new THREE.Matrix4()
    .makeTranslation(0, 0, doorT)
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI));

  // 1. Thin solid slab door
  if (doorT <= panWall * 2.2) {
    const slabFillet = clampNum(
      edgeFillet,
      0,
      Math.min(8, doorT * 0.42, leafW * 0.2, H * 0.2),
    );
    const faces: AnalyticFace[] = [];
    const rearSt = emitOpenBackAnalyticShell(
      faces,
      xL,
      xR,
      0,
      H,
      0,
      doorT,
      H / 2,
      doorT / 2,
      slabFillet,
      false,
      emptyRects,
      emptyHoles,
    );
    // Cap flat back at z = 0 (normal -Z, loop CW around +Z) with matching through-hole inner loops
    const capLoop: AnalyticEdge[] = [];
    for (let c = 3; c >= 0; c--) {
      const cPrev = (c + 3) % 4;
      const cur = rearSt.corners[c];
      const prev = rearSt.corners[cPrev];
      if (cur.isArc) {
        capLoop.push(circleEdge(cur.endPt, cur.startPt, cur.center, [0, 0, -1], cur.radius));
      }
      capLoop.push(lineEdge(cur.startPt, prev.endPt));
    }
    const capInnerLoops: AnalyticEdge[][] = [];
    const toCap = (u: number, v: number): Vec3 => [u, H / 2 + v, 0];
    for (const rect of leafRects) {
      // Opposite winding to z=doorT (CCW around +Z = CW around -Z outward normal)
      capInnerLoops.push(
        buildRectHoleLoop3D(
          rect.centerX,
          rect.centerY,
          rect.width,
          rect.height,
          rect.cornerRadius,
          toCap,
          [0, 0, 1],
          false,
        ),
      );
    }
    for (const hole of leafHoles) {
      capInnerLoops.push(
        buildCircularHoleLoop3D(
          hole.x,
          hole.y,
          hole.diameter / 2,
          toCap,
          [0, 0, 1],
          false,
        ),
      );
    }
    faces.push(makePlaneFace([0, H / 2, 0], [0, 0, -1], capLoop, capInnerLoops));
    emitFrontThroughBores(faces, doorT, 0);
    return transformAnalyticBrepSolid({ faces }, flipToDoorFrame);
  }

  // 2. Single-door folded pan ('plain')
  if (centerStyle === 'plain') {
    const doorFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.32));
    const panBrep = buildFiveSidedCabinetAnalyticBrep({
      width: leafW,
      height: H,
      zRear: 0,
      zFront: doorT,
      wallThickness: panWall,
      edgeFillet: doorFillet,
      useGutter: false,
      gWidth: 0,
      lipT: 0,
      lipProtrusion: 0,
      acceptedRectsByFace: emptyRects,
      acceptedHolesByFace: emptyHoles,
    });
    return transformAnalyticBrepSolid(panBrep, flipToDoorFrame);
  }

  const t = panWall;
  const doorFillet = clampNum(
    edgeFillet,
    0,
    Math.min(
      8,
      doorT * 0.32,
      Math.max(0, doorT - t - 2.6),
      (leafW - 2 * t) * 0.25,
      (H - 2 * t) * 0.2,
    ),
  );
  const rOut = doorFillet >= 0.15 ? doorFillet : 0;
  const rIn = rOut > t + 0.15 ? rOut - t : 0;

  const stopClearY = Math.max(t + 2.0, rOut + 1.2);
  const stopH = Math.min(H * 0.18, 28);
  const stopY0 = stopClearY;
  const stopY1 = stopY0 + stopH;
  const stopY2 = H - stopY1;
  const stopY3 = H - stopY0;
  const astragalW = clampNum(Math.min(14, leafW * 0.08), 8, 15);
  const stopZ = clampNum(Math.max(t + 1.5, rOut + 0.6), t + 1.0, doorT - t - 2.0);
  const chanZ = clampNum(
    Math.min(doorT - t - 1.5, Math.max(stopZ + 4.5, doorT * 0.56)),
    stopZ + 2.0,
    doorT - t - 0.8,
  );

  // 3. Double-door 'astragal' leaf:
  //    In the pre-flip (+Z front) coordinate frame:
  //    - Door outer back (z=0 in door frame) corresponds to zFront = doorT
  //    - Door open rim (z=doorT in door frame) corresponds to zRear = 0
  //    - Door -X center edge (x=xL in door frame) corresponds to +X (x=xR) before rotateY(PI)!
  //    Instead of flipping coordinates mentally, build directly in the canonical door-leaf frame
  //    by transforming the filleted open-back shells FIRST, then attaching the flat astragal
  //    directly on x = xL in door coordinates!
  if (centerStyle === 'astragal') {
    const preFaces: AnalyticFace[] = [];
    // Skip 'right' (+X) on outer shell because after flipToDoorFrame it becomes the -X (x = xL)
    // outer wall where the astragal attaches. Emit zero rim faces here — the ENTIRE flat z = doorT
    // rear rim (outer perimeter + astragal + 2 inner holes) is emitted as ONE single PLANE face below!
    emitOpenBackAnalyticShell(
      preFaces,
      xL,
      xR,
      0,
      H,
      0,
      doorT,
      H / 2,
      doorT / 2,
      rOut,
      false,
      emptyRects,
      emptyHoles,
      { right: true },
    );
    emitOpenBackAnalyticShell(
      preFaces,
      xL + t,
      xR - t,
      t,
      H - t,
      0,
      doorT - t,
      H / 2,
      doorT / 2,
      rIn,
      true,
      emptyRects,
      emptyHoles,
    );
    emitFrontThroughBores(preFaces, doorT, doorT - t);

    // Transform the smooth filleted pan (minus the flat -X outer wall & merged z = doorT rim) to door coords
    const doorSolid = transformAnalyticBrepSolid({ faces: preFaces }, flipToDoorFrame);
    const faces = doorSolid.faces;

    const xA = xL - astragalW;
    const xALip = xA + t;
    const addPoly = (pts: Vec3[], normal: Vec3) => {
      const f = makePlanarPolygonFace(pts, normal);
      if (f) faces.push(f);
    };

    // (a) Main flat -X wall polygon around the astragal (normal -X = [-1, 0, 0])
    addPoly(
      [
        [xL, rOut, rOut],
        [xL, rOut, doorT],
        [xL, stopY0, doorT],
        [xL, stopY0, stopZ],
        [xL, stopY1, stopZ],
        [xL, stopY1, chanZ],
        [xL, stopY2, chanZ],
        [xL, stopY2, stopZ],
        [xL, stopY3, stopZ],
        [xL, stopY3, doorT],
        [xL, H - rOut, doorT],
        [xL, H - rOut, rOut],
      ],
      [-1, 0, 0],
    );

    // (b) Exposed flat -X wall inside the middle astragal rebate channel (normal -X)
    addPoly(
      [
        [xL, stopY1, chanZ + t],
        [xL, stopY1, doorT],
        [xL, stopY2, doorT],
        [xL, stopY2, chanZ + t],
      ],
      [-1, 0, 0],
    );

    // (c) ONE single continuous flat +Z rear rim + astragal cap face at z = doorT (normal +Z)
    //     with 2 inner holes (inner pan cavity + middle rebate pocket opening) and ZERO corner seam lines!
    const zPos: Vec3 = [0, 0, 1];
    const pushLineIfValid = (arr: AnalyticEdge[], a: Vec3, b: Vec3) => {
      if (v3Dist(a, b) > 1e-6) arr.push(lineEdge(a, b));
    };
    const rearRimOuterLoop: AnalyticEdge[] = [];
    // Left (-X) outer profile descending around astragal
    pushLineIfValid(rearRimOuterLoop, [xL, H - rOut, doorT], [xL, stopY3, doorT]);
    pushLineIfValid(rearRimOuterLoop, [xL, stopY3, doorT], [xA, stopY3, doorT]);
    pushLineIfValid(rearRimOuterLoop, [xA, stopY3, doorT], [xA, stopY0, doorT]);
    pushLineIfValid(rearRimOuterLoop, [xA, stopY0, doorT], [xL, stopY0, doorT]);
    pushLineIfValid(rearRimOuterLoop, [xL, stopY0, doorT], [xL, rOut, doorT]);
    // BL outer arc -> bottom -> BR outer arc -> right -> TR outer arc -> top -> TL outer arc (CCW around +Z)
    if (rOut >= 0.05) {
      rearRimOuterLoop.push(
        circleEdge([xL, rOut, doorT], [xL + rOut, 0, doorT], [xL + rOut, rOut, doorT], zPos, rOut),
      );
    }
    pushLineIfValid(rearRimOuterLoop, [xL + rOut, 0, doorT], [xR - rOut, 0, doorT]);
    if (rOut >= 0.05) {
      rearRimOuterLoop.push(
        circleEdge([xR - rOut, 0, doorT], [xR, rOut, doorT], [xR - rOut, rOut, doorT], zPos, rOut),
      );
    }
    pushLineIfValid(rearRimOuterLoop, [xR, rOut, doorT], [xR, H - rOut, doorT]);
    if (rOut >= 0.05) {
      rearRimOuterLoop.push(
        circleEdge(
          [xR, H - rOut, doorT],
          [xR - rOut, H, doorT],
          [xR - rOut, H - rOut, doorT],
          zPos,
          rOut,
        ),
      );
    }
    pushLineIfValid(rearRimOuterLoop, [xR - rOut, H, doorT], [xL + rOut, H, doorT]);
    if (rOut >= 0.05) {
      rearRimOuterLoop.push(
        circleEdge(
          [xL + rOut, H, doorT],
          [xL, H - rOut, doorT],
          [xL + rOut, H - rOut, doorT],
          zPos,
          rOut,
        ),
      );
    }
    // Inner hole 1: inner pan cavity perimeter at z = doorT (CW around +Z)
    const innerDoorStation = buildPerimeterStation(xL + t, xR - t, t, H - t, 0, doorT, rIn);
    const innerPanHoleLoopCW = buildStationLoop(innerDoorStation, false);
    // Inner hole 2: rebate pocket opening at z = doorT (CW around +Z)
    const rebateOpeningInnerLoop: AnalyticEdge[] = [
      lineEdge([xALip, stopY1, doorT], [xALip, stopY2, doorT]),
      lineEdge([xALip, stopY2, doorT], [xL, stopY2, doorT]),
      lineEdge([xL, stopY2, doorT], [xL, stopY1, doorT]),
      lineEdge([xL, stopY1, doorT], [xALip, stopY1, doorT]),
    ];
    faces.push(
      makePlaneFace(
        [xL, H / 2, doorT],
        zPos,
        rearRimOuterLoop,
        [innerPanHoleLoopCW, rebateOpeningInnerLoop],
      ),
    );

    // (d) Outer -X face of the entire astragal (x = xA, normal -X):
    //     Spans y in [stopY0, stopY3] continuously!
    //     Note: along z = doorT, it touches the SINGLE unbroken edge (xA, stopY3, doorT) -> (xA, stopY0, doorT)
    //     from rearRimOuterLoop above! So this face traverses (xA, stopY0, doorT) -> (xA, stopY3, doorT)!
    addPoly(
      [
        [xA, stopY0, stopZ],
        [xA, stopY0, doorT],
        [xA, stopY3, doorT],
        [xA, stopY3, stopZ],
        [xA, stopY2, stopZ],
        [xA, stopY2, chanZ],
        [xA, stopY1, chanZ],
        [xA, stopY1, stopZ],
      ],
      [-1, 0, 0],
    );

    // (e) Outer -Z faces of lower stop block, middle channel web, upper stop block (normal -Z)
    addPoly(
      [
        [xA, stopY0, stopZ],
        [xA, stopY1, stopZ],
        [xL, stopY1, stopZ],
        [xL, stopY0, stopZ],
      ],
      [0, 0, -1],
    );
    addPoly(
      [
        [xA, stopY1, chanZ],
        [xA, stopY2, chanZ],
        [xL, stopY2, chanZ],
        [xL, stopY1, chanZ],
      ],
      [0, 0, -1],
    );
    addPoly(
      [
        [xA, stopY2, stopZ],
        [xA, stopY3, stopZ],
        [xL, stopY3, stopZ],
        [xL, stopY2, stopZ],
      ],
      [0, 0, -1],
    );

    // (f) Bottom & top end caps of astragal (y = stopY0 normal -Y, y = stopY3 normal +Y)
    addPoly(
      [
        [xA, stopY0, stopZ],
        [xL, stopY0, stopZ],
        [xL, stopY0, doorT],
        [xA, stopY0, doorT],
      ],
      [0, -1, 0],
    );
    addPoly(
      [
        [xA, stopY3, doorT],
        [xL, stopY3, doorT],
        [xL, stopY3, stopZ],
        [xA, stopY3, stopZ],
      ],
      [0, 1, 0],
    );

    // (g) Step faces at y = stopY1 (normal +Y, top of lower stop block) and y = stopY2 (normal -Y, bottom of upper stop block)
    //     Note: along y = stopY1, solid exists for z in [stopZ, chanZ] (x in [xA, xL]) and for z in [chanZ + t, doorT] (x in [xALip, xL])!
    //     Wait: between z = chanZ and z = chanZ + t, the middle channel web fills x in [xA, xL] — so that band is INTERNAL (solid on both sides of y = stopY1)!
    //     And for z in [chanZ + t, doorT], x in [xA, xALip] is the channel lip (INTERNAL across y = stopY1!),
    //     while x in [xALip, xL] is the OPEN rebate pocket (EXPOSED face on y = stopY1)!
    //     Let's emit BOTH exposed rectangles on y = stopY1 (normal +Y):
    addPoly(
      [
        [xA, stopY1, chanZ],
        [xL, stopY1, chanZ],
        [xL, stopY1, stopZ],
        [xA, stopY1, stopZ],
      ],
      [0, 1, 0],
    );
    addPoly(
      [
        [xALip, stopY1, doorT],
        [xL, stopY1, doorT],
        [xL, stopY1, chanZ + t],
        [xALip, stopY1, chanZ + t],
      ],
      [0, 1, 0],
    );
    //     And BOTH exposed rectangles on y = stopY2 (normal -Y):
    addPoly(
      [
        [xA, stopY2, stopZ],
        [xL, stopY2, stopZ],
        [xL, stopY2, chanZ],
        [xA, stopY2, chanZ],
      ],
      [0, -1, 0],
    );
    addPoly(
      [
        [xALip, stopY2, chanZ + t],
        [xL, stopY2, chanZ + t],
        [xL, stopY2, doorT],
        [xALip, stopY2, doorT],
      ],
      [0, -1, 0],
    );

    // (h) Inner walls of the middle rebate channel pocket (y in [stopY1, stopY2]):
    //     - Back of channel at z = chanZ + t (normal +Z)
    addPoly(
      [
        [xALip, stopY1, chanZ + t],
        [xL, stopY1, chanZ + t],
        [xL, stopY2, chanZ + t],
        [xALip, stopY2, chanZ + t],
      ],
      [0, 0, 1],
    );
    //     - Inner face of channel lip at x = xALip (normal +X)
    addPoly(
      [
        [xALip, stopY1, chanZ + t],
        [xALip, stopY2, chanZ + t],
        [xALip, stopY2, doorT],
        [xALip, stopY1, doorT],
      ],
      [1, 0, 0],
    );

    return doorSolid;
  }

  // 4. Double-door 'overlap_notch' leaf:
  //    Center edge is at x = xR (+X in door coordinates; -X = 'left' in pre-flip frame!).
  //    Top & bottom corner relief notches cut the flat +X vertical return flange back cleanly
  //    to z = zNotch = max(t, rOut) in y in [yCorner, notchY0] and [notchY1, H - yCorner],
  //    and to z = midReturnZ in y in [notchY0, notchY1], while preserving ALL 4 smooth
  //    CYLINDRICAL_SURFACE + SPHERICAL_SURFACE bends at radius rOut / rIn!
  const notchY0 = stopY1 + 3.0;
  const notchY1 = H - notchY0;
  const yCorner = Math.max(t, rOut);
  const zNotch = Math.max(t, rOut);
  const midReturnZ = clampNum(chanZ - 2.0, zNotch + 1.5, doorT - 2.0);
  const yIn0 = t + rIn; // equals Math.max(t, rOut) === yCorner!
  const yIn1 = H - yIn0;

  const preFaces: AnalyticFace[] = [];
  // Skip 'left' (-X in pre-flip frame -> becomes +X = xR in door frame!) on BOTH outer and inner shells.
  // Emit zero rim faces here — the ENTIRE C-shaped flat z = doorT rim is emitted as ONE single PLANE face below!
  emitOpenBackAnalyticShell(
    preFaces,
    xL,
    xR,
    0,
    H,
    0,
    doorT,
    H / 2,
    doorT / 2,
    rOut,
    false,
    emptyRects,
    emptyHoles,
    { left: true },
  );
  emitOpenBackAnalyticShell(
    preFaces,
    xL + t,
    xR - t,
    t,
    H - t,
    0,
    doorT - t,
    H / 2,
    doorT / 2,
    rIn,
    true,
    emptyRects,
    emptyHoles,
    { left: true },
  );
  emitFrontThroughBores(preFaces, doorT, doorT - t);

  const doorSolid = transformAnalyticBrepSolid({ faces: preFaces }, flipToDoorFrame);
  const faces = doorSolid.faces;
  const addPoly = (pts: Vec3[], normal: Vec3) => {
    const f = makePlanarPolygonFace(pts, normal);
    if (f) faces.push(f);
  };

  // Unify both rOut >= t and rOut < t cleanly using exact inner tangent coordinates:
  //   yIn0 = t + rIn (= max(t, rOut)), zIn0 = t + rIn (= max(t, rOut)).
  //   Keeping a small 0.5 mm tangent shelf (yShelf = yIn0 + 0.5, zNotchSafe = zIn0 + 0.5)
  //   ensures every fillet cylinder's straight boundary edge stays ONE unbroken LINE!
  const yShelf = yIn0 + 0.5;
  const zNotchSafe = yIn0 + 0.5;
  const midZSafe = Math.max(midReturnZ, zNotchSafe + 1.0);

  // (a) Outer +X face at x = xR (normal +X, CCW viewed from +X)
  addPoly(
    [
      [xR, rOut, doorT],
      [xR, rOut, rOut],
      [xR, H - rOut, rOut],
      [xR, H - rOut, doorT],
      [xR, H - yShelf, doorT],
      [xR, H - yShelf, zNotchSafe],
      [xR, notchY1, zNotchSafe],
      [xR, notchY1, midZSafe],
      [xR, notchY0, midZSafe],
      [xR, notchY0, zNotchSafe],
      [xR, yShelf, zNotchSafe],
      [xR, yShelf, doorT],
    ],
    [1, 0, 0],
  );

  // (b) Inner +X face at x = xR - t (normal -X, CCW viewed from -X)
  addPoly(
    [
      [xR - t, yIn0, yIn0],
      [xR - t, yIn0, doorT],
      [xR - t, yShelf, doorT],
      [xR - t, yShelf, zNotchSafe],
      [xR - t, notchY0, zNotchSafe],
      [xR - t, notchY0, midZSafe],
      [xR - t, notchY1, midZSafe],
      [xR - t, notchY1, zNotchSafe],
      [xR - t, H - yShelf, zNotchSafe],
      [xR - t, H - yShelf, doorT],
      [xR - t, yIn1, doorT],
      [xR - t, yIn1, yIn0],
    ],
    [-1, 0, 0],
  );

  // (c) ONE single continuous C-shaped +Z rear rim face at z = doorT (normal +Z, ZERO corner seam lines!)
  const zPos: Vec3 = [0, 0, 1];
  const zNeg: Vec3 = [0, 0, -1];
  const pushLine = (arr: AnalyticEdge[], a: Vec3, b: Vec3) => {
    if (v3Dist(a, b) > 1e-6) arr.push(lineEdge(a, b));
  };
  const cRimLoop: AnalyticEdge[] = [];
  // Lower +X outer stub -> step inward at y = yShelf -> lower inner +X stub down to yIn0
  pushLine(cRimLoop, [xR, rOut, doorT], [xR, yShelf, doorT]);
  pushLine(cRimLoop, [xR, yShelf, doorT], [xR - t, yShelf, doorT]);
  pushLine(cRimLoop, [xR - t, yShelf, doorT], [xR - t, yIn0, doorT]);
  // Inner pan perimeter CW around +Z (BR -> bottom -> BL -> left -> TL -> top -> TR)
  if (rIn >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xR - t, yIn0, doorT],
        [xR - t - rIn, t, doorT],
        [xR - t - rIn, yIn0, doorT],
        zNeg,
        rIn,
      ),
    );
  }
  pushLine(cRimLoop, [xR - t - rIn, t, doorT], [xL + t + rIn, t, doorT]);
  if (rIn >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xL + t + rIn, t, doorT],
        [xL + t, yIn0, doorT],
        [xL + t + rIn, yIn0, doorT],
        zNeg,
        rIn,
      ),
    );
  }
  pushLine(cRimLoop, [xL + t, yIn0, doorT], [xL + t, yIn1, doorT]);
  if (rIn >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xL + t, yIn1, doorT],
        [xL + t + rIn, H - t, doorT],
        [xL + t + rIn, yIn1, doorT],
        zNeg,
        rIn,
      ),
    );
  }
  pushLine(cRimLoop, [xL + t + rIn, H - t, doorT], [xR - t - rIn, H - t, doorT]);
  if (rIn >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xR - t - rIn, H - t, doorT],
        [xR - t, yIn1, doorT],
        [xR - t - rIn, yIn1, doorT],
        zNeg,
        rIn,
      ),
    );
  }
  // Upper inner +X stub -> step outward at y = H - yShelf -> upper outer +X stub
  pushLine(cRimLoop, [xR - t, yIn1, doorT], [xR - t, H - yShelf, doorT]);
  pushLine(cRimLoop, [xR - t, H - yShelf, doorT], [xR, H - yShelf, doorT]);
  pushLine(cRimLoop, [xR, H - yShelf, doorT], [xR, H - rOut, doorT]);
  // Outer pan perimeter CCW around +Z (TR -> top -> TL -> left -> BL -> bottom -> BR)
  if (rOut >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xR, H - rOut, doorT],
        [xR - rOut, H, doorT],
        [xR - rOut, H - rOut, doorT],
        zPos,
        rOut,
      ),
    );
  }
  pushLine(cRimLoop, [xR - rOut, H, doorT], [xL + rOut, H, doorT]);
  if (rOut >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xL + rOut, H, doorT],
        [xL, H - rOut, doorT],
        [xL + rOut, H - rOut, doorT],
        zPos,
        rOut,
      ),
    );
  }
  pushLine(cRimLoop, [xL, H - rOut, doorT], [xL, rOut, doorT]);
  if (rOut >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xL, rOut, doorT],
        [xL + rOut, 0, doorT],
        [xL + rOut, rOut, doorT],
        zPos,
        rOut,
      ),
    );
  }
  pushLine(cRimLoop, [xL + rOut, 0, doorT], [xR - rOut, 0, doorT]);
  if (rOut >= 0.05) {
    cRimLoop.push(
      circleEdge(
        [xR - rOut, 0, doorT],
        [xR, rOut, doorT],
        [xR - rOut, rOut, doorT],
        zPos,
        rOut,
      ),
    );
  }
  faces.push(makePlaneFace([xL, H / 2, doorT], zPos, cRimLoop));

  // (d) 7 exposed notch cut faces connecting outer x = xR to inner x = xR - t (all strict CCW!)
  // 1) Lower shelf horizontal cut face at y = yShelf (normal +Y)
  addPoly(
    [
      [xR, yShelf, zNotchSafe],
      [xR - t, yShelf, zNotchSafe],
      [xR - t, yShelf, doorT],
      [xR, yShelf, doorT],
    ],
    [0, 1, 0],
  );
  // 2) Lower notch back face at z = zNotchSafe (normal +Z)
  addPoly(
    [
      [xR, yShelf, zNotchSafe],
      [xR, notchY0, zNotchSafe],
      [xR - t, notchY0, zNotchSafe],
      [xR - t, yShelf, zNotchSafe],
    ],
    [0, 0, 1],
  );
  // 3) Lower lip shoulder at y = notchY0 (normal -Y)
  addPoly(
    [
      [xR, notchY0, midZSafe],
      [xR - t, notchY0, midZSafe],
      [xR - t, notchY0, zNotchSafe],
      [xR, notchY0, zNotchSafe],
    ],
    [0, -1, 0],
  );
  // 4) Middle return lip front rim at z = midZSafe (normal +Z)
  addPoly(
    [
      [xR, notchY0, midZSafe],
      [xR, notchY1, midZSafe],
      [xR - t, notchY1, midZSafe],
      [xR - t, notchY0, midZSafe],
    ],
    [0, 0, 1],
  );
  // 5) Upper lip shoulder at y = notchY1 (normal +Y)
  addPoly(
    [
      [xR, notchY1, zNotchSafe],
      [xR - t, notchY1, zNotchSafe],
      [xR - t, notchY1, midZSafe],
      [xR, notchY1, midZSafe],
    ],
    [0, 1, 0],
  );
  // 6) Upper notch back face at z = zNotchSafe (normal +Z)
  addPoly(
    [
      [xR, notchY1, zNotchSafe],
      [xR, H - yShelf, zNotchSafe],
      [xR - t, H - yShelf, zNotchSafe],
      [xR - t, notchY1, zNotchSafe],
    ],
    [0, 0, 1],
  );
  // 7) Upper shelf horizontal cut face at y = H - yShelf (normal -Y)
  addPoly(
    [
      [xR, H - yShelf, doorT],
      [xR - t, H - yShelf, doorT],
      [xR - t, H - yShelf, zNotchSafe],
      [xR, H - yShelf, zNotchSafe],
    ],
    [0, -1, 0],
  );

  return doorSolid;
}


export { buildOrganizerBoxAnalyticBrep } from './boxAnalyticBrep';

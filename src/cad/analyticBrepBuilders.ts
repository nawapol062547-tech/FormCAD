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
): AnalyticBrepSolid {
  const panWall = clampNum(wallT, 1.2, Math.min(doorT * 0.35, leafW * 0.15));
  const xL = -leafW / 2;
  const xR = leafW / 2;
  const emptyRects: Record<CabinetFaceId, RectCutout2D[]> = {
    front: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const emptyHoles: Record<CabinetFaceId, Hole2D[]> = {
    front: [],
    left: [],
    right: [],
    top: [],
    bottom: [],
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
    // Cap flat back at z = 0 (normal -Z, loop CW around +Z)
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
    faces.push(makePlaneFace([0, H / 2, 0], [0, 0, -1], capLoop));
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

// ── Organizer Box Analytic B-Rep Builder ─────────────────────────────────────

interface RoundedRect2DSegment {
  kind: 'line' | 'arc';
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  cu?: number;
  cv?: number;
  r?: number;
}

/**
 * Builds an exact 2D rounded rectangle contour in (u, v) plane (where 3D point at height y is [u, y, -v]),
 * winding CCW in (u, v) (which is CCW when viewed from +Y!).
 * Optionally inserts exact split points along the 4 straight sides (for stepped divider wall junctions).
 */
function buildRoundedRectSegments2D(
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  rBR: number,
  rTR: number,
  rTL: number,
  rBL: number,
  xSplits: number[] = [],
  vSplits: number[] = [],
): RoundedRect2DSegment[] {
  const segs: RoundedRect2DSegment[] = [];

  const pushSplitLine = (
    aU: number,
    aV: number,
    bU: number,
    bV: number,
    splits: number[],
    alongU: boolean,
  ) => {
    const pts: Array<[number, number]> = [[aU, aV]];
    if (alongU) {
      const lo = Math.min(aU, bU);
      const hi = Math.max(aU, bU);
      const filtered = splits.filter((s) => s > lo + 1e-5 && s < hi - 1e-5);
      if (aU > bU) filtered.reverse();
      for (const s of filtered) pts.push([s, aV]);
    } else {
      const lo = Math.min(aV, bV);
      const hi = Math.max(aV, bV);
      const filtered = splits.filter((s) => s > lo + 1e-5 && s < hi - 1e-5);
      if (aV > bV) filtered.reverse();
      for (const s of filtered) pts.push([aU, s]);
    }
    pts.push([bU, bV]);
    for (let i = 0; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) > 1e-6) {
        segs.push({
          kind: 'line',
          u0: pts[i][0],
          v0: pts[i][1],
          u1: pts[i + 1][0],
          v1: pts[i + 1][1],
        });
      }
    }
  };

  // Bottom edge (-v): u from uMin + rBL -> uMax - rBR
  pushSplitLine(uMin + rBL, vMin, uMax - rBR, vMin, xSplits, true);
  // BR corner arc
  if (rBR > 0.05) {
    segs.push({
      kind: 'arc',
      u0: uMax - rBR,
      v0: vMin,
      u1: uMax,
      v1: vMin + rBR,
      cu: uMax - rBR,
      cv: vMin + rBR,
      r: rBR,
    });
  }
  // Right edge (+u): v from vMin + rBR -> vMax - rTR
  pushSplitLine(uMax, vMin + rBR, uMax, vMax - rTR, vSplits, false);
  // TR corner arc
  if (rTR > 0.05) {
    segs.push({
      kind: 'arc',
      u0: uMax,
      v0: vMax - rTR,
      u1: uMax - rTR,
      v1: vMax,
      cu: uMax - rTR,
      cv: vMax - rTR,
      r: rTR,
    });
  }
  // Top edge (+v): u from uMax - rTR -> uMin + rTL
  pushSplitLine(uMax - rTR, vMax, uMin + rTL, vMax, xSplits, true);
  // TL corner arc
  if (rTL > 0.05) {
    segs.push({
      kind: 'arc',
      u0: uMin + rTL,
      v0: vMax,
      u1: uMin,
      v1: vMax - rTL,
      cu: uMin + rTL,
      cv: vMax - rTL,
      r: rTL,
    });
  }
  // Left edge (-u): v from vMax - rTL -> vMin + rBL
  pushSplitLine(uMin, vMax - rTL, uMin, vMin + rBL, vSplits, false);
  // BL corner arc
  if (rBL > 0.05) {
    segs.push({
      kind: 'arc',
      u0: uMin,
      v0: vMin + rBL,
      u1: uMin + rBL,
      v1: vMin,
      cu: uMin + rBL,
      cv: vMin + rBL,
      r: rBL,
    });
  }

  return segs;
}

function segments2DToHorizontalLoop3D(
  segs: RoundedRect2DSegment[],
  y: number,
  ccwAroundPosY: boolean,
): AnalyticEdge[] {
  const pt3 = (u: number, v: number): Vec3 => [u, y, -v];
  // In 3D with p = [u, y, -v]: (+u) x (+v) = [1,0,0] x [0,0,-1] = [0, +1, 0] = +Y!
  // So CCW in 2D (u, v) IS strictly CCW around +Y!
  const posY: Vec3 = [0, 1, 0];
  const ccwLoop: AnalyticEdge[] = segs.map((s) =>
    s.kind === 'line'
      ? lineEdge(pt3(s.u0, s.v0), pt3(s.u1, s.v1))
      : circleEdge(pt3(s.u0, s.v0), pt3(s.u1, s.v1), pt3(s.cu!, s.cv!), posY, s.r!),
  );
  return ccwAroundPosY ? ccwLoop : reverseLoop(ccwLoop);
}

/**
 * Emits exact vertical wall faces (PLANE + CYLINDRICAL_SURFACE) extruded between yBot and yTop
 * along a 2D CCW contour.
 * - `outwardFacesOut`: true for outer shell walls (outward normal points outside the loop),
 *                      false for inner cavity/pocket walls (outward normal points inside the loop).
 */
function emitExtrudedContourWalls(
  faces: AnalyticFace[],
  segsCCW: RoundedRect2DSegment[],
  yBot: number,
  yTop: number,
  outwardFacesOut: boolean,
): void {
  const pt3 = (u: number, v: number, y: number): Vec3 => [u, y, -v];
  const posY: Vec3 = [0, 1, 0];
  const negY: Vec3 = [0, -1, 0];

  for (const s of segsCCW) {
    const b0 = pt3(s.u0, s.v0, yBot);
    const b1 = pt3(s.u1, s.v1, yBot);
    const t1 = pt3(s.u1, s.v1, yTop);
    const t0 = pt3(s.u0, s.v0, yTop);

    if (s.kind === 'line') {
      // For outer wall (outwardFacesOut=true): b0 -> b1 -> t1 -> t0 winds CCW viewed from outside!
      const baseLoop: AnalyticEdge[] = [
        lineEdge(b0, b1),
        lineEdge(b1, t1),
        lineEdge(t1, t0),
        lineEdge(t0, b0),
      ];
      const du = s.u1 - s.u0;
      const dv = s.v1 - s.v0;
      // Right-hand outward normal in (u, v) for CCW edge (du, dv) is (+dv, -du) -> 3D: [dv, 0, du]
      const outN = v3Norm([dv, 0, du]);
      faces.push(
        makePlaneFace(
          b0,
          outwardFacesOut ? outN : v3Neg(outN),
          outwardFacesOut ? baseLoop : reverseLoop(baseLoop),
        ),
      );
    } else {
      const cBot = pt3(s.cu!, s.cv!, yBot);
      const cTop = pt3(s.cu!, s.cv!, yTop);
      const baseLoop: AnalyticEdge[] = [
        circleEdge(b0, b1, cBot, posY, s.r!),
        lineEdge(b1, t1),
        circleEdge(t1, t0, cTop, negY, s.r!),
        lineEdge(t0, b0),
      ];
      const refX = v3Norm(v3Sub(b0, cBot));
      faces.push({
        surface: {
          kind: 'cylinder',
          origin: cBot,
          axisZ: posY,
          refX,
          radius: s.r!,
        },
        sameSense: outwardFacesOut,
        outerLoop: outwardFacesOut ? baseLoop : reverseLoop(baseLoop),
      });
    }
  }
}

/**
 * Builds the exact smooth analytic STEP AP214 B-Rep for the Open-Top Multi-Compartment
 * Organizer Box (box_monolithic_body).
 * - Vertical outer & inner corner fillets -> exact CYLINDRICAL_SURFACE
 * - 45-deg bottom chamfer corners -> exact CONICAL_SURFACE (when chamfer <= outerFillet)
 *   or exact smooth rational degree-(2x1) B_SPLINE_SURFACE_WITH_KNOTS (when chamfer > outerFillet)
 * - Flat bottom, outer walls, top rim, dividers, pocket walls & floors -> clean PLANE faces
 */
export function buildOrganizerBoxAnalyticBrep(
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
): AnalyticBrepSolid {
  const innerW = Math.max(4, W - 2 * wallT);
  const innerD = Math.max(4, D - 2 * wallT);
  const hw = innerW / 2;
  const hd = innerD / 2;
  const yFloor = clampNum(baseT, 1, H - 1);
  const yDiv = clampNum(yFloor + divH, yFloor + 1, H);
  const isFlushDividers = H - yDiv < 0.15;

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

  const uEdges: number[] = [-hw];
  for (const xc of sortedXDivs) uEdges.push(xc - divT / 2, xc + divT / 2);
  uEdges.push(hw);

  const vEdges: number[] = [-hd];
  for (const vc of sortedVDivs) vEdges.push(vc - divT / 2, vc + divT / 2);
  vEdges.push(hd);

  const cols = sortedXDivs.length + 1;
  const rows = sortedVDivs.length + 1;
  const pocketW = Math.max(1, uEdges[1] - uEdges[0]);
  const pocketD = Math.max(1, vEdges[1] - vEdges[0]);

  const maxInnerFillet = Math.max(
    0,
    Math.min(
      cols === 1 ? innerW / 2 - 0.5 : pocketW - 0.5,
      rows === 1 ? innerD / 2 - 0.5 : pocketD - 0.5,
    ),
  );
  const rOut = clampNum(outerFillet, 0, Math.min(W, D) / 2 - 0.1);
  const rIn = clampNum(Math.max(0, rOut - wallT), 0, maxInnerFillet);
  const effROut = rOut > 0.05 ? rOut : 0;
  const effRIn = rIn > 0.05 ? rIn : 0;

  const faces: AnalyticFace[] = [];
  const pt3 = (u: number, v: number, y: number): Vec3 => [u, y, -v];
  const posY: Vec3 = [0, 1, 0];
  const negY: Vec3 = [0, -1, 0];

  const outerSegs = buildRoundedRectSegments2D(
    -W / 2,
    W / 2,
    -D / 2,
    D / 2,
    effROut,
    effROut,
    effROut,
    effROut,
  );

  // ── 1. OUTER SHELL (Bottom cap y=0, optional 45-deg chamfer y=0->C, outer wall y->H) ──
  const effChamfer =
    chamfer > 0.05 && effROut > 0.05 && Math.abs(chamfer - effROut) < 0.05 ? effROut : chamfer;

  if (effChamfer > 0.05) {
    const botW = Math.max(4, W - 2 * effChamfer);
    const botD = Math.max(4, D - 2 * effChamfer);
    const effBotR = effROut > 0.05 && effROut > effChamfer + 0.04 ? effROut - effChamfer : 0;
    const botSegs = buildRoundedRectSegments2D(
      -botW / 2,
      botW / 2,
      -botD / 2,
      botD / 2,
      effBotR,
      effBotR,
      effBotR,
      effBotR,
    );

    // Bottom cap at y = 0 (normal -Y -> loop CW around +Y!)
    faces.push(makePlaneFace([0, 0, 0], negY, segments2DToHorizontalLoop3D(botSegs, 0, false)));

    // 4 Sloped 45-deg chamfer sides (PLANE) + 4 Corner transitions (strictly positive-radius CONICAL_SURFACE)
    const hwOut = W / 2;
    const hdOut = D / 2;
    const hwBot = botW / 2;
    const hdBot = botD / 2;
    // When effChamfer > effROut, adjacent 45-deg chamfer planes meet along a straight 45-deg crease
    // from y = 0 up to yConeTip = effChamfer - effROut, where a coaxial 45-deg CONICAL_SURFACE
    // (radius = effROut > 0 at y = effChamfer) smoothly joins the vertical corner fillet!
    const yConeTip = effROut > 0.05 && effBotR === 0 ? Math.max(0, effChamfer - effROut) : 0;
    const hasCrease = yConeTip > 0.02;

    const sideSpecs: Array<{
      b0: [number, number];
      b1: [number, number];
      t0: [number, number];
      t1: [number, number];
      tip0: [number, number];
      tip1: [number, number];
    }> = [
      // Front (-v -> +Z): BL -> BR
      {
        b0: [-hwBot + effBotR, -hdBot],
        b1: [hwBot - effBotR, -hdBot],
        t0: [-hwOut + effROut, -hdOut],
        t1: [hwOut - effROut, -hdOut],
        tip0: [-hwOut + effROut, -hdOut + effROut],
        tip1: [hwOut - effROut, -hdOut + effROut],
      },
      // Right (+u -> +X): BR -> TR
      {
        b0: [hwBot, -hdBot + effBotR],
        b1: [hwBot, hdBot - effBotR],
        t0: [hwOut, -hdOut + effROut],
        t1: [hwOut, hdOut - effROut],
        tip0: [hwOut - effROut, -hdOut + effROut],
        tip1: [hwOut - effROut, hdOut - effROut],
      },
      // Back (+v -> -Z): TR -> TL
      {
        b0: [hwBot - effBotR, hdBot],
        b1: [-hwBot + effBotR, hdBot],
        t0: [hwOut - effROut, hdOut],
        t1: [-hwOut + effROut, hdOut],
        tip0: [hwOut - effROut, hdOut - effROut],
        tip1: [-hwOut + effROut, hdOut - effROut],
      },
      // Left (-u -> -X): TL -> BL
      {
        b0: [-hwBot, hdBot - effBotR],
        b1: [-hwBot, -hdBot + effBotR],
        t0: [-hwOut, hdOut - effROut],
        t1: [-hwOut, -hdOut + effROut],
        tip0: [-hwOut + effROut, hdOut - effROut],
        tip1: [-hwOut + effROut, -hdOut + effROut],
      },
    ];

    for (const ss of sideSpecs) {
      const polyPts: Vec3[] = hasCrease
        ? [
            pt3(ss.b0[0], ss.b0[1], 0),
            pt3(ss.b1[0], ss.b1[1], 0),
            pt3(ss.tip1[0], ss.tip1[1], yConeTip),
            pt3(ss.t1[0], ss.t1[1], effChamfer),
            pt3(ss.t0[0], ss.t0[1], effChamfer),
            pt3(ss.tip0[0], ss.tip0[1], yConeTip),
          ]
        : [
            pt3(ss.b0[0], ss.b0[1], 0),
            pt3(ss.b1[0], ss.b1[1], 0),
            pt3(ss.t1[0], ss.t1[1], effChamfer),
            pt3(ss.t0[0], ss.t0[1], effChamfer),
          ];
      const f = makePlanarPolygonFace(polyPts);
      if (f) faces.push(f);
    }

    if (effROut > 0.05) {
      const cornerSpecs = [
        {
          // BR (+u, -v)
          bStart: [hwBot - effBotR, -hdBot] as [number, number],
          bEnd: [hwBot, -hdBot + effBotR] as [number, number],
          bCenter: [hwBot - effBotR, -hdBot + effBotR] as [number, number],
          tStart: [hwOut - effROut, -hdOut] as [number, number],
          tEnd: [hwOut, -hdOut + effROut] as [number, number],
          tCenter: [hwOut - effROut, -hdOut + effROut] as [number, number],
        },
        {
          // TR (+u, +v)
          bStart: [hwBot, hdBot - effBotR] as [number, number],
          bEnd: [hwBot - effBotR, hdBot] as [number, number],
          bCenter: [hwBot - effBotR, hdBot - effBotR] as [number, number],
          tStart: [hwOut, hdOut - effROut] as [number, number],
          tEnd: [hwOut - effROut, hdOut] as [number, number],
          tCenter: [hwOut - effROut, hdOut - effROut] as [number, number],
        },
        {
          // TL (-u, +v)
          bStart: [-hwBot + effBotR, hdBot] as [number, number],
          bEnd: [-hwBot, hdBot - effBotR] as [number, number],
          bCenter: [-hwBot + effBotR, hdBot - effBotR] as [number, number],
          tStart: [-hwOut + effROut, hdOut] as [number, number],
          tEnd: [-hwOut, hdOut - effROut] as [number, number],
          tCenter: [-hwOut + effROut, hdOut - effROut] as [number, number],
        },
        {
          // BL (-u, -v)
          bStart: [-hwBot, -hdBot + effBotR] as [number, number],
          bEnd: [-hwBot + effBotR, -hdBot] as [number, number],
          bCenter: [-hwBot + effBotR, -hdBot + effBotR] as [number, number],
          tStart: [-hwOut, -hdOut + effROut] as [number, number],
          tEnd: [-hwOut + effROut, -hdOut] as [number, number],
          tCenter: [-hwOut + effROut, -hdOut + effROut] as [number, number],
        },
      ];

      for (const cs of cornerSpecs) {
        const tS = pt3(cs.tStart[0], cs.tStart[1], effChamfer);
        const tE = pt3(cs.tEnd[0], cs.tEnd[1], effChamfer);
        const tC = pt3(cs.tCenter[0], cs.tCenter[1], effChamfer);

        if (effBotR > 0.02) {
          // Coaxial 45-deg CONICAL_SURFACE frustum (radius grows from effBotR > 0 to effROut)
          const bS = pt3(cs.bStart[0], cs.bStart[1], 0);
          const bE = pt3(cs.bEnd[0], cs.bEnd[1], 0);
          const bC = pt3(cs.bCenter[0], cs.bCenter[1], 0);
          const refX = v3Norm(v3Sub(bS, bC));
          const semiAngle = Math.atan2(effROut - effBotR, effChamfer);
          faces.push({
            surface: {
              kind: 'cone',
              origin: bC,
              axisZ: posY,
              refX,
              radius: effBotR,
              semiAngle,
            },
            sameSense: true,
            outerLoop: [
              circleEdge(bS, bE, bC, posY, effBotR),
              lineEdge(bE, tE),
              circleEdge(tE, tS, tC, negY, effROut),
              lineEdge(tS, bS),
            ],
          });
        } else {
          // Exact 45-deg coaxial CONICAL_SURFACE with origin placed at top circle center tC
          // so CONICAL_SURFACE radius === effROut > 0 (SolidWorks/Parasolid requires radius > 0!)
          // and apex sits cleanly at y = yConeTip (0 when chamfer === effROut, or chamfer - effROut when deeper).
          const coneTip = pt3(cs.tCenter[0], cs.tCenter[1], yConeTip);
          const coneH = effChamfer - yConeTip;
          const refX = v3Norm(v3Sub(tS, tC));
          const semiAngle = Math.atan2(effROut, coneH);
          faces.push({
            surface: {
              kind: 'cone',
              origin: tC,
              axisZ: posY,
              refX,
              radius: effROut,
              semiAngle,
            },
            sameSense: true,
            outerLoop: [
              lineEdge(coneTip, tE),
              circleEdge(tE, tS, tC, negY, effROut),
              lineEdge(tS, coneTip),
            ],
          });
        }
      }
    }

    // Outer vertical walls (y = effChamfer -> H)
    emitExtrudedContourWalls(faces, outerSegs, effChamfer, H, true);
  } else {
    // Flat bottom cap at y = 0 (normal -Y)
    faces.push(makePlaneFace([0, 0, 0], negY, segments2DToHorizontalLoop3D(outerSegs, 0, false)));
    // Outer vertical walls (y = 0 -> H)
    emitExtrudedContourWalls(faces, outerSegs, 0, H, true);
  }

  // ── 2. TOP RIM + UNIFIED DIVIDER GRID + POCKETS ──
  const buildPocketSegs = (c: number, r: number): RoundedRect2DSegment[] => {
    const u0 = uEdges[2 * c];
    const u1 = uEdges[2 * c + 1];
    const v0 = vEdges[2 * r];
    const v1 = vEdges[2 * r + 1];
    const rBR = c === cols - 1 && r === 0 ? effRIn : 0;
    const rTR = c === cols - 1 && r === rows - 1 ? effRIn : 0;
    const rTL = c === 0 && r === rows - 1 ? effRIn : 0;
    const rBL = c === 0 && r === 0 ? effRIn : 0;
    return buildRoundedRectSegments2D(u0, u1, v0, v1, rBR, rTR, rTL, rBL);
  };

  const emitPocketWallsAndFloor = (pocketSegs: RoundedRect2DSegment[], yTop: number) => {
    // Vertical inward-facing pocket walls (yFloor -> yTop)
    emitExtrudedContourWalls(faces, pocketSegs, yFloor, yTop, false);
    // Flat pocket floor at y = yFloor (normal +Y -> CCW around +Y!)
    faces.push(
      makePlaneFace(
        pt3(pocketSegs[0].u0, pocketSegs[0].v0, yFloor),
        posY,
        segments2DToHorizontalLoop3D(pocketSegs, yFloor, true),
      ),
    );
  };

  if (!hasDividers) {
    const cavitySegs = buildPocketSegs(0, 0);
    // Top rim at y = H (normal +Y): outerLoop CCW, inner hole CW!
    faces.push(
      makePlaneFace(
        [0, H, 0],
        posY,
        segments2DToHorizontalLoop3D(outerSegs, H, true),
        [segments2DToHorizontalLoop3D(cavitySegs, H, false)],
      ),
    );
    emitPocketWallsAndFloor(cavitySegs, H);
  } else if (isFlushDividers) {
    // Flush dividers: ENTIRE top surface (outer rim + ALL dividers) is ONE single clean PLANE face
    // with cols * rows inner pocket hole loops (none touching the outer perimeter!)
    const pocketLoopsCW: AnalyticEdge[][] = [];
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const pSegs = buildPocketSegs(c, r);
        pocketLoopsCW.push(segments2DToHorizontalLoop3D(pSegs, H, false));
        emitPocketWallsAndFloor(pSegs, H);
      }
    }
    faces.push(
      makePlaneFace(
        [0, H, 0],
        posY,
        segments2DToHorizontalLoop3D(outerSegs, H, true),
        pocketLoopsCW,
      ),
    );
  } else {
    // Stepped dividers (yDiv < H):
    // Build with ZERO collinear edges anywhere in the solid:
    //   - Top rim (y = H): 1 PLANE with clean 8-edge outer & inner loops
    //   - 4 continuous inner perimeter walls (yFloor -> H): 1 PLANE per side with clean 90-deg
    //     divider notches (zero horizontal split seam at yDiv, zero collinear edges!)
    //   - 4 continuous inner corner fillets (yFloor -> H): 1 CYLINDRICAL_SURFACE per corner
    //   - Unified divider top (y = yDiv): 1 PLANE face (via half-edge cancellation)
    //   - Interior divider walls (yFloor -> yDiv) + pocket floors (y = yFloor)
    const innerTopSegs = buildRoundedRectSegments2D(
      -hw,
      hw,
      -hd,
      hd,
      effRIn,
      effRIn,
      effRIn,
      effRIn,
    );

    // 3a. Top rim at y = H (normal +Y): ONE clean PLANE face with unsplit inner hole loop
    faces.push(
      makePlaneFace(
        [0, H, 0],
        posY,
        segments2DToHorizontalLoop3D(outerSegs, H, true),
        [segments2DToHorizontalLoop3D(innerTopSegs, H, false)],
      ),
    );

    // 3b. Continuous inner perimeter walls & inner corner fillets running yFloor -> H
    for (const s of innerTopSegs) {
      if (s.kind === 'arc') {
        const b0 = pt3(s.u0, s.v0, yFloor);
        const b1 = pt3(s.u1, s.v1, yFloor);
        const t1 = pt3(s.u1, s.v1, H);
        const t0 = pt3(s.u0, s.v0, H);
        const cBot = pt3(s.cu!, s.cv!, yFloor);
        const cTop = pt3(s.cu!, s.cv!, H);
        const baseLoop: AnalyticEdge[] = [
          circleEdge(b0, b1, cBot, posY, s.r!),
          lineEdge(b1, t1),
          circleEdge(t1, t0, cTop, negY, s.r!),
          lineEdge(t0, b0),
        ];
        faces.push({
          surface: {
            kind: 'cylinder',
            origin: cBot,
            axisZ: posY,
            refX: v3Norm(v3Sub(b0, cBot)),
            radius: s.r!,
          },
          sameSense: false,
          outerLoop: reverseLoop(baseLoop),
        });
      } else {
        const alongU = Math.abs(s.v1 - s.v0) < 1e-6;
        const coordStart = alongU ? s.u1 : s.v1;
        const coordEnd = alongU ? s.u0 : s.v0;
        const dirSign = coordEnd >= coordStart ? 1 : -1;
        const rawDivs = alongU ? sortedXDivs : sortedVDivs;
        const lo = Math.min(coordStart, coordEnd);
        const hi = Math.max(coordStart, coordEnd);
        const activeDivs = rawDivs.filter(
          (dc) => dc - divT / 2 > lo + 1e-5 && dc + divT / 2 < hi - 1e-5,
        );
        if (dirSign < 0) activeDivs.reverse();

        const makeWallPt = (coord: number, yVal: number): Vec3 =>
          alongU ? pt3(coord, s.v0, yVal) : pt3(s.u0, coord, yVal);

        // CCW loop when viewed from inside the box:
        // top edge t0 -> t1, down to (coordStart, yFloor), notched bottom/divider chain to (coordEnd, yFloor), up to t0
        const polyPts: Vec3[] = [
          pt3(s.u0, s.v0, H),
          pt3(s.u1, s.v1, H),
          makeWallPt(coordStart, yFloor),
        ];
        for (const dc of activeDivs) {
          const cEnter = dc - dirSign * (divT / 2);
          const cExit = dc + dirSign * (divT / 2);
          polyPts.push(
            makeWallPt(cEnter, yFloor),
            makeWallPt(cEnter, yDiv),
            makeWallPt(cExit, yDiv),
            makeWallPt(cExit, yFloor),
          );
        }
        polyPts.push(makeWallPt(coordEnd, yFloor));

        const loop: AnalyticEdge[] = [];
        for (let i = 0; i < polyPts.length; i++) {
          const a = polyPts[i];
          const b = polyPts[(i + 1) % polyPts.length];
          if (v3Dist(a, b) > 1e-6) {
            loop.push(lineEdge(a, b));
          }
        }
        const du = s.u1 - s.u0;
        const dv = s.v1 - s.v0;
        const inN = v3Neg(v3Norm([dv, 0, du]));
        faces.push(makePlaneFace(polyPts[0], inN, loop));
      }
    }

    // 3c. Unified divider top at y = yDiv (normal +Y):
    //     Merge all adjacent coplanar divider rectangles via exact half-edge cancellation into
    //     ONE continuous PLANE face (or one per disjoint parallel bar when only 1 axis has dividers),
    //     with interior pockets as inner hole bounds and ZERO internal grid seam lines!
    type DirEdge2D = { aKey: string; bKey: string; a: [number, number]; b: [number, number] };
    const edgeMap = new Map<string, DirEdge2D>();
    const ptKey2D = (u: number, v: number): string =>
      `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
    const addHalfEdge = (a: [number, number], b: [number, number]) => {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-6) return;
      const aKey = ptKey2D(a[0], a[1]);
      const bKey = ptKey2D(b[0], b[1]);
      const oppKey = `${bKey}->${aKey}`;
      if (edgeMap.has(oppKey)) {
        edgeMap.delete(oppKey);
      } else {
        edgeMap.set(`${aKey}->${bKey}`, { aKey, bKey, a, b });
      }
    };
    const addDivRect = (u0: number, u1: number, v0: number, v1: number) => {
      if (u1 - u0 <= 1e-6 || v1 - v0 <= 1e-6) return;
      addHalfEdge([u0, v0], [u1, v0]);
      addHalfEdge([u1, v0], [u1, v1]);
      addHalfEdge([u1, v1], [u0, v1]);
      addHalfEdge([u0, v1], [u0, v0]);
    };
    for (const xc of sortedXDivs) {
      const u0 = xc - divT / 2;
      const u1 = xc + divT / 2;
      for (const vc of sortedVDivs) {
        addDivRect(u0, u1, vc - divT / 2, vc + divT / 2);
      }
      for (let r = 0; r < rows; r++) {
        addDivRect(u0, u1, vEdges[2 * r], vEdges[2 * r + 1]);
      }
    }
    for (const vc of sortedVDivs) {
      const v0 = vc - divT / 2;
      const v1 = vc + divT / 2;
      for (let c = 0; c < cols; c++) {
        addDivRect(uEdges[2 * c], uEdges[2 * c + 1], v0, v1);
      }
    }

    // Chain remaining boundary half-edges into closed loops
    const byStart = new Map<string, DirEdge2D[]>();
    for (const e of edgeMap.values()) {
      const list = byStart.get(e.aKey);
      if (list) list.push(e);
      else byStart.set(e.aKey, [e]);
    }
    const visited = new Set<string>();
    const outerLoopsY: AnalyticEdge[][] = [];
    const innerLoopsY: AnalyticEdge[][] = [];
    for (const [k, startEdge] of edgeMap) {
      if (visited.has(k)) continue;
      const cycle: DirEdge2D[] = [];
      let cur: DirEdge2D | undefined = startEdge;
      while (cur) {
        const curKey = `${cur.aKey}->${cur.bKey}`;
        if (visited.has(curKey)) break;
        visited.add(curKey);
        cycle.push(cur);
        const candidates = byStart.get(cur.bKey);
        cur = candidates?.find((nxt) => !visited.has(`${nxt.aKey}->${nxt.bKey}`));
      }
      if (cycle.length < 3) continue;
      let area2 = 0;
      const loop3D: AnalyticEdge[] = [];
      for (const e of cycle) {
        area2 += e.a[0] * e.b[1] - e.b[0] * e.a[1];
        loop3D.push(lineEdge(pt3(e.a[0], e.a[1], yDiv), pt3(e.b[0], e.b[1], yDiv)));
      }
      if (area2 > 0) outerLoopsY.push(loop3D);
      else innerLoopsY.push(loop3D);
    }
    if (outerLoopsY.length === 1) {
      faces.push(makePlaneFace(outerLoopsY[0][0].start, posY, outerLoopsY[0], innerLoopsY));
    } else {
      for (const ol of outerLoopsY) {
        faces.push(makePlaneFace(ol[0].start, posY, ol));
      }
    }

    // 3d. Interior divider walls (yFloor -> yDiv) and flat pocket floors (y = yFloor)
    //     (Outer perimeter pocket walls & inner corner fillets are already covered continuously by 3b!)
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const u0 = uEdges[2 * c];
        const u1 = uEdges[2 * c + 1];
        const v0 = vEdges[2 * r];
        const v1 = vEdges[2 * r + 1];

        // Left interior divider wall (normal +X)
        if (c > 0) {
          const f = makePlanarPolygonFace(
            [
              pt3(u0, v1, yDiv),
              pt3(u0, v0, yDiv),
              pt3(u0, v0, yFloor),
              pt3(u0, v1, yFloor),
            ],
            [1, 0, 0],
          );
          if (f) faces.push(f);
        }
        // Right interior divider wall (normal -X)
        if (c < cols - 1) {
          const f = makePlanarPolygonFace(
            [
              pt3(u1, v0, yDiv),
              pt3(u1, v1, yDiv),
              pt3(u1, v1, yFloor),
              pt3(u1, v0, yFloor),
            ],
            [-1, 0, 0],
          );
          if (f) faces.push(f);
        }
        // Front interior divider wall (normal -Z / +v)
        if (r > 0) {
          const f = makePlanarPolygonFace(
            [
              pt3(u0, v0, yDiv),
              pt3(u1, v0, yDiv),
              pt3(u1, v0, yFloor),
              pt3(u0, v0, yFloor),
            ],
            [0, 0, -1],
          );
          if (f) faces.push(f);
        }
        // Back interior divider wall (normal +Z / -v)
        if (r < rows - 1) {
          const f = makePlanarPolygonFace(
            [
              pt3(u1, v1, yDiv),
              pt3(u0, v1, yDiv),
              pt3(u0, v1, yFloor),
              pt3(u1, v1, yFloor),
            ],
            [0, 0, 1],
          );
          if (f) faces.push(f);
        }

        // Flat pocket floor at y = yFloor (normal +Y -> CCW around +Y!)
        const pSegs = buildPocketSegs(c, r);
        faces.push(
          makePlaneFace(
            pt3(pSegs[0].u0, pSegs[0].v0, yFloor),
            posY,
            segments2DToHorizontalLoop3D(pSegs, yFloor, true),
          ),
        );
      }
    }
  }

  return { faces };
}

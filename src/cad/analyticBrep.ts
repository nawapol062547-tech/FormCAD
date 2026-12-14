import * as THREE from 'three';

export type Vec3 = [number, number, number];

export type AnalyticEdge =
  | {
      kind: 'line';
      start: Vec3;
      end: Vec3;
    }
  | {
      kind: 'circle';
      start: Vec3;
      end: Vec3;
      center: Vec3;
      /** Unit normal of circle plane such that start -> end winds CCW around +axisZ */
      axisZ: Vec3;
      radius: number;
    };

export type AnalyticSurface =
  | {
      kind: 'plane';
      origin: Vec3;
      /** Intrinsic surface normal (+Z of AXIS2_PLACEMENT_3D) */
      normal: Vec3;
      refX: Vec3;
    }
  | {
      kind: 'cylinder';
      origin: Vec3;
      axisZ: Vec3;
      refX: Vec3;
      radius: number;
    }
  | {
      kind: 'sphere';
      center: Vec3;
      axisZ: Vec3;
      refX: Vec3;
      radius: number;
    }
  | {
      kind: 'cone';
      /** Point on cone axis where radius === radius (at local z = 0) */
      origin: Vec3;
      /** Unit axis along which radius grows as R(z) = radius + z * tan(semiAngle) */
      axisZ: Vec3;
      refX: Vec3;
      radius: number;
      /** Half-apex angle in radians in (0, PI/2) */
      semiAngle: number;
    }
  | {
      /**
       * Exact rational degree (2 x 1) B-Spline surface (e.g., ruled skewed circular cone
       * connecting a sharp corner point P0 to a 90-deg circular arc A -> B).
       * controlPoints[uIdx][vIdx] has shape [3][2], weights[uIdx][vIdx] has shape [3][2].
       */
      kind: 'rational_bspline_2x1';
      controlPoints: [
        [Vec3, Vec3],
        [Vec3, Vec3],
        [Vec3, Vec3],
      ];
      weights: [
        [number, number],
        [number, number],
        [number, number],
      ];
    };

export interface AnalyticFace {
  surface: AnalyticSurface;
  /** .T. if intrinsic surface normal matches outward solid normal, .F. if reversed */
  sameSense: boolean;
  /** Outer boundary loop winding CCW when viewed from outside the solid */
  outerLoop: AnalyticEdge[];
  /** Optional inner hole loops winding CW when viewed from outside the solid */
  innerLoops?: AnalyticEdge[][];
}

export interface AnalyticBrepSolid {
  faces: AnalyticFace[];
}

// ── Vector helpers ───────────────────────────────────────────────────────────

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function v3Len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function v3Norm(a: Vec3): Vec3 {
  const l = v3Len(a);
  if (l < 1e-12) return [1, 0, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function v3Neg(a: Vec3): Vec3 {
  return [-a[0], -a[1], -a[2]];
}

export function v3Dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function pickOrthogonalRefX(axisZ: Vec3): Vec3 {
  const z = v3Norm(axisZ);
  const seed: Vec3 = Math.abs(z[0]) < 0.85 ? [1, 0, 0] : [0, 1, 0];
  const dot = v3Dot(seed, z);
  return v3Norm([seed[0] - dot * z[0], seed[1] - dot * z[1], seed[2] - dot * z[2]]);
}

export function lineEdge(start: Vec3, end: Vec3): AnalyticEdge {
  return { kind: 'line', start, end };
}

export function circleEdge(
  start: Vec3,
  end: Vec3,
  center: Vec3,
  axisZ: Vec3,
  radius: number,
): AnalyticEdge {
  return {
    kind: 'circle',
    start,
    end,
    center,
    axisZ: v3Norm(axisZ),
    radius,
  };
}

/**
 * Evaluates the exact geometric midpoint of a line or circular arc edge.
 * For a circle edge, start -> end sweeps CCW around +axisZ through sweep angle in (0, 2*PI).
 */
export function evaluateEdgeMidpoint(edge: AnalyticEdge): Vec3 {
  if (edge.kind === 'line') {
    return [
      (edge.start[0] + edge.end[0]) * 0.5,
      (edge.start[1] + edge.end[1]) * 0.5,
      (edge.start[2] + edge.end[2]) * 0.5,
    ];
  }
  const z = v3Norm(edge.axisZ);
  const rStart = v3Sub(edge.start, edge.center);
  const rEnd = v3Sub(edge.end, edge.center);
  const xAxis = v3Norm(rStart);
  const yAxis = v3Norm(v3Cross(z, xAxis));

  const cosA = Math.max(-1, Math.min(1, v3Dot(v3Norm(rEnd), xAxis)));
  const sinA = v3Dot(v3Norm(rEnd), yAxis);
  let sweep = Math.atan2(sinA, cosA);
  if (sweep <= 1e-9) sweep += Math.PI * 2;
  const half = sweep * 0.5;
  const dir = v3Add(v3Scale(xAxis, Math.cos(half)), v3Scale(yAxis, Math.sin(half)));
  return v3Add(edge.center, v3Scale(dir, edge.radius));
}

export function reverseEdge(edge: AnalyticEdge): AnalyticEdge {
  if (edge.kind === 'line') {
    return { kind: 'line', start: edge.end, end: edge.start };
  }
  return {
    kind: 'circle',
    start: edge.end,
    end: edge.start,
    center: edge.center,
    axisZ: v3Neg(edge.axisZ),
    radius: edge.radius,
  };
}

export function reverseLoop(loop: AnalyticEdge[]): AnalyticEdge[] {
  const out: AnalyticEdge[] = [];
  for (let i = loop.length - 1; i >= 0; i--) {
    out.push(reverseEdge(loop[i]));
  }
  return out;
}

/**
 * Creates a flat planar face with outward normal `normal` and CCW `outerLoop`.
 * Automatically picks an orthogonal reference X direction in the plane.
 */
export function makePlaneFace(
  origin: Vec3,
  normal: Vec3,
  outerLoop: AnalyticEdge[],
  innerLoops?: AnalyticEdge[][],
  refX?: Vec3,
): AnalyticFace {
  const n = v3Norm(normal);
  const rx = refX ? v3Norm(refX) : pickOrthogonalRefX(n);
  return {
    surface: { kind: 'plane', origin, normal: n, refX: rx },
    sameSense: true,
    outerLoop,
    innerLoops: innerLoops && innerLoops.length > 0 ? innerLoops : undefined,
  };
}

/**
 * Creates a flat planar polygon face from 3+ CCW 3D points (outward normal computed via Newell's method,
 * or overridden by explicitNormal if provided).
 */
export function makePlanarPolygonFace(
  pts: Vec3[],
  explicitNormal?: Vec3,
): AnalyticFace | null {
  const cleaned: Vec3[] = [];
  for (const p of pts) {
    if (cleaned.length === 0 || v3Dist(cleaned[cleaned.length - 1], p) > 1e-6) {
      cleaned.push(p);
    }
  }
  if (cleaned.length >= 2 && v3Dist(cleaned[0], cleaned[cleaned.length - 1]) <= 1e-6) {
    cleaned.pop();
  }
  if (cleaned.length < 3) return null;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const a = cleaned[i];
    const b = cleaned[(i + 1) % cleaned.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-8) return null;

  const normal: Vec3 = explicitNormal ? v3Norm(explicitNormal) : [nx / nLen, ny / nLen, nz / nLen];
  const loop: AnalyticEdge[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    loop.push(lineEdge(cleaned[i], cleaned[(i + 1) % cleaned.length]));
  }
  return makePlaneFace(cleaned[0], normal, loop);
}

/**
 * Creates a smooth rational degree-(2x1) B-Spline surface connecting an apex point P0
 * to a 90-deg circular arc from arcStart to arcEnd (with center, axisZ, radius).
 * Outward normal is verified against `expectedOutwardHint` so `sameSense` is always exact.
 */
export function makeSkewedConeArcFace(
  apex: Vec3,
  arcStart: Vec3,
  arcEnd: Vec3,
  arcCenter: Vec3,
  arcAxisZ: Vec3,
  arcRadius: number,
  expectedOutwardHint: Vec3,
): AnalyticFace {
  // Exact 90-deg rational quadratic Bezier control points:
  // P0 = arcStart, P1 = arcCenter + (arcStart - arcCenter) + (arcEnd - arcCenter), P2 = arcEnd
  // with weights [1, sqrt(2)/2, 1].
  const r0 = v3Sub(arcStart, arcCenter);
  const r2 = v3Sub(arcEnd, arcCenter);
  const pMidCtrl = v3Add(arcCenter, v3Add(r0, r2));
  const wMid = Math.SQRT1_2;

  // u in [0, 1] runs along the arc (arcStart -> arcEnd); v in [0, 1] runs apex -> arc.
  // Surface S(u, v) = (1 - v) * apex + v * Arc(u).
  // Partial derivatives at (u=0.5, v=0.5):
  // dS/du is tangent along arcStart -> arcEnd, dS/dv = Arc(0.5) - apex.
  const arcEdge = circleEdge(arcStart, arcEnd, arcCenter, arcAxisZ, arcRadius);
  const arcMid = evaluateEdgeMidpoint(arcEdge);
  const dSdu = v3Norm(v3Sub(arcEnd, arcStart));
  const dSdv = v3Sub(arcMid, apex);
  const intrinsicNormal = v3Cross(dSdu, dSdv);
  const sameSense = v3Dot(intrinsicNormal, expectedOutwardHint) >= 0;

  // Boundary loop: apex -> arcStart (line), arcStart -> arcEnd (circle), arcEnd -> apex (line)
  // Check loop winding against expectedOutwardHint:
  const triN = v3Cross(v3Sub(arcStart, apex), v3Sub(arcEnd, apex));
  const loopForward = v3Dot(triN, expectedOutwardHint) >= 0;
  const baseLoop: AnalyticEdge[] = [
    lineEdge(apex, arcStart),
    arcEdge,
    lineEdge(arcEnd, apex),
  ];

  return {
    surface: {
      kind: 'rational_bspline_2x1',
      controlPoints: [
        [apex, arcStart],
        [apex, pMidCtrl],
        [apex, arcEnd],
      ],
      weights: [
        [1, 1],
        [wMid, wMid],
        [1, 1],
      ],
    },
    sameSense,
    outerLoop: loopForward ? baseLoop : reverseLoop(baseLoop),
  };
}

/**
 * Applies a rigid 3D affine transform (rotation + translation, uniform scale = 1, det > 0)
 * to an AnalyticBrepSolid, returning a brand-new world-space AnalyticBrepSolid.
 */
export function transformAnalyticBrepSolid(
  solid: AnalyticBrepSolid,
  matrix: THREE.Matrix4,
): AnalyticBrepSolid {
  const det = matrix.determinant();
  const isMirrored = det < 0;
  const normalMat = new THREE.Matrix3().getNormalMatrix(matrix);
  const tmp = new THREE.Vector3();

  const xformPt = (p: Vec3): Vec3 => {
    tmp.set(p[0], p[1], p[2]).applyMatrix4(matrix);
    return [tmp.x, tmp.y, tmp.z];
  };

  const xformDir = (d: Vec3): Vec3 => {
    tmp.set(d[0], d[1], d[2]).applyMatrix3(normalMat).normalize();
    return [tmp.x, tmp.y, tmp.z];
  };

  const xformEdge = (e: AnalyticEdge): AnalyticEdge => {
    if (e.kind === 'line') {
      return { kind: 'line', start: xformPt(e.start), end: xformPt(e.end) };
    }
    const az = xformDir(e.axisZ);
    return {
      kind: 'circle',
      start: xformPt(e.start),
      end: xformPt(e.end),
      center: xformPt(e.center),
      axisZ: isMirrored ? v3Neg(az) : az,
      radius: e.radius,
    };
  };

  const xformLoop = (loop: AnalyticEdge[]): AnalyticEdge[] => {
    const mapped = loop.map(xformEdge);
    return isMirrored ? reverseLoop(mapped) : mapped;
  };

  const faces: AnalyticFace[] = solid.faces.map((face) => {
    let surface: AnalyticSurface;
    let sameSense = face.sameSense;
    switch (face.surface.kind) {
      case 'plane': {
        const n = xformDir(face.surface.normal);
        surface = {
          kind: 'plane',
          origin: xformPt(face.surface.origin),
          normal: isMirrored ? v3Neg(n) : n,
          refX: xformDir(face.surface.refX),
        };
        break;
      }
      case 'cylinder': {
        const az = xformDir(face.surface.axisZ);
        surface = {
          kind: 'cylinder',
          origin: xformPt(face.surface.origin),
          axisZ: isMirrored ? v3Neg(az) : az,
          refX: xformDir(face.surface.refX),
          radius: face.surface.radius,
        };
        break;
      }
      case 'sphere': {
        const az = xformDir(face.surface.axisZ);
        surface = {
          kind: 'sphere',
          center: xformPt(face.surface.center),
          axisZ: isMirrored ? v3Neg(az) : az,
          refX: xformDir(face.surface.refX),
          radius: face.surface.radius,
        };
        break;
      }
      case 'cone': {
        const az = xformDir(face.surface.axisZ);
        surface = {
          kind: 'cone',
          origin: xformPt(face.surface.origin),
          axisZ: az,
          refX: xformDir(face.surface.refX),
          radius: face.surface.radius,
          semiAngle: face.surface.semiAngle,
        };
        if (isMirrored) sameSense = !sameSense;
        break;
      }
      case 'rational_bspline_2x1': {
        const cp = face.surface.controlPoints;
        surface = {
          kind: 'rational_bspline_2x1',
          controlPoints: [
            [xformPt(cp[0][0]), xformPt(cp[0][1])],
            [xformPt(cp[1][0]), xformPt(cp[1][1])],
            [xformPt(cp[2][0]), xformPt(cp[2][1])],
          ],
          weights: face.surface.weights,
        };
        if (isMirrored) sameSense = !sameSense;
        break;
      }
    }

    return {
      surface,
      sameSense,
      outerLoop: xformLoop(face.outerLoop),
      innerLoops: face.innerLoops ? face.innerLoops.map(xformLoop) : undefined,
    };
  });

  return { faces };
}

/**
 * Helper to create a 2D face-local circular hole loop (two 180-deg CIRCLE arcs)
 * on an arbitrary flat wall with basis (origin, uAxis, vAxis, nAxis).
 * When `clockwiseAroundN` is true, loop winds CW around +nAxis (standard inner hole on outer wall).
 * When false, loop winds CCW around +nAxis (standard inner hole on opposite inner wall).
 */
export function buildCircularHoleLoop3D(
  cx: number,
  cy: number,
  radius: number,
  to3D: (u: number, v: number) => Vec3,
  nAxis: Vec3,
  clockwiseAroundN: boolean,
): AnalyticEdge[] {
  const center = to3D(cx, cy);
  const pPos = to3D(cx + radius, cy);
  const pNeg = to3D(cx - radius, cy);
  const az = clockwiseAroundN ? v3Neg(nAxis) : v3Norm(nAxis);
  return [
    circleEdge(pPos, pNeg, center, az, radius),
    circleEdge(pNeg, pPos, center, az, radius),
  ];
}

/**
 * Emits the 2 smooth 180-deg CYLINDRICAL_SURFACE bore faces connecting an outer circular hole
 * to an inner circular hole across wall thickness.
 * Matches `buildCircularHoleLoop3D` edges 1-to-1 in opposite orientation!
 */
export function emitCircularHoleBoreFaces(
  faces: AnalyticFace[],
  cx: number,
  cy: number,
  radius: number,
  toOuter: (u: number, v: number) => Vec3,
  toInner: (u: number, v: number) => Vec3,
  outerNormal: Vec3,
): void {
  const nOut = v3Norm(outerNormal);
  const nIn = v3Neg(nOut);
  const oCenter = toOuter(cx, cy);
  const iCenter = toInner(cx, cy);
  const oPos = toOuter(cx + radius, cy);
  const oNeg = toOuter(cx - radius, cy);
  const iPos = toInner(cx + radius, cy);
  const iNeg = toInner(cx - radius, cy);
  const refX = v3Norm(v3Sub(oPos, oCenter));

  // Cylinder intrinsic normal points radially OUTWARD from axis, which points INTO the solid,
  // so outward-from-solid normal is radially INWARD -> sameSense = false!
  //
  // Outer wall hole loop winds CW around nOut (so its arcs use axisZ = -nOut):
  //   arc1: oPos -> oNeg (-nOut, passing through cy - R)
  //   arc2: oNeg -> oPos (-nOut, passing through cy + R)
  // Inner wall has normal -nOut; its hole loop winds CW around -nOut = CCW around +nOut (axisZ = +nOut):
  //   arc1: iPos -> iNeg (+nOut, passing through cy + R)
  //   arc2: iNeg -> iPos (+nOut, passing through cy - R)
  //
  // Therefore:
  // Half-cylinder 1 (cy + R side):
  //   oPos -> oNeg (+nOut, opposite to outer arc2 oNeg -> oPos (-nOut))
  //   oNeg -> iNeg (line)
  //   iNeg -> iPos (-nOut, opposite to inner arc1 iPos -> iNeg (+nOut))
  //   iPos -> oPos (line)
  faces.push({
    surface: {
      kind: 'cylinder',
      origin: iCenter,
      axisZ: nOut,
      refX,
      radius,
    },
    sameSense: false,
    outerLoop: [
      circleEdge(oPos, oNeg, oCenter, nOut, radius),
      lineEdge(oNeg, iNeg),
      circleEdge(iNeg, iPos, iCenter, nIn, radius),
      lineEdge(iPos, oPos),
    ],
  });

  // Half-cylinder 2 (cy - R side):
  //   oNeg -> oPos (+nOut, opposite to outer arc1 oPos -> oNeg (-nOut))
  //   oPos -> iPos (line, opposite to half-1's iPos -> oPos)
  //   iPos -> iNeg (-nOut, opposite to inner arc2 iNeg -> iPos (+nOut))
  //   iNeg -> oNeg (line, opposite to half-1's oNeg -> iNeg)
  faces.push({
    surface: {
      kind: 'cylinder',
      origin: iCenter,
      axisZ: nOut,
      refX,
      radius,
    },
    sameSense: false,
    outerLoop: [
      circleEdge(oNeg, oPos, oCenter, nOut, radius),
      lineEdge(oPos, iPos),
      circleEdge(iPos, iNeg, iCenter, nIn, radius),
      lineEdge(iNeg, oNeg),
    ],
  });
}

/**
 * Helper to create a 2D face-local rounded-rectangle (or sharp rectangle) hole loop
 * with exact LINE + 90-deg CIRCLE corners.
 */
export function buildRectHoleLoop3D(
  cx: number,
  cy: number,
  w: number,
  h: number,
  cornerR: number,
  to3D: (u: number, v: number) => Vec3,
  nAxis: Vec3,
  clockwiseAroundN: boolean,
): AnalyticEdge[] {
  const r = Math.max(0, Math.min(cornerR, Math.min(w, h) / 4));
  const hw = w / 2;
  const hh = h / 2;
  const n = v3Norm(nAxis);
  const nNeg = v3Neg(n);

  // Build in CW order around +n (for outer wall inner hole), then reverse if CCW requested
  let cwLoop: AnalyticEdge[];
  if (r <= 0.15) {
    const pBL = to3D(cx - hw, cy - hh);
    const pTL = to3D(cx - hw, cy + hh);
    const pTR = to3D(cx + hw, cy + hh);
    const pBR = to3D(cx + hw, cy - hh);
    cwLoop = [
      lineEdge(pBL, pTL),
      lineEdge(pTL, pTR),
      lineEdge(pTR, pBR),
      lineEdge(pBR, pBL),
    ];
  } else {
    const cBL = to3D(cx - hw + r, cy - hh + r);
    const cTL = to3D(cx - hw + r, cy + hh - r);
    const cTR = to3D(cx + hw - r, cy + hh - r);
    const cBR = to3D(cx + hw - r, cy - hh + r);

    const pBotL = to3D(cx - hw + r, cy - hh);
    const pLeftB = to3D(cx - hw, cy - hh + r);
    const pLeftT = to3D(cx - hw, cy + hh - r);
    const pTopL = to3D(cx - hw + r, cy + hh);
    const pTopR = to3D(cx + hw - r, cy + hh);
    const pRightT = to3D(cx + hw, cy + hh - r);
    const pRightB = to3D(cx + hw, cy - hh + r);
    const pBotR = to3D(cx + hw - r, cy - hh);

    cwLoop = [
      circleEdge(pBotL, pLeftB, cBL, nNeg, r),
      lineEdge(pLeftB, pLeftT),
      circleEdge(pLeftT, pTopL, cTL, nNeg, r),
      lineEdge(pTopL, pTopR),
      circleEdge(pTopR, pRightT, cTR, nNeg, r),
      lineEdge(pRightT, pRightB),
      circleEdge(pRightB, pBotR, cBR, nNeg, r),
      lineEdge(pBotR, pBotL),
    ];
  }

  return clockwiseAroundN ? cwLoop : reverseLoop(cwLoop);
}

/**
 * Emits the exact smooth bore faces (4 PLANE walls + 4 x 90-deg CYLINDRICAL_SURFACE corners
 * when cornerR > 0.15) connecting outer & inner rect hole loops 1-to-1.
 */
export function emitRectHoleBoreFaces(
  faces: AnalyticFace[],
  cx: number,
  cy: number,
  w: number,
  h: number,
  cornerR: number,
  toOuter: (u: number, v: number) => Vec3,
  toInner: (u: number, v: number) => Vec3,
  outerNormal: Vec3,
): void {
  const outerHoleCW = buildRectHoleLoop3D(cx, cy, w, h, cornerR, toOuter, outerNormal, true);
  const innerHoleCCW = buildRectHoleLoop3D(cx, cy, w, h, cornerR, toInner, outerNormal, false);
  // Reverse innerHoleCCW so its edges align index-for-index with outerHoleCW (both traversed CW)
  const innerAlignedCW = reverseLoop(innerHoleCCW);
  const nOut = v3Norm(outerNormal);

  for (let i = 0; i < outerHoleCW.length; i++) {
    const oEdge = outerHoleCW[i];
    const iEdge = innerAlignedCW[i];

    // Bore face must traverse outer edge OPPOSITE to outerHoleCW (i.e. reverseEdge(oEdge))
    // and inner edge OPPOSITE to innerHoleCCW (which is iEdge itself!).
    const topEdge = reverseEdge(oEdge); // oEnd -> oStart
    const botEdge = iEdge; // iStart -> iEnd
    const loop: AnalyticEdge[] = [
      topEdge,
      lineEdge(oEdge.start, iEdge.start),
      botEdge,
      lineEdge(iEdge.end, oEdge.end),
    ];

    if (oEdge.kind === 'line') {
      const tangent = v3Sub(oEdge.end, oEdge.start);
      const wallDepth = v3Sub(iEdge.start, oEdge.start);
      // Outward-from-solid normal points into the hole interior:
      // topEdge goes oEnd -> oStart (-tangent), side goes oStart -> iStart (+wallDepth)
      // CCW normal = (-tangent) x (+wallDepth) = wallDepth x tangent
      const faceNormal = v3Norm(v3Cross(wallDepth, tangent));
      faces.push(makePlaneFace(oEdge.start, faceNormal, loop));
    } else {
      const refX = v3Norm(v3Sub(oEdge.start, oEdge.center));
      faces.push({
        surface: {
          kind: 'cylinder',
          origin: iEdge.kind === 'circle' ? iEdge.center : oEdge.center,
          axisZ: nOut,
          refX,
          radius: oEdge.radius,
        },
        sameSense: false,
        outerLoop: loop,
      });
    }
  }
}

import {
  circleEdge,
  lineEdge,
  makePlanarPolygonFace,
  makePlaneFace,
  reverseLoop,
  v3Dist,
  v3Neg,
  v3Norm,
  v3Sub,
  type AnalyticBrepSolid,
  type AnalyticEdge,
  type AnalyticFace,
  type Vec3,
} from './analyticBrep';
import { clampNum } from './validation';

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

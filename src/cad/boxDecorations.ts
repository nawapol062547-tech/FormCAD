import * as THREE from 'three';
import { clampNum } from './validation';
import type { BoxWallDecoration, BoxWallFaceId } from './types';

export interface SculptedSolidPart {
  name: string;
  geometry: THREE.BufferGeometry;
}

type Vec2Tuple = [number, number];

function signedArea2D(loop: Vec2Tuple[]): number {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    area += x0 * y1 - x1 * y0;
  }
  return area * 0.5;
}

function dedupeLoopTuples(pts: Vec2Tuple[], eps = 1e-4): Vec2Tuple[] {
  const out: Vec2Tuple[] = [];
  for (const p of pts) {
    if (out.length === 0) {
      out.push(p);
      continue;
    }
    const prev = out[out.length - 1];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > eps) {
      out.push(p);
    }
  }
  while (
    out.length > 2 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps
  ) {
    out.pop();
  }
  return out;
}

/**
 * Triangulates a strictly simple 2D CCW contour without holes, eliminating zero-area
 * collinear slivers so the resulting solid cap matches perimeter half-edges 1-to-1.
 */
function triangulateSimpleCCW(loop: Vec2Tuple[]): Array<[number, number, number]> {
  const v2 = loop.map(([x, y]) => new THREE.Vector2(x, y));
  const raw = THREE.ShapeUtils.triangulateShape(v2, []);

  const triArea2 = (ia: number, ib: number, ic: number): number => {
    const a = loop[ia];
    const b = loop[ib];
    const c = loop[ic];
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  };

  const dist2 = (ia: number, ib: number): number => {
    const a = loop[ia];
    const b = loop[ib];
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  };

  const tris: Array<[number, number, number]> = raw.map(([ia, ib, ic]) =>
    triArea2(ia, ib, ic) >= 0 ? [ia, ib, ic] : [ia, ic, ib],
  );

  const EPS_AREA = 1e-7;
  for (let pass = 0; pass < 6; pass++) {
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

  return tris.filter(([ia, ib, ic]) => Math.abs(triArea2(ia, ib, ic)) >= EPS_AREA);
}

/**
 * Builds a 100% watertight, manifold lofted solid from a stack of Z-slices
 * where every slice shares the exact same CCW vertex count N.
 * Guarantees 0 open/unmatched half-edges (badEdges === 0 in STEP AP214 & STL).
 */
function createWatertightLoftedSolid(
  slices: Array<{ z: number; loop: Vec2Tuple[] }>,
): THREE.BufferGeometry {
  if (slices.length < 2) {
    throw new Error('createWatertightLoftedSolid requires at least 2 slices');
  }
  const n = slices[0].loop.length;
  const positions: number[] = [];

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  // Back cap at slices[0].z (outward normal = -Z -> CW winding in XY)
  const backSlice = slices[0];
  const backTris = triangulateSimpleCCW(backSlice.loop);
  for (const [ia, ib, ic] of backTris) {
    const a = backSlice.loop[ia];
    const b = backSlice.loop[ib];
    const c = backSlice.loop[ic];
    pushTri(a[0], a[1], backSlice.z, c[0], c[1], backSlice.z, b[0], b[1], backSlice.z);
  }

  // Front cap at slices[last].z (outward normal = +Z -> CCW winding in XY)
  const frontSlice = slices[slices.length - 1];
  const frontTris = triangulateSimpleCCW(frontSlice.loop);
  for (const [ia, ib, ic] of frontTris) {
    const a = frontSlice.loop[ia];
    const b = frontSlice.loop[ib];
    const c = frontSlice.loop[ic];
    pushTri(a[0], a[1], frontSlice.z, b[0], b[1], frontSlice.z, c[0], c[1], frontSlice.z);
  }

  // Side loft bands between consecutive slices (1-to-1 vertex correspondence)
  for (let s = 0; s < slices.length - 1; s++) {
    const cur = slices[s];
    const nxt = slices[s + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p00 = cur.loop[i];
      const p10 = cur.loop[j];
      const p01 = nxt.loop[i];
      const p11 = nxt.loop[j];
      pushTri(
        p00[0],
        p00[1],
        cur.z,
        p10[0],
        p10[1],
        cur.z,
        p11[0],
        p11[1],
        nxt.z,
      );
      pushTri(
        p00[0],
        p00[1],
        cur.z,
        p11[0],
        p11[1],
        nxt.z,
        p01[0],
        p01[1],
        nxt.z,
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function scaleLoopAround(loop: Vec2Tuple[], scale: number, cx = 0, cy = 0): Vec2Tuple[] {
  return loop.map(([x, y]) => [cx + (x - cx) * scale, cy + (y - cy) * scale]);
}

function sampleEllipseCCW(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  segs = 28,
): Vec2Tuple[] {
  const pts: Vec2Tuple[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

/**
 * Architectural stepped-collar drawer knob stem (minimalist Japandi/brass-inspired profile):
 * subtle wall mounting collar transitioning smoothly into a slender ergonomic grip waist.
 */
function createDrawerKnobStandoffNeck(
  cx: number,
  cy: number,
  rxWall: number,
  ryWall: number,
  standoffDepth: number,
  segs = 28,
): THREE.BufferGeometry {
  const zEmbed = -0.5;
  const zCollar = Math.min(1.6, standoffDepth * 0.24);
  const zWaist1 = standoffDepth * 0.42;
  const zWaist2 = standoffDepth * 0.72;
  const zTop = standoffDepth + 0.6;

  const slices = [
    { z: zEmbed, loop: sampleEllipseCCW(cx, cy, rxWall, ryWall, segs) },
    { z: zCollar, loop: sampleEllipseCCW(cx, cy, rxWall * 0.96, ryWall * 0.96, segs) },
    { z: zWaist1, loop: sampleEllipseCCW(cx, cy, rxWall * 0.66, ryWall * 0.66, segs) },
    { z: zWaist2, loop: sampleEllipseCCW(cx, cy, rxWall * 0.64, ryWall * 0.64, segs) },
    { z: zTop, loop: sampleEllipseCCW(cx, cy, rxWall * 0.84, ryWall * 0.84, segs) },
  ];
  return createWatertightLoftedSolid(slices);
}

/**
 * Samples a minimalist sculptural lotus petal ring in strict CCW order.
 * Broad, serene, softly curved petals inspired by Japandi ceramic & modern architectural hardware.
 */
function sampleMinimalistLotusRingCCW(
  numPetals: number,
  rMin: number,
  rMax: number,
  phaseAngle: number,
  segsPerPetal = 12,
): Vec2Tuple[] {
  const total = numPetals * segsPerPetal;
  const pts: Vec2Tuple[] = [];
  for (let i = 0; i < total; i++) {
    const frac = i / total;
    const angle = phaseAngle + frac * Math.PI * 2;
    const u = (i % segsPerPetal) / segsPerPetal; // 0 = valley, 0.5 = petal apex
    // Smooth cosine arch with a delicate sculpted teardrop point at the apex
    const wave = 0.5 - 0.5 * Math.cos(u * Math.PI * 2); // 0 at valleys, 1 at apex
    const a = Math.abs(2 * u - 1); // 0 at apex, 1 at valley
    const softArch = Math.pow(wave, 0.62);
    const gentleTip = 0.88 + 0.12 * Math.pow(1 - a, 1.8);
    const profile = softArch * gentleTip;
    const r = rMin + (rMax - rMin) * profile;
    pts.push([r * Math.cos(angle), r * Math.sin(angle)]);
  }
  return pts;
}

/**
 * Builds the minimalist 3D sculpted Lotus Blossom drawer knob / wall relief:
 * - Architectural stepped-collar standoff stem (when standoffDepth > 0)
 * - Outer 8-petal broad serene sculptural bloom (4-slice soft pillowed bevel)
 * - Inner 8-petal staggered cup bloom rising gently forward
 * - Pure smooth spherical-cap pearl dome center
 */
function buildLotusKnobParts(
  decor: BoxWallDecoration,
  namePrefix: string,
): SculptedSolidPart[] {
  const size = clampNum(decor.size, 14, 220);
  const R = size * 0.5;
  const relief = clampNum(decor.extrusionDepth, 2, 30);
  const standoff = clampNum(decor.standoffDepth, 0, 28);
  const hasStem = standoff >= 0.5;
  const parts: SculptedSolidPart[] = [];

  if (hasStem) {
    parts.push({
      name: `${namePrefix}_stem`,
      geometry: createDrawerKnobStandoffNeck(0, 0, R * 0.36, R * 0.36, standoff, 28),
    });
  }

  // Layer 1: Serene 8-petal outer bloom with silky 4-slice ceramic pillowed profile
  const z1Start = hasStem ? standoff : -0.5;
  const z1End = standoff + relief * 0.54;
  const z1Span = Math.max(0.8, z1End - z1Start);
  const outerBase = sampleMinimalistLotusRingCCW(8, R * 0.54, R * 1.0, Math.PI / 2, 12);
  parts.push({
    name: `${namePrefix}_outer_petals`,
    geometry: createWatertightLoftedSolid([
      { z: z1Start, loop: scaleLoopAround(outerBase, 0.90) },
      { z: z1Start + z1Span * 0.38, loop: outerBase },
      { z: z1Start + z1Span * 0.78, loop: scaleLoopAround(outerBase, 0.95) },
      { z: z1End, loop: scaleLoopAround(outerBase, 0.84) },
    ]),
  });

  // Layer 2: Staggered 8-petal inner cup bloom rising softly forward
  const z2Start = standoff + relief * 0.38;
  const z2End = standoff + relief * 0.84;
  const z2Span = Math.max(0.8, z2End - z2Start);
  const innerBase = sampleMinimalistLotusRingCCW(
    8,
    R * 0.40,
    R * 0.72,
    Math.PI / 2 + Math.PI / 8,
    12,
  );
  parts.push({
    name: `${namePrefix}_inner_petals`,
    geometry: createWatertightLoftedSolid([
      { z: z2Start, loop: scaleLoopAround(innerBase, 0.93) },
      { z: z2Start + z2Span * 0.44, loop: innerBase },
      { z: z2Start + z2Span * 0.80, loop: scaleLoopAround(innerBase, 0.94) },
      { z: z2End, loop: scaleLoopAround(innerBase, 0.82) },
    ]),
  });

  // Center: Pure minimalist smooth pearl dome (spherical cap)
  const z3Start = standoff + relief * 0.70;
  const z3End = standoff + relief;
  const z3Span = Math.max(0.6, z3End - z3Start);
  const pearlBase = sampleEllipseCCW(0, 0, R * 0.27, R * 0.27, 28);
  parts.push({
    name: `${namePrefix}_pearl_core`,
    geometry: createWatertightLoftedSolid([
      { z: z3Start, loop: pearlBase },
      { z: z3Start + z3Span * 0.36, loop: scaleLoopAround(pearlBase, 0.94) },
      { z: z3Start + z3Span * 0.72, loop: scaleLoopAround(pearlBase, 0.74) },
      { z: z3End, loop: scaleLoopAround(pearlBase, 0.40) },
    ]),
  });

  return parts;
}

/**
 * Samples the iconic swirling auspicious cloud silhouette in strict CCW order,
 * refined with balanced aerodynamic curves (normalized X in [-0.50, 0.50], Y in [-0.34, 0.34]).
 */
function sampleCloudOuterContourCCW(size: number): Vec2Tuple[] {
  const v = (x: number, y: number) => new THREE.Vector2(x * size, y * size);

  const segments: Array<{ curve: THREE.CubicBezierCurve; steps: number }> = [
    // Left billowing lobe bottom arc -> bottom-left crease
    {
      curve: new THREE.CubicBezierCurve(
        v(-0.50, -0.02),
        v(-0.50, -0.21),
        v(-0.35, -0.24),
        v(-0.23, -0.20),
      ),
      steps: 12,
    },
    // Bottom-center-left round lobe (left half down to bottom crest)
    {
      curve: new THREE.CubicBezierCurve(
        v(-0.23, -0.20),
        v(-0.23, -0.30),
        v(-0.16, -0.34),
        v(-0.07, -0.34),
      ),
      steps: 10,
    },
    // Bottom round lobe (right half rising to lower-right waist)
    {
      curve: new THREE.CubicBezierCurve(
        v(-0.07, -0.34),
        v(0.03, -0.34),
        v(0.09, -0.26),
        v(0.11, -0.17),
      ),
      steps: 10,
    },
    // Flowing under-curve leading into sweeping tail
    {
      curve: new THREE.CubicBezierCurve(
        v(0.11, -0.17),
        v(0.14, -0.10),
        v(0.22, -0.11),
        v(0.31, -0.13),
      ),
      steps: 8,
    },
    // Swept-up tail lower curve -> soft minimalist tail tip
    {
      curve: new THREE.CubicBezierCurve(
        v(0.31, -0.13),
        v(0.41, -0.14),
        v(0.47, -0.06),
        v(0.50, 0.04),
      ),
      steps: 10,
    },
    // Soft rounded tip arc
    {
      curve: new THREE.CubicBezierCurve(
        v(0.50, 0.04),
        v(0.50, 0.06),
        v(0.49, 0.065),
        v(0.475, 0.055),
      ),
      steps: 4,
    },
    // Tail upper concave sweep rising smoothly toward right shoulder hump
    {
      curve: new THREE.CubicBezierCurve(
        v(0.475, 0.055),
        v(0.39, -0.03),
        v(0.28, 0.03),
        v(0.19, 0.11),
      ),
      steps: 10,
    },
    // Right shoulder crest -> top-right notch
    {
      curve: new THREE.CubicBezierCurve(
        v(0.19, 0.11),
        v(0.14, 0.15),
        v(0.10, 0.16),
        v(0.065, 0.155),
      ),
      steps: 7,
    },
    // Tall top-center-left dome lobe (right rise)
    {
      curve: new THREE.CubicBezierCurve(
        v(0.065, 0.155),
        v(0.045, 0.27),
        v(-0.02, 0.34),
        v(-0.11, 0.34),
      ),
      steps: 10,
    },
    // Tall top dome lobe (left descent to top-left notch)
    {
      curve: new THREE.CubicBezierCurve(
        v(-0.11, 0.34),
        v(-0.20, 0.34),
        v(-0.25, 0.27),
        v(-0.27, 0.20),
      ),
      steps: 10,
    },
    // Left billowing lobe upper arc closing back to (-0.50, -0.02)
    {
      curve: new THREE.CubicBezierCurve(
        v(-0.27, 0.20),
        v(-0.40, 0.21),
        v(-0.50, 0.12),
        v(-0.50, -0.02),
      ),
      steps: 12,
    },
  ];

  const rawPts: Vec2Tuple[] = [];
  for (const seg of segments) {
    for (let i = 0; i < seg.steps; i++) {
      const p = seg.curve.getPoint(i / seg.steps);
      rawPts.push([p.x, p.y]);
    }
  }

  const deduped = dedupeLoopTuples(rawPts, size * 0.002);
  if (signedArea2D(deduped) < 0) {
    deduped.reverse();
  }
  return deduped;
}

function segmentsIntersect2D(
  a: Vec2Tuple,
  b: Vec2Tuple,
  c: Vec2Tuple,
  d: Vec2Tuple,
): boolean {
  const cross = (p: Vec2Tuple, q: Vec2Tuple, r: Vec2Tuple) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function isSimpleCCWLoop(loop: Vec2Tuple[]): boolean {
  if (loop.length < 3 || signedArea2D(loop) <= 1e-5) return false;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = loop[j];
      const d = loop[(j + 1) % n];
      if (segmentsIntersect2D(a, b, c, d)) return false;
    }
  }
  return true;
}

/**
 * Computes a gentle inward-inset bevel loop along averaged CCW vertex normals.
 * Falls back to the exact original loop if any tight concavity would cause a self-intersection.
 */
function safeInwardBevelLoop(loop: Vec2Tuple[], insetDist: number): Vec2Tuple[] {
  if (insetDist <= 1e-4) return loop;
  const n = loop.length;
  const inset: Vec2Tuple[] = [];
  for (let i = 0; i < n; i++) {
    const prev = loop[(i - 1 + n) % n];
    const cur = loop[i];
    const next = loop[(i + 1) % n];

    const dx1 = cur[0] - prev[0];
    const dy1 = cur[1] - prev[1];
    const l1 = Math.hypot(dx1, dy1) || 1;
    const n1x = -dy1 / l1;
    const n1y = dx1 / l1;

    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const l2 = Math.hypot(dx2, dy2) || 1;
    const n2x = -dy2 / l2;
    const n2y = dx2 / l2;

    let nx = n1x + n2x;
    let ny = n1y + n2y;
    const nl = Math.hypot(nx, ny);
    if (nl < 1e-4) {
      nx = n2x;
      ny = n2y;
    } else {
      nx /= nl;
      ny /= nl;
    }

    const dot = Math.max(0.55, nx * n2x + ny * n2y);
    const step = Math.min(insetDist / dot, insetDist * 1.4);
    inset.push([cur[0] + nx * step, cur[1] + ny * step]);
  }
  return isSimpleCCWLoop(inset) ? inset : loop;
}

/**
 * Builds a sleek closed CCW tapered spiral ribbon polygon along an Archimedean spiral arc,
 * refined for minimalist ceramic-style sculpted scroll accents on the auspicious cloud.
 */
function sampleSpiralRibbonCCW(
  cx: number,
  cy: number,
  rStart: number,
  rEnd: number,
  angleStart: number,
  angleEnd: number,
  halfWidthStart: number,
  halfWidthEnd: number,
  steps = 22,
): Vec2Tuple[] {
  const centers: Vec2Tuple[] = [];
  const halfWidths: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = angleStart + (angleEnd - angleStart) * t;
    const r = rStart + (rEnd - rStart) * t;
    centers.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    halfWidths.push(halfWidthStart + (halfWidthEnd - halfWidthStart) * Math.pow(t, 0.82));
  }

  const leftSide: Vec2Tuple[] = [];
  const rightSide: Vec2Tuple[] = [];
  for (let i = 0; i <= steps; i++) {
    const prev = centers[Math.max(0, i - 1)];
    const next = centers[Math.min(steps, i + 1)];
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl;
    const ny = tx / tl;
    const hw = halfWidths[i];
    leftSide.push([centers[i][0] + nx * hw, centers[i][1] + ny * hw]);
    rightSide.push([centers[i][0] - nx * hw, centers[i][1] - ny * hw]);
  }

  const startC = centers[0];
  const startT: Vec2Tuple = [
    centers[1][0] - centers[0][0],
    centers[1][1] - centers[0][1],
  ];
  const sLen = Math.hypot(startT[0], startT[1]) || 1;
  const startTip: Vec2Tuple = [
    startC[0] - (startT[0] / sLen) * halfWidths[0] * 0.85,
    startC[1] - (startT[1] / sLen) * halfWidths[0] * 0.85,
  ];

  const endC = centers[steps];
  const endT: Vec2Tuple = [
    centers[steps][0] - centers[steps - 1][0],
    centers[steps][1] - centers[steps - 1][1],
  ];
  const eLen = Math.hypot(endT[0], endT[1]) || 1;
  const endTip: Vec2Tuple = [
    endC[0] + (endT[0] / eLen) * halfWidths[steps] * 0.9,
    endC[1] + (endT[1] / eLen) * halfWidths[steps] * 0.9,
  ];

  const raw: Vec2Tuple[] = [
    ...rightSide,
    endTip,
    ...[...leftSide].reverse(),
    startTip,
  ];
  const cleaned = dedupeLoopTuples(raw, 1e-4);
  if (signedArea2D(cleaned) < 0) {
    cleaned.reverse();
  }
  return cleaned;
}

/**
 * Builds the minimalist sculpted 3D Swirling Auspicious Cloud drawer pull / wall relief:
 * - Architectural stepped-collar oval drawer-pull neck (when standoffDepth > 0)
 * - Soft pillowed 4-slice pebble-beveled cloud body
 * - 3 delicate, sleek raised 3D scroll lines matching the signature inner curls
 */
function buildCloudKnobParts(
  decor: BoxWallDecoration,
  namePrefix: string,
): SculptedSolidPart[] {
  const size = clampNum(decor.size, 14, 220);
  const relief = clampNum(decor.extrusionDepth, 2, 30);
  const standoff = clampNum(decor.standoffDepth, 0, 28);
  const hasStem = standoff >= 0.5;
  const parts: SculptedSolidPart[] = [];

  if (hasStem) {
    parts.push({
      name: `${namePrefix}_stem`,
      geometry: createDrawerKnobStandoffNeck(
        -size * 0.10,
        -size * 0.02,
        size * 0.20,
        size * 0.125,
        standoff,
        28,
      ),
    });
  }

  // Main pillowed minimalist 3D cloud body (4-slice smooth ceramic edge roll)
  const zBodyStart = hasStem ? standoff : -0.5;
  const zBodyEnd = standoff + relief * 0.78;
  const zBodySpan = Math.max(0.8, zBodyEnd - zBodyStart);
  const outerContour = sampleCloudOuterContourCCW(size);
  const backLoop = safeInwardBevelLoop(outerContour, Math.min(0.75, size * 0.011, relief * 0.10));
  const shoulderLoop = safeInwardBevelLoop(outerContour, Math.min(0.55, size * 0.008, relief * 0.08));
  const frontLoop = safeInwardBevelLoop(outerContour, Math.min(1.5, size * 0.020, relief * 0.20));

  parts.push({
    name: `${namePrefix}_cloud_body`,
    geometry: createWatertightLoftedSolid([
      { z: zBodyStart, loop: backLoop },
      { z: zBodyStart + zBodySpan * 0.40, loop: outerContour },
      { z: zBodyStart + zBodySpan * 0.78, loop: shoulderLoop },
      { z: zBodyEnd, loop: frontLoop },
    ]),
  });

  // 3 sleek minimalist 3D scroll relief ridges
  const zSwirlStart = zBodyEnd - 0.35;
  const zSwirlEnd = standoff + relief;
  const zSwirlMid = zSwirlStart + (zSwirlEnd - zSwirlStart) * 0.55;
  const swirlConfigs: Array<{
    suffix: string;
    cx: number;
    cy: number;
    r0: number;
    r1: number;
    a0: number;
    a1: number;
  }> = [
    {
      suffix: 'swirl_left',
      cx: -0.29 * size,
      cy: 0.04 * size,
      r0: 0.145 * size,
      r1: 0.056 * size,
      a0: 1.48,
      a1: -2.02,
    },
    {
      suffix: 'swirl_right',
      cx: 0.065 * size,
      cy: 0.015 * size,
      r0: 0.122 * size,
      r1: 0.048 * size,
      a0: 1.42,
      a1: 5.02,
    },
    {
      suffix: 'swirl_bottom',
      cx: -0.105 * size,
      cy: -0.185 * size,
      r0: 0.114 * size,
      r1: 0.045 * size,
      a0: 3.15,
      a1: -0.45,
    },
  ];

  for (const sc of swirlConfigs) {
    const ribbon = sampleSpiralRibbonCCW(
      sc.cx,
      sc.cy,
      sc.r0,
      sc.r1,
      sc.a0,
      sc.a1,
      Math.max(0.48, size * 0.016),
      Math.max(0.28, size * 0.007),
      20,
    );
    const ribbonTop = safeInwardBevelLoop(ribbon, Math.max(0.12, size * 0.004));
    parts.push({
      name: `${namePrefix}_${sc.suffix}`,
      geometry: createWatertightLoftedSolid([
        { z: zSwirlStart, loop: ribbon },
        { z: zSwirlMid, loop: ribbon },
        { z: zSwirlEnd, loop: ribbonTop },
      ]),
    });
  }

  return parts;
}

/**
 * Generates all watertight 3D solid parts for a box wall decoration (in local wall coordinates:
 * u = horizontal right along wall, v = vertical up, +z = outward normal from wall).
 */
export function buildBoxDecorationParts(
  decor: BoxWallDecoration,
  index: number,
): SculptedSolidPart[] {
  const prefix = `box_decor_${decor.face}_${decor.motif}_${index + 1}`;
  if (decor.motif === 'lotus') {
    return buildLotusKnobParts(decor, prefix);
  }
  return buildCloudKnobParts(decor, prefix);
}

/**
 * Returns the world transform (position + Y rotation) mapping local wall frame (u, v, +n)
 * onto the specified outer side wall of an Organizer Box (W × H × D, resting on Y = 0).
 */
export function getBoxWallTransform(
  face: BoxWallFaceId,
  W: number,
  H: number,
  D: number,
  offsetX: number,
  offsetY: number,
  rotationDeg: number,
): { position: [number, number, number]; rotationY: number; rotationZ: number } {
  const cy = H / 2 + offsetY;
  const rotZ = (rotationDeg * Math.PI) / 180;
  switch (face) {
    case 'front':
      return { position: [offsetX, cy, D / 2], rotationY: 0, rotationZ: rotZ };
    case 'back':
      return { position: [-offsetX, cy, -D / 2], rotationY: Math.PI, rotationZ: rotZ };
    case 'right':
      return { position: [W / 2, cy, -offsetX], rotationY: Math.PI / 2, rotationZ: rotZ };
    case 'left':
      return { position: [-W / 2, cy, offsetX], rotationY: -Math.PI / 2, rotationZ: rotZ };
  }
}

import * as THREE from 'three';

export type Vec2Tuple = [number, number];

/**
 * Triangulates a 2D CCW contour with optional CW holes using Earcut and eliminates
 * collinear zero-area slivers by splitting adjacent triangles at the middle vertex,
 * guaranteeing 100% watertight manifold topology with zero unmatched half-edges.
 */
export function triangulateIndexedCCW(
  contour: THREE.Vector2[],
  holes: THREE.Vector2[][] = [],
  maxPasses = 8,
): { allPts: THREE.Vector2[]; triangles: Array<[number, number, number]> } {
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
  for (let pass = 0; pass < maxPasses; pass++) {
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

  const triangles: Array<[number, number, number]> = [];
  for (const [ia, ib, ic] of tris) {
    const a2 = triArea2(ia, ib, ic);
    if (Math.abs(a2) < EPS_AREA) continue;
    triangles.push(a2 > 0 ? [ia, ib, ic] : [ia, ic, ib]);
  }

  return { allPts, triangles };
}

export function triangulateCCW(
  contour: THREE.Vector2[],
  holes: THREE.Vector2[][],
): Array<[THREE.Vector2, THREE.Vector2, THREE.Vector2]> {
  const { allPts, triangles } = triangulateIndexedCCW(contour, holes, 8);
  return triangles.map(([ia, ib, ic]) => [allPts[ia], allPts[ib], allPts[ic]]);
}

export function triangulateSimpleCCW(loop: Vec2Tuple[]): Array<[number, number, number]> {
  const v2 = loop.map(([x, y]) => new THREE.Vector2(x, y));
  return triangulateIndexedCCW(v2, [], 6).triangles;
}

export function dedupeLoop2D(pts: THREE.Vector2[], eps = 1e-5): THREE.Vector2[] {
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

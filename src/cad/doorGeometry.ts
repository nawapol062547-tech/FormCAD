import * as THREE from 'three';
import { clampNum } from './validation';

interface SkinCutoutPatch {
  ix0: number;
  ix1: number;
  iy0: number;
  iy1: number;
  z0Idx: number;
  z1Idx: number;
  holesCW: THREE.Vector2[][];
}

/**
 * Extracts a 100% watertight, zero-T-junction manifold boundary mesh from an orthogonal
 * 3D cell grid (xs x ys x zs). Every shared edge pairs 1-to-1 -> guaranteed badEdges === 0.
 * Optional skinCutout replaces the flat z=zs[z0Idx] and z=zs[z1Idx+1] quads inside
 * [ix0..ix1] x [iy0..iy1] with a vertex-matched triangulated polygon + through-hole walls.
 */
function createCellGridSolidGeometry(
  xs: number[],
  ys: number[],
  zs: number[],
  isSolid: (ix: number, iy: number, iz: number) => boolean,
  skinCutout?: SkinCutoutPatch,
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
      const inFlatPatch =
        skinCutout !== undefined &&
        ix >= skinCutout.ix0 &&
        ix < skinCutout.ix1 &&
        iy >= skinCutout.iy0 &&
        iy < skinCutout.iy1;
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
        if (!filled(ix, iy, iz - 1) && !(inFlatPatch && iz === skinCutout.z0Idx)) {
          pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
        }
        // +Z face
        if (!filled(ix, iy, iz + 1) && !(inFlatPatch && iz === skinCutout.z1Idx)) {
          pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
        }
      }
    }
  }

  if (skinCutout && skinCutout.holesCW.length > 0) {
    const { ix0, ix1, iy0, iy1, z0Idx, z1Idx, holesCW } = skinCutout;
    const zBack = zs[z0Idx];
    const zFront = zs[z1Idx + 1];

    // Exact CCW perimeter matching every cell-grid vertex along [ix0..ix1] x [iy0..iy1]
    const outerCCW: THREE.Vector2[] = [];
    for (let ix = ix0; ix < ix1; ix++) outerCCW.push(new THREE.Vector2(xs[ix], ys[iy0]));
    for (let iy = iy0; iy < iy1; iy++) outerCCW.push(new THREE.Vector2(xs[ix1], ys[iy]));
    for (let ix = ix1; ix > ix0; ix--) outerCCW.push(new THREE.Vector2(xs[ix], ys[iy1]));
    for (let iy = iy1; iy > iy0; iy--) outerCCW.push(new THREE.Vector2(xs[ix0], ys[iy]));

    const allPts: THREE.Vector2[] = [...outerCCW];
    for (const h of holesCW) {
      for (const p of h) allPts.push(p);
    }

    const tris = THREE.ShapeUtils.triangulateShape(outerCCW, holesCW);
    for (const [ia, ib, ic] of tris) {
      const a = allPts[ia];
      const b = allPts[ib];
      const c = allPts[ic];
      // +Z face (inner skin, normal +Z)
      positions.push(a.x, a.y, zFront, b.x, b.y, zFront, c.x, c.y, zFront);
      // -Z face (outer skin, normal -Z)
      positions.push(a.x, a.y, zBack, c.x, c.y, zBack, b.x, b.y, zBack);
    }

    // Through-hole bore walls bridging zBack <-> zFront (outward normal into hole)
    for (const hole of holesCW) {
      const len = hole.length;
      for (let i = 0; i < len; i++) {
        const p0 = hole[i];
        const p1 = hole[(i + 1) % len];
        pushQuad(
          [p0.x, p0.y, zBack],
          [p1.x, p1.y, zBack],
          [p1.x, p1.y, zFront],
          [p0.x, p0.y, zFront],
        );
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Maps CW hole contours in rear-leaf (u, v) coordinates into CW contours in door-leaf
 * local (x, y) = (-u, H/2 + v) coordinates and checks that all fit inside the flat skin.
 */
function buildSkinCutoutPatch(
  xs: number[],
  ys: number[],
  zs: number[],
  H: number,
  flatMinX: number,
  flatMaxX: number,
  flatMinY: number,
  flatMaxY: number,
  skinZ: number,
  holeContours: THREE.Vector2[][],
): SkinCutoutPatch | undefined {
  if (holeContours.length === 0) return undefined;
  const ix0 = xs.findIndex((x) => x >= flatMinX - 1e-4);
  let ix1 = xs.length - 1;
  while (ix1 > 0 && xs[ix1] > flatMaxX + 1e-4) ix1--;
  const iy0 = ys.findIndex((y) => y >= flatMinY - 1e-4);
  let iy1 = ys.length - 1;
  while (iy1 > 0 && ys[iy1] > flatMaxY + 1e-4) iy1--;
  const z1Idx = zs.findIndex((z) => Math.abs(z - skinZ) < 1e-4) - 1;
  if (ix0 < 0 || ix1 <= ix0 || iy0 < 0 || iy1 <= iy0 || z1Idx < 0) return undefined;

  const minX = xs[ix0] + 0.5;
  const maxX = xs[ix1] - 0.5;
  const minY = ys[iy0] + 0.5;
  const maxY = ys[iy1] - 0.5;

  const holesCW: THREE.Vector2[][] = [];
  for (const contour of holeContours) {
    // Flip u -> -x reverses winding, so reverse order to keep strictly CW in (x, y)
    const mapped = contour.map((p) => new THREE.Vector2(-p.x, H / 2 + p.y)).reverse();
    const inside = mapped.every(
      (p) => p.x > minX && p.x < maxX && p.y > minY && p.y < maxY,
    );
    if (inside) {
      holesCW.push(mapped);
    }
  }
  if (holesCW.length === 0) return undefined;
  return { ix0, ix1, iy0, iy1, z0Idx: 0, z1Idx, holesCW };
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
export function createThickDoorLeafGeometry(
  leafW: number,
  H: number,
  doorT: number,
  wallT: number,
  edgeFillet: number,
  centerStyle: 'plain' | 'astragal' | 'overlap_notch',
  buildPlainPan: (
    w: number,
    h: number,
    depth: number,
    t: number,
    fillet: number,
    frontHoleContours: THREE.Vector2[][],
  ) => THREE.BufferGeometry,
  holeContours: THREE.Vector2[][] = [],
): THREE.BufferGeometry {
  const panWall = clampNum(wallT, 1.2, Math.min(doorT * 0.35, leafW * 0.15));
  const xL = -leafW / 2;
  const xR = leafW / 2;

  if (doorT <= panWall * 2.2) {
    const slabFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.42, leafW * 0.2, H * 0.2));
    if (slabFillet <= 0.15 && holeContours.length === 0) {
      const slab = new THREE.BoxGeometry(leafW, H, doorT);
      slab.translate(0, H / 2, doorT / 2);
      return slab;
    }
    const xs =
      slabFillet > 0.15
        ? buildFilletedAxisCoords(
            [xL, xR],
            [
              { edge: xL, radius: slabFillet, dir: 1 },
              { edge: xR, radius: slabFillet, dir: -1 },
            ],
            3,
          )
        : [xL, xR];
    const ys =
      slabFillet > 0.15
        ? buildFilletedAxisCoords(
            [0, H],
            [
              { edge: 0, radius: slabFillet, dir: 1 },
              { edge: H, radius: slabFillet, dir: -1 },
            ],
            3,
          )
        : [0, H];
    const zs =
      slabFillet > 0.15
        ? buildFilletedAxisCoords([0, doorT], [{ edge: 0, radius: slabFillet, dir: 1 }], 3)
        : [0, doorT];
    const rPad = slabFillet > 0.15 ? slabFillet : 0;
    const skinCutout = buildSkinCutoutPatch(
      xs,
      ys,
      zs,
      H,
      xL + rPad,
      xR - rPad,
      rPad,
      H - rPad,
      doorT,
      holeContours,
    );
    const slabGeo = createCellGridSolidGeometry(xs, ys, zs, () => true, skinCutout);
    if (slabFillet > 0.15) {
      return applyDoorCellGridFillet(slabGeo, xL, xR, H, slabFillet, slabFillet, slabFillet, slabFillet);
    }
    return slabGeo;
  }

  if (centerStyle === 'plain') {
    const doorFillet = clampNum(edgeFillet, 0, Math.min(8, doorT * 0.32));
    const pan = buildPlainPan(leafW, H, doorT, panWall, doorFillet, holeContours);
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

    const flatInset = Math.max(t, doorFillet > 0.15 ? doorFillet : 0);
    const skinCutout = buildSkinCutoutPatch(
      xs,
      ys,
      zs,
      H,
      xL + flatInset,
      xR - flatInset,
      flatInset,
      H - flatInset,
      t,
      holeContours,
    );

    const geo = createCellGridSolidGeometry(
      xs,
      ys,
      zs,
      (ix, iy, iz) => {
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
      },
      skinCutout,
    );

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

  const flatInset = Math.max(t, doorFillet > 0.15 ? doorFillet : 0);
  const skinCutout = buildSkinCutoutPatch(
    xs,
    ys,
    zs,
    H,
    xL + flatInset,
    xR - flatInset,
    flatInset,
    H - flatInset,
    t,
    holeContours,
  );

  const geo = createCellGridSolidGeometry(
    xs,
    ys,
    zs,
    (ix, iy, iz) => {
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
    },
    skinCutout,
  );

  if (doorFillet > 0.15) {
    applyDoorCellGridFillet(geo, xL, xR, H, doorFillet, centerFillet, doorFillet, doorFillet);
  }
  return geo;
}

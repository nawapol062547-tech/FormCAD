import * as THREE from 'three';
import { transformAnalyticBrepSolid, type AnalyticBrepSolid } from './analyticBrep';
import type { NamedSolidMesh, TriangleMeshData } from './types';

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
  const disposedMaterials = new Set<THREE.Material>();
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry?.dispose();
      const mat = child.material;
      const disposeMat = (m: THREE.Material) => {
        if (disposedMaterials.has(m)) return;
        disposedMaterials.add(m);
        if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
        m.dispose();
      };
      if (Array.isArray(mat)) {
        mat.forEach(disposeMat);
      } else if (mat) {
        disposeMat(mat);
      }
    }
  });
}

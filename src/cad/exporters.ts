import {
  evaluateEdgeMidpoint,
  pickOrthogonalRefX,
  v3Dot,
  v3Norm,
  v3Sub,
  type AnalyticBrepSolid,
  type AnalyticEdge,
  type Vec3,
} from './analyticBrep';
import type {
  CadConfigSnapshot,
  NamedSolidMesh,
  TriangleMeshData,
} from './types';

function sanitizeStepString(raw: string): string {
  // STEP Part 21 strings should be strict printable ASCII without unescaped single quotes
  return raw.replace(/[^\x20-\x7E]/g, '').replace(/'/g, '');
}

function fmtStepReal(n: number): string {
  const cleaned = Math.abs(n) < 1e-8 ? 0 : n;
  // Format with decimal point guaranteed (required by ISO 10303-21 REAL syntax)
  const s = cleaned.toFixed(7).replace(/0+$/, '');
  const out = s.endsWith('.') ? `${s}0` : s;
  return out === '-0.0' ? '0.0' : out;
}

/**
 * Generates a standards-compliant Binary STL buffer in 1:1 millimeter units.
 * Layout: 80-byte ASCII header + 4-byte uint32 triangle count + 50 bytes per triangle.
 */
export function generateBinarySTL(
  mesh: TriangleMeshData,
  partName = 'FormCAD_Part',
): Uint8Array {
  const triCount = mesh.triangleCount;
  const totalBytes = 84 + triCount * 50;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const headerText = sanitizeStepString(
    `FormCAD Studio Binary STL | Units: mm | Part: ${partName}`,
  ).slice(0, 79);
  for (let i = 0; i < headerText.length; i++) {
    bytes[i] = headerText.charCodeAt(i);
  }

  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const ni = t * 3;
    const vi = t * 9;

    view.setFloat32(offset, mesh.normals[ni], true);
    view.setFloat32(offset + 4, mesh.normals[ni + 1], true);
    view.setFloat32(offset + 8, mesh.normals[ni + 2], true);

    view.setFloat32(offset + 12, mesh.vertices[vi], true);
    view.setFloat32(offset + 16, mesh.vertices[vi + 1], true);
    view.setFloat32(offset + 20, mesh.vertices[vi + 2], true);

    view.setFloat32(offset + 24, mesh.vertices[vi + 3], true);
    view.setFloat32(offset + 28, mesh.vertices[vi + 4], true);
    view.setFloat32(offset + 32, mesh.vertices[vi + 5], true);

    view.setFloat32(offset + 36, mesh.vertices[vi + 6], true);
    view.setFloat32(offset + 40, mesh.vertices[vi + 7], true);
    view.setFloat32(offset + 44, mesh.vertices[vi + 8], true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

/**
 * Generates a SolidWorks / Fusion 360 / FreeCAD / Onshape compatible ISO-10303-21 STEP AP214
 * (.step) file using ADVANCED_BREP_SHAPE_REPRESENTATION + MANIFOLD_SOLID_BREP in millimeter SI units.
 *
 * When a body carries an `analyticBrep` representation (all cabinets, single/double doors,
 * organizer boxes, circular/rounded-rect cutouts, and fillets), true mathematically smooth
 * analytic surfaces (PLANE, CYLINDRICAL_SURFACE, SPHERICAL_SURFACE, CONICAL_SURFACE, rational
 * B_SPLINE_SURFACE_WITH_KNOTS) and exact CIRCLE/LINE edge curves are emitted with zero faceting.
 */
export function generateStepAP214(
  input: TriangleMeshData | NamedSolidMesh[],
  partName: string,
  description: string,
): string {
  const bodies: NamedSolidMesh[] = Array.isArray(input)
    ? input
    : [{ name: partName, mesh: input }];

  const safeName =
    sanitizeStepString(partName).replace(/[^A-Za-z0-9_-]/g, '_') || 'FormCAD_Part';
  const safeDesc = sanitizeStepString(description) || safeName;
  const isoDate = new Date().toISOString().slice(0, 19);

  const lines: string[] = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('${safeDesc}'),'2;1');`,
    `FILE_NAME('${safeName}.step','${isoDate}',('FormCAD'),('FormCAD Studio'),'FormCAD STEP AP214 Analytic B-Rep','FormCAD Studio','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;',
  ];

  // Standard SolidWorks-verified AP214 Product & Millimeter Context
  lines.push(`#1=APPLICATION_CONTEXT('automotive design');`);
  lines.push(
    `#2=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1);`,
  );
  lines.push(`#3=PRODUCT_CONTEXT('',#1,'mechanical');`);
  lines.push(`#4=PRODUCT('${safeName}','${safeName}','',(#3));`);
  lines.push(
    `#5=PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',#4,.NOT_KNOWN.);`,
  );
  lines.push(`#6=PRODUCT_CATEGORY('part',$);`);
  lines.push(`#7=PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#4));`);
  lines.push(`#8=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');`);
  lines.push(`#9=PRODUCT_DEFINITION('design','',#5,#8);`);
  lines.push(`#10=PRODUCT_DEFINITION_SHAPE('','',#9);`);
  lines.push(`#11=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));`);
  lines.push(`#12=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));`);
  lines.push(`#13=(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.));`);
  lines.push(
    `#14=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-005),#11,'distance_accuracy_value','confusion accuracy');`,
  );
  lines.push(
    `#15=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#14))GLOBAL_UNIT_ASSIGNED_CONTEXT((#11,#12,#13))REPRESENTATION_CONTEXT('Context3D','3D Context'));`,
  );
  lines.push(`#16=CARTESIAN_POINT('',(0.0,0.0,0.0));`);
  lines.push(`#17=DIRECTION('',(0.0,0.0,1.0));`);
  lines.push(`#18=DIRECTION('',(1.0,0.0,0.0));`);
  lines.push(`#19=AXIS2_PLACEMENT_3D('',#16,#17,#18);`);

  let nextId = 20;
  const brepIds: number[] = [];

  // Shared direction cache across file to keep STEP compact and fast to parse
  const dirCache = new Map<string, number>();
  const getDirectionId = (dx: number, dy: number, dz: number): number => {
    const len = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const qx = Math.round(ux * 1e7) / 1e7;
    const qy = Math.round(uy * 1e7) / 1e7;
    const qz = Math.round(uz * 1e7) / 1e7;
    const key = `${qx},${qy},${qz}`;
    const existing = dirCache.get(key);
    if (existing !== undefined) return existing;
    const id = nextId++;
    dirCache.set(key, id);
    lines.push(
      `#${id}=DIRECTION('',(${fmtStepReal(qx)},${fmtStepReal(qy)},${fmtStepReal(qz)}));`,
    );
    return id;
  };

  const emitPoint = (p: Vec3): number => {
    const id = nextId++;
    lines.push(
      `#${id}=CARTESIAN_POINT('',(${fmtStepReal(p[0])},${fmtStepReal(p[1])},${fmtStepReal(p[2])}));`,
    );
    return id;
  };

  const emitAxis2 = (origin: Vec3, axisZ: Vec3, refX: Vec3): number => {
    const z = v3Norm(axisZ);
    // Guarantee refX is strictly orthogonal to z (required by STEP AP214 AXIS2_PLACEMENT_3D)
    const dot = v3Dot(refX, z);
    let rx: Vec3 = [refX[0] - dot * z[0], refX[1] - dot * z[1], refX[2] - dot * z[2]];
    if (Math.hypot(rx[0], rx[1], rx[2]) < 1e-6) {
      rx = pickOrthogonalRefX(z);
    } else {
      rx = v3Norm(rx);
    }
    const pId = emitPoint(origin);
    const zId = getDirectionId(z[0], z[1], z[2]);
    const xId = getDirectionId(rx[0], rx[1], rx[2]);
    const axisId = nextId++;
    lines.push(`#${axisId}=AXIS2_PLACEMENT_3D('',#${pId},#${zId},#${xId});`);
    return axisId;
  };

  const serializeAnalyticBody = (solid: AnalyticBrepSolid, bodySafeName: string) => {
    // Per-body deduplicated vertices (1e-5 mm quantization matches STEP confusion accuracy)
    const vertexMap = new Map<
      string,
      { ptId: number; vId: number; x: number; y: number; z: number }
    >();

    const getVertex = (p: Vec3) => {
      const qx = Math.round(p[0] * 1e5) / 1e5;
      const qy = Math.round(p[1] * 1e5) / 1e5;
      const qz = Math.round(p[2] * 1e5) / 1e5;
      const key = `${qx},${qy},${qz}`;
      const existing = vertexMap.get(key);
      if (existing) return existing;
      const ptId = emitPoint([qx, qy, qz]);
      const vId = nextId++;
      lines.push(`#${vId}=VERTEX_POINT('',#${ptId});`);
      const entry = { ptId, vId, x: qx, y: qy, z: qz };
      vertexMap.set(key, entry);
      return entry;
    };

    // Per-body shared canonical EDGE_CURVE map (both LINE and CIRCLE)
    const edgeMap = new Map<string, { edgeCurveId: number; startVId: number; endVId: number }>();

    const getOrientedEdgeId = (edge: AnalyticEdge): number | null => {
      const vs = getVertex(edge.start);
      const ve = getVertex(edge.end);
      if (vs.vId === ve.vId) return null;

      if (edge.kind === 'line') {
        const minV = vs.vId < ve.vId ? vs : ve;
        const maxV = vs.vId < ve.vId ? ve : vs;
        const key = `L:${minV.vId}_${maxV.vId}`;
        let entry = edgeMap.get(key);
        if (!entry) {
          const dx = maxV.x - minV.x;
          const dy = maxV.y - minV.y;
          const dz = maxV.z - minV.z;
          const dirId = getDirectionId(dx, dy, dz);
          const vecId = nextId++;
          const lineId = nextId++;
          const edgeCurveId = nextId++;
          lines.push(`#${vecId}=VECTOR('',#${dirId},1.0);`);
          lines.push(`#${lineId}=LINE('',#${minV.ptId},#${vecId});`);
          lines.push(
            `#${edgeCurveId}=EDGE_CURVE('',#${minV.vId},#${maxV.vId},#${lineId},.T.);`,
          );
          entry = { edgeCurveId, startVId: minV.vId, endVId: maxV.vId };
          edgeMap.set(key, entry);
        }
        const forward = vs.vId === entry.startVId;
        const oeId = nextId++;
        lines.push(
          `#${oeId}=ORIENTED_EDGE('',*,*,#${entry.edgeCurveId},${forward ? '.T.' : '.F.'});`,
        );
        return oeId;
      }

      // Circular arc edge: midpoint uniquely distinguishes opposite halves of 180-deg circles
      // and stays identical for reversed traversals (end -> start with -axisZ).
      const mid = evaluateEdgeMidpoint(edge);
      const mqx = Math.round(mid[0] * 100) / 100;
      const mqy = Math.round(mid[1] * 100) / 100;
      const mqz = Math.round(mid[2] * 100) / 100;
      const loId = Math.min(vs.vId, ve.vId);
      const hiId = Math.max(vs.vId, ve.vId);
      const key = `C:${loId}_${hiId}_${mqx},${mqy},${mqz}`;

      let entry = edgeMap.get(key);
      if (!entry) {
        const refX = v3Norm(v3Sub([vs.x, vs.y, vs.z], edge.center));
        const axisId = emitAxis2(edge.center, edge.axisZ, refX);
        const circleId = nextId++;
        const edgeCurveId = nextId++;
        lines.push(`#${circleId}=CIRCLE('',#${axisId},${fmtStepReal(edge.radius)});`);
        lines.push(
          `#${edgeCurveId}=EDGE_CURVE('',#${vs.vId},#${ve.vId},#${circleId},.T.);`,
        );
        entry = { edgeCurveId, startVId: vs.vId, endVId: ve.vId };
        edgeMap.set(key, entry);
      }

      const forward = vs.vId === entry.startVId;
      const oeId = nextId++;
      lines.push(
        `#${oeId}=ORIENTED_EDGE('',*,*,#${entry.edgeCurveId},${forward ? '.T.' : '.F.'});`,
      );
      return oeId;
    };

    const faceIds: number[] = [];

    for (const face of solid.faces) {
      const outerOes: number[] = [];
      for (const e of face.outerLoop) {
        const oe = getOrientedEdgeId(e);
        if (oe !== null) outerOes.push(oe);
      }
      if (outerOes.length < 2) continue;

      let surfaceId: number;
      switch (face.surface.kind) {
        case 'plane': {
          const axisId = emitAxis2(face.surface.origin, face.surface.normal, face.surface.refX);
          surfaceId = nextId++;
          lines.push(`#${surfaceId}=PLANE('',#${axisId});`);
          break;
        }
        case 'cylinder': {
          const axisId = emitAxis2(face.surface.origin, face.surface.axisZ, face.surface.refX);
          surfaceId = nextId++;
          lines.push(
            `#${surfaceId}=CYLINDRICAL_SURFACE('',#${axisId},${fmtStepReal(face.surface.radius)});`,
          );
          break;
        }
        case 'sphere': {
          const axisId = emitAxis2(face.surface.center, face.surface.axisZ, face.surface.refX);
          surfaceId = nextId++;
          lines.push(
            `#${surfaceId}=SPHERICAL_SURFACE('',#${axisId},${fmtStepReal(face.surface.radius)});`,
          );
          break;
        }
        case 'cone': {
          const axisId = emitAxis2(face.surface.origin, face.surface.axisZ, face.surface.refX);
          surfaceId = nextId++;
          lines.push(
            `#${surfaceId}=CONICAL_SURFACE('',#${axisId},${fmtStepReal(face.surface.radius)},${fmtStepReal(face.surface.semiAngle)});`,
          );
          break;
        }
        case 'rational_bspline_2x1': {
          const cp = face.surface.controlPoints;
          const wt = face.surface.weights;
          const ptIds: string[] = [];
          for (let u = 0; u < 3; u++) {
            const p0 = emitPoint(cp[u][0]);
            const p1 = emitPoint(cp[u][1]);
            ptIds.push(`(#${p0},#${p1})`);
          }
          const wtRows: string[] = [];
          for (let u = 0; u < 3; u++) {
            wtRows.push(`(${fmtStepReal(wt[u][0])},${fmtStepReal(wt[u][1])})`);
          }
          surfaceId = nextId++;
          // ISO 10303-21 complex entity (subtypes strictly in alphabetical order)
          lines.push(
            `#${surfaceId}=(BOUNDED_SURFACE()B_SPLINE_SURFACE(2,1,(${ptIds.join(',')}),.UNSPECIFIED.,.F.,.F.,.F.)B_SPLINE_SURFACE_WITH_KNOTS((3,3),(2,2),(0.0,1.0),(0.0,1.0),.UNSPECIFIED.)GEOMETRIC_REPRESENTATION_ITEM()RATIONAL_B_SPLINE_SURFACE((${wtRows.join(',')}))REPRESENTATION_ITEM('')SURFACE());`,
          );
          break;
        }
      }

      const boundIds: number[] = [];
      const outerLoopId = nextId++;
      const outerBoundId = nextId++;
      lines.push(
        `#${outerLoopId}=EDGE_LOOP('',(${outerOes.map((id) => `#${id}`).join(',')}));`,
      );
      lines.push(`#${outerBoundId}=FACE_OUTER_BOUND('',#${outerLoopId},.T.);`);
      boundIds.push(outerBoundId);

      if (face.innerLoops && face.innerLoops.length > 0) {
        for (const innerLoop of face.innerLoops) {
          const innerOes: number[] = [];
          for (const e of innerLoop) {
            const oe = getOrientedEdgeId(e);
            if (oe !== null) innerOes.push(oe);
          }
          if (innerOes.length < 2) continue;
          const loopId = nextId++;
          const boundId = nextId++;
          lines.push(
            `#${loopId}=EDGE_LOOP('',(${innerOes.map((id) => `#${id}`).join(',')}));`,
          );
          lines.push(`#${boundId}=FACE_BOUND('',#${loopId},.T.);`);
          boundIds.push(boundId);
        }
      }

      const faceId = nextId++;
      lines.push(
        `#${faceId}=ADVANCED_FACE('',(${boundIds.map((id) => `#${id}`).join(',')}),#${surfaceId},${face.sameSense ? '.T.' : '.F.'});`,
      );
      faceIds.push(faceId);
    }

    if (faceIds.length > 0) {
      const shellId = nextId++;
      const brepId = nextId++;
      lines.push(
        `#${shellId}=CLOSED_SHELL('',(${faceIds.map((id) => `#${id}`).join(',')}));`,
      );
      lines.push(`#${brepId}=MANIFOLD_SOLID_BREP('${bodySafeName}',#${shellId});`);
      brepIds.push(brepId);
    }
  };

  const serializeMeshFallbackBody = (mesh: TriangleMeshData, bodySafeName: string) => {
    const vertexMap = new Map<
      string,
      { ptId: number; vId: number; x: number; y: number; z: number }
    >();

    const getVertex = (x: number, y: number, z: number) => {
      const qx = Math.round(x * 10000) / 10000;
      const qy = Math.round(y * 10000) / 10000;
      const qz = Math.round(z * 10000) / 10000;
      const key = `${qx},${qy},${qz}`;
      const existing = vertexMap.get(key);
      if (existing) return existing;
      const ptId = emitPoint([qx, qy, qz]);
      const vId = nextId++;
      lines.push(`#${vId}=VERTEX_POINT('',#${ptId});`);
      const entry = { ptId, vId, x: qx, y: qy, z: qz };
      vertexMap.set(key, entry);
      return entry;
    };

    const edgeMap = new Map<string, number>();

    const getOrientedEdgeId = (
      va: { ptId: number; vId: number; x: number; y: number; z: number },
      vb: { ptId: number; vId: number; x: number; y: number; z: number },
    ): number => {
      const forward = va.vId < vb.vId;
      const startV = forward ? va : vb;
      const endV = forward ? vb : va;
      const key = `${startV.vId}_${endV.vId}`;

      let edgeCurveId = edgeMap.get(key);
      if (edgeCurveId === undefined) {
        const dx = endV.x - startV.x;
        const dy = endV.y - startV.y;
        const dz = endV.z - startV.z;
        const dirId = getDirectionId(dx, dy, dz);
        const vecId = nextId++;
        const lineId = nextId++;
        edgeCurveId = nextId++;
        lines.push(`#${vecId}=VECTOR('',#${dirId},1.0);`);
        lines.push(`#${lineId}=LINE('',#${startV.ptId},#${vecId});`);
        lines.push(
          `#${edgeCurveId}=EDGE_CURVE('',#${startV.vId},#${endV.vId},#${lineId},.T.);`,
        );
        edgeMap.set(key, edgeCurveId);
      }

      const oeId = nextId++;
      lines.push(
        `#${oeId}=ORIENTED_EDGE('',*,*,#${edgeCurveId},${forward ? '.T.' : '.F.'});`,
      );
      return oeId;
    };

    const faceIds: number[] = [];

    for (let t = 0; t < mesh.triangleCount; t++) {
      const vi = t * 9;
      const va = getVertex(mesh.vertices[vi], mesh.vertices[vi + 1], mesh.vertices[vi + 2]);
      const vb = getVertex(
        mesh.vertices[vi + 3],
        mesh.vertices[vi + 4],
        mesh.vertices[vi + 5],
      );
      const vc = getVertex(
        mesh.vertices[vi + 6],
        mesh.vertices[vi + 7],
        mesh.vertices[vi + 8],
      );

      if (va.vId === vb.vId || vb.vId === vc.vId || va.vId === vc.vId) continue;

      const e1x = vb.x - va.x;
      const e1y = vb.y - va.y;
      const e1z = vb.z - va.z;
      const e2x = vc.x - va.x;
      const e2y = vc.y - va.y;
      const e2z = vc.z - va.z;

      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      const e1Len = Math.hypot(e1x, e1y, e1z);
      if (nLen < 1e-8 || e1Len < 1e-8) continue;

      const nDirId = getDirectionId(nx / nLen, ny / nLen, nz / nLen);
      const xDirId = getDirectionId(e1x / e1Len, e1y / e1Len, e1z / e1Len);

      const oe1 = getOrientedEdgeId(va, vb);
      const oe2 = getOrientedEdgeId(vb, vc);
      const oe3 = getOrientedEdgeId(vc, va);

      const axisId = nextId++;
      const planeId = nextId++;
      const loopId = nextId++;
      const boundId = nextId++;
      const faceId = nextId++;

      lines.push(`#${axisId}=AXIS2_PLACEMENT_3D('',#${va.ptId},#${nDirId},#${xDirId});`);
      lines.push(`#${planeId}=PLANE('',#${axisId});`);
      lines.push(`#${loopId}=EDGE_LOOP('',(#${oe1},#${oe2},#${oe3}));`);
      lines.push(`#${boundId}=FACE_OUTER_BOUND('',#${loopId},.T.);`);
      lines.push(`#${faceId}=ADVANCED_FACE('',(#${boundId}),#${planeId},.T.);`);
      faceIds.push(faceId);
    }

    if (faceIds.length > 0) {
      const shellId = nextId++;
      const brepId = nextId++;
      lines.push(
        `#${shellId}=CLOSED_SHELL('',(${faceIds.map((id) => `#${id}`).join(',')}));`,
      );
      lines.push(`#${brepId}=MANIFOLD_SOLID_BREP('${bodySafeName}',#${shellId});`);
      brepIds.push(brepId);
    }
  };

  for (let bIdx = 0; bIdx < bodies.length; bIdx++) {
    const body = bodies[bIdx];
    const bodySafeName =
      sanitizeStepString(body.name).replace(/[^A-Za-z0-9_-]/g, '_') || `Body_${bIdx + 1}`;

    if (body.analyticBrep && body.analyticBrep.faces.length > 0) {
      serializeAnalyticBody(body.analyticBrep, bodySafeName);
    } else {
      serializeMeshFallbackBody(body.mesh, bodySafeName);
    }
  }

  const shapeRepId = nextId++;
  const sdrId = nextId++;
  const itemsList = ['#19', ...brepIds.map((id) => `#${id}`)].join(',');
  lines.push(
    `#${shapeRepId}=ADVANCED_BREP_SHAPE_REPRESENTATION('${safeName}',(${itemsList}),#15);`,
  );
  lines.push(`#${sdrId}=SHAPE_DEFINITION_REPRESENTATION(#10,#${shapeRepId});`);
  lines.push('ENDSEC;');
  lines.push('END-ISO-10303-21;');

  return `${lines.join('\r\n')}\r\n`;
}

export function buildExportBaseName(config: CadConfigSnapshot): string {
  if (config.modelType === 'organizer_box') {
    const b = config.box;
    return `FormCAD_Box_${Math.round(b.width)}x${Math.round(b.depth)}x${Math.round(b.height)}mm_${b.columns}x${b.rows}`;
  }
  const e = config.enclosure;
  const firstPlc = e.equipment.find((item) => item.enabled && item.type === 'plc');
  const plcTag =
    firstPlc && firstPlc.type === 'plc' ? `_${firstPlc.brand.toUpperCase()}` : '';
  return `FormCAD_ControlBox_${Math.round(e.width)}x${Math.round(e.height)}x${Math.round(e.depth)}mm${plcTag}`;
}

import {
  BOX_MAX_DIM_MM,
  CABINET_FACE_ORDER,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM,
  FAN_MODEL_PRESETS,
  MATERIAL_FINISHES,
  PLC_CUTOUT_CLEARANCE_MM,
} from './presets';
import type {
  BoxComputedLayout,
  CabinetFaceId,
  EnclosureComputedLayout,
  EnclosureParams,
  FaceComputedCutouts,
  FaceEquipmentItem,
  Hole2D,
  MaterialFinishId,
  OrganizerBoxParams,
  RearDoorHandleType,
  RearDoorHingeSide,
  RearDoorMode,
  RectCutout2D,
  ValidationIssue,
} from './types';

export function resolveRearDoorConfig(
  params: Pick<
    EnclosureParams,
    'width' | 'rearDoorMode' | 'rearDoorHingeSide' | 'rearDoorHandleType'
  >,
): {
  mode: RearDoorMode;
  hasDoor: boolean;
  isDoubleDoor: boolean;
  hingeSide: RearDoorHingeSide;
  handleType: RearDoorHandleType;
} {
  const mode: RearDoorMode =
    params.rearDoorMode === 'single' ||
    params.rearDoorMode === 'double' ||
    params.rearDoorMode === 'none'
      ? params.rearDoorMode
      : 'auto';
  const hasDoor = mode !== 'none';
  const isDoubleDoor =
    mode === 'double'
      ? true
      : mode === 'single' || mode === 'none'
        ? false
        : params.width > ENCLOSURE_DOUBLE_DOOR_THRESHOLD_MM;
  const hingeSide: RearDoorHingeSide =
    params.rearDoorHingeSide === 'left' ? 'left' : 'right';
  const handleType: RearDoorHandleType = 'none';
  return { mode, hasDoor, isDoubleDoor, hingeSide, handleType };
}

export function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

/**
 * Formats engineering mass cleanly:
 * - Under 1 kg (rounded grams < 1000): displays in grams ("485 g", or "8.2 g" if < 10 g)
 * - 1 kg or more: displays in kilograms ("4.20 kg")
 */
export function formatMass(massKg: number): string {
  const safeKg = Math.max(0, Number.isFinite(massKg) ? massKg : 0);
  const grams = safeKg * 1000;
  if (Math.round(grams) < 1000) {
    if (grams < 10 && grams > 0) {
      return `${grams.toFixed(1)} g`;
    }
    return `${Math.round(grams)} g`;
  }
  return `${safeKg.toFixed(2)} kg`;
}

export function getCabinetFaceDimensions(
  params: Pick<
    EnclosureParams,
    'width' | 'height' | 'depth' | 'rearCoverThickness' | 'rearDoorMode'
  >,
  face: CabinetFaceId,
): { faceWidth: number; faceHeight: number; bodyDepth: number } {
  const doorGap = 2.0;
  const hasDoor = params.rearDoorMode !== 'none';
  const bodyDepth = hasDoor
    ? Math.max(20, params.depth - params.rearCoverThickness - doorGap)
    : Math.max(20, params.depth);
  switch (face) {
    case 'front':
    case 'rear':
      return { faceWidth: params.width, faceHeight: params.height, bodyDepth };
    case 'left':
    case 'right':
      return { faceWidth: bodyDepth, faceHeight: params.height, bodyDepth };
    case 'top':
    case 'bottom':
      return { faceWidth: params.width, faceHeight: bodyDepth, bodyDepth };
  }
}

/**
 * Computes the bounding half-extents (hw along face U, hh along face V) of a placed
 * face equipment group in millimeters, matching computeEnclosureLayout geometry.
 */
export function estimateEquipmentHalfExtents(item: FaceEquipmentItem): { hw: number; hh: number } {
  if (item.type === 'plc') {
    const clr = Math.max(0, item.clearance ?? PLC_CUTOUT_CLEARANCE_MM);
    return { hw: (item.width + clr) / 2, hh: (item.height + clr) / 2 };
  }
  if (item.type === 'rect') {
    return { hw: item.width / 2, hh: item.height / 2 };
  }
  if (item.type === 'fan') {
    const count = Math.max(1, Math.min(4, Math.round(item.count)));
    const fanDia = Math.max(20, item.fanDiameter);
    const boltPitch = Math.max(16, item.boltPitch);
    const boltDia = Math.max(2.5, item.boltHoleDiameter);
    const singleSpan = Math.max(fanDia, boltPitch + boltDia);
    const totalW = singleSpan + Math.max(0, count - 1) * item.spacing;
    return { hw: totalW / 2, hh: singleSpan / 2 };
  }
  // 'switch' and 'cable' both arrange holes in a centered grid
  const count = Math.max(1, Math.round(item.count));
  const cols = Math.max(1, Math.min(count, Math.round(item.columns || 1)));
  const rows = Math.max(1, Math.ceil(count / cols));
  const totalW = item.diameter + Math.max(0, cols - 1) * (item.spacingX || 0);
  const totalH = item.diameter + Math.max(0, rows - 1) * (item.spacingY || 0);
  return { hw: totalW / 2, hh: totalH / 2 };
}

/**
 * Proportionally rescales and safely clamps every equipment cutout's (offsetX, offsetY)
 * across all 5 cabinet faces whenever overall cabinet dimensions change, so cutouts
 * track overall cabinet proportions cleanly, never fall past the floor/edges, and
 * stay separated from neighboring cutouts on the same face when space allows.
 */
export function rescaleEnclosureEquipment(
  anchorParams: EnclosureParams,
  nextParams: EnclosureParams,
): EnclosureParams {
  const sourceEquipment = anchorParams.equipment ?? [];
  if (sourceEquipment.length === 0) return nextParams;

  const t = nextParams.wallThickness;
  const doorGap = 2.0;
  const nextBodyDepth = Math.max(20, nextParams.depth - nextParams.rearCoverThickness - doorGap);
  const effFillet = clampNum(
    nextParams.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM,
    0,
    Math.min(12, nextParams.width * 0.12, nextParams.height * 0.12, nextBodyDepth * 0.18),
  );
  const edgeMargin = Math.max(8, t * 3.5, effFillet + 4);

  interface RescaledEntry {
    anchor: FaceEquipmentItem;
    item: FaceEquipmentItem;
    hw: number;
    hh: number;
    safeMaxU: number;
    safeMaxV: number;
    offsetX: number;
    offsetY: number;
  }

  const entries: RescaledEntry[] = sourceEquipment.map((item) => {
    const oldDims = getCabinetFaceDimensions(anchorParams, item.face);
    const newDims = getCabinetFaceDimensions(nextParams, item.face);
    const { hw, hh } = estimateEquipmentHalfExtents(item);

    const maxHalfU = Math.max(0, newDims.faceWidth / 2 - t - edgeMargin);
    const maxHalfV = Math.max(0, newDims.faceHeight / 2 - t - edgeMargin);
    const safeMaxU = Math.max(0, Math.floor(maxHalfU - hw));
    const safeMaxV = Math.max(0, Math.floor(maxHalfV - hh));

    const scaleU = oldDims.faceWidth > 0 ? newDims.faceWidth / oldDims.faceWidth : 1;
    const scaleV = oldDims.faceHeight > 0 ? newDims.faceHeight / oldDims.faceHeight : 1;

    const scaledX = item.offsetX * scaleU;
    const scaledY = item.offsetY * scaleV;

    const nextOffsetX = Math.round(clampNum(scaledX, -safeMaxU, safeMaxU));
    const nextOffsetY = Math.round(clampNum(scaledY, -safeMaxV, safeMaxV));

    return {
      anchor: item,
      item,
      hw,
      hh,
      safeMaxU,
      safeMaxV,
      offsetX: Object.is(nextOffsetX, -0) ? 0 : nextOffsetX,
      offsetY: Object.is(nextOffsetY, -0) ? 0 : nextOffsetY,
    };
  });

  // Same-face separation pass: if clamping pushed two formerly non-overlapping items
  // into each other (e.g., tall PLC clamped near top encroaching on switches below),
  // slide them cleanly apart within their safe bounds along their original separation axis.
  for (const face of CABINET_FACE_ORDER) {
    const faceEntries = entries.filter((e) => e.item.face === face && e.item.enabled);
    if (faceEntries.length < 2) continue;

    const pairReqGap = (a: RescaledEntry, b: RescaledEntry) =>
      a.item.type === 'plc' || a.item.type === 'rect' || b.item.type === 'plc' || b.item.type === 'rect'
        ? 9
        : 6;

    const originallySeparated: Array<[number, number, 'v' | 'u', number]> = [];
    for (let i = 0; i < faceEntries.length; i++) {
      for (let j = i + 1; j < faceEntries.length; j++) {
        const a = faceEntries[i];
        const b = faceEntries[j];
        const gap = pairReqGap(a, b);
        const anchorMarginU = Math.abs(a.anchor.offsetX - b.anchor.offsetX) - (a.hw + b.hw);
        const anchorMarginV = Math.abs(a.anchor.offsetY - b.anchor.offsetY) - (a.hh + b.hh);
        if (anchorMarginU >= gap - 1.5 || anchorMarginV >= gap - 1.5) {
          const axis: 'v' | 'u' = anchorMarginV >= anchorMarginU ? 'v' : 'u';
          originallySeparated.push([i, j, axis, gap]);
        }
      }
    }

    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      for (const [i, j, axis, gap] of originallySeparated) {
        const a = faceEntries[i];
        const b = faceEntries[j];
        const overlapU = Math.abs(a.offsetX - b.offsetX) < a.hw + b.hw + gap;
        const overlapV = Math.abs(a.offsetY - b.offsetY) < a.hh + b.hh + gap;
        if (!overlapU || !overlapV) continue;

        if (axis === 'v') {
          const upper = a.anchor.offsetY >= b.anchor.offsetY ? a : b;
          const lower = upper === a ? b : a;
          const minCenterDist = upper.hh + lower.hh + gap;
          const need = Math.ceil(minCenterDist - (upper.offsetY - lower.offsetY));
          if (need <= 0) continue;

          const upRoom = Math.max(0, upper.safeMaxV - upper.offsetY);
          const downRoom = Math.max(0, lower.offsetY - -lower.safeMaxV);
          let moveUp = Math.min(upRoom, Math.ceil(need / 2));
          let moveDown = Math.min(downRoom, need - moveUp);
          if (moveUp + moveDown < need) {
            const rem = need - (moveUp + moveDown);
            const extraUp = Math.min(upRoom - moveUp, rem);
            moveUp += extraUp;
            moveDown += Math.min(downRoom - moveDown, rem - extraUp);
          }
          if (moveUp > 0 || moveDown > 0) {
            upper.offsetY = Math.round(clampNum(upper.offsetY + moveUp, -upper.safeMaxV, upper.safeMaxV));
            lower.offsetY = Math.round(clampNum(lower.offsetY - moveDown, -lower.safeMaxV, lower.safeMaxV));
            moved = true;
          }
        } else {
          const right = a.anchor.offsetX >= b.anchor.offsetX ? a : b;
          const left = right === a ? b : a;
          const minCenterDist = right.hw + left.hw + gap;
          const need = Math.ceil(minCenterDist - (right.offsetX - left.offsetX));
          if (need <= 0) continue;

          const rightRoom = Math.max(0, right.safeMaxU - right.offsetX);
          const leftRoom = Math.max(0, left.offsetX - -left.safeMaxU);
          let moveRight = Math.min(rightRoom, Math.ceil(need / 2));
          let moveLeft = Math.min(leftRoom, need - moveRight);
          if (moveRight + moveLeft < need) {
            const rem = need - (moveRight + moveLeft);
            const extraRight = Math.min(rightRoom - moveRight, rem);
            moveRight += extraRight;
            moveLeft += Math.min(leftRoom - moveLeft, rem - extraRight);
          }
          if (moveRight > 0 || moveLeft > 0) {
            right.offsetX = Math.round(clampNum(right.offsetX + moveRight, -right.safeMaxU, right.safeMaxU));
            left.offsetX = Math.round(clampNum(left.offsetX - moveLeft, -left.safeMaxU, left.safeMaxU));
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  }

  const rescaledEquipment = entries.map((e) => {
    const ox = Object.is(e.offsetX, -0) ? 0 : e.offsetX;
    const oy = Object.is(e.offsetY, -0) ? 0 : e.offsetY;
    if (ox === e.item.offsetX && oy === e.item.offsetY) return e.item;
    return {
      ...e.item,
      offsetX: ox,
      offsetY: oy,
    };
  });

  return {
    ...nextParams,
    equipment: rescaledEquipment,
  };
}

/**
 * Fits an equipment item to a target cabinet face (handling shallow side/top/bottom walls)
 * and selects a non-overlapping (offsetX, offsetY) slot using the exact validation margins.
 */
export function fitAndPlaceEquipmentOnFace<T extends FaceEquipmentItem>(
  params: EnclosureParams,
  rawItem: T,
  targetFace: CabinetFaceId,
  ignoreItemId?: string,
): T {
  const t = params.wallThickness;
  const dims = getCabinetFaceDimensions(params, targetFace);
  const rearCfg = resolveRearDoorConfig(params);
  const isDoubleRearFace = targetFace === 'rear' && rearCfg.isDoubleDoor;
  const effFillet = clampNum(
    params.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM,
    0,
    Math.min(12, params.width * 0.12, params.height * 0.12, dims.bodyDepth * 0.18),
  );
  const edgeMargin = Math.max(8, t * 3.5, effFillet + 4);
  const margin = t + edgeMargin;
  const doubleSeamHalf = 1.0 + Math.max(t + 3, effFillet + 2.5);
  const leafSpanW = isDoubleRearFace
    ? Math.max(20, (dims.faceWidth - 2) / 2)
    : dims.faceWidth;
  const usableW = Math.max(
    16,
    Math.floor(isDoubleRearFace ? leafSpanW - margin - doubleSeamHalf : dims.faceWidth - 2 * margin),
  );
  const usableH = Math.max(16, Math.floor(dims.faceHeight - 2 * margin));

  const nextItem: FaceEquipmentItem = { ...rawItem, face: targetFace };

  if (nextItem.type === 'plc') {
    const clr = Math.max(0, nextItem.clearance ?? PLC_CUTOUT_CLEARANCE_MM);
    if (nextItem.width + clr > usableW) {
      nextItem.width = Math.max(24, Math.floor(usableW - clr));
      nextItem.presetId = 'custom';
    }
    if (nextItem.height + clr > usableH) {
      nextItem.height = Math.max(24, Math.floor(usableH - clr));
      nextItem.presetId = 'custom';
    }
  } else if (nextItem.type === 'rect') {
    if (nextItem.width > usableW) {
      nextItem.width = Math.max(20, usableW);
    }
    if (nextItem.height > usableH) {
      nextItem.height = Math.max(20, usableH);
    }
  } else if (nextItem.type === 'fan') {
    const minSpan = Math.min(usableW, usableH);
    const singleSpan = Math.max(nextItem.fanDiameter, nextItem.boltPitch + nextItem.boltHoleDiameter);
    if (singleSpan > minSpan) {
      const fanSizes = [...FAN_MODEL_PRESETS].sort((a, b) => b.frameSizeMm - a.frameSizeMm);
      const fit =
        fanSizes.find(
          (p) => Math.max(p.cutoutDiameter, p.boltPitch + p.boltHoleDiameter) <= minSpan,
        ) ?? fanSizes[fanSizes.length - 1];
      nextItem.presetId = fit.id;
      nextItem.fanDiameter = fit.cutoutDiameter;
      nextItem.boltPitch = fit.boltPitch;
      nextItem.boltHoleDiameter = fit.boltHoleDiameter;
      nextItem.spacing = fit.frameSizeMm + 16;
    }
    const newSingle = Math.max(nextItem.fanDiameter, nextItem.boltPitch + nextItem.boltHoleDiameter);
    if (nextItem.count > 1 && newSingle + (nextItem.count - 1) * nextItem.spacing > usableW) {
      const maxCount = Math.max(1, Math.floor((usableW - newSingle) / Math.max(1, nextItem.spacing)) + 1);
      nextItem.count = Math.min(nextItem.count, maxCount);
    }
  } else if (nextItem.type === 'switch' || nextItem.type === 'cable') {
    const minPitch = nextItem.diameter + 6;
    let count = Math.max(1, Math.round(nextItem.count));
    let cols = Math.max(1, Math.min(count, Math.round(nextItem.columns || 1)));
    let spacingX = nextItem.spacingX;
    let spacingY = nextItem.spacingY;

    if (cols > 1 && nextItem.diameter + (cols - 1) * spacingX > usableW) {
      const fittedSpacingX = Math.floor((usableW - nextItem.diameter) / (cols - 1));
      if (fittedSpacingX >= minPitch) {
        spacingX = fittedSpacingX;
      } else {
        const maxCols = Math.max(1, Math.floor((usableW - nextItem.diameter) / minPitch) + 1);
        cols = Math.min(cols, maxCols);
        if (cols > 1) {
          spacingX = Math.min(spacingX, Math.max(minPitch, Math.floor((usableW - nextItem.diameter) / (cols - 1))));
        }
      }
    }

    let rows = Math.ceil(count / cols);
    if (rows > 1 && nextItem.diameter + (rows - 1) * spacingY > usableH) {
      const fittedSpacingY = Math.floor((usableH - nextItem.diameter) / (rows - 1));
      if (fittedSpacingY >= minPitch) {
        spacingY = fittedSpacingY;
      } else {
        const maxRows = Math.max(1, Math.floor((usableH - nextItem.diameter) / minPitch) + 1);
        rows = Math.min(rows, maxRows);
        count = Math.min(count, cols * rows);
      }
    }

    nextItem.count = count;
    nextItem.columns = Math.min(cols, count);
    nextItem.spacingX = spacingX;
    nextItem.spacingY = spacingY;
  }

  const existingBoxes = (params.equipment ?? [])
    .filter((e) => e.face === targetFace && e.enabled && e.id !== ignoreItemId)
    .map((e) => {
      const { hw, hh } = estimateEquipmentHalfExtents(e);
      return { cx: e.offsetX, cy: e.offsetY, hw, hh };
    });

  const { hw: newHw, hh: newHh } = estimateEquipmentHalfExtents(nextItem);
  const maxU = Math.max(0, Math.floor(dims.faceWidth / 2 - margin - newHw));
  const maxV = Math.max(0, Math.floor(dims.faceHeight / 2 - margin - newHh));

  const clampU = (v: number) => Math.max(-maxU, Math.min(maxU, Math.round(v)));
  const clampV = (v: number) => Math.max(-maxV, Math.min(maxV, Math.round(v)));

  const isFree = (cx: number, cy: number) => {
    if (isDoubleRearFace && cx - newHw < doubleSeamHalf && cx + newHw > -doubleSeamHalf) {
      return false;
    }
    const pad = 12;
    return existingBoxes.every(
      (b) => Math.abs(cx - b.cx) >= newHw + b.hw + pad || Math.abs(cy - b.cy) >= newHh + b.hh + pad,
    );
  };

  const startX = clampU(nextItem.offsetX);
  const startY = clampV(nextItem.offsetY);
  if (isFree(startX, startY)) {
    nextItem.offsetX = startX;
    nextItem.offsetY = startY;
    return nextItem as T;
  }

  // Build dense vertical & horizontal candidates including exact edge-hugging offsets next to existing boxes
  const isVerticalFace = targetFace !== 'top' && targetFace !== 'bottom';
  const isAirFilterItem =
    nextItem.type === 'fan' && nextItem.filterStyle === 'air_filter_only';
  const isCoolingFanItem =
    nextItem.type === 'fan' && nextItem.filterStyle !== 'air_filter_only';

  const yCandidates: number[] =
    isVerticalFace && isAirFilterItem
      ? [
          clampV(-maxV * 0.72),
          clampV(-maxV),
          clampV(-maxV * 0.45),
          clampV(-maxV * 0.25),
          ...existingBoxes.map((b) => clampV(b.cy + b.hh + newHh + 16)).filter((y) => y <= 0),
          ...existingBoxes.map((b) => clampV(b.cy - b.hh - newHh - 16)).filter((y) => y <= 0),
          0,
          clampV(maxV * 0.35),
          clampV(maxV * 0.65),
          clampV(maxV),
        ]
      : isVerticalFace && isCoolingFanItem
        ? [
            clampV(maxV * 0.72),
            clampV(maxV),
            clampV(maxV * 0.45),
            clampV(maxV * 0.25),
            ...existingBoxes.map((b) => clampV(b.cy - b.hh - newHh - 16)).filter((y) => y >= 0),
            ...existingBoxes.map((b) => clampV(b.cy + b.hh + newHh + 16)).filter((y) => y >= 0),
            0,
            clampV(-maxV * 0.35),
            clampV(-maxV * 0.65),
            clampV(-maxV),
          ]
        : [
            0,
            clampV(startY + (newHh * 2 + 24)),
            clampV(startY - (newHh * 2 + 24)),
            clampV(maxV * 0.65),
            clampV(-maxV * 0.65),
            clampV(maxV * 0.35),
            clampV(-maxV * 0.35),
            clampV(maxV),
            clampV(-maxV),
          ];
  for (const b of existingBoxes) {
    yCandidates.push(clampV(b.cy - b.hh - newHh - 16));
    yCandidates.push(clampV(b.cy + b.hh + newHh + 16));
  }
  const leafCenterU = Math.round(1 + leafSpanW / 2);
  const xCandidates: number[] = isDoubleRearFace
    ? [
        clampU(-leafCenterU),
        clampU(leafCenterU),
        clampU(-maxU),
        clampU(maxU),
        startX,
      ]
    : [
        0,
        startX,
        clampU(-maxU * 0.55),
        clampU(maxU * 0.55),
        clampU(-maxU),
        clampU(maxU),
      ];
  for (const b of existingBoxes) {
    xCandidates.push(clampU(b.cx - b.hw - newHw - 16));
    xCandidates.push(clampU(b.cx + b.hw + newHw + 16));
  }

  let placed = false;
  outer: for (const cx of xCandidates) {
    for (const cy of yCandidates) {
      if (isFree(cx, cy)) {
        nextItem.offsetX = cx;
        nextItem.offsetY = cy;
        placed = true;
        break outer;
      }
    }
  }
  if (!placed) {
    nextItem.offsetX = startX;
    nextItem.offsetY = startY;
  }

  return nextItem as T;
}

/**
 * Proportionally rescales and safely clamps 3D wall decorations on an Organizer Box
 * whenever box outer dimensions, corner fillet, or base chamfer change so lotus/cloud
 * knobs never float off wall edges or poke below the floor.
 */
export function rescaleBoxDecorations(
  anchorParams: OrganizerBoxParams,
  nextParams: OrganizerBoxParams,
): OrganizerBoxParams {
  const sourceDecorations = anchorParams.decorations ?? [];
  if (sourceDecorations.length === 0) return nextParams;

  const getWallMetrics = (p: OrganizerBoxParams, face: 'front' | 'back' | 'left' | 'right') => {
    const maxFillet = Math.min(p.width, p.depth) * 0.25;
    const effFillet = clampNum(p.cornerFillet, 0, maxFillet);
    const maxSafeChamfer = Math.max(0, Math.min(12, p.bottomThickness + p.wallThickness - 1.2));
    const effChamfer = clampNum(p.baseChamfer, 0, maxSafeChamfer);
    const wallSpanU = face === 'front' || face === 'back' ? p.width : p.depth;
    const flatSpanU = Math.max(8, wallSpanU - 2 * effFillet);
    const flatTopV = p.height / 2;
    const flatBottomV = -p.height / 2 + effChamfer;
    const flatSpanV = Math.max(8, flatTopV - flatBottomV);
    const midV = (flatBottomV + flatTopV) / 2;
    return { flatSpanU, flatBottomV, flatTopV, flatSpanV, midV };
  };

  const rescaledDecorations = sourceDecorations.map((decor) => {
    const oldM = getWallMetrics(anchorParams, decor.face);
    const newM = getWallMetrics(nextParams, decor.face);

    const aspect = decor.motif === 'cloud' ? 0.68 : 1;
    const rad = (decor.rotationDeg * Math.PI) / 180;
    const cosA = Math.abs(Math.cos(rad));
    const sinA = Math.abs(Math.sin(rad));
    const unitW = cosA + aspect * sinA;
    const unitH = sinA + aspect * cosA;

    const maxFitSize = Math.floor(
      Math.min((newM.flatSpanU - 2) / Math.max(0.1, unitW), (newM.flatSpanV - 2) / Math.max(0.1, unitH)),
    );
    const nextSize = clampNum(
      Math.min(decor.size, Math.max(14, maxFitSize)),
      14,
      220,
    );

    const rotHalfW = (nextSize * unitW) / 2;
    const rotHalfH = (nextSize * unitH) / 2;

    const scaleU = oldM.flatSpanU > 0 ? newM.flatSpanU / oldM.flatSpanU : 1;
    const scaleV = oldM.flatSpanV > 0 ? newM.flatSpanV / oldM.flatSpanV : 1;

    const scaledX = decor.offsetX * scaleU;
    const scaledY = newM.midV + (decor.offsetY - oldM.midV) * scaleV;

    const minX = -newM.flatSpanU / 2 + rotHalfW;
    const maxX = newM.flatSpanU / 2 - rotHalfW;
    const minY = newM.flatBottomV + rotHalfH;
    const maxY = newM.flatTopV - rotHalfH;

    const nextOffsetX =
      minX <= maxX ? Math.round(clampNum(scaledX, minX, maxX)) : 0;
    const nextOffsetY =
      minY <= maxY ? Math.round(clampNum(scaledY, minY, maxY)) : Math.round(newM.midV);

    const ox = Object.is(nextOffsetX, -0) ? 0 : nextOffsetX;
    const oy = Object.is(nextOffsetY, -0) ? 0 : nextOffsetY;

    if (ox === decor.offsetX && oy === decor.offsetY && nextSize === decor.size) {
      return decor;
    }
    return {
      ...decor,
      size: nextSize,
      offsetX: ox,
      offsetY: oy,
    };
  });

  return {
    ...nextParams,
    decorations: rescaledDecorations,
  };
}

export function computeBoxLayout(
  params: OrganizerBoxParams,
  materialId: MaterialFinishId = 'pla',
): BoxComputedLayout {
  const issues: ValidationIssue[] = [];
  const cols = Math.max(1, Math.round(params.columns));
  const rows = Math.max(1, Math.round(params.rows));
  const totalCompartments = cols * rows;

  if (
    params.width > BOX_MAX_DIM_MM ||
    params.depth > BOX_MAX_DIM_MM ||
    params.height > BOX_MAX_DIM_MM
  ) {
    issues.push({
      severity: 'error',
      code: 'BOX_EXCEEDS_MAX_340',
      message: `ขนาดภายนอกกล่องต้องไม่เกิน ${BOX_MAX_DIM_MM} × ${BOX_MAX_DIM_MM} × ${BOX_MAX_DIM_MM} mm`,
    });
  }

  const innerWidth = params.width - 2 * params.wallThickness;
  const innerDepth = params.depth - 2 * params.wallThickness;
  const innerHeight = params.height - params.bottomThickness;
  const dividerHeight = Math.max(0, innerHeight - params.dividerHeightOffset);

  const totalXDividers = cols - 1;
  const totalZDividers = rows - 1;

  const pocketWidth =
    cols > 0 ? (innerWidth - totalXDividers * params.dividerThickness) / cols : innerWidth;
  const pocketDepth =
    rows > 0 ? (innerDepth - totalZDividers * params.dividerThickness) / rows : innerDepth;

  if (innerWidth <= 10 || innerDepth <= 10) {
    issues.push({
      severity: 'error',
      code: 'BOX_WALL_TOO_THICK',
      message: 'ความหนาผนังมากเกินไป ทำให้พื้นที่ภายในไม่เพียงพอ',
    });
  }
  if (innerHeight <= 5) {
    issues.push({
      severity: 'error',
      code: 'BOX_BOTTOM_TOO_THICK',
      message: 'ความหนาพื้นมากเกินไปเมื่อเทียบกับความสูงกล่อง',
    });
  }
  if (
    params.wallThickness < 1.2 ||
    params.bottomThickness < 1.2 ||
    (totalCompartments > 1 && params.dividerThickness < 1.2)
  ) {
    issues.push({
      severity: 'warning',
      code: 'BOX_FDM_THIN_WALL',
      message: 'ความหนาผนัง/พื้น/แผ่นกั้นน้อยกว่า 1.2 mm (3 เส้นหัวฉีด 0.4 mm) อาจพิมพ์ FDM ไม่แข็งแรง',
    });
  }
  if (pocketWidth < 12) {
    issues.push({
      severity: pocketWidth <= 2 ? 'error' : 'warning',
      code: 'POCKET_TOO_NARROW_X',
      message: `ความกว้างต่อช่อง (${pocketWidth.toFixed(1)} mm) แคบเกินไป ควรเพิ่มความกว้างหรือลดจำนวนคอลัมน์`,
    });
  }
  if (pocketDepth < 12) {
    issues.push({
      severity: pocketDepth <= 2 ? 'error' : 'warning',
      code: 'POCKET_TOO_NARROW_Z',
      message: `ความลึกต่อช่อง (${pocketDepth.toFixed(1)} mm) แคบเกินไป ควรเพิ่มความลึกหรือลดจำนวนแถว`,
    });
  }
  const maxFillet = Math.min(params.width, params.depth) * 0.25;
  if (params.cornerFillet > maxFillet) {
    issues.push({
      severity: 'warning',
      code: 'FILLET_CLAMPED',
      message: `รัศมีลบมุมเกินค่าที่เหมาะสม ระบบปรับจำกัดไว้ที่ ${maxFillet.toFixed(1)} mm`,
    });
  }
  const maxSafeChamfer = Math.max(
    0,
    Math.min(12, params.bottomThickness + params.wallThickness - 1.2),
  );
  if (params.baseChamfer > maxSafeChamfer + 0.05) {
    issues.push({
      severity: 'warning',
      code: 'BASE_CHAMFER_CLAMPED',
      message: `ระยะ Chamfer ฐานเกินความหนาฐาน+ผนัง ระบบจำกัดไว้ที่ ${maxSafeChamfer.toFixed(1)} mm`,
    });
  }

  const xDividerPositions: number[] = [];
  for (let i = 1; i < cols; i++) {
    const pos =
      -innerWidth / 2 + i * pocketWidth + (i - 0.5) * params.dividerThickness;
    xDividerPositions.push(Number(pos.toFixed(3)));
  }

  const zDividerPositions: number[] = [];
  for (let j = 1; j < rows; j++) {
    const pos =
      -innerDepth / 2 + j * pocketDepth + (j - 0.5) * params.dividerThickness;
    zDividerPositions.push(Number(pos.toFixed(3)));
  }

  const activeDecorations = (params.decorations ?? []).filter((d) => d.enabled);
  const totalDecorations = activeDecorations.length;
  const effFillet = clampNum(params.cornerFillet, 0, maxFillet);
  const effChamfer = clampNum(params.baseChamfer, 0, maxSafeChamfer);

  let decorVolMm3 = 0;
  let decorAreaMm2 = 0;
  let hasDecorOutOfBounds = false;
  for (const decor of activeDecorations) {
    const wallSpanU =
      decor.face === 'front' || decor.face === 'back' ? params.width : params.depth;
    const flatSpanU = Math.max(8, wallSpanU - 2 * effFillet);
    const flatTopV = params.height / 2;
    const flatBottomV = -params.height / 2 + effChamfer;

    const motifW = clampNum(decor.size, 14, 220);
    const motifH = decor.motif === 'cloud' ? motifW * 0.68 : motifW;
    const rad = (decor.rotationDeg * Math.PI) / 180;
    const cosA = Math.abs(Math.cos(rad));
    const sinA = Math.abs(Math.sin(rad));
    const rotHalfW = (motifW * cosA + motifH * sinA) / 2;
    const rotHalfH = (motifW * sinA + motifH * cosA) / 2;

    if (
      decor.offsetX - rotHalfW < -flatSpanU / 2 - 0.5 ||
      decor.offsetX + rotHalfW > flatSpanU / 2 + 0.5 ||
      decor.offsetY - rotHalfH < flatBottomV - 0.5 ||
      decor.offsetY + rotHalfH > flatTopV + 0.5
    ) {
      hasDecorOutOfBounds = true;
    }

    const reliefD = clampNum(decor.extrusionDepth, 2, 30);
    const standoffD = clampNum(decor.standoffDepth, 0, 28);
    const fillRatio = decor.motif === 'lotus' ? 0.58 : 0.62;
    const motifArea = motifW * motifH * fillRatio;
    const stemArea = Math.PI * (motifW * 0.16) * (motifH * 0.16);
    decorVolMm3 += motifArea * reliefD * 0.72 + stemArea * standoffD;
    decorAreaMm2 += 2 * motifArea + (motifW + motifH) * 2 * reliefD;
  }

  if (hasDecorOutOfBounds) {
    issues.push({
      severity: 'warning',
      code: 'BOX_DECOR_OUT_OF_BOUNDS',
      message: 'ลายตกแต่ง 3 มิติบางชิ้นมีขนาดหรือตำแหน่งยื่นเลยขอบผนังกล่อง กรุณาลดขนาดหรือปรับตำแหน่ง',
    });
  }

  const safeInnerW = Math.max(0, innerWidth);
  const safeInnerD = Math.max(0, innerDepth);
  const safeInnerH = Math.max(0, innerHeight);
  const perimeterLen = 2 * (params.width + params.depth);
  const chamferRemovedVol = 0.5 * effChamfer * effChamfer * perimeterLen;
  const innerFillet = Math.max(0, effFillet - params.wallThickness);
  const filletCornerFactor = 4 - Math.PI;
  const filletRemovedVol =
    filletCornerFactor *
    (effFillet * effFillet * params.bottomThickness +
      (effFillet * effFillet - innerFillet * innerFillet) * safeInnerH);

  const outerBaseVol = params.width * params.depth * params.bottomThickness;
  const perimeterArea = params.width * params.depth - safeInnerW * safeInnerD;
  const wallVol = perimeterArea * safeInnerH;
  const xDivVol = totalXDividers * params.dividerThickness * safeInnerD * dividerHeight;
  const zDivVol = totalZDividers * params.dividerThickness * safeInnerW * dividerHeight;
  const intersectVol =
    totalXDividers *
    totalZDividers *
    params.dividerThickness *
    params.dividerThickness *
    dividerHeight;

  const volumeMm3 = Math.max(
    0,
    outerBaseVol +
      wallVol +
      xDivVol +
      zDivVol -
      intersectVol -
      chamferRemovedVol -
      filletRemovedVol +
      decorVolMm3,
  );
  const volumeCm3 = volumeMm3 / 1000;
  const density = MATERIAL_FINISHES[materialId]?.densityGcm3 ?? 1.24;
  const massKg = (volumeCm3 * density) / 1000;

  const outerAreaMm2 =
    2 * (params.width * params.height + params.depth * params.height) +
    2 * params.width * params.depth;
  const dividerAreaMm2 =
    2 * (totalXDividers * safeInnerD * dividerHeight + totalZDividers * safeInnerW * dividerHeight);
  const surfaceAreaCm2 = (outerAreaMm2 + dividerAreaMm2 + decorAreaMm2) / 100;

  return {
    totalCompartments,
    totalDecorations,
    innerWidth,
    innerDepth,
    innerHeight,
    pocketWidth: Math.max(0, pocketWidth),
    pocketDepth: Math.max(0, pocketDepth),
    dividerHeight,
    xDividerPositions,
    zDividerPositions,
    volumeCm3,
    massKg,
    surfaceAreaCm2,
    issues,
  };
}

const FACE_LABEL_TH: Record<CabinetFaceId, string> = {
  front: 'ด้านหน้า',
  rear: 'ประตูหลัง',
  left: 'ด้านซ้าย',
  right: 'ด้านขวา',
  top: 'ด้านบน',
  bottom: 'ด้านล่าง',
};

export function computeEnclosureLayout(
  params: EnclosureParams,
  materialId: MaterialFinishId = 'a5052',
): EnclosureComputedLayout {
  const issues: ValidationIssue[] = [];
  const t = params.wallThickness;
  const doorGap = 2.0;
  const rearCfg = resolveRearDoorConfig(params);
  const hasRearDoor = rearCfg.hasDoor;
  const isDoubleDoor = rearCfg.isDoubleDoor;
  const innerWidth = params.width - 2 * t;
  const innerHeight = params.height - 2 * t;
  const bodyDepth = hasRearDoor
    ? Math.max(20, params.depth - params.rearCoverThickness - doorGap)
    : Math.max(20, params.depth);
  const innerDepth = Math.max(10, bodyDepth - t);
  const rearBodyZ = hasRearDoor
    ? -params.depth / 2 + params.rearCoverThickness + doorGap
    : -params.depth / 2;
  const frontInnerZ = params.depth / 2 - t;
  const effFillet = clampNum(
    params.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM,
    0,
    Math.min(12, params.width * 0.12, params.height * 0.12, bodyDepth * 0.18),
  );
  const edgeMargin = Math.max(8, t * 3.5, effFillet + 4);

  const faces = {} as Record<CabinetFaceId, FaceComputedCutouts>;
  for (const face of CABINET_FACE_ORDER) {
    const dims = getCabinetFaceDimensions(params, face);
    faces[face] = {
      face,
      faceWidth: dims.faceWidth,
      faceHeight: dims.faceHeight,
      plcRects: [],
      rectCutouts: [],
      switchHoles: [],
      cableHoles: [],
      fanHoles: [],
      fanBoltHoles: [],
    };
  }

  const issueKeys = new Set<string>();
  const pushIssue = (
    severity: 'error' | 'warning',
    code: string,
    message: string,
    face?: CabinetFaceId,
  ) => {
    const key = face ? `${code}:${face}` : code;
    if (issueKeys.has(key)) return;
    issueKeys.add(key);
    issues.push(face ? { severity, code, message, face } : { severity, code, message });
  };

  if (effFillet > 0 && effFillet < t * 0.4) {
    pushIssue(
      'warning',
      'ENC_BEND_RADIUS_TOO_TIGHT',
      `รัศมีพับขอบ (R${effFillet.toFixed(1)} mm) แคบเกินไปสำหรับแผ่นโลหะหนา ${t} mm อาจเกิดรอยร้าวขณะพับขึ้นรูป`,
    );
  }
  if (t > 6.0) {
    pushIssue(
      'warning',
      'ENC_SHEET_TOO_THICK_FOR_BEND',
      `ความหนาแผ่นโลหะ (${t} mm) หนาเกินมาตรฐานการพับตู้ทั่วไป (แนะนำ 1.5–4.0 mm)`,
    );
  }

  let totalPlcCount = 0;
  let totalRectCount = 0;
  let totalSwitchCount = 0;
  let totalCableCount = 0;
  let totalFanCount = 0;

  // Populate per-face cutouts from equipment list
  for (const item of params.equipment ?? []) {
    if (!item.enabled) continue;
    if (item.face === 'rear' && !hasRearDoor) {
      pushIssue(
        'warning',
        'REAR_DOOR_DISABLED_CUTOUTS',
        'มีอุปกรณ์อยู่บนประตูหลัง แต่ขณะนี้เลือกโหมด "ไม่มีประตูหลัง" ระบบจึงไม่เจาะช่องด้านหลัง',
        'rear',
      );
      continue;
    }
    const target = faces[item.face];
    if (!target) continue;

    if (item.type === 'plc') {
      totalPlcCount++;
      const clearance = Math.max(0, item.clearance ?? PLC_CUTOUT_CLEARANCE_MM);
      const cutW = item.width + clearance;
      const cutH = item.height + clearance;
      const left = item.offsetX - cutW / 2;
      const right = item.offsetX + cutW / 2;
      const bottom = item.offsetY - cutH / 2;
      const top = item.offsetY + cutH / 2;
      target.plcRects.push({
        centerX: item.offsetX,
        centerY: item.offsetY,
        width: cutW,
        height: cutH,
        nominalWidth: item.width,
        nominalHeight: item.height,
        clearance,
        cornerRadius: 1.5,
        left,
        right,
        bottom,
        top,
        kind: 'plc',
        brand: item.brand,
        equipmentId: item.id,
      });
    } else if (item.type === 'rect') {
      totalRectCount++;
      const left = item.offsetX - item.width / 2;
      const right = item.offsetX + item.width / 2;
      const bottom = item.offsetY - item.height / 2;
      const top = item.offsetY + item.height / 2;
      const cr = clampNum(
        item.cornerRadius ?? 0,
        0,
        Math.min(item.width, item.height) * 0.45,
      );
      target.rectCutouts.push({
        centerX: item.offsetX,
        centerY: item.offsetY,
        width: item.width,
        height: item.height,
        cornerRadius: cr,
        left,
        right,
        bottom,
        top,
        kind: 'rect',
        equipmentId: item.id,
      });
    } else if (item.type === 'fan') {
      const count = Math.max(1, Math.min(4, Math.round(item.count)));
      const fanDia = Math.max(20, item.fanDiameter);
      const boltPitch = Math.max(16, item.boltPitch);
      const boltDia = Math.max(2.5, item.boltHoleDiameter);

      // Verify the 4 corner bolt holes do not intersect the central circular fan opening
      const cornerDist = (boltPitch * Math.SQRT2) / 2;
      if (cornerDist < fanDia / 2 + boltDia / 2 + 1.2) {
        pushIssue(
          'error',
          'FAN_BOLT_OVERLAP',
          `ระยะรูยึดน็อตพัดลม (${boltPitch} mm) บน${FACE_LABEL_TH[item.face]} ชิดหรือชนกับรูพัดลม Ø${fanDia} mm`,
          item.face,
        );
      }

      const fanOuterSpan = Math.max(fanDia, boltPitch + boltDia);
      if (count > 1 && item.spacing < fanOuterSpan + 6) {
        pushIssue(
          'error',
          'FAN_SPACING_TOO_TIGHT',
          `ระยะห่างระหว่างพัดลม (${item.spacing} mm) บน${FACE_LABEL_TH[item.face]} ชิดเกินไป`,
          item.face,
        );
      }

      const spanX = (count - 1) * item.spacing;
      for (let idx = 0; idx < count; idx++) {
        const fx = item.offsetX - spanX / 2 + idx * item.spacing;
        const fy = item.offsetY;
        totalFanCount++;
        target.fanHoles.push({
          x: Number(fx.toFixed(3)),
          y: Number(fy.toFixed(3)),
          diameter: fanDia,
          label: item.filterStyle === 'air_filter_only' ? `FLT-${idx + 1}` : `FAN-${idx + 1}`,
          kind: 'fan',
          equipmentId: item.id,
          filterStyle: item.filterStyle ?? 'fan_only',
          boltPitch,
        });

        const halfP = boltPitch / 2;
        const boltOffsets: Array<[number, number]> = [
          [-halfP, -halfP],
          [halfP, -halfP],
          [halfP, halfP],
          [-halfP, halfP],
        ];
        boltOffsets.forEach(([dx, dy], bIdx) => {
          target.fanBoltHoles.push({
            x: Number((fx + dx).toFixed(3)),
            y: Number((fy + dy).toFixed(3)),
            diameter: boltDia,
            label: `FAN-${idx + 1}-B${bIdx + 1}`,
            kind: 'fan_bolt',
            equipmentId: item.id,
          });
        });
      }
    } else if (item.type === 'switch' || item.type === 'cable') {
      const count = Math.max(0, Math.round(item.count));
      if (count <= 0) continue;
      const cols = Math.max(1, Math.min(count, Math.round(item.columns)));
      const rows = Math.ceil(count / cols);

      if (cols > 1 && item.spacingX < item.diameter + 5) {
        pushIssue(
          'error',
          item.type === 'switch' ? 'SWITCH_OVERLAP_X' : 'CABLE_OVERLAP',
          `ระยะห่างแนวนอน (${item.spacingX} mm) บน${FACE_LABEL_TH[item.face]} ชิดเกินกว่าขนาดรู Ø${item.diameter} mm`,
          item.face,
        );
      }
      if (rows > 1 && item.spacingY < item.diameter + 5) {
        pushIssue(
          'error',
          item.type === 'switch' ? 'SWITCH_OVERLAP_Y' : 'CABLE_OVERLAP',
          `ระยะห่างแนวตั้ง (${item.spacingY} mm) บน${FACE_LABEL_TH[item.face]} ชิดเกินกว่าขนาดรู Ø${item.diameter} mm`,
          item.face,
        );
      }

      let idx = 0;
      const totalSpanY = (rows - 1) * item.spacingY;
      for (let r = 0; r < rows; r++) {
        const itemsInRow = Math.min(cols, count - idx);
        const rowSpanX = (itemsInRow - 1) * item.spacingX;
        const y = item.offsetY + totalSpanY / 2 - r * item.spacingY;
        for (let c = 0; c < itemsInRow; c++) {
          const x = item.offsetX - rowSpanX / 2 + c * item.spacingX;
          const hole: Hole2D = {
            x: Number(x.toFixed(3)),
            y: Number(y.toFixed(3)),
            diameter: item.diameter,
            label: `${item.type === 'switch' ? 'SW' : 'CB'}-${idx + 1}`,
            kind: item.type,
            equipmentId: item.id,
            ...(item.type === 'switch'
              ? { switchStyle: item.switchStyles?.[idx] ?? item.switchStyle ?? 'push' }
              : {}),
          };
          if (item.type === 'switch') {
            target.switchHoles.push(hole);
            totalSwitchCount++;
          } else {
            target.cableHoles.push(hole);
            totalCableCount++;
          }
          idx++;
        }
      }
    }
  }

  // Validate boundaries & pairwise collisions on EVERY face independently
  let bodyCutoutAreaMm2 = 0;
  let rearDoorCutoutAreaMm2 = 0;
  const doubleSeamHalf = 1.0 + Math.max(t + 3, effFillet + 2.5);

  for (const face of CABINET_FACE_ORDER) {
    const f = faces[face];
    const maxHalfU = Math.max(0, f.faceWidth / 2 - t - edgeMargin);
    const maxHalfV = Math.max(0, f.faceHeight / 2 - t - edgeMargin);
    const isDoubleRear = face === 'rear' && hasRearDoor && isDoubleDoor;

    const allRects: RectCutout2D[] = [...f.plcRects, ...f.rectCutouts];
    for (const r of allRects) {
      if (face === 'rear') rearDoorCutoutAreaMm2 += r.width * r.height;
      else bodyCutoutAreaMm2 += r.width * r.height;
      if (r.left < -maxHalfU || r.right > maxHalfU) {
        pushIssue(
          'error',
          r.kind === 'plc' ? 'PLC_EXCEEDS_WIDTH' : 'RECT_OUT_OF_BOUNDS',
          `${r.kind === 'plc' ? 'ช่องจอ PLC' : 'ช่องสี่เหลี่ยม'}บน${FACE_LABEL_TH[face]} กว้างหรือเยื้องเกินขอบด้านข้างของตู้`,
          face,
        );
      }
      if (r.bottom < -maxHalfV || r.top > maxHalfV) {
        pushIssue(
          'error',
          r.kind === 'plc' ? 'PLC_EXCEEDS_HEIGHT' : 'RECT_OUT_OF_BOUNDS',
          `${r.kind === 'plc' ? 'ช่องจอ PLC' : 'ช่องสี่เหลี่ยม'}บน${FACE_LABEL_TH[face]} สูงหรือเยื้องเกินขอบบน/ล่างของตู้`,
          face,
        );
      }
      if (isDoubleRear && r.left < doubleSeamHalf && r.right > -doubleSeamHalf) {
        pushIssue(
          'error',
          'REAR_DOOR_SEAM_CONFLICT',
          'ช่องเจาะบนประตูหลังพาดผ่านรอยแยกกลางของประตูบานคู่ กรุณาเลื่อนไปอยู่บนบานซ้ายหรือบานขวา (หรือเปลี่ยนเป็นประตูบานเดี่ยว)',
          'rear',
        );
      }
    }

    // Check rect-to-rect overlap on the same face
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        const a = allRects[i];
        const b = allRects[j];
        const gap = 8;
        const overlapX = a.left - gap < b.right && a.right + gap > b.left;
        const overlapY = a.bottom - gap < b.top && a.top + gap > b.bottom;
        if (overlapX && overlapY) {
          pushIssue(
            'error',
            'FACE_FEATURE_COLLISION',
            `ช่องเจาะสี่เหลี่ยมบน${FACE_LABEL_TH[face]} ซ้อนทับหรือชิดกันมากเกินไป`,
            face,
          );
        }
      }
    }

    const allHoles: Hole2D[] = [
      ...f.switchHoles,
      ...f.cableHoles,
      ...f.fanHoles,
      ...f.fanBoltHoles,
    ];
    for (let i = 0; i < allHoles.length; i++) {
      const h = allHoles[i];
      const rad = h.diameter / 2;
      if (face === 'rear') rearDoorCutoutAreaMm2 += Math.PI * rad * rad;
      else bodyCutoutAreaMm2 += Math.PI * rad * rad;

      const boundMargin = h.kind === 'fan_bolt' ? Math.max(t + 3, effFillet + 2) : t + edgeMargin;
      const holeMaxU = Math.max(0, f.faceWidth / 2 - boundMargin);
      const holeMaxV = Math.max(0, f.faceHeight / 2 - boundMargin);

      if (
        h.x - rad < -holeMaxU ||
        h.x + rad > holeMaxU ||
        h.y - rad < -holeMaxV ||
        h.y + rad > holeMaxV
      ) {
        const code =
          h.kind === 'switch'
            ? 'SWITCH_OUT_OF_BOUNDS'
            : h.kind === 'cable'
              ? 'CABLE_OUT_OF_BOUNDS'
              : 'FAN_OUT_OF_BOUNDS';
        const kindLabel =
          h.kind === 'switch'
            ? 'สวิตช์'
            : h.kind === 'cable'
              ? 'ร้อยสายไฟ'
              : 'พัดลม/น็อตยึด';
        pushIssue(
          'error',
          code,
          `ตำแหน่งรู${kindLabel}บน${FACE_LABEL_TH[face]} ออกนอกพื้นที่ปลอดภัยของผนังตู้`,
          face,
        );
      }

      if (isDoubleRear && h.x - rad < doubleSeamHalf && h.x + rad > -doubleSeamHalf) {
        pushIssue(
          'error',
          'REAR_DOOR_SEAM_CONFLICT',
          'รูอุปกรณ์บนประตูหลังพาดผ่านรอยแยกกลางของประตูบานคู่ กรุณาเลื่อนไปอยู่บนบานซ้ายหรือบานขวา (หรือเปลี่ยนเป็นประตูบานเดี่ยว)',
          'rear',
        );
      }

      // Check hole-to-rect clearance on the same face
      for (const r of allRects) {
        const clearance = h.kind === 'fan_bolt' ? 5 : 8;
        const closestX = clampNum(h.x, r.left, r.right);
        const closestY = clampNum(h.y, r.bottom, r.top);
        const dist = Math.hypot(h.x - closestX, h.y - closestY);
        if (dist < rad + clearance) {
          pushIssue(
            'error',
            r.kind === 'plc' ? 'SWITCH_PLC_COLLISION' : 'FACE_FEATURE_COLLISION',
            `รูอุปกรณ์บน${FACE_LABEL_TH[face]} ชนหรือชิดช่องสี่เหลี่ยม/จอ PLC มากเกินไป`,
            face,
          );
        }
      }

      // Check hole-to-hole overlap across different equipment groups on the same face
      for (let j = i + 1; j < allHoles.length; j++) {
        const other = allHoles[j];
        if (other.equipmentId === h.equipmentId) continue;
        const minDist = rad + other.diameter / 2 + 4;
        if (Math.hypot(h.x - other.x, h.y - other.y) < minDist) {
          pushIssue(
            'error',
            'FACE_FEATURE_COLLISION',
            `รูอุปกรณ์บน${FACE_LABEL_TH[face]} ซ้อนทับหรือชิดกันมากเกินไป`,
            face,
          );
        }
      }
    }
  }

  const rawFiveFaceArea =
    params.width * params.height +
    2 * bodyDepth * params.height +
    2 * params.width * bodyDepth;
  const netFiveFaceArea = Math.max(0, rawFiveFaceArea - bodyCutoutAreaMm2);
  const bodyVolMm3 = netFiveFaceArea * t;

  let doorAreaMm2 = 0;
  let coverVolMm3 = 0;
  if (hasRearDoor && params.includeRearCoverInExport) {
    const doorT = params.rearCoverThickness;
    const leafCount = isDoubleDoor ? 2 : 1;
    const leafW = isDoubleDoor ? (params.width - 2) / 2 : params.width;
    const backFaceArea = Math.max(0, leafCount * leafW * params.height - rearDoorCutoutAreaMm2);
    if (doorT > t * 2.2) {
      const rimArea = leafCount * 2 * (leafW + params.height) * doorT;
      doorAreaMm2 = backFaceArea + rimArea;
      coverVolMm3 = doorAreaMm2 * t;
    } else {
      doorAreaMm2 = backFaceArea;
      coverVolMm3 = backFaceArea * doorT;
    }
  }

  const volumeCm3 = (bodyVolMm3 + coverVolMm3) / 1000;
  const density = MATERIAL_FINISHES[materialId]?.densityGcm3 ?? 2.68;
  const massKg = (volumeCm3 * density) / 1000;
  const surfaceAreaCm2 = (2 * (netFiveFaceArea + doorAreaMm2)) / 100;

  return {
    innerWidth,
    innerHeight,
    innerDepth,
    bodyDepth,
    rearBodyZ,
    frontInnerZ,
    faces,
    totalPlcCount,
    totalRectCount,
    totalSwitchCount,
    totalCableCount,
    totalFanCount,
    hasRearDoor,
    isDoubleDoor,
    volumeCm3,
    massKg,
    surfaceAreaCm2,
    issues,
  };
}

export { estimateCabinetCost, formatThb } from './costEstimator';

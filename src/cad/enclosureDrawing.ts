import {
  CABINET_FACE_ORDER,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  MATERIAL_FINISHES,
} from './presets';
import { clampNum, computeEnclosureLayout } from './validation';
import type {
  CabinetFaceId,
  EnclosureComputedLayout,
  EnclosureParams,
  FaceComputedCutouts,
  Hole2D,
  MaterialFinishId,
  RectCutout2D,
} from './types';

export type DrawingSheetSize = 'A4' | 'A3';

export interface DrawingTitleBlockMeta {
  drawingNumber: string;
  machineName: string;
  division: string;
  drawnBy: string;
  checkedBy: string;
  approvedBy: string;
  date: string;
  hardness: string;
  finish: string;
  quantity: number;
  sheetSize: DrawingSheetSize;
  companyName: string;
  companySubtext: string;
  customLogoDataUrl?: string;
}

export interface DrawingHoleEntry {
  tag: string;
  face: CabinetFaceId;
  category: 'plc' | 'rect' | 'switch' | 'cable' | 'fan' | 'fan_bolt';
  typeLabel: string;
  sizeText: string;
  /** Exact center X distance measured from the left outer edge of that face (mm). */
  xFromLeft: number;
  /** Exact center Y distance measured from the bottom outer edge of that face (mm). */
  yFromBottom: number;
  /** Center offset along face U relative to face center (mm). */
  offsetX: number;
  /** Center offset along face V relative to face center (mm). */
  offsetY: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  diameter?: number;
}

export interface DrawingSheet {
  sheetNumber: number;
  totalSheets: number;
  title: string;
  svg: string;
  scaleText: string;
}

export interface EnclosureDrawingDocument {
  sheets: DrawingSheet[];
  holes: DrawingHoleEntry[];
  scaleText: string;
  approxWeightGrams: number;
  sheetSize: DrawingSheetSize;
}

const SHEET_W = 1188; // 297 mm @ 4 px/mm (ISO 216 landscape √2:1)
const SHEET_H = 840; // 210 mm @ 4 px/mm
const OUTER_MARGIN = 16;
const INNER_MARGIN = 34;
const FRAME_X = INNER_MARGIN;
const FRAME_Y = INNER_MARGIN;
const FRAME_W = SHEET_W - INNER_MARGIN * 2; // 1120
const FRAME_H = SHEET_H - INNER_MARGIN * 2; // 772

const TB_H = 168;
const TB_Y = FRAME_Y + FRAME_H - TB_H; // 638
const WORK_X = FRAME_X;
const WORK_Y = FRAME_Y;
const WORK_W = FRAME_W; // 1120
const WORK_H = TB_Y - FRAME_Y; // 604

const STANDARD_SCALES = [1, 2, 2.5, 4, 5, 8, 10, 12, 15, 20, 25];

const FACE_CODE: Record<CabinetFaceId, string> = {
  front: 'F',
  left: 'L',
  right: 'R',
  top: 'T',
  bottom: 'B',
};

const FACE_TITLE: Record<CabinetFaceId, string> = {
  front: 'FRONT',
  left: 'LEFT',
  right: 'RIGHT',
  top: 'TOP',
  bottom: 'BOTTOM',
};

const FACE_DATUM_NOTE: Record<CabinetFaceId, { xAxis: string; yAxis: string }> = {
  front: { xAxis: 'from Left Edge', yAxis: 'from Bottom Edge' },
  right: { xAxis: 'from Front Edge', yAxis: 'from Bottom Edge' },
  left: { xAxis: 'from Rear Body Edge', yAxis: 'from Bottom Edge' },
  top: { xAxis: 'from Left Edge', yAxis: 'from Front Edge' },
  bottom: { xAxis: 'from Left Edge', yAxis: 'from Rear Body Edge' },
};

const MATERIAL_DEFAULT_FINISH: Record<MaterialFinishId, string> = {
  a5052: 'Anodized / Natural',
  sus304: 'Hairline (HL)',
  ss400: 'Powder Coat',
  abs: 'As-Printed',
  pla: 'As-Printed',
  acrylic: 'Clear Gloss',
};

export function createDefaultDrawingMeta(
  materialId: MaterialFinishId = 'a5052',
): DrawingTitleBlockMeta {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return {
    drawingNumber: 'Draw1',
    machineName: 'Electrical Enclosure',
    division: 'Engineering',
    drawnBy: '',
    checkedBy: '',
    approvedBy: '',
    date: `${yyyy}-${mm}-${dd}`,
    hardness: '-',
    finish: MATERIAL_DEFAULT_FINISH[materialId] ?? 'Natural',
    quantity: 1,
    sheetSize: 'A4',
    companyName: 'FormCAD',
    companySubtext: 'STUDIO',
  };
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMm(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  if (Math.abs(rounded) < 1e-6) return '0';
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function fmtSigned(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  if (Math.abs(rounded) < 1e-6) return '0';
  const s = Number.isInteger(rounded) ? String(Math.abs(rounded)) : Math.abs(rounded).toFixed(1);
  return rounded > 0 ? `+${s}` : `-${s}`;
}

function fmtWeightGrams(grams: number): string {
  return Math.max(0, Math.round(grams)).toLocaleString('en-US');
}

/**
 * Extracts every cutout & circular hole across all 5 cabinet faces with unique
 * fabrication tags and exact coordinates relative to each face's bottom-left datum.
 */
export function extractEnclosureDrawingHoles(
  layout: EnclosureComputedLayout,
): DrawingHoleEntry[] {
  const entries: DrawingHoleEntry[] = [];

  for (const face of CABINET_FACE_ORDER) {
    const f = layout.faces[face];
    const fc = FACE_CODE[face];
    const halfW = f.faceWidth / 2;
    const halfH = f.faceHeight / 2;

    f.plcRects.forEach((r: RectCutout2D, i: number) => {
      entries.push({
        tag: `${fc}-P${i + 1}`,
        face,
        category: 'plc',
        typeLabel: 'PLC Cutout',
        sizeText: `${fmtMm(r.width)}×${fmtMm(r.height)} R${fmtMm(r.cornerRadius)}`,
        xFromLeft: Number((halfW + r.centerX).toFixed(2)),
        yFromBottom: Number((halfH + r.centerY).toFixed(2)),
        offsetX: Number(r.centerX.toFixed(2)),
        offsetY: Number(r.centerY.toFixed(2)),
        width: r.width,
        height: r.height,
        cornerRadius: r.cornerRadius,
      });
    });

    f.rectCutouts.forEach((r: RectCutout2D, i: number) => {
      entries.push({
        tag: `${fc}-R${i + 1}`,
        face,
        category: 'rect',
        typeLabel: 'Rect Cutout',
        sizeText:
          r.cornerRadius > 0.05
            ? `${fmtMm(r.width)}×${fmtMm(r.height)} R${fmtMm(r.cornerRadius)}`
            : `${fmtMm(r.width)}×${fmtMm(r.height)}`,
        xFromLeft: Number((halfW + r.centerX).toFixed(2)),
        yFromBottom: Number((halfH + r.centerY).toFixed(2)),
        offsetX: Number(r.centerX.toFixed(2)),
        offsetY: Number(r.centerY.toFixed(2)),
        width: r.width,
        height: r.height,
        cornerRadius: r.cornerRadius,
      });
    });

    f.switchHoles.forEach((h: Hole2D, i: number) => {
      entries.push({
        tag: `${fc}-S${i + 1}`,
        face,
        category: 'switch',
        typeLabel: 'Switch Hole',
        sizeText: `Ø${fmtMm(h.diameter)}`,
        xFromLeft: Number((halfW + h.x).toFixed(2)),
        yFromBottom: Number((halfH + h.y).toFixed(2)),
        offsetX: Number(h.x.toFixed(2)),
        offsetY: Number(h.y.toFixed(2)),
        diameter: h.diameter,
      });
    });

    f.cableHoles.forEach((h: Hole2D, i: number) => {
      entries.push({
        tag: `${fc}-C${i + 1}`,
        face,
        category: 'cable',
        typeLabel: 'Cable Gland',
        sizeText: `Ø${fmtMm(h.diameter)}`,
        xFromLeft: Number((halfW + h.x).toFixed(2)),
        yFromBottom: Number((halfH + h.y).toFixed(2)),
        offsetX: Number(h.x.toFixed(2)),
        offsetY: Number(h.y.toFixed(2)),
        diameter: h.diameter,
      });
    });

    f.fanHoles.forEach((h: Hole2D, i: number) => {
      entries.push({
        tag: `${fc}-FN${i + 1}`,
        face,
        category: 'fan',
        typeLabel: 'Fan Opening',
        sizeText: `Ø${fmtMm(h.diameter)}`,
        xFromLeft: Number((halfW + h.x).toFixed(2)),
        yFromBottom: Number((halfH + h.y).toFixed(2)),
        offsetX: Number(h.x.toFixed(2)),
        offsetY: Number(h.y.toFixed(2)),
        diameter: h.diameter,
      });
    });

    f.fanBoltHoles.forEach((h: Hole2D, i: number) => {
      entries.push({
        tag: `${fc}-FB${i + 1}`,
        face,
        category: 'fan_bolt',
        typeLabel: 'Fan Bolt',
        sizeText: `Ø${fmtMm(h.diameter)}`,
        xFromLeft: Number((halfW + h.x).toFixed(2)),
        yFromBottom: Number((halfH + h.y).toFixed(2)),
        offsetX: Number(h.x.toFixed(2)),
        offsetY: Number(h.y.toFixed(2)),
        diameter: h.diameter,
      });
    });
  }

  return entries;
}

function getPxPerPaperMm(sheetSize: DrawingSheetSize): number {
  return sheetSize === 'A3' ? SHEET_W / 420 : SHEET_W / 297;
}

function pickStandardScale(
  modelW: number,
  modelH: number,
  availPxW: number,
  availPxH: number,
  sheetSize: DrawingSheetSize,
): { denom: number; pxPerModelMm: number; label: string } {
  const pxPerPaperMm = getPxPerPaperMm(sheetSize);
  const minDenomW = (modelW * pxPerPaperMm) / Math.max(40, availPxW);
  const minDenomH = (modelH * pxPerPaperMm) / Math.max(40, availPxH);
  const required = Math.max(minDenomW, minDenomH, 1);

  for (const denom of STANDARD_SCALES) {
    if (denom >= required - 1e-6) {
      return {
        denom,
        pxPerModelMm: pxPerPaperMm / denom,
        label: `1:${denom}`,
      };
    }
  }
  const fallback = Math.ceil(required / 5) * 5;
  return {
    denom: fallback,
    pxPerModelMm: pxPerPaperMm / fallback,
    label: `1:${fallback}`,
  };
}

function svgDefs(): string {
  return `
  <defs>
    <marker id="dim-arrow-start" viewBox="0 0 10 6" refX="0" refY="3" markerWidth="7" markerHeight="5" orient="auto">
      <path d="M10,0 L0,3 L10,6 Z" fill="#111827" />
    </marker>
    <marker id="dim-arrow-end" viewBox="0 0 10 6" refX="10" refY="3" markerWidth="7" markerHeight="5" orient="auto">
      <path d="M0,0 L10,3 L0,6 Z" fill="#111827" />
    </marker>
    <marker id="dim-arrow-blue-end" viewBox="0 0 10 6" refX="10" refY="3" markerWidth="6.5" markerHeight="4.5" orient="auto">
      <path d="M0,0 L10,3 L0,6 Z" fill="#1D4ED8" />
    </marker>
    <style>
      .cad-font { font-family: "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
      .cad-mono { font-family: "JetBrains Mono", "Consolas", "SFMono-Regular", Menlo, monospace; }
      .tb-label { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 11px; fill: #111111; }
      .tb-val { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 13px; font-weight: 600; fill: #0F172A; }
      .tb-tol { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 10.5px; fill: #111111; }
      .dim-text { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 11px; font-weight: 600; fill: #111827; }
      .dim-text-sm { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 9.5px; font-weight: 600; fill: #1D4ED8; }
      .view-title { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 12px; font-weight: 700; fill: #111827; letter-spacing: 0.04em; }
      .tag-text { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 8.5px; font-weight: 700; fill: #B91C1C; }
      .tbl-head { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 9.5px; font-weight: 700; fill: #111827; }
      .tbl-cell { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 9.2px; fill: #111827; }
      .zone-text { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 10px; font-weight: 600; fill: #374151; }
    </style>
  </defs>`;
}

/**
 * Renders the standard ISO/JIS outer sheet border with zone letters (A-F) & numbers (1-8).
 */
function renderSheetFrame(): string {
  const parts: string[] = [];
  // Crisp white sheet background
  parts.push(`<rect x="0" y="0" width="${SHEET_W}" height="${SHEET_H}" fill="#FFFFFF" />`);
  // Outer thin border
  parts.push(
    `<rect x="${OUTER_MARGIN}" y="${OUTER_MARGIN}" width="${SHEET_W - OUTER_MARGIN * 2}" height="${SHEET_H - OUTER_MARGIN * 2}" fill="none" stroke="#111111" stroke-width="1.2" />`,
  );
  // Inner thick drawing frame
  parts.push(
    `<rect x="${FRAME_X}" y="${FRAME_Y}" width="${FRAME_W}" height="${FRAME_H}" fill="none" stroke="#111111" stroke-width="2.4" />`,
  );

  // Horizontal zone dividers 1..8 (top and bottom margins)
  const hZones = 8;
  const hStep = FRAME_W / hZones;
  for (let i = 0; i < hZones; i++) {
    const cx = FRAME_X + (i + 0.5) * hStep;
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${(OUTER_MARGIN + 12).toFixed(1)}" text-anchor="middle" class="zone-text">${i + 1}</text>`,
    );
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${(SHEET_H - OUTER_MARGIN - 4).toFixed(1)}" text-anchor="middle" class="zone-text">${i + 1}</text>`,
    );
    if (i > 0) {
      const lx = FRAME_X + i * hStep;
      parts.push(
        `<line x1="${lx.toFixed(1)}" y1="${OUTER_MARGIN}" x2="${lx.toFixed(1)}" y2="${FRAME_Y}" stroke="#111111" stroke-width="0.9" />`,
      );
      parts.push(
        `<line x1="${lx.toFixed(1)}" y1="${FRAME_Y + FRAME_H}" x2="${lx.toFixed(1)}" y2="${SHEET_H - OUTER_MARGIN}" stroke="#111111" stroke-width="0.9" />`,
      );
    }
  }

  // Vertical zone dividers A..F (left and right margins, so F sits beside the bottom title block)
  const vLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const vStep = FRAME_H / vLetters.length;
  for (let i = 0; i < vLetters.length; i++) {
    const cy = FRAME_Y + (i + 0.5) * vStep + 3.5;
    parts.push(
      `<text x="${(OUTER_MARGIN + 9).toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" class="zone-text">${vLetters[i]}</text>`,
    );
    parts.push(
      `<text x="${(SHEET_W - OUTER_MARGIN - 9).toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" class="zone-text">${vLetters[i]}</text>`,
    );
    if (i > 0) {
      const ly = FRAME_Y + i * vStep;
      parts.push(
        `<line x1="${OUTER_MARGIN}" y1="${ly.toFixed(1)}" x2="${FRAME_X}" y2="${ly.toFixed(1)}" stroke="#111111" stroke-width="0.9" />`,
      );
      parts.push(
        `<line x1="${FRAME_X + FRAME_W}" y1="${ly.toFixed(1)}" x2="${SHEET_W - OUTER_MARGIN}" y2="${ly.toFixed(1)}" stroke="#111111" stroke-width="0.9" />`,
      );
    }
  }

  return `<g id="sheet-frame">${parts.join('\n')}</g>`;
}

/**
 * Renders the exact JIS/ISO engineering Title Block matching the user's reference layout:
 * Row 1: Material | Hardness | Machine name | Drawn by / Date
 * Row 2: Finish | Approx Weight (g) | Division | Checked by
 * Row 3-4: Tolerances (1-5..300-500) | Unless Otherwise Stated | Logo | Sheet Size / Drawing Scale | 3rd-Angle Symbol / Sheet | Approved by / Drawing Number / Q'ty Pcs.
 */
function renderTitleBlock(
  meta: DrawingTitleBlockMeta,
  materialShort: string,
  approxWeightGrams: number,
  scaleText: string,
  sheetNum: number,
  totalSheets: number,
): string {
  const x0 = FRAME_X; // 34
  const c1 = x0 + 190; // 224
  const c2 = c1 + 190; // 414
  const c3 = c2 + 356; // 770
  const c4 = FRAME_X + FRAME_W; // 1154

  const c3a = c2 + 130; // 544 (Logo right)
  const c3b = c3a + 110; // 654 (Sheet Size / Scale right)
  const c4a = c3 + 278; // 1048 (Drawing Number right)

  const y0 = TB_Y; // 638
  const y1 = y0 + 36; // 674
  const y2 = y1 + 36; // 710
  const yEnd = y0 + TB_H; // 806

  const yTolHead = y2 + 16; // 726
  const yMid3 = y2 + 44; // 754 (Sheet Size / Scale & Projection / Sheet split)
  const yAppr = y2 + 38; // 748 (Approved by / Drawing Number split)

  const out: string[] = [];

  // Subtle neutral background matching technical sheet block while remaining laser-print crisp
  out.push(
    `<rect x="${x0}" y="${y0}" width="${FRAME_W}" height="${TB_H}" fill="#F7F7F5" stroke="#111111" stroke-width="2.2" />`,
  );

  // Main horizontal dividers
  out.push(`<line x1="${x0}" y1="${y1}" x2="${c4}" y2="${y1}" stroke="#111111" stroke-width="1.5" />`);
  out.push(`<line x1="${x0}" y1="${y2}" x2="${c4}" y2="${y2}" stroke="#111111" stroke-width="1.8" />`);

  // Main vertical dividers
  out.push(`<line x1="${c1}" y1="${y0}" x2="${c1}" y2="${yEnd}" stroke="#111111" stroke-width="1.8" />`);
  out.push(`<line x1="${c2}" y1="${y0}" x2="${c2}" y2="${yEnd}" stroke="#111111" stroke-width="1.8" />`);
  out.push(`<line x1="${c3}" y1="${y0}" x2="${c3}" y2="${yEnd}" stroke="#111111" stroke-width="1.8" />`);

  // Row 1 texts
  out.push(`<text x="${x0 + 6}" y="${y0 + 13}" class="tb-label">Material:</text>`);
  out.push(`<text x="${x0 + 12}" y="${y0 + 30}" class="tb-val">${escapeXml(materialShort)}</text>`);

  out.push(`<text x="${c1 + 6}" y="${y0 + 13}" class="tb-label">Hardness:</text>`);
  out.push(`<text x="${c1 + 12}" y="${y0 + 30}" class="tb-val">${escapeXml(meta.hardness || '-')}</text>`);

  out.push(`<text x="${c2 + 6}" y="${y0 + 13}" class="tb-label">Machine name:</text>`);
  out.push(
    `<text x="${c2 + 12}" y="${y0 + 30}" class="tb-val">${escapeXml(meta.machineName.slice(0, 38))}</text>`,
  );

  out.push(`<text x="${c3 + 6}" y="${y0 + 13}" class="tb-label">Drawn by:</text>`);
  out.push(
    `<text x="${c3 + 12}" y="${y0 + 30}" class="tb-val">${escapeXml(meta.drawnBy.slice(0, 20))}</text>`,
  );
  out.push(`<text x="${c3 + 225}" y="${y0 + 13}" class="tb-label">Date:</text>`);
  out.push(
    `<text x="${c3 + 225}" y="${y0 + 30}" class="tb-val">${escapeXml(meta.date)}</text>`,
  );

  // Row 2 texts
  out.push(`<text x="${x0 + 6}" y="${y1 + 13}" class="tb-label">Finish:</text>`);
  out.push(
    `<text x="${x0 + 12}" y="${y1 + 30}" class="tb-val">${escapeXml(meta.finish.slice(0, 22))}</text>`,
  );

  out.push(`<text x="${c1 + 6}" y="${y1 + 13}" class="tb-label">Approx Weight:</text>`);
  out.push(
    `<text x="${c2 - 36}" y="${y1 + 30}" text-anchor="end" class="tb-val cad-mono">${fmtWeightGrams(approxWeightGrams)}</text>`,
  );
  out.push(`<text x="${c2 - 14}" y="${y1 + 30}" text-anchor="end" class="tb-label">g</text>`);

  out.push(`<text x="${c2 + 6}" y="${y1 + 13}" class="tb-label">Division:</text>`);
  out.push(
    `<text x="${c2 + 12}" y="${y1 + 30}" class="tb-val">${escapeXml(meta.division.slice(0, 36))}</text>`,
  );

  out.push(`<text x="${c3 + 6}" y="${y1 + 13}" class="tb-label">Checked by:</text>`);
  out.push(
    `<text x="${c3 + 12}" y="${y1 + 30}" class="tb-val">${escapeXml(meta.checkedBy.slice(0, 36))}</text>`,
  );

  // Bottom Col 1: Tolerances table (exact 5 ranges from reference)
  const tolMidX = x0 + 95;
  out.push(`<line x1="${x0}" y1="${yTolHead}" x2="${c1}" y2="${yTolHead}" stroke="#111111" stroke-width="1.2" />`);
  out.push(
    `<text x="${tolMidX}" y="${y2 + 12.5}" text-anchor="middle" class="tb-tol" font-weight="700">Tolerances</text>`,
  );
  out.push(`<line x1="${tolMidX}" y1="${yTolHead}" x2="${tolMidX}" y2="${yEnd}" stroke="#111111" stroke-width="1" />`);

  const tolRows: Array<[string, string]> = [
    ['1-5', '± 0.05'],
    ['5-30', '± 0.1'],
    ['30-150', '± 0.3'],
    ['150-300', '± 0.5'],
    ['300-500', '± 0.6'],
  ];
  const tolRowH = (yEnd - yTolHead) / tolRows.length; // 16px each
  tolRows.forEach(([range, tol], idx) => {
    const ry = yTolHead + idx * tolRowH;
    if (idx > 0) {
      out.push(`<line x1="${x0}" y1="${ry}" x2="${c1}" y2="${ry}" stroke="#111111" stroke-width="1" />`);
    }
    const ty = ry + 12;
    out.push(`<text x="${x0 + 47.5}" y="${ty}" text-anchor="middle" class="tb-tol">${range}</text>`);
    out.push(`<text x="${tolMidX + 47.5}" y="${ty}" text-anchor="middle" class="tb-tol">${tol}</text>`);
  });

  // Bottom Col 2: Unless Otherwise Stated
  out.push(`<line x1="${c1}" y1="${yTolHead}" x2="${c2}" y2="${yTolHead}" stroke="#111111" stroke-width="1.2" />`);
  out.push(
    `<text x="${(c1 + c2) / 2}" y="${y2 + 12.5}" text-anchor="middle" class="tb-tol" font-weight="600">Unless Otherwise Stated</text>`,
  );
  const uosX = c1 + 12;
  out.push(`<text x="${uosX}" y="${yTolHead + 22}" class="tb-tol">Linear   Tolerances : ±0.2</text>`);
  out.push(`<text x="${uosX}" y="${yTolHead + 37}" class="tb-tol">Angular Tolerances : 0°15'</text>`);
  out.push(`<text x="${uosX}" y="${yTolHead + 52}" class="tb-tol">Surface Finish : 0.8µm</text>`);
  out.push(`<text x="${uosX}" y="${yTolHead + 67}" class="tb-tol">All Dimensions : mm</text>`);

  // Bottom Col 3a: Company Logo / Brand Cell
  out.push(`<rect x="${c2 + 1}" y="${y2 + 1}" width="${c3a - c2 - 2}" height="${yEnd - y2 - 2}" fill="#FFFFFF" />`);
  out.push(`<line x1="${c3a}" y1="${y2}" x2="${c3a}" y2="${yEnd}" stroke="#111111" stroke-width="1.6" />`);
  if (meta.customLogoDataUrl && meta.customLogoDataUrl.startsWith('data:image/')) {
    out.push(
      `<image href="${escapeXml(meta.customLogoDataUrl)}" x="${c2 + 8}" y="${y2 + 6}" width="${c3a - c2 - 16}" height="${yEnd - y2 - 12}" preserveAspectRatio="xMidYMid meet" />`,
    );
  } else {
    const logoCx = (c2 + c3a) / 2;
    // Crisp geometric red arch emblem matching reference visual balance
    out.push(`
      <g transform="translate(${logoCx - 30}, ${y2 + 9})">
        <path d="M 4 50 C 12 20, 32 4, 52 6 C 58 7, 58 14, 58 50 L 45 50 L 45 18 C 33 20, 22 32, 16 50 Z" fill="#C81E2B" />
        <path d="M 20 50 C 26 35, 35 27, 45 25 L 45 34 C 37 36, 31 42, 27 50 Z" fill="#FFFFFF" />
      </g>
    `);
    out.push(
      `<text x="${logoCx}" y="${y2 + 76}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="800" letter-spacing="0.06em" fill="#1F2937">${escapeXml((meta.companyName || 'FormCAD').slice(0, 14).toUpperCase())}</text>`,
    );
    if (meta.companySubtext) {
      out.push(
        `<text x="${logoCx}" y="${y2 + 90}" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" font-weight="700" letter-spacing="0.14em" fill="#374151">${escapeXml(meta.companySubtext.slice(0, 16).toUpperCase())}</text>`,
      );
    }
  }

  // Bottom Col 3b: Sheet Size / Drawing Scale
  out.push(`<line x1="${c3b}" y1="${y2}" x2="${c3b}" y2="${yEnd}" stroke="#111111" stroke-width="1.6" />`);
  out.push(`<line x1="${c3a}" y1="${yMid3}" x2="${c3}" y2="${yMid3}" stroke="#111111" stroke-width="1.5" />`);

  out.push(`<text x="${c3a + 5}" y="${y2 + 13}" class="tb-label">Sheet Size:</text>`);
  out.push(
    `<text x="${(c3a + c3b) / 2}" y="${y2 + 35}" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#111111">${meta.sheetSize}</text>`,
  );

  out.push(`<text x="${c3a + 5}" y="${yMid3 + 13}" class="tb-label">Drawing Scale:</text>`);
  out.push(
    `<text x="${(c3a + c3b) / 2}" y="${yMid3 + 38}" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#111111">${escapeXml(scaleText)}</text>`,
  );

  // Bottom Col 3c: Third-Angle Projection Symbol / Sheet X of Y
  const symCy = (y2 + yMid3) / 2;
  const circCx = c3b + 35;
  const coneX0 = c3b + 60;
  const coneX1 = c3b + 96;
  out.push(`
    <g id="third-angle-symbol">
      <!-- Centerlines -->
      <line x1="${circCx - 18}" y1="${symCy}" x2="${coneX1 + 8}" y2="${symCy}" stroke="#111111" stroke-width="0.85" stroke-dasharray="10,2.5,2.5,2.5" />
      <line x1="${circCx}" y1="${symCy - 16}" x2="${circCx}" y2="${symCy + 16}" stroke="#111111" stroke-width="0.85" stroke-dasharray="9,2.5,2.5,2.5" />
      <!-- Concentric circles (Left: Third-Angle Projection) -->
      <circle cx="${circCx}" cy="${symCy}" r="11" fill="none" stroke="#111111" stroke-width="1.6" />
      <circle cx="${circCx}" cy="${symCy}" r="5.5" fill="none" stroke="#111111" stroke-width="1.6" />
      <!-- Truncated cone trapezoid (Right) -->
      <polygon points="${coneX0},${symCy - 5.5} ${coneX1},${symCy - 11} ${coneX1},${symCy + 11} ${coneX0},${symCy + 5.5}" fill="none" stroke="#111111" stroke-width="1.6" />
    </g>
  `);

  out.push(`<text x="${c3b + 5}" y="${yMid3 + 13}" class="tb-label">Sheet:</text>`);
  out.push(
    `<text x="${(c3b + c3) / 2}" y="${yMid3 + 38}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#111111">${sheetNum} of ${totalSheets}</text>`,
  );

  // Bottom Col 4: Approved by / Drawing Number + Q'ty
  out.push(`<line x1="${c3}" y1="${yAppr}" x2="${c4}" y2="${yAppr}" stroke="#111111" stroke-width="1.6" />`);
  out.push(`<line x1="${c4a}" y1="${yAppr}" x2="${c4a}" y2="${yEnd}" stroke="#111111" stroke-width="1.6" />`);

  out.push(`<text x="${c3 + 6}" y="${y2 + 13}" class="tb-label">Approved by:</text>`);
  out.push(
    `<text x="${c3 + 12}" y="${y2 + 30}" class="tb-val">${escapeXml(meta.approvedBy.slice(0, 36))}</text>`,
  );

  out.push(`<text x="${c3 + 6}" y="${yAppr + 14}" class="tb-label">Drawing Number:</text>`);
  out.push(
    `<text x="${c3 + 12}" y="${yAppr + 44}" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#111111">${escapeXml((meta.drawingNumber || 'Draw1').slice(0, 20))}</text>`,
  );

  out.push(`<text x="${c4a + 6}" y="${yAppr + 14}" class="tb-label">Q'ty:</text>`);
  out.push(
    `<text x="${c4a + 44}" y="${yAppr + 44}" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" font-weight="700" fill="#111111">${Math.max(1, Math.round(meta.quantity || 1))}</text>`,
  );
  out.push(`<text x="${c4 - 10}" y="${yAppr + 44}" text-anchor="end" class="tb-label">Pcs.</text>`);

  return `<g id="title-block">${out.join('\n')}</g>`;
}

/**
 * Helper to draw a standard horizontal dimension line with extension lines and arrows.
 */
function renderHDim(
  x1: number,
  x2: number,
  anchorY: number,
  dimY: number,
  label: string,
  color = '#111827',
): string {
  const dir = dimY < anchorY ? -1 : 1;
  const extStart = anchorY + dir * 3;
  const extEnd = dimY + dir * 5;
  const midX = (x1 + x2) / 2;
  const textY = dimY - 4;
  return `
    <g>
      <line x1="${x1.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x2.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x1.toFixed(1)}" y1="${dimY.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${dimY.toFixed(1)}" stroke="${color}" stroke-width="0.9" marker-start="url(#dim-arrow-start)" marker-end="url(#dim-arrow-end)" />
      <rect x="${(midX - label.length * 3.5 - 3).toFixed(1)}" y="${(textY - 10).toFixed(1)}" width="${(label.length * 7 + 6).toFixed(1)}" height="12" fill="#FFFFFF" opacity="0.9" />
      <text x="${midX.toFixed(1)}" y="${textY.toFixed(1)}" text-anchor="middle" class="dim-text">${escapeXml(label)}</text>
    </g>`;
}

/**
 * Helper to draw a standard vertical dimension line with extension lines and arrows.
 */
function renderVDim(
  y1: number,
  y2: number,
  anchorX: number,
  dimX: number,
  label: string,
  color = '#111827',
): string {
  const dir = dimX < anchorX ? -1 : 1;
  const extStart = anchorX + dir * 3;
  const extEnd = dimX + dir * 5;
  const span = Math.abs(y2 - y1);
  const midY = (y1 + y2) / 2;
  if (span < 22) {
    const labelX = dimX + dir * 6;
    return `
    <g>
      <line x1="${extStart.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${extEnd.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${extStart.toFixed(1)}" y1="${y2.toFixed(1)}" x2="${extEnd.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${dimX.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${dimX.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="0.9" />
      <text x="${labelX.toFixed(1)}" y="${(midY + 3.5).toFixed(1)}" text-anchor="${dir > 0 ? 'start' : 'end'}" class="dim-text">${escapeXml(label)}</text>
    </g>`;
  }
  const textX = dimX - 4;
  return `
    <g>
      <line x1="${extStart.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${extEnd.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${extStart.toFixed(1)}" y1="${y2.toFixed(1)}" x2="${extEnd.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${dimX.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${dimX.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="0.9" marker-start="url(#dim-arrow-start)" marker-end="url(#dim-arrow-end)" />
      <g transform="translate(${textX.toFixed(1)}, ${midY.toFixed(1)}) rotate(-90)">
        <rect x="${(-label.length * 3.5 - 3).toFixed(1)}" y="-10" width="${(label.length * 7 + 6).toFixed(1)}" height="12" fill="#FFFFFF" opacity="0.9" />
        <text x="0" y="0" text-anchor="middle" class="dim-text">${escapeXml(label)}</text>
      </g>
    </g>`;
}

/**
 * Draws all cutouts belonging to a given cabinet face inside a 2D view rectangle
 * spanning [ox, ox + faceW*scale] x [oy, oy + faceH*scale], where +u is right and +v is up.
 */
function renderFaceCutouts(
  face: FaceComputedCutouts,
  holesForFace: DrawingHoleEntry[],
  ox: number,
  oy: number,
  scale: number,
  showTags: boolean,
  showSizeLabels: boolean,
): string {
  const halfW = face.faceWidth / 2;
  const halfH = face.faceHeight / 2;
  const toX = (u: number) => ox + (halfW + u) * scale;
  const toY = (v: number) => oy + (halfH - v) * scale; // SVG Y grows downward

  const out: string[] = [];

  const circleHoles = holesForFace.filter((h) => Boolean(h.diameter));
  // Detect horizontally adjacent circular holes to alternate tags cleanly above/below
  const circleAboveMap = new Map<string, boolean>();
  const sortedCircles = [...circleHoles].sort((a, b) => a.xFromLeft - b.xFromLeft);
  sortedCircles.forEach((h, idx) => {
    let placeBelow = false;
    if (idx > 0) {
      const prev = sortedCircles[idx - 1];
      const dxPx = Math.abs(h.xFromLeft - prev.xFromLeft) * scale;
      const dyPx = Math.abs(h.yFromBottom - prev.yFromBottom) * scale;
      if (dxPx < 34 && dyPx < 18) {
        placeBelow = !(circleAboveMap.get(prev.tag) === false);
      }
    }
    circleAboveMap.set(h.tag, !placeBelow);
  });

  for (const h of holesForFace) {
    const cx = toX(h.offsetX);
    const cy = toY(h.offsetY);

    if ((h.category === 'plc' || h.category === 'rect') && h.width && h.height) {
      const rw = h.width * scale;
      const rh = h.height * scale;
      const rx = (h.cornerRadius ?? 0) * scale;
      const x = cx - rw / 2;
      const y = cy - rh / 2;

      out.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${rx.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
      );
      // Centerlines
      out.push(
        `<line x1="${(x - 5).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(x + rw + 5).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#DC2626" stroke-width="0.6" stroke-dasharray="8,2.5,2,2.5" />`,
      );
      out.push(
        `<line x1="${cx.toFixed(1)}" y1="${(y - 5).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(y + rh + 5).toFixed(1)}" stroke="#DC2626" stroke-width="0.6" stroke-dasharray="8,2.5,2,2.5" />`,
      );
      if (showTags) {
        out.push(
          `<text x="${cx.toFixed(1)}" y="${(cy - (showSizeLabels ? 3 : -3)).toFixed(1)}" text-anchor="middle" class="tag-text" paint-order="stroke" stroke="#FFFFFF" stroke-width="2.5">${escapeXml(h.tag)}</text>`,
        );
      }
      if (showSizeLabels) {
        out.push(
          `<text x="${cx.toFixed(1)}" y="${(cy + 10).toFixed(1)}" text-anchor="middle" class="dim-text-sm" paint-order="stroke" stroke="#FFFFFF" stroke-width="2.5">${fmtMm(h.width)}×${fmtMm(h.height)}</text>`,
        );
      }
    } else if (h.diameter) {
      const r = Math.max(1.8, (h.diameter / 2) * scale);
      out.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.35" />`,
      );
      // Center crosshair
      const cl = Math.max(r + 3.5, 5.5);
      out.push(
        `<line x1="${(cx - cl).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(cx + cl).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#DC2626" stroke-width="0.55" stroke-dasharray="6,2,1.5,2" />`,
      );
      out.push(
        `<line x1="${cx.toFixed(1)}" y1="${(cy - cl).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + cl).toFixed(1)}" stroke="#DC2626" stroke-width="0.55" stroke-dasharray="6,2,1.5,2" />`,
      );
      if (showTags && h.category !== 'fan_bolt') {
        const placeAbove = circleAboveMap.get(h.tag) ?? true;
        const tagY = placeAbove ? cy - r - 4.5 : cy + r + 10.5;
        out.push(
          `<text x="${cx.toFixed(1)}" y="${tagY.toFixed(1)}" text-anchor="middle" class="tag-text" paint-order="stroke" stroke="#FFFFFF" stroke-width="2.5">${escapeXml(h.tag)}</text>`,
        );
      } else if (showTags && h.category === 'fan_bolt' && scale >= 0.65) {
        out.push(
          `<text x="${(cx + r + 2).toFixed(1)}" y="${(cy - 2).toFixed(1)}" font-family="monospace" font-size="6.8" font-weight="700" fill="#B91C1C" paint-order="stroke" stroke="#FFFFFF" stroke-width="2">${escapeXml(h.tag)}</text>`,
        );
      }
    }
  }

  return out.join('\n');
}

/**
 * Distributes 1D ordinate label positions so adjacent labels never collide.
 */
function spreadPositions(raw: number[], minGap: number, minBound: number, maxBound: number): number[] {
  if (raw.length === 0) return [];
  const placed = [...raw];
  for (let i = 1; i < placed.length; i++) {
    if (placed[i] - placed[i - 1] < minGap) {
      placed[i] = placed[i - 1] + minGap;
    }
  }
  const overflow = placed[placed.length - 1] - maxBound;
  if (overflow > 0) {
    for (let i = placed.length - 1; i >= 0; i--) {
      placed[i] -= overflow;
    }
    for (let i = placed.length - 2; i >= 0; i--) {
      if (placed[i + 1] - placed[i] < minGap) {
        placed[i] = placed[i + 1] - minGap;
      }
    }
  }
  if (placed[0] < minBound) {
    const shift = minBound - placed[0];
    for (let i = 0; i < placed.length; i++) {
      placed[i] += shift;
    }
  }
  return placed;
}

/**
 * Renders Sheet 1: Third-Angle Orthographic Assembly (Top, Front, Right Side Views),
 * Overall Cabinet Dimensions, Sheet Thickness, Bend Radius, and General Notes.
 */
function renderSheet1Overview(
  params: EnclosureParams,
  layout: EnclosureComputedLayout,
  holes: DrawingHoleEntry[],
  materialShort: string,
  meta: DrawingTitleBlockMeta,
  approxWeightGrams: number,
  totalSheets: number,
): { svg: string; scaleText: string } {
  const W = params.width;
  const H = params.height;
  const D = params.depth;
  const t = params.wallThickness;
  const bodyD = layout.bodyDepth;
  const doorT = params.rearCoverThickness;
  const doorGap = 2.0;
  const effR = clampNum(
    params.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM,
    0,
    Math.min(12, W * 0.12, H * 0.12, bodyD * 0.18),
  );

  // Reserve right sidebar on Sheet 1 for General Fabrication Notes + Summary
  const specBoxX = WORK_X + WORK_W - 318; // 836
  const specBoxW = 304;

  // Orthographic zone: x in [WORK_X + 16, specBoxX - 18], y in [WORK_Y + 14, TB_Y - 12]
  const orthoLeft = WORK_X + 58;
  const orthoRight = specBoxX - 42;
  const orthoTop = WORK_Y + 46;
  const orthoBottom = TB_Y - 46;
  const viewGapX = 76;
  const viewGapY = 66;

  const availW = orthoRight - orthoLeft - viewGapX;
  const availH = orthoBottom - orthoTop - viewGapY;

  const scaleInfo = pickStandardScale(W + D, D + H, availW, availH, meta.sheetSize);
  const s = scaleInfo.pxPerModelMm;

  const fw = W * s;
  const fh = H * s;
  const dw = D * s;
  const bodyPx = bodyD * s;
  const doorPx = doorT * s;
  const gapPx = doorGap * s;
  const tPx = Math.max(1.2, t * s);
  const rPx = effR * s;

  const totalDrawW = fw + viewGapX + dw;
  const totalDrawH = dw + viewGapY + fh;
  const originX = orthoLeft + (orthoRight - orthoLeft - totalDrawW) / 2;
  const originY = orthoTop + (orthoBottom - orthoTop - totalDrawH) / 2;

  // View coordinates (Third-Angle Projection):
  // TOP VIEW: directly above FRONT VIEW
  const topX = originX;
  const topY = originY;
  // FRONT VIEW: directly below TOP VIEW
  const frontX = originX;
  const frontY = originY + dw + viewGapY;
  // RIGHT SIDE VIEW: directly to the right of FRONT VIEW
  const rightX = originX + fw + viewGapX;
  const rightY = frontY;

  const frontHoles = holes.filter((h) => h.face === 'front');
  const topHoles = holes.filter((h) => h.face === 'top');
  const rightHoles = holes.filter((h) => h.face === 'right');

  const body: string[] = [];

  // Projection alignment construction lines (very light dashed gray)
  body.push(`
    <g stroke="#CBD5E1" stroke-width="0.6" stroke-dasharray="4,4">
      <line x1="${frontX.toFixed(1)}" y1="${(topY + dw).toFixed(1)}" x2="${frontX.toFixed(1)}" y2="${frontY.toFixed(1)}" />
      <line x1="${(frontX + fw).toFixed(1)}" y1="${(topY + dw).toFixed(1)}" x2="${(frontX + fw).toFixed(1)}" y2="${frontY.toFixed(1)}" />
      <line x1="${(frontX + fw).toFixed(1)}" y1="${frontY.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${frontY.toFixed(1)}" />
      <line x1="${(frontX + fw).toFixed(1)}" y1="${(frontY + fh).toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${(frontY + fh).toFixed(1)}" />
    </g>
  `);

  // ================= 1. TOP VIEW =================
  // Top of Top-View = Rear door (-Z); Bottom of Top-View = Front face (+Z)
  const topBodyY = topY + doorPx + gapPx;
  body.push(`<g id="view-top">`);
  // Rear door(s) at top edge
  if (layout.isDoubleDoor) {
    const halfDoorW = (fw - 2) / 2;
    body.push(
      `<rect x="${topX.toFixed(1)}" y="${topY.toFixed(1)}" width="${halfDoorW.toFixed(1)}" height="${doorPx.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
    );
    body.push(
      `<rect x="${(topX + halfDoorW + 2).toFixed(1)}" y="${topY.toFixed(1)}" width="${halfDoorW.toFixed(1)}" height="${doorPx.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
    );
  } else {
    body.push(
      `<rect x="${topX.toFixed(1)}" y="${topY.toFixed(1)}" width="${fw.toFixed(1)}" height="${doorPx.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
    );
  }
  // 5-sided body outer contour
  body.push(
    `<rect x="${topX.toFixed(1)}" y="${topBodyY.toFixed(1)}" width="${fw.toFixed(1)}" height="${bodyPx.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  // Inner wall thickness hidden lines (dashed)
  body.push(
    `<polyline points="${(topX + tPx).toFixed(1)},${topBodyY.toFixed(1)} ${(topX + tPx).toFixed(1)},${(topBodyY + bodyPx - tPx).toFixed(1)} ${(topX + fw - tPx).toFixed(1)},${(topBodyY + bodyPx - tPx).toFixed(1)} ${(topX + fw - tPx).toFixed(1)},${topBodyY.toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  // Top face cutouts
  body.push(renderFaceCutouts(layout.faces.top, topHoles, topX, topBodyY, s, true, false));
  // Top View Dimensions
  body.push(renderHDim(topX, topX + fw, topY, topY - 22, fmtMm(W)));
  body.push(renderVDim(topY, topY + dw, topX, topX - 24, fmtMm(D)));
  // Body depth + Door thickness breakdown on right of Top View
  body.push(renderVDim(topBodyY, topBodyY + bodyPx, topX + fw, topX + fw + 22, fmtMm(bodyD)));
  body.push(renderVDim(topY, topY + doorPx, topX + fw, topX + fw + 22, fmtMm(doorT)));
  // View Title
  body.push(
    `<text x="${(topX + fw / 2).toFixed(1)}" y="${(topY + dw + 16).toFixed(1)}" text-anchor="middle" class="view-title">TOP VIEW</text>`,
  );
  body.push(`</g>`);

  // ================= 2. FRONT VIEW =================
  body.push(`<g id="view-front">`);
  // Outer rounded cabinet contour
  body.push(
    `<rect x="${frontX.toFixed(1)}" y="${frontY.toFixed(1)}" width="${fw.toFixed(1)}" height="${fh.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  // Inner wall thickness hidden lines (dashed)
  body.push(
    `<rect x="${(frontX + tPx).toFixed(1)}" y="${(frontY + tPx).toFixed(1)}" width="${(fw - 2 * tPx).toFixed(1)}" height="${(fh - 2 * tPx).toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  // Front face cutouts
  body.push(renderFaceCutouts(layout.faces.front, frontHoles, frontX, frontY, s, true, false));
  // Overall Front dimensions
  body.push(renderHDim(frontX, frontX + fw, frontY + fh, frontY + fh + 22, fmtMm(W)));
  body.push(renderVDim(frontY, frontY + fh, frontX, frontX - 24, fmtMm(H)));
  // Wall thickness & Bend radius leader callout at top-left of Front View
  const callX = frontX + tPx;
  const callY = frontY + 12;
  body.push(`
    <g>
      <polyline points="${callX.toFixed(1)},${callY.toFixed(1)} ${(frontX - 10).toFixed(1)},${(frontY - 12).toFixed(1)} ${(frontX - 52).toFixed(1)},${(frontY - 12).toFixed(1)}" fill="none" stroke="#1D4ED8" stroke-width="0.85" />
      <circle cx="${callX.toFixed(1)}" cy="${callY.toFixed(1)}" r="1.8" fill="#1D4ED8" />
      <text x="${(frontX - 54).toFixed(1)}" y="${(frontY - 15).toFixed(1)}" text-anchor="end" class="dim-text-sm">t=${fmtMm(t)} · R${fmtMm(effR)}</text>
    </g>
  `);
  body.push(
    `<text x="${(frontX + fw / 2).toFixed(1)}" y="${(frontY + fh + 38).toFixed(1)}" text-anchor="middle" class="view-title">FRONT VIEW</text>`,
  );
  body.push(`</g>`);

  // ================= 3. RIGHT SIDE VIEW =================
  // Left edge = Front (+Z); Right edge = Rear Door (-Z)
  body.push(`<g id="view-right">`);
  // Main 5-sided body
  body.push(
    `<rect x="${rightX.toFixed(1)}" y="${rightY.toFixed(1)}" width="${bodyPx.toFixed(1)}" height="${fh.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  // Inner cavity hidden lines (wall thickness t on front, top, bottom)
  body.push(
    `<polyline points="${(rightX + bodyPx).toFixed(1)},${(rightY + tPx).toFixed(1)} ${(rightX + tPx).toFixed(1)},${(rightY + tPx).toFixed(1)} ${(rightX + tPx).toFixed(1)},${(rightY + fh - tPx).toFixed(1)} ${(rightX + bodyPx).toFixed(1)},${(rightY + fh - tPx).toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  // Rear door on the right edge
  const rDoorX = rightX + bodyPx + gapPx;
  body.push(
    `<rect x="${rDoorX.toFixed(1)}" y="${rightY.toFixed(1)}" width="${doorPx.toFixed(1)}" height="${fh.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
  );
  // Right face cutouts
  body.push(renderFaceCutouts(layout.faces.right, rightHoles, rightX, rightY, s, true, false));
  // Right Side Dimensions
  body.push(renderHDim(rightX, rightX + dw, rightY + fh, rightY + fh + 22, fmtMm(D)));
  body.push(renderHDim(rightX, rightX + bodyPx, rightY, rightY - 22, fmtMm(bodyD)));
  body.push(renderHDim(rDoorX, rDoorX + doorPx, rightY, rightY - 22, fmtMm(doorT)));
  body.push(renderVDim(rightY, rightY + fh, rightX + dw, rightX + dw + 24, fmtMm(H)));
  body.push(
    `<text x="${(rightX + dw / 2).toFixed(1)}" y="${(rightY + fh + 38).toFixed(1)}" text-anchor="middle" class="view-title">RIGHT SIDE VIEW</text>`,
  );
  body.push(`</g>`);

  // ================= 4. RIGHT PANEL: FABRICATION SPECS & FACE CUTOUT SUMMARY =================
  const spY = WORK_Y + 14;
  body.push(`<g id="fabrication-specs">`);
  body.push(
    `<rect x="${specBoxX}" y="${spY}" width="${specBoxW}" height="218" fill="#FFFFFF" stroke="#111111" stroke-width="1.4" />`,
  );
  body.push(
    `<rect x="${specBoxX}" y="${spY}" width="${specBoxW}" height="22" fill="#F1F5F9" stroke="#111111" stroke-width="1.2" />`,
  );
  body.push(
    `<text x="${specBoxX + 10}" y="${spY + 15}" class="tbl-head">CABINET SPECIFICATIONS</text>`,
  );

  const specRows: Array<[string, string]> = [
    ['Overall Size (W×H×D)', `${fmtMm(W)} × ${fmtMm(H)} × ${fmtMm(D)} mm`],
    ['Cabinet Body Depth', `${fmtMm(bodyD)} mm`],
    ['Sheet Thickness (t)', `${fmtMm(t)} mm`],
    ['Outer Bend Radius (R)', `R${fmtMm(effR)} mm`],
    ['Rear Door Config', layout.isDoubleDoor ? 'Double Door (Center)' : 'Single Hinged Door'],
    ['Rear Door Thickness', `${fmtMm(doorT)} mm (Gap ${fmtMm(doorGap)} mm)`],
    ['Material', materialShort],
    ['Approx. Weight', `${fmtWeightGrams(approxWeightGrams)} g (${layout.massKg.toFixed(2)} kg)`],
    ['Total Cutouts / Holes', `${holes.length} features`],
  ];

  specRows.forEach(([k, v], idx) => {
    const ry = spY + 22 + idx * 21.5;
    if (idx > 0) {
      body.push(
        `<line x1="${specBoxX}" y1="${ry.toFixed(1)}" x2="${specBoxX + specBoxW}" y2="${ry.toFixed(1)}" stroke="#CBD5E1" stroke-width="0.7" />`,
      );
    }
    body.push(`<text x="${specBoxX + 10}" y="${(ry + 14.5).toFixed(1)}" class="tb-tol">${escapeXml(k)}</text>`);
    body.push(
      `<text x="${specBoxX + specBoxW - 10}" y="${(ry + 14.5).toFixed(1)}" text-anchor="end" class="tbl-cell" font-weight="700">${escapeXml(v)}</text>`,
    );
  });

  // Cutout Summary by Face table below Specs box
  const sumY = spY + 232;
  const sumRowH = 22;
  const sumH = 24 + 5 * sumRowH + 26;
  body.push(
    `<rect x="${specBoxX}" y="${sumY}" width="${specBoxW}" height="${sumH}" fill="#FFFFFF" stroke="#111111" stroke-width="1.4" />`,
  );
  body.push(
    `<rect x="${specBoxX}" y="${sumY}" width="${specBoxW}" height="24" fill="#F1F5F9" stroke="#111111" stroke-width="1.2" />`,
  );
  body.push(
    `<text x="${specBoxX + 10}" y="${sumY + 16}" class="tbl-head">CUTOUT SUMMARY BY FACE</text>`,
  );

  CABINET_FACE_ORDER.forEach((face, idx) => {
    const ry = sumY + 24 + idx * sumRowH;
    const fHoles = holes.filter((h) => h.face === face);
    const fDims = layout.faces[face];
    if (idx > 0) {
      body.push(
        `<line x1="${specBoxX}" y1="${ry}" x2="${specBoxX + specBoxW}" y2="${ry}" stroke="#CBD5E1" stroke-width="0.7" />`,
      );
    }
    body.push(
      `<text x="${specBoxX + 10}" y="${ry + 15}" class="tbl-cell" font-weight="700">${FACE_TITLE[face]} (${FACE_CODE[face]})</text>`,
    );
    body.push(
      `<text x="${specBoxX + 112}" y="${ry + 15}" class="tbl-cell">${fmtMm(fDims.faceWidth)}×${fmtMm(fDims.faceHeight)} mm</text>`,
    );
    body.push(
      `<text x="${specBoxX + specBoxW - 10}" y="${ry + 15}" text-anchor="end" class="tbl-cell" fill="${fHoles.length > 0 ? '#1D4ED8' : '#64748B'}" font-weight="${fHoles.length > 0 ? '700' : '400'}">${fHoles.length > 0 ? `${fHoles.length} holes` : 'None'}</text>`,
    );
  });

  const noteY = sumY + 24 + 5 * sumRowH;
  body.push(
    `<line x1="${specBoxX}" y1="${noteY}" x2="${specBoxX + specBoxW}" y2="${noteY}" stroke="#111111" stroke-width="1" />`,
  );
  body.push(
    `<text x="${specBoxX + 10}" y="${noteY + 16}" class="tb-tol" fill="#1D4ED8">${escapeXml(totalSheets > 1 ? '→ See Sheet 2+ for hole coordinates & face details' : '→ No panel cutouts on this cabinet')}</text>`,
  );

  // Fabrication General Notes below Summary
  const genY = sumY + sumH + 14;
  const genH = TB_Y - genY - 12;
  if (genH >= 70) {
    body.push(
      `<rect x="${specBoxX}" y="${genY}" width="${specBoxW}" height="${genH}" fill="#FFFFFF" stroke="#111111" stroke-width="1.2" />`,
    );
    body.push(
      `<text x="${specBoxX + 10}" y="${genY + 16}" class="tbl-head">NOTES:</text>`,
    );
    const notes = [
      '1. All dimensions in millimeters (mm).',
      '2. Deburr all laser-cut edges & break sharp corners.',
      `3. Sheet thickness t = ${fmtMm(t)} mm; outer bend R${fmtMm(effR)}.`,
      '4. Hole coords measured from face bottom-left datum (0,0).',
      '5. Third-angle orthographic projection (JIS / ASME).',
    ];
    notes.forEach((n, idx) => {
      const ny = genY + 32 + idx * 14.5;
      if (ny < genY + genH - 4) {
        body.push(`<text x="${specBoxX + 10}" y="${ny.toFixed(1)}" class="tb-tol">${escapeXml(n)}</text>`);
      }
    });
  }
  body.push(`</g>`);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="${SHEET_W}" height="${SHEET_H}" role="img" aria-label="Electrical Enclosure Engineering Drawing Sheet 1">`,
    svgDefs(),
    renderSheetFrame(),
    body.join('\n'),
    renderTitleBlock(meta, materialShort, approxWeightGrams, scaleInfo.label, 1, totalSheets),
    `</svg>`,
  ].join('\n');

  return { svg, scaleText: scaleInfo.label };
}

/**
 * Renders an enlarged 2D dimensioned detail view for a single cabinet face with:
 * - Bottom-left Datum (0,0) symbol
 * - Exact X ordinate dimensions along top edge for EVERY hole/cutout (anti-overlap jogged leaders)
 * - Exact Y ordinate dimensions along right edge for EVERY hole/cutout (anti-overlap jogged leaders)
 * - Overall face width & height + wall thickness t dashed line
 * - Cutout shapes, centerlines, tags, and size labels
 */
function renderDimensionedFaceDetailPanel(
  faceId: CabinetFaceId,
  face: FaceComputedCutouts,
  holesForFace: DrawingHoleEntry[],
  wallThickness: number,
  edgeFillet: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  sheetSize: DrawingSheetSize,
): { svg: string; scaleLabel: string } {
  const padLeft = 56;
  const padRight = 84;
  const padTop = 82;
  const padBottom = 56;

  const availW = Math.max(80, boxW - padLeft - padRight);
  const availH = Math.max(80, boxH - padTop - padBottom);
  const scaleInfo = pickStandardScale(face.faceWidth, face.faceHeight, availW, availH, sheetSize);
  const s = scaleInfo.pxPerModelMm;

  const drawW = face.faceWidth * s;
  const drawH = face.faceHeight * s;
  const ox = boxX + padLeft + (availW - drawW) / 2;
  const oy = boxY + padTop + (availH - drawH) / 2;
  const tPx = Math.max(1.2, wallThickness * s);
  const rPx = faceId === 'front' ? edgeFillet * s : 0;

  const out: string[] = [];

  // Panel subtle border & clean two-line header (never collides horizontally)
  out.push(
    `<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9" />`,
  );
  out.push(
    `<text x="${(boxX + 10).toFixed(1)}" y="${(boxY + 16).toFixed(1)}" class="view-title">${FACE_TITLE[faceId]} FACE DETAIL (${FACE_CODE[faceId]}) — SCALE ${scaleInfo.label}</text>`,
  );
  out.push(
    `<text x="${(boxX + 10).toFixed(1)}" y="${(boxY + 29).toFixed(1)}" class="tb-tol" fill="#475569">${escapeXml(`t=${fmtMm(wallThickness)} mm · Datum (0,0) = Bottom-Left (${FACE_DATUM_NOTE[faceId].xAxis}, ${FACE_DATUM_NOTE[faceId].yAxis})`)}</text>`,
  );

  // Outer face outline
  out.push(
    `<rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${drawW.toFixed(1)}" height="${drawH.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  // Inner wall thickness dashed boundary
  out.push(
    `<rect x="${(ox + tPx).toFixed(1)}" y="${(oy + tPx).toFixed(1)}" width="${Math.max(4, drawW - 2 * tPx).toFixed(1)}" height="${Math.max(4, drawH - 2 * tPx).toFixed(1)}" fill="none" stroke="#64748B" stroke-width="0.8" stroke-dasharray="4,2.5" />`,
  );

  // Datum (0,0) triangle at bottom-left corner
  const dx0 = ox;
  const dy0 = oy + drawH;
  out.push(
    `<polygon points="${dx0.toFixed(1)},${dy0.toFixed(1)} ${(dx0 - 6).toFixed(1)},${(dy0 + 9).toFixed(1)} ${(dx0 + 6).toFixed(1)},${(dy0 + 9).toFixed(1)}" fill="#1D4ED8" />`,
  );
  out.push(
    `<text x="${(dx0 - 4).toFixed(1)}" y="${(dy0 + 21).toFixed(1)}" text-anchor="end" class="dim-text-sm">0,0</text>`,
  );

  // Render cutouts with tags and size labels
  out.push(renderFaceCutouts(face, holesForFace, ox, oy, s, true, true));

  // Overall face width (bottom) & height (left)
  out.push(renderHDim(ox, ox + drawW, oy + drawH, oy + drawH + 24, fmtMm(face.faceWidth)));
  out.push(renderVDim(oy, oy + drawH, ox, ox - 24, fmtMm(face.faceHeight)));

  // Deduplicated unique X coordinates (sorted ascending) for top ordinate dimensioning
  const uniqueXMap = new Map<string, number>();
  uniqueXMap.set('0', 0);
  uniqueXMap.set(fmtMm(face.faceWidth), face.faceWidth);
  for (const h of holesForFace) {
    const key = fmtMm(h.xFromLeft);
    if (!uniqueXMap.has(key)) uniqueXMap.set(key, h.xFromLeft);
  }
  const sortedX = Array.from(uniqueXMap.values()).sort((a, b) => a - b);
  const rawPxX = sortedX.map((v) => ox + v * s);
  const placedPxX = spreadPositions(rawPxX, 24, boxX + 20, boxX + boxW - 20);

  const ordTopY0 = oy - 4;
  const ordTopKneeY = oy - 16;
  const ordTopLabelY = oy - 28;
  sortedX.forEach((val, idx) => {
    const rx = rawPxX[idx];
    const px = placedPxX[idx];
    out.push(
      `<polyline points="${rx.toFixed(1)},${ordTopY0.toFixed(1)} ${rx.toFixed(1)},${ordTopKneeY.toFixed(1)} ${px.toFixed(1)},${(ordTopLabelY + 3).toFixed(1)}" fill="none" stroke="#1D4ED8" stroke-width="0.7" />`,
    );
    out.push(
      `<text x="${px.toFixed(1)}" y="${ordTopLabelY.toFixed(1)}" text-anchor="middle" class="dim-text-sm">${fmtMm(val)}</text>`,
    );
  });

  // Deduplicated unique Y coordinates (sorted ascending from bottom, SVG Y descending) for right ordinate dimensioning
  const uniqueYMap = new Map<string, number>();
  uniqueYMap.set('0', 0);
  uniqueYMap.set(fmtMm(face.faceHeight), face.faceHeight);
  for (const h of holesForFace) {
    const key = fmtMm(h.yFromBottom);
    if (!uniqueYMap.has(key)) uniqueYMap.set(key, h.yFromBottom);
  }
  // Sort top-to-bottom in SVG screen space (largest yFromBottom first)
  const sortedY = Array.from(uniqueYMap.values()).sort((a, b) => b - a);
  const rawPxY = sortedY.map((v) => oy + (face.faceHeight - v) * s);
  const placedPxY = spreadPositions(rawPxY, 13.5, boxY + 28, boxY + boxH - 14);

  const ordRightX0 = ox + drawW + 4;
  const ordRightKneeX = ox + drawW + 16;
  const ordRightLabelX = ox + drawW + 28;
  sortedY.forEach((val, idx) => {
    const ry = rawPxY[idx];
    const py = placedPxY[idx];
    out.push(
      `<polyline points="${ordRightX0.toFixed(1)},${ry.toFixed(1)} ${ordRightKneeX.toFixed(1)},${ry.toFixed(1)} ${(ordRightLabelX - 3).toFixed(1)},${py.toFixed(1)}" fill="none" stroke="#1D4ED8" stroke-width="0.7" />`,
    );
    out.push(
      `<text x="${ordRightLabelX.toFixed(1)}" y="${(py + 3.2).toFixed(1)}" class="dim-text-sm">${fmtMm(val)}</text>`,
    );
  });

  return { svg: `<g id="face-detail-${faceId}">${out.join('\n')}</g>`, scaleLabel: scaleInfo.label };
}

/**
 * Renders the Hole & Cutout Coordinate Schedule Table inside a given rectangle.
 */
function renderHoleScheduleTable(
  rows: DrawingHoleEntry[],
  x: number,
  y: number,
  w: number,
  title: string,
  rowH = 19,
): string {
  const cols: Array<{ label: string; frac: number; align: 'start' | 'middle' | 'end' }> = [
    { label: 'TAG', frac: 0.11, align: 'start' },
    { label: 'FACE', frac: 0.11, align: 'start' },
    { label: 'TYPE', frac: 0.17, align: 'start' },
    { label: 'SIZE (mm)', frac: 0.23, align: 'start' },
    { label: 'X (Left)', frac: 0.11, align: 'end' },
    { label: 'Y (Bot)', frac: 0.11, align: 'end' },
    { label: 'ΔX, ΔY', frac: 0.16, align: 'end' },
  ];

  const headerH = 22;
  const colHeadH = 20;
  const totalH = headerH + colHeadH + Math.max(1, rows.length) * rowH;

  const out: string[] = [];
  out.push(
    `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${totalH.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.4" />`,
  );
  // Title bar
  out.push(
    `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${headerH}" fill="#F1F5F9" stroke="#111111" stroke-width="1.2" />`,
  );
  out.push(
    `<text x="${(x + 10).toFixed(1)}" y="${(y + 15).toFixed(1)}" class="tbl-head">${escapeXml(title)}</text>`,
  );

  // Column header bar
  const chY = y + headerH;
  out.push(
    `<rect x="${x.toFixed(1)}" y="${chY.toFixed(1)}" width="${w.toFixed(1)}" height="${colHeadH}" fill="#F8FAFC" stroke="#111111" stroke-width="1" />`,
  );

  const colBounds: number[] = [x];
  let acc = x;
  for (const c of cols) {
    acc += c.frac * w;
    colBounds.push(acc);
  }

  cols.forEach((c, idx) => {
    const cx0 = colBounds[idx];
    const cx1 = colBounds[idx + 1];
    if (idx > 0) {
      out.push(
        `<line x1="${cx0.toFixed(1)}" y1="${chY.toFixed(1)}" x2="${cx0.toFixed(1)}" y2="${(y + totalH).toFixed(1)}" stroke="#CBD5E1" stroke-width="0.7" />`,
      );
    }
    const tx = c.align === 'end' ? cx1 - 6 : cx0 + 6;
    out.push(
      `<text x="${tx.toFixed(1)}" y="${(chY + 13.5).toFixed(1)}" text-anchor="${c.align}" class="tbl-head">${escapeXml(c.label)}</text>`,
    );
  });

  // Rows
  rows.forEach((r, rIdx) => {
    const ry = chY + colHeadH + rIdx * rowH;
    if (rIdx % 2 === 1) {
      out.push(
        `<rect x="${(x + 0.6).toFixed(1)}" y="${ry.toFixed(1)}" width="${(w - 1.2).toFixed(1)}" height="${rowH}" fill="#FAFAFA" />`,
      );
    }
    out.push(
      `<line x1="${x.toFixed(1)}" y1="${ry.toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#E2E8F0" stroke-width="0.7" />`,
    );

    const vals = [
      r.tag,
      FACE_TITLE[r.face],
      r.typeLabel,
      r.sizeText,
      fmtMm(r.xFromLeft),
      fmtMm(r.yFromBottom),
      `${fmtSigned(r.offsetX)}, ${fmtSigned(r.offsetY)}`,
    ];

    vals.forEach((val, cIdx) => {
      const cx0 = colBounds[cIdx];
      const cx1 = colBounds[cIdx + 1];
      const align = cols[cIdx].align;
      const tx = align === 'end' ? cx1 - 6 : cx0 + 6;
      const extraFill = cIdx === 0 ? ' fill="#B91C1C" font-weight="700"' : '';
      out.push(
        `<text x="${tx.toFixed(1)}" y="${(ry + rowH - 5.5).toFixed(1)}" text-anchor="${align}" class="tbl-cell"${extraFill}>${escapeXml(val)}</text>`,
      );
    });
  });

  return `<g id="hole-schedule-table">${out.join('\n')}</g>`;
}

/**
 * Generates a complete multi-sheet ISO/JIS vector SVG engineering drawing document
 * for an Electrical Enclosure, including:
 * - Sheet 1: Third-Angle Orthographic Assembly (Top, Front, Right), Overall W×H×D, Wall Thickness t, Bend R, Specs
 * - Sheet 2+: Enlarged per-face dimensioned cutout drawings (all X/Y distances from datum 0,0) + Complete Hole Schedule Table
 */
export function generateEnclosureDrawing(
  params: EnclosureParams,
  materialId: MaterialFinishId,
  metaInput?: Partial<DrawingTitleBlockMeta>,
  layoutOverride?: EnclosureComputedLayout,
): EnclosureDrawingDocument {
  const layout = layoutOverride ?? computeEnclosureLayout(params, materialId);
  const material = MATERIAL_FINISHES[materialId];
  const materialShort = material?.shortLabel ?? materialId.toUpperCase();
  const defaults = createDefaultDrawingMeta(materialId);
  const meta: DrawingTitleBlockMeta = {
    ...defaults,
    ...metaInput,
  };

  const holes = extractEnclosureDrawingHoles(layout);
  const approxWeightGrams = Math.round(layout.massKg * 1000);
  const effFillet = clampNum(
    params.edgeFillet ?? DEFAULT_CABINET_EDGE_FILLET_MM,
    0,
    Math.min(12, params.width * 0.12, params.height * 0.12, layout.bodyDepth * 0.18),
  );

  const activeFaces = CABINET_FACE_ORDER.filter((f) => holes.some((h) => h.face === f));

  // Decide sheet layout plan:
  // - 0 cutouts => 1 sheet (Overview only)
  // - 1..2 active faces AND <= 22 holes => 2 sheets (Sheet 2 combines Face Details on left + Hole Table on right)
  // - >= 3 active faces OR > 22 holes => Sheet 2 = Face Details grid, Sheet 3+ = Full-width paginated Hole Table (26 rows/sheet)
  const canCombineSheet2 = activeFaces.length > 0 && activeFaces.length <= 2 && holes.length <= 22;
  const ROWS_PER_FULL_TABLE_SHEET = 26;

  let totalSheets = 1;
  if (activeFaces.length > 0) {
    if (canCombineSheet2) {
      totalSheets = 2;
    } else {
      const tableSheets = Math.max(1, Math.ceil(holes.length / ROWS_PER_FULL_TABLE_SHEET));
      totalSheets = 2 + tableSheets;
    }
  }

  const sheets: DrawingSheet[] = [];

  // Sheet 1: Overview
  const sheet1 = renderSheet1Overview(
    params,
    layout,
    holes,
    materialShort,
    meta,
    approxWeightGrams,
    totalSheets,
  );
  sheets.push({
    sheetNumber: 1,
    totalSheets,
    title: 'General Assembly & Orthographic Views',
    svg: sheet1.svg,
    scaleText: sheet1.scaleText,
  });

  if (activeFaces.length > 0 && canCombineSheet2) {
    // Combined Sheet 2: Left half = 1 or 2 face detail panels; Right half = Hole Schedule Table
    const pad = 12;
    const leftW = 552;
    const rightX = WORK_X + pad + leftW + 12;
    const rightW = WORK_W - pad * 2 - leftW - 12; // 532
    const innerH = WORK_H - pad * 2; // 580

    const panelSvgs: string[] = [];
    const panelScales: string[] = [];

    if (activeFaces.length === 1) {
      const faceId = activeFaces[0];
      const res = renderDimensionedFaceDetailPanel(
        faceId,
        layout.faces[faceId],
        holes.filter((h) => h.face === faceId),
        params.wallThickness,
        effFillet,
        WORK_X + pad,
        WORK_Y + pad,
        leftW,
        innerH,
        meta.sheetSize,
      );
      panelSvgs.push(res.svg);
      panelScales.push(res.scaleLabel);
    } else {
      const halfH = (innerH - 10) / 2;
      activeFaces.forEach((faceId, idx) => {
        const res = renderDimensionedFaceDetailPanel(
          faceId,
          layout.faces[faceId],
          holes.filter((h) => h.face === faceId),
          params.wallThickness,
          effFillet,
          WORK_X + pad,
          WORK_Y + pad + idx * (halfH + 10),
          leftW,
          halfH,
          meta.sheetSize,
        );
        panelSvgs.push(res.svg);
        panelScales.push(res.scaleLabel);
      });
    }

    const tableSvg = renderHoleScheduleTable(
      holes,
      rightX,
      WORK_Y + pad,
      rightW,
      `HOLE & CUTOUT COORDINATE TABLE (${holes.length} FEATURES · DATUM = BOTTOM-LEFT)`,
      Math.min(22, Math.max(16, Math.floor((innerH - 50) / Math.max(1, holes.length)))),
    );

    const scaleText =
      panelScales.length === 1 || panelScales.every((sc) => sc === panelScales[0])
        ? panelScales[0]
        : 'VARIES';

    const svg2 = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="${SHEET_W}" height="${SHEET_H}" role="img" aria-label="Electrical Enclosure Engineering Drawing Sheet 2">`,
      svgDefs(),
      renderSheetFrame(),
      panelSvgs.join('\n'),
      tableSvg,
      renderTitleBlock(meta, materialShort, approxWeightGrams, scaleText, 2, totalSheets),
      `</svg>`,
    ].join('\n');

    sheets.push({
      sheetNumber: 2,
      totalSheets,
      title: 'Face Cutout Details & Hole Schedule',
      svg: svg2,
      scaleText,
    });
  } else if (activeFaces.length > 0) {
    // Dedicated Sheet 2: Multi-face detail grid (up to 5 faces)
    const pad = 12;
    const innerW = WORK_W - pad * 2;
    const innerH = WORK_H - pad * 2;
    const panelSvgs: string[] = [];
    const panelScales: string[] = [];

    const cols = activeFaces.length <= 2 ? activeFaces.length : activeFaces.length <= 4 ? 2 : 3;
    const rows = Math.ceil(activeFaces.length / cols);
    const gap = 10;
    const cellW = (innerW - gap * (cols - 1)) / cols;
    const cellH = (innerH - gap * (rows - 1)) / rows;

    activeFaces.forEach((faceId, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const res = renderDimensionedFaceDetailPanel(
        faceId,
        layout.faces[faceId],
        holes.filter((h) => h.face === faceId),
        params.wallThickness,
        effFillet,
        WORK_X + pad + c * (cellW + gap),
        WORK_Y + pad + r * (cellH + gap),
        cellW,
        cellH,
        meta.sheetSize,
      );
      panelSvgs.push(res.svg);
      panelScales.push(res.scaleLabel);
    });

    const scaleText = panelScales.every((sc) => sc === panelScales[0]) ? panelScales[0] : 'VARIES';
    const svg2 = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="${SHEET_W}" height="${SHEET_H}" role="img" aria-label="Electrical Enclosure Engineering Drawing Sheet 2">`,
      svgDefs(),
      renderSheetFrame(),
      panelSvgs.join('\n'),
      renderTitleBlock(meta, materialShort, approxWeightGrams, scaleText, 2, totalSheets),
      `</svg>`,
    ].join('\n');

    sheets.push({
      sheetNumber: 2,
      totalSheets,
      title: 'Face Cutout Details',
      svg: svg2,
      scaleText,
    });

    // Dedicated Sheet 3+: Full-width paginated Hole Coordinate Schedule
    const totalTablePages = Math.max(1, Math.ceil(holes.length / ROWS_PER_FULL_TABLE_SHEET));
    for (let p = 0; p < totalTablePages; p++) {
      const sheetNo = 3 + p;
      const slice = holes.slice(
        p * ROWS_PER_FULL_TABLE_SHEET,
        (p + 1) * ROWS_PER_FULL_TABLE_SHEET,
      );
      const tableTitle =
        totalTablePages > 1
          ? `HOLE & CUTOUT COORDINATE SCHEDULE (PART ${p + 1}/${totalTablePages} · ${holes.length} TOTAL FEATURES · DATUM = FACE BOTTOM-LEFT)`
          : `HOLE & CUTOUT COORDINATE SCHEDULE (${holes.length} TOTAL FEATURES · DATUM = FACE BOTTOM-LEFT)`;
      const tableSvg = renderHoleScheduleTable(
        slice,
        WORK_X + 16,
        WORK_Y + 14,
        WORK_W - 32,
        tableTitle,
        19.5,
      );
      const svgTable = [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="${SHEET_W}" height="${SHEET_H}" role="img" aria-label="Electrical Enclosure Hole Schedule Sheet ${sheetNo}">`,
        svgDefs(),
        renderSheetFrame(),
        tableSvg,
        renderTitleBlock(meta, materialShort, approxWeightGrams, 'NTS', sheetNo, totalSheets),
        `</svg>`,
      ].join('\n');

      sheets.push({
        sheetNumber: sheetNo,
        totalSheets,
        title: totalTablePages > 1 ? `Hole Coordinate Table (${p + 1}/${totalTablePages})` : 'Hole Coordinate Table',
        svg: svgTable,
        scaleText: 'NTS',
      });
    }
  }

  return {
    sheets,
    holes,
    scaleText: sheet1.scaleText,
    approxWeightGrams,
    sheetSize: meta.sheetSize,
  };
}

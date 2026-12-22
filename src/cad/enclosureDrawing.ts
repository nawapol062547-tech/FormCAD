import {
  CABINET_FACE_ORDER,
  DEFAULT_CABINET_EDGE_FILLET_MM,
  MATERIAL_FINISHES,
} from './presets';
import { DEFAULT_DRAWING_LOGO_DATA_URL } from './defaultDrawingLogo';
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
  rear: 'BK',
  left: 'L',
  right: 'R',
  top: 'T',
  bottom: 'B',
};

const FACE_TITLE: Record<CabinetFaceId, string> = {
  front: 'FRONT',
  rear: 'REAR DOOR',
  left: 'LEFT',
  right: 'RIGHT',
  top: 'TOP',
  bottom: 'BOTTOM',
};

const FACE_DATUM_NOTE: Record<
  CabinetFaceId,
  { xAxis: string; yAxis: string; short: string }
> = {
  front: { xAxis: 'from Left Edge', yAxis: 'from Bottom Edge', short: 'Left, Bottom' },
  rear: { xAxis: 'from Left Edge (Rear View)', yAxis: 'from Bottom Edge', short: 'Left, Bottom' },
  right: { xAxis: 'from Front Edge', yAxis: 'from Bottom Edge', short: 'Front, Bottom' },
  left: { xAxis: 'from Rear Body Edge', yAxis: 'from Bottom Edge', short: 'Rear, Bottom' },
  top: { xAxis: 'from Left Edge', yAxis: 'from Front Edge', short: 'Left, Front' },
  bottom: { xAxis: 'from Left Edge', yAxis: 'from Rear Body Edge', short: 'Left, Rear' },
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
    machineName: 'Control Box',
    division: 'Engineering',
    drawnBy: '',
    checkedBy: '',
    approvedBy: '',
    date: `${yyyy}-${mm}-${dd}`,
    hardness: '-',
    finish: MATERIAL_DEFAULT_FINISH[materialId] ?? 'Natural',
    quantity: 1,
    sheetSize: 'A4',
    companyName: '',
    companySubtext: '',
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
      const swLabel =
        h.switchStyle === 'selector'
          ? 'Selector Switch'
          : h.switchStyle === 'emergency'
            ? 'Emergency Stop'
            : 'Push Switch';
      entries.push({
        tag: `${fc}-S${i + 1}`,
        face,
        category: 'switch',
        typeLabel: swLabel,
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
      const fanLabel =
        h.filterStyle === 'air_filter_only'
          ? 'Air Filter Vent'
          : h.filterStyle === 'fan_with_filter'
            ? 'Fan + Air Filter'
            : 'Fan Opening';
      entries.push({
        tag: `${fc}-FN${i + 1}`,
        face,
        category: 'fan',
        typeLabel: fanLabel,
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
      <path d="M0,0 L10,3 L0,6 Z" fill="#111827" />
    </marker>
    <style>
      .cad-font { font-family: "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
      .cad-mono { font-family: "JetBrains Mono", "Consolas", "SFMono-Regular", Menlo, monospace; }
      .tb-label { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 11px; fill: #111111; }
      .tb-val { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 13px; font-weight: 600; fill: #0F172A; }
      .tb-tol { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 10.5px; fill: #111111; }
      .dim-text { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 11px; font-weight: 600; fill: #111827; }
      .dim-text-sm { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 9.5px; font-weight: 600; fill: #111827; }
      .view-title { font-family: Arial, "Helvetica Neue", sans-serif; font-size: 12px; font-weight: 700; fill: #111827; letter-spacing: 0.04em; }
      .tag-text { font-family: "JetBrains Mono", "Consolas", Arial, sans-serif; font-size: 8.5px; font-weight: 700; fill: #111827; }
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

  // Bottom Col 3a: Company Logo Cell (uploaded default logo or user-replaced image, no caption text)
  out.push(`<rect x="${c2 + 1}" y="${y2 + 1}" width="${c3a - c2 - 2}" height="${yEnd - y2 - 2}" fill="#FFFFFF" />`);
  out.push(`<line x1="${c3a}" y1="${y2}" x2="${c3a}" y2="${yEnd}" stroke="#111111" stroke-width="1.6" />`);
  const logoHref =
    meta.customLogoDataUrl && meta.customLogoDataUrl.startsWith('data:image/')
      ? meta.customLogoDataUrl
      : DEFAULT_DRAWING_LOGO_DATA_URL;
  out.push(
    `<image href="${escapeXml(logoHref)}" x="${c2 + 6}" y="${y2 + 4}" width="${c3a - c2 - 12}" height="${yEnd - y2 - 8}" preserveAspectRatio="xMidYMid meet" />`,
  );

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
  const span = Math.abs(x2 - x1);
  const midX = (x1 + x2) / 2;
  if (span < 22) {
    const labelX = Math.max(x1, x2) + 5;
    return `
    <g>
      <line x1="${x1.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x2.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x1.toFixed(1)}" y1="${dimY.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${dimY.toFixed(1)}" stroke="${color}" stroke-width="0.9" />
      <text x="${labelX.toFixed(1)}" y="${(dimY + 3.5).toFixed(1)}" text-anchor="start" class="dim-text">${escapeXml(label)}</text>
    </g>`;
  }
  const textY = dimY - 4;
  return `
    <g>
      <line x1="${x1.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x2.toFixed(1)}" y1="${extStart.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${extEnd.toFixed(1)}" stroke="${color}" stroke-width="0.7" />
      <line x1="${x1.toFixed(1)}" y1="${dimY.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${dimY.toFixed(1)}" stroke="${color}" stroke-width="0.9" marker-start="url(#dim-arrow-start)" marker-end="url(#dim-arrow-end)" />
      <rect x="${(midX - label.length * 3.5 - 3).toFixed(1)}" y="${(textY - 10).toFixed(1)}" width="${(label.length * 7 + 6).toFixed(1)}" height="12" fill="#FFFFFF" opacity="0.95" />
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

interface CalloutPlacementBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  hasLeftVDim?: boolean;
}

/**
 * Checks whether a 2D line segment intersects an axis-aligned rectangle (Liang-Barsky).
 */
function segmentIntersectsBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  box: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - box.x0],
    [dx, box.x1 - x1],
    [-dy, y1 - box.y0],
    [dy, box.y1 - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Draws only the light background fills of cutouts belonging to a given cabinet face.
 * Rendered BEFORE ordinate witness lines so witness lines pass continuously across
 * rectangular and circular cutouts without being visually interrupted.
 */
function renderFaceCutoutFills(
  face: FaceComputedCutouts,
  holesForFace: DrawingHoleEntry[],
  ox: number,
  oy: number,
  scale: number,
): string {
  const halfW = face.faceWidth / 2;
  const halfH = face.faceHeight / 2;
  const toX = (u: number) => ox + (halfW + u) * scale;
  const toY = (v: number) => oy + (halfH - v) * scale;

  const out: string[] = [];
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
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${rx.toFixed(1)}" fill="#F8FAFC" stroke="none" />`,
      );
    } else if (h.diameter) {
      const r = Math.max(1.8, (h.diameter / 2) * scale);
      out.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="#F8FAFC" stroke="none" />`,
      );
    }
  }
  return out.join('\n');
}

/**
 * Draws all cutout outlines, centerlines, tags, and size callouts belonging to a given
 * cabinet face inside a 2D view rectangle spanning [ox, ox + faceW*scale] x [oy, oy + faceH*scale],
 * where +u is right and +v is up. Uses fill="none" so witness lines underneath stay unbroken.
 */
function renderFaceCutouts(
  face: FaceComputedCutouts,
  holesForFace: DrawingHoleEntry[],
  ox: number,
  oy: number,
  scale: number,
  showTags: boolean,
  showSizeLabels: boolean,
  calloutBounds?: CalloutPlacementBounds,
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
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${rx.toFixed(1)}" fill="none" stroke="#111111" stroke-width="1.4" />`,
      );
      // Centerlines
      out.push(
        `<line x1="${(x - 5).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(x + rw + 5).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#64748B" stroke-width="0.6" stroke-dasharray="8,2.5,2,2.5" />`,
      );
      out.push(
        `<line x1="${cx.toFixed(1)}" y1="${(y - 5).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(y + rh + 5).toFixed(1)}" stroke="#64748B" stroke-width="0.6" stroke-dasharray="8,2.5,2,2.5" />`,
      );
      if (showTags) {
        out.push(
          `<text x="${cx.toFixed(1)}" y="${(cy + 3).toFixed(1)}" text-anchor="middle" class="tag-text" paint-order="stroke" stroke="#FFFFFF" stroke-width="2.5">${escapeXml(h.tag)}</text>`,
        );
      }
    } else if (h.diameter) {
      const r = Math.max(1.8, (h.diameter / 2) * scale);
      out.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="#111111" stroke-width="1.35" />`,
      );
      // Center crosshair
      const cl = Math.max(r + 3.5, 5.5);
      out.push(
        `<line x1="${(cx - cl).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(cx + cl).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#64748B" stroke-width="0.55" stroke-dasharray="6,2,1.5,2" />`,
      );
      out.push(
        `<line x1="${cx.toFixed(1)}" y1="${(cy - cl).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + cl).toFixed(1)}" stroke="#64748B" stroke-width="0.55" stroke-dasharray="6,2,1.5,2" />`,
      );
      if (showTags && h.category !== 'fan_bolt') {
        const placeAbove = circleAboveMap.get(h.tag) ?? true;
        const tagY = placeAbove ? cy - r - 4.5 : cy + r + 10.5;
        out.push(
          `<text x="${cx.toFixed(1)}" y="${tagY.toFixed(1)}" text-anchor="middle" class="tag-text" paint-order="stroke" stroke="#FFFFFF" stroke-width="2.5">${escapeXml(h.tag)}</text>`,
        );
      } else if (showTags && h.category === 'fan_bolt' && scale >= 0.65) {
        out.push(
          `<text x="${(cx + r + 2).toFixed(1)}" y="${(cy - 2).toFixed(1)}" font-family="monospace" font-size="6.8" font-weight="700" fill="#111827" paint-order="stroke" stroke="#FFFFFF" stroke-width="2">${escapeXml(h.tag)}</text>`,
        );
      }
    }
  }

  // Standard JIS/ISO circular hole diameter callouts (e.g. "2-Ø22", "Ø76", "4-Ø4.5")
  if (showSizeLabels && circleHoles.length > 0) {
    const faceW = face.faceWidth * scale;
    const faceH = face.faceHeight * scale;

    // Group circular holes by (category, formatted diameter)
    const groups = new Map<string, DrawingHoleEntry[]>();
    for (const h of circleHoles) {
      if (!h.diameter) continue;
      const key = `${h.category}:${fmtMm(h.diameter)}`;
      const list = groups.get(key) ?? [];
      list.push(h);
      groups.set(key, list);
    }

    // Track obstacle boxes (all circles + rects + already-placed callouts)
    const cutoutObstacles: Array<{ tag: string; x0: number; y0: number; x1: number; y1: number }> = [];
    const labelObstacles: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    // Track vertical X witness lines (going UP from holes/rects to oy) and horizontal Y witness lines (going RIGHT to ox + faceW)
    const vWitnessLines: Array<{ x: number; y0: number; y1: number }> = [];
    const hWitnessLines: Array<{ y: number; x0: number; x1: number }> = [];

    for (const h of holesForFace) {
      const cx = toX(h.offsetX);
      const cy = toY(h.offsetY);
      if ((h.category === 'plc' || h.category === 'rect') && h.width && h.height) {
        const hw = (h.width * scale) / 2;
        const hh = (h.height * scale) / 2;
        cutoutObstacles.push({
          tag: h.tag,
          x0: cx - hw - 3,
          y0: cy - hh - 3,
          x1: cx + hw + 3,
          y1: cy + hh + 3,
        });
        vWitnessLines.push({ x: cx - hw, y0: oy, y1: cy - hh });
        vWitnessLines.push({ x: cx + hw, y0: oy, y1: cy - hh });
        hWitnessLines.push({ y: cy - hh, x0: cx + hw, x1: ox + faceW });
        hWitnessLines.push({ y: cy + hh, x0: cx + hw, x1: ox + faceW });
      } else if (h.diameter) {
        const rr = Math.max(2, (h.diameter / 2) * scale) + 3;
        cutoutObstacles.push({
          tag: h.tag,
          x0: cx - rr,
          y0: cy - rr,
          x1: cx + rr,
          y1: cy + rr,
        });
        vWitnessLines.push({ x: cx, y0: oy, y1: cy });
        hWitnessLines.push({ y: cy, x0: cx, x1: ox + faceW });
      }
    }

    const overlapsObstacle = (b: { x0: number; y0: number; x1: number; y1: number }) =>
      cutoutObstacles.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) ||
      labelObstacles.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);

    const countWitnessCrossings = (b: { x0: number; y0: number; x1: number; y1: number }) => {
      let hits = 0;
      for (const vl of vWitnessLines) {
        if (vl.x >= b.x0 - 1.5 && vl.x <= b.x1 + 1.5 && b.y1 >= vl.y0 && b.y0 <= vl.y1) {
          hits++;
        }
      }
      for (const hl of hWitnessLines) {
        if (hl.y >= b.y0 - 1.5 && hl.y <= b.y1 + 1.5 && b.x1 >= hl.x0 && b.x0 <= hl.x1) {
          hits++;
        }
      }
      return hits;
    };

    const crossesOuterWall = (b: { x0: number; y0: number; x1: number; y1: number }) => {
      const m = 4.5;
      const hitsLeft = b.x0 < ox + m && b.x1 > ox - m;
      const hitsRight = b.x0 < ox + faceW + m && b.x1 > ox + faceW - m;
      const hitsTop = b.y0 < oy + m && b.y1 > oy - m;
      const hitsBottom = b.y0 < oy + faceH + m && b.y1 > oy + faceH - m;
      return (hitsLeft ? 1 : 0) + (hitsRight ? 1 : 0) + (hitsTop ? 1 : 0) + (hitsBottom ? 1 : 0);
    };

    const leftClearRight = calloutBounds?.hasLeftVDim ? ox - 44 : ox - 8;
    const leftVDimTextBox = calloutBounds?.hasLeftVDim
      ? { x0: ox - 38, y0: oy + faceH / 2 - 20, x1: ox - 20, y1: oy + faceH / 2 + 20 }
      : null;

    for (const list of groups.values()) {
      const dia = list[0].diameter!;
      const label = list.length > 1 ? `${list.length}-Ø${fmtMm(dia)}` : `Ø${fmtMm(dia)}`;
      // Generous width for JetBrains Mono @ 9.5px so labels never clip or overrun walls
      const labelW = label.length * 6.4 + 6;
      const labelH = 12;

      // Evaluate up to 4 extreme holes (bottom-left, bottom-right, top-left, top-right) as potential anchors
      const extremes = [
        [...list].sort((a, b) => a.yFromBottom - b.yFromBottom || a.xFromLeft - b.xFromLeft)[0],
        [...list].sort((a, b) => a.yFromBottom - b.yFromBottom || b.xFromLeft - a.xFromLeft)[0],
        [...list].sort((a, b) => b.yFromBottom - a.yFromBottom || a.xFromLeft - b.xFromLeft)[0],
        [...list].sort((a, b) => b.yFromBottom - a.yFromBottom || b.xFromLeft - a.xFromLeft)[0],
      ];
      const seenTags = new Set<string>();
      const anchorPool: DrawingHoleEntry[] = [];
      for (const item of extremes) {
        if (item && !seenTags.has(item.tag)) {
          seenTags.add(item.tag);
          anchorPool.push(item);
        }
      }

      const diag = Math.SQRT1_2;
      const steepX = 0.38;
      const steepY = 0.925;
      const shallowX = 0.85;
      const shallowY = 0.52;

      interface CalloutCandidate {
        anchorTag: string;
        isExteriorLeft: boolean;
        rimX: number;
        rimY: number;
        kneeX: number;
        kneeY: number;
        shelfEndX: number;
        textX: number;
        textAnchor: 'start' | 'end';
        box: { x0: number; y0: number; x1: number; y1: number };
      }

      const candidates: CalloutCandidate[] = [];

      // Strictly obtuse interior leader elbows (sign(dx) === sign(shelfDir)) so the stem NEVER crosses its own text
      const specs: Array<[number, number, number, number, -1 | 1]> = [
        [-diag, diag, -9, 13, -1],
        [diag, diag, 9, 13, 1],
        [-steepX, steepY, -5, 13, -1],
        [steepX, steepY, 5, 13, 1],
        [-steepX, steepY, -6, 24, -1],
        [steepX, steepY, 6, 24, 1],
        [-diag, -diag, -9, -13, -1],
        [diag, -diag, 9, -13, 1],
        [-steepX, -steepY, -5, -14, -1],
        [steepX, -steepY, 5, -14, 1],
        [-diag, -diag, -10, -24, -1],
        [diag, -diag, 10, -24, 1],
        [-shallowX, -shallowY, -12, -8, -1],
        [shallowX, -shallowY, 12, -8, 1],
        [-shallowX, shallowY, -12, 9, -1],
        [shallowX, shallowY, 12, 9, 1],
      ];

      for (const anchor of anchorPool) {
        const cx = toX(anchor.offsetX);
        const cy = toY(anchor.offsetY);
        const r = Math.max(1.8, (dia / 2) * scale);

        for (const [ux, uy, dx, dy, shelfDir] of specs) {
          const rimX = cx + ux * r;
          const rimY = cy + uy * r;
          const kneeX = rimX + dx;
          const kneeY = rimY + dy;
          const shelfEndX = kneeX + shelfDir * labelW;
          const x0 = Math.min(kneeX, shelfEndX);
          const x1 = Math.max(kneeX, shelfEndX);
          const y0 = kneeY - labelH;
          const y1 = kneeY + 1.5;
          candidates.push({
            anchorTag: anchor.tag,
            isExteriorLeft: false,
            rimX,
            rimY,
            kneeX,
            kneeY,
            shelfEndX,
            textX: shelfDir < 0 ? kneeX - 2.5 : kneeX + 2.5,
            textAnchor: shelfDir < 0 ? 'end' : 'start',
            box: { x0, y0, x1, y1 },
          });
        }

        // Clean exterior-left candidates (routed cleanly outside the left wall & past any left VDim)
        if (calloutBounds && leftClearRight - labelW >= calloutBounds.minX + 2) {
          const extOffsets = [0, -14, 14, -26, 26, -38, 38];
          for (const dyOff of extOffsets) {
            const kneeX = leftClearRight;
            const kneeY = clampNum(
              cy + dyOff,
              Math.max(calloutBounds.minY + labelH + 2, oy + labelH + 2),
              Math.min(calloutBounds.maxY - 4, oy + faceH - 2),
            );
            const vx = kneeX - cx;
            const vy = kneeY - cy;
            const dist = Math.hypot(vx, vy) || 1;
            const rimX = cx + (vx / dist) * r;
            const rimY = cy + (vy / dist) * r;
            const shelfEndX = kneeX - labelW;
            candidates.push({
              anchorTag: anchor.tag,
              isExteriorLeft: true,
              rimX,
              rimY,
              kneeX,
              kneeY,
              shelfEndX,
              textX: kneeX - 2.5,
              textAnchor: 'end',
              box: { x0: shelfEndX, y0: kneeY - labelH, x1: kneeX, y1: kneeY + 1.5 },
            });
          }
        }
      }

      // Score candidates: strictly prevent overlapping walls, holes, labels, or overall dims
      const pad = 5;
      let best = candidates[0];
      let bestScore = Infinity;
      for (const cand of candidates) {
        let score = 0;
        if (overlapsObstacle(cand.box)) score += 1000;
        score += crossesOuterWall(cand.box) * 800;

        // Check if leader stem crosses another hole/cutout or the left vertical dimension text
        const stemHitsOther = cutoutObstacles.some(
          (o) =>
            o.tag !== cand.anchorTag &&
            segmentIntersectsBox(cand.rimX, cand.rimY, cand.kneeX, cand.kneeY, o),
        );
        if (stemHitsOther) score += 180;
        if (
          leftVDimTextBox &&
          segmentIntersectsBox(cand.rimX, cand.rimY, cand.kneeX, cand.kneeY, leftVDimTextBox)
        ) {
          score += 260;
        }

        if (cand.isExteriorLeft) {
          // Slight preference for clean interior when an obstacle-free interior spot exists
          score += 32;
          // Prefer shorter vertical deflection on exterior-left leaders
          score += Math.abs(cand.kneeY - cand.rimY) * 0.4;
          if (calloutBounds) {
            if (
              cand.box.x0 < calloutBounds.minX + 1 ||
              cand.box.x1 > leftClearRight + 0.5 ||
              cand.box.y0 < calloutBounds.minY + 2 ||
              cand.box.y1 > calloutBounds.maxY - 2
            ) {
              score += 1500;
            }
          }
        } else {
          score += countWitnessCrossings(cand.box) * 55;
          const outLeft = Math.max(0, ox + pad - cand.box.x0);
          const outRight = Math.max(0, cand.box.x1 - (ox + faceW - pad));
          const outTop = Math.max(0, oy + pad - cand.box.y0);
          const outBottom = Math.max(0, cand.box.y1 - (oy + faceH - pad));
          if (outLeft > 0 || outRight > 0 || outTop > 0 || outBottom > 0) {
            // Never let an "interior" candidate protrude across top/right/bottom/left walls
            score += 700 + (outLeft + outRight + outTop + outBottom) * 12;
          }
        }

        if (score < bestScore) {
          bestScore = score;
          best = cand;
        }
      }

      labelObstacles.push({
        x0: best.box.x0 - 2.5,
        y0: best.box.y0 - 2.5,
        x1: best.box.x1 + 2.5,
        y1: best.box.y1 + 2.5,
      });

      const bgX = best.box.x0;
      const bgY = best.kneeY - labelH + 0.5;
      const bgW = best.box.x1 - best.box.x0;
      out.push(`
        <g>
          <rect x="${bgX.toFixed(1)}" y="${bgY.toFixed(1)}" width="${bgW.toFixed(1)}" height="${(labelH - 1).toFixed(1)}" rx="1.5" fill="#FFFFFF" />
          <polyline points="${best.shelfEndX.toFixed(1)},${best.kneeY.toFixed(1)} ${best.kneeX.toFixed(1)},${best.kneeY.toFixed(1)} ${best.rimX.toFixed(1)},${best.rimY.toFixed(1)}" fill="none" stroke="#111827" stroke-width="0.75" marker-end="url(#dim-arrow-end)" />
          <text x="${best.textX.toFixed(1)}" y="${(best.kneeY - 2.5).toFixed(1)}" text-anchor="${best.textAnchor}" class="dim-text-sm">${escapeXml(label)}</text>
        </g>
      `);
    }
  }

  return out.join('\n');
}

/**
 * Distributes 1D ordinate label positions with uniform minimum gap (used for Y axis).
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
 * Width-aware symmetric 1D spreader for horizontal ordinate labels so monospace
 * labels of varying lengths (e.g. "0", "103.5", "131", "225.8") never collide.
 */
function spreadVariablePositions(
  raw: number[],
  widths: number[],
  padGap: number,
  minBound: number,
  maxBound: number,
): { placed: number[]; hasOverlap: boolean } {
  const n = raw.length;
  if (n === 0) return { placed: [], hasOverlap: false };
  const placed = [...raw];
  const minLeft = minBound + widths[0] / 2;
  const maxRight = maxBound - widths[n - 1] / 2;

  // Iterative symmetric push-apart relaxation keeps clusters centered over their witness lines
  for (let iter = 0; iter < 32; iter++) {
    let moved = false;
    for (let i = 1; i < n; i++) {
      const req = (widths[i - 1] + widths[i]) / 2 + padGap;
      const dist = placed[i] - placed[i - 1];
      if (dist < req - 0.05) {
        const push = (req - dist) / 2;
        placed[i - 1] -= push;
        placed[i] += push;
        moved = true;
      }
    }
    if (placed[0] < minLeft) {
      placed[0] = minLeft;
      moved = true;
    }
    if (placed[n - 1] > maxRight) {
      placed[n - 1] = maxRight;
      moved = true;
    }
    if (!moved) break;
  }

  // Final deterministic forward + backward pass to enforce strict minimum separation
  placed[0] = Math.max(minLeft, placed[0]);
  for (let i = 1; i < n; i++) {
    const req = (widths[i - 1] + widths[i]) / 2 + padGap;
    if (placed[i] - placed[i - 1] < req) {
      placed[i] = placed[i - 1] + req;
    }
  }
  if (placed[n - 1] > maxRight) {
    placed[n - 1] = maxRight;
    for (let i = n - 2; i >= 0; i--) {
      const req = (widths[i] + widths[i + 1]) / 2 + padGap;
      if (placed[i + 1] - placed[i] < req) {
        placed[i] = placed[i + 1] - req;
      }
    }
  }
  if (placed[0] < minLeft) {
    const shift = minLeft - placed[0];
    for (let i = 0; i < n; i++) {
      placed[i] += shift;
    }
  }

  let hasOverlap = false;
  for (let i = 1; i < n; i++) {
    const req = (widths[i - 1] + widths[i]) / 2 + padGap * 0.7;
    if (placed[i] - placed[i - 1] < req - 0.5 || placed[i] + widths[i] / 2 > maxBound + 1) {
      hasOverlap = true;
      break;
    }
  }
  return { placed, hasOverlap };
}

/**
 * Renders ordinate dimensions starting from 0 at the face's left/bottom outer edges:
 * - Horizontal (top edge, left -> right): 0 -> circular hole centers & rectangular cutout left/right edges
 * - Vertical (right edge, bottom -> top): 0 -> circular hole centers & rectangular cutout bottom/top edges
 * Witness lines extend directly from each hole center or cutout edge to its ordinate label.
 */
function renderFaceEdgeOrdinates(
  face: FaceComputedCutouts,
  holesForFace: DrawingHoleEntry[],
  ox: number,
  oy: number,
  scale: number,
  opts: {
    minXBound: number;
    maxXBound: number;
    minYBound: number;
    maxYBound: number;
    topOffset?: number;
    rightStartX?: number;
  },
): string {
  const drawW = face.faceWidth * scale;
  const drawH = face.faceHeight * scale;
  const out: string[] = [];

  // Unique X ordinate targets (left -> right): 0 + rect left/right edges + circle centers
  // Track the furthest (bottom-most) screen Y so the witness line reaches every hole on that X
  const uniqueXMap = new Map<string, { val: number; targetScreenY: number }>();
  const addX = (val: number, targetScreenY: number) => {
    const clamped = Math.max(0, Math.min(face.faceWidth, val));
    const key = fmtMm(clamped);
    const existing = uniqueXMap.get(key);
    if (!existing) {
      uniqueXMap.set(key, { val: clamped, targetScreenY });
    } else if (targetScreenY > existing.targetScreenY) {
      existing.targetScreenY = targetScreenY;
    }
  };
  addX(0, oy);
  for (const h of holesForFace) {
    const cy = oy + (face.faceHeight - h.yFromBottom) * scale;
    if ((h.category === 'plc' || h.category === 'rect') && h.width && h.height) {
      const topEdgeY = cy - (h.height / 2) * scale;
      addX(h.xFromLeft - h.width / 2, topEdgeY);
      addX(h.xFromLeft + h.width / 2, topEdgeY);
    } else {
      addX(h.xFromLeft, cy);
    }
  }
  const sortedX = Array.from(uniqueXMap.values()).sort((a, b) => a.val - b.val);
  const rawPxX = sortedX.map((e) => ox + e.val * scale);
  // Generous monospace width (6.5px/char for JetBrains Mono @ 9.5px) + 7px clearance between labels
  const labelWidthsX = sortedX.map((e) => Math.max(10, fmtMm(e.val).length * 6.5));
  const singleRow = spreadVariablePositions(rawPxX, labelWidthsX, 7.5, opts.minXBound, opts.maxXBound);

  const topOff = opts.topOffset ?? 0;
  const ordTopY0 = oy - 4 - topOff;
  const ordTopKneeY = oy - 14 - topOff;
  const ordTopLabelY = oy - 25 - topOff;

  let placedPxX = singleRow.placed;
  let tierY = sortedX.map(() => ordTopLabelY);

  // If dense X ordinates cannot fit on a single row within bounds, stagger into 2 crisp horizontal tiers
  if (singleRow.hasOverlap && sortedX.length >= 3) {
    const evenIdx: number[] = [];
    const oddIdx: number[] = [];
    sortedX.forEach((_, i) => (i % 2 === 0 ? evenIdx.push(i) : oddIdx.push(i)));
    const evenSpread = spreadVariablePositions(
      evenIdx.map((i) => rawPxX[i]),
      evenIdx.map((i) => labelWidthsX[i]),
      7.5,
      opts.minXBound,
      opts.maxXBound,
    );
    const oddSpread = spreadVariablePositions(
      oddIdx.map((i) => rawPxX[i]),
      oddIdx.map((i) => labelWidthsX[i]),
      7.5,
      opts.minXBound,
      opts.maxXBound,
    );
    placedPxX = new Array(sortedX.length);
    tierY = new Array(sortedX.length);
    evenIdx.forEach((origIdx, k) => {
      placedPxX[origIdx] = evenSpread.placed[k];
      tierY[origIdx] = ordTopLabelY;
    });
    oddIdx.forEach((origIdx, k) => {
      placedPxX[origIdx] = oddSpread.placed[k];
      tierY[origIdx] = ordTopLabelY - 12.5;
    });
  }

  sortedX.forEach((entry, idx) => {
    const rx = rawPxX[idx];
    const px = placedPxX[idx];
    const ly = tierY[idx];
    // Extend thin witness line directly from the hole center / rect edge up to the ordinate line
    if (entry.targetScreenY > ordTopY0) {
      out.push(
        `<line x1="${rx.toFixed(1)}" y1="${entry.targetScreenY.toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ordTopY0.toFixed(1)}" stroke="#64748B" stroke-width="0.6" />`,
      );
    }
    out.push(
      `<polyline points="${rx.toFixed(1)},${ordTopY0.toFixed(1)} ${rx.toFixed(1)},${ordTopKneeY.toFixed(1)} ${px.toFixed(1)},${(ly + 3).toFixed(1)}" fill="none" stroke="#111827" stroke-width="0.75" />`,
    );
    out.push(
      `<text x="${px.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" class="dim-text-sm">${fmtMm(entry.val)}</text>`,
    );
  });

  // Unique Y ordinate targets (bottom -> top): 0 + rect bottom/top edges + circle centers
  // Track the furthest (left-most) screen X so the witness line reaches every hole on that Y
  const uniqueYMap = new Map<string, { val: number; targetScreenX: number }>();
  const addY = (val: number, targetScreenX: number) => {
    const clamped = Math.max(0, Math.min(face.faceHeight, val));
    const key = fmtMm(clamped);
    const existing = uniqueYMap.get(key);
    if (!existing) {
      uniqueYMap.set(key, { val: clamped, targetScreenX });
    } else if (targetScreenX < existing.targetScreenX) {
      existing.targetScreenX = targetScreenX;
    }
  };
  addY(0, ox + drawW);
  for (const h of holesForFace) {
    const cx = ox + h.xFromLeft * scale;
    if ((h.category === 'plc' || h.category === 'rect') && h.width && h.height) {
      const rightEdgeX = cx + (h.width / 2) * scale;
      addY(h.yFromBottom - h.height / 2, rightEdgeX);
      addY(h.yFromBottom + h.height / 2, rightEdgeX);
    } else {
      addY(h.yFromBottom, cx);
    }
  }
  // Sort top-to-bottom in SVG screen space (largest yFromBottom first)
  const sortedY = Array.from(uniqueYMap.values()).sort((a, b) => b.val - a.val);
  const rawPxY = sortedY.map((e) => oy + (face.faceHeight - e.val) * scale);
  const placedPxY = spreadPositions(rawPxY, 14.5, opts.minYBound, opts.maxYBound);

  const rightBaseX = opts.rightStartX ?? ox + drawW;
  const ordRightX0 = rightBaseX + 4;
  const ordRightKneeX = rightBaseX + 15;
  const ordRightLabelX = rightBaseX + 26;
  sortedY.forEach((entry, idx) => {
    const ry = rawPxY[idx];
    const py = placedPxY[idx];
    // Extend thin witness line directly from the hole center / rect edge right to the ordinate line
    if (entry.targetScreenX < ordRightX0) {
      out.push(
        `<line x1="${entry.targetScreenX.toFixed(1)}" y1="${ry.toFixed(1)}" x2="${ordRightX0.toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#64748B" stroke-width="0.6" />`,
      );
    }
    out.push(
      `<polyline points="${ordRightX0.toFixed(1)},${ry.toFixed(1)} ${ordRightKneeX.toFixed(1)},${ry.toFixed(1)} ${(ordRightLabelX - 3).toFixed(1)},${py.toFixed(1)}" fill="none" stroke="#111827" stroke-width="0.75" />`,
    );
    out.push(
      `<text x="${ordRightLabelX.toFixed(1)}" y="${(py + 3.2).toFixed(1)}" class="dim-text-sm">${fmtMm(entry.val)}</text>`,
    );
  });

  return out.join('\n');
}

/**
 * Renders Sheet 1: Clean Full-Width Third-Angle Orthographic Assembly (Top, Front, Right Side Views)
 * with non-redundant Overall Cabinet Dimensions, Sheet Thickness, Bend Radius, and Edge-to-Hole/Cutout Ordinates.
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

  // Full-width orthographic workspace (no right sidebar boxes)
  const orthoLeft = WORK_X + 76;
  const orthoRight = WORK_X + WORK_W - 86;
  const orthoTop = WORK_Y + 40;
  const orthoBottom = TB_Y - 46;
  const viewGapX = 118;
  const viewGapY = 84;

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
  const topX = originX;
  const topY = originY;
  const frontX = originX;
  const frontY = originY + dw + viewGapY;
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
  // Non-redundant: shows overall Depth (D) only (Width W is on Front; bodyD & doorT are on Right Side)
  const hasRearDoor = layout.hasRearDoor;
  const topBodyY = hasRearDoor ? topY + doorPx + gapPx : topY;
  body.push(`<g id="view-top">`);
  if (hasRearDoor) {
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
  }
  body.push(
    `<rect x="${topX.toFixed(1)}" y="${topBodyY.toFixed(1)}" width="${fw.toFixed(1)}" height="${bodyPx.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  body.push(
    `<polyline points="${(topX + tPx).toFixed(1)},${topBodyY.toFixed(1)} ${(topX + tPx).toFixed(1)},${(topBodyY + bodyPx - tPx).toFixed(1)} ${(topX + fw - tPx).toFixed(1)},${(topBodyY + bodyPx - tPx).toFixed(1)} ${(topX + fw - tPx).toFixed(1)},${topBodyY.toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  if (topHoles.length > 0) {
    body.push(renderFaceCutoutFills(layout.faces.top, topHoles, topX, topBodyY, s));
  }
  body.push(
    renderFaceCutouts(layout.faces.top, topHoles, topX, topBodyY, s, false, true, {
      minX: WORK_X + 8,
      maxX: WORK_X + WORK_W - 8,
      minY: WORK_Y + 8,
      maxY: topY + dw - 4,
      hasLeftVDim: true,
    }),
  );
  body.push(renderVDim(topY, topY + dw, topX, topX - 24, fmtMm(D)));
  body.push(
    `<text x="${(topX + fw / 2).toFixed(1)}" y="${(topY + dw + 16).toFixed(1)}" text-anchor="middle" class="view-title">TOP VIEW</text>`,
  );
  body.push(`</g>`);

  // ================= 2. FRONT VIEW =================
  // Non-redundant: shows overall Width (W), Height (H), thickness t + bend R, and Front cutout ordinates
  body.push(`<g id="view-front">`);
  body.push(
    `<rect x="${frontX.toFixed(1)}" y="${frontY.toFixed(1)}" width="${fw.toFixed(1)}" height="${fh.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  body.push(
    `<rect x="${(frontX + tPx).toFixed(1)}" y="${(frontY + tPx).toFixed(1)}" width="${(fw - 2 * tPx).toFixed(1)}" height="${(fh - 2 * tPx).toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  if (frontHoles.length > 0) {
    body.push(renderFaceCutoutFills(layout.faces.front, frontHoles, frontX, frontY, s));
    body.push(
      renderFaceEdgeOrdinates(layout.faces.front, frontHoles, frontX, frontY, s, {
        minXBound: WORK_X + 20,
        maxXBound: rightX - 24,
        minYBound: frontY - 8,
        maxYBound: frontY + fh + 8,
      }),
    );
  }
  body.push(
    renderFaceCutouts(layout.faces.front, frontHoles, frontX, frontY, s, false, true, {
      minX: WORK_X + 8,
      maxX: rightX - 20,
      minY: frontY + 4,
      maxY: frontY + fh - 4,
      hasLeftVDim: true,
    }),
  );
  body.push(renderHDim(frontX, frontX + fw, frontY + fh, frontY + fh + 22, fmtMm(W)));
  body.push(renderVDim(frontY, frontY + fh, frontX, frontX - 24, fmtMm(H)));
  // Wall thickness & Bend radius leader callout at top-left of Front View
  const callX = frontX + tPx;
  const callY = frontY + 12;
  body.push(`
    <g>
      <polyline points="${callX.toFixed(1)},${callY.toFixed(1)} ${(frontX - 10).toFixed(1)},${(frontY - 12).toFixed(1)} ${(frontX - 58).toFixed(1)},${(frontY - 12).toFixed(1)}" fill="none" stroke="#111827" stroke-width="0.85" />
      <circle cx="${callX.toFixed(1)}" cy="${callY.toFixed(1)}" r="1.8" fill="#111827" />
      <text x="${(frontX - 60).toFixed(1)}" y="${(frontY - 15).toFixed(1)}" text-anchor="end" class="dim-text-sm">t=${fmtMm(t)} mm · R${fmtMm(effR)}</text>
    </g>
  `);
  body.push(
    `<text x="${(frontX + fw / 2).toFixed(1)}" y="${(frontY + fh + 38).toFixed(1)}" text-anchor="middle" class="view-title">FRONT VIEW</text>`,
  );
  body.push(`</g>`);

  // ================= 3. RIGHT SIDE VIEW =================
  // Non-redundant: shows Body Depth (bodyD) & Door Thickness (doorT) along bottom + Right cutout ordinates along top/right
  body.push(`<g id="view-right">`);
  body.push(
    `<rect x="${rightX.toFixed(1)}" y="${rightY.toFixed(1)}" width="${bodyPx.toFixed(1)}" height="${fh.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  body.push(
    `<polyline points="${(rightX + bodyPx).toFixed(1)},${(rightY + tPx).toFixed(1)} ${(rightX + tPx).toFixed(1)},${(rightY + tPx).toFixed(1)} ${(rightX + tPx).toFixed(1)},${(rightY + fh - tPx).toFixed(1)} ${(rightX + bodyPx).toFixed(1)},${(rightY + fh - tPx).toFixed(1)}" fill="none" stroke="#475569" stroke-width="0.85" stroke-dasharray="4,2.5" />`,
  );
  const rDoorX = rightX + bodyPx + gapPx;
  if (hasRearDoor) {
    body.push(
      `<rect x="${rDoorX.toFixed(1)}" y="${rightY.toFixed(1)}" width="${doorPx.toFixed(1)}" height="${fh.toFixed(1)}" fill="#F8FAFC" stroke="#111111" stroke-width="1.4" />`,
    );
  }
  if (rightHoles.length > 0) {
    body.push(renderFaceCutoutFills(layout.faces.right, rightHoles, rightX, rightY, s));
    body.push(
      renderFaceEdgeOrdinates(layout.faces.right, rightHoles, rightX, rightY, s, {
        minXBound: rightX - 18,
        maxXBound: WORK_X + WORK_W - 24,
        minYBound: rightY - 8,
        maxYBound: rightY + fh + 8,
        topOffset: 0,
        rightStartX: hasRearDoor ? rightX + dw : rightX + bodyPx,
      }),
    );
  }
  body.push(
    renderFaceCutouts(layout.faces.right, rightHoles, rightX, rightY, s, false, true, {
      minX: frontX + fw + 54,
      maxX: WORK_X + WORK_W - 12,
      minY: rightY + 4,
      maxY: rightY + fh - 4,
      hasLeftVDim: false,
    }),
  );
  body.push(renderHDim(rightX, rightX + bodyPx, rightY + fh, rightY + fh + 22, fmtMm(bodyD)));
  if (hasRearDoor) {
    body.push(renderHDim(rDoorX, rDoorX + doorPx, rightY + fh, rightY + fh + 22, fmtMm(doorT)));
  }
  body.push(
    `<text x="${(rightX + (hasRearDoor ? dw : bodyPx) / 2).toFixed(1)}" y="${(rightY + fh + 38).toFixed(1)}" text-anchor="middle" class="view-title">RIGHT SIDE VIEW</text>`,
  );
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
 * - Exact X ordinate dimensions along top edge (0 -> circle centers & rect left/right edges)
 * - Exact Y ordinate dimensions along right edge (0 -> circle centers & rect bottom/top edges)
 * - Overall face width & height + wall thickness t dashed line
 * - Cutout shapes, centerlines, and size labels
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
  isDoubleDoor = false,
): { svg: string; scaleLabel: string } {
  const padLeft = 64;
  const padRight = 84;
  const padTop = 86;
  const padBottom = 52;

  const availW = Math.max(80, boxW - padLeft - padRight);
  const availH = Math.max(80, boxH - padTop - padBottom);
  const scaleInfo = pickStandardScale(face.faceWidth, face.faceHeight, availW, availH, sheetSize);
  const s = scaleInfo.pxPerModelMm;

  const drawW = face.faceWidth * s;
  const drawH = face.faceHeight * s;
  const ox = boxX + padLeft + (availW - drawW) / 2;
  const oy = boxY + padTop + (availH - drawH) / 2;
  const tPx = Math.max(1.2, wallThickness * s);
  const rPx = faceId === 'front' || faceId === 'rear' ? edgeFillet * s : 0;

  const out: string[] = [];

  // Panel subtle border & responsive two-line header (never overflows narrow 2/3-col cards)
  const titleText =
    boxW < 400
      ? `${FACE_TITLE[faceId]} (${FACE_CODE[faceId]}) — ${scaleInfo.label}`
      : `${FACE_TITLE[faceId]} ${faceId === 'rear' ? 'DETAIL' : 'FACE DETAIL'} (${FACE_CODE[faceId]}) — SCALE ${scaleInfo.label}`;
  const subtitleText =
    boxW < 460
      ? `t=${fmtMm(wallThickness)} mm · Datum (0,0): Bottom-Left (${FACE_DATUM_NOTE[faceId].short})`
      : `t=${fmtMm(wallThickness)} mm · Datum (0,0) = Bottom-Left (${FACE_DATUM_NOTE[faceId].xAxis}, ${FACE_DATUM_NOTE[faceId].yAxis})`;
  const subtitleFontSize = boxW < 460 ? '9.2' : '10';

  out.push(
    `<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9" />`,
  );
  out.push(
    `<text x="${(boxX + 10).toFixed(1)}" y="${(boxY + 16).toFixed(1)}" class="view-title">${escapeXml(titleText)}</text>`,
  );
  out.push(
    `<text x="${(boxX + 10).toFixed(1)}" y="${(boxY + 29).toFixed(1)}" font-family="Arial, Helvetica Neue, sans-serif" font-size="${subtitleFontSize}" fill="#475569">${escapeXml(subtitleText)}</text>`,
  );

  // Outer face outline
  out.push(
    `<rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${drawW.toFixed(1)}" height="${drawH.toFixed(1)}" rx="${rPx.toFixed(1)}" ry="${rPx.toFixed(1)}" fill="#FFFFFF" stroke="#111111" stroke-width="1.8" />`,
  );
  // Double-door vertical center seam indicator on Rear Door Detail
  if (faceId === 'rear' && isDoubleDoor) {
    const midX = ox + drawW / 2;
    out.push(
      `<line id="rear-door-center-seam" x1="${midX.toFixed(1)}" y1="${oy.toFixed(1)}" x2="${midX.toFixed(1)}" y2="${(oy + drawH).toFixed(1)}" stroke="#111111" stroke-width="1.2" stroke-dasharray="6,3" />`,
    );
  }
  // Inner wall thickness dashed boundary
  out.push(
    `<rect x="${(ox + tPx).toFixed(1)}" y="${(oy + tPx).toFixed(1)}" width="${Math.max(4, drawW - 2 * tPx).toFixed(1)}" height="${Math.max(4, drawH - 2 * tPx).toFixed(1)}" fill="none" stroke="#64748B" stroke-width="0.8" stroke-dasharray="4,2.5" />`,
  );

  // Light cutout background fills rendered underneath ordinate witness lines so witness lines stay unbroken
  out.push(renderFaceCutoutFills(face, holesForFace, ox, oy, s));

  // Edge-to-center (circles) and edge-to-edge (rects) ordinate dimensions rendered on top of cutout fills
  out.push(
    renderFaceEdgeOrdinates(face, holesForFace, ox, oy, s, {
      minXBound: boxX + 16,
      maxXBound: boxX + boxW - 16,
      minYBound: boxY + 38,
      maxYBound: boxY + boxH - 14,
    }),
  );

  // Render cutout strokes, centerlines, and size labels on top of witness lines
  out.push(
    renderFaceCutouts(face, holesForFace, ox, oy, s, false, true, {
      minX: boxX + 6,
      maxX: boxX + boxW - 6,
      minY: boxY + 36,
      maxY: boxY + boxH - 28,
      hasLeftVDim: true,
    }),
  );

  // Overall face width (bottom) & height (left)
  out.push(renderHDim(ox, ox + drawW, oy + drawH, oy + drawH + 24, fmtMm(face.faceWidth)));
  out.push(renderVDim(oy, oy + drawH, ox, ox - 24, fmtMm(face.faceHeight)));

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
      const extraFill = cIdx === 0 ? ' fill="#111827" font-weight="700"' : '';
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
        layout.isDoubleDoor,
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
          layout.isDoubleDoor,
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
    // Dedicated Sheet 2: Multi-face detail grid (up to 6 faces)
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
        layout.isDoubleDoor,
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

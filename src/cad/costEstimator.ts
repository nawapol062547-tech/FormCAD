import type {
  CabinetCostEstimate,
  EnclosureComputedLayout,
  EnclosureParams,
  MaterialFinishId,
} from './types';

const SHEET_MATERIAL_RATE_THB_PER_KG: Record<'a5052' | 'sus304' | 'ss400', number> = {
  a5052: 185,
  sus304: 165,
  ss400: 52,
};

const LASER_MATERIAL_FACTOR: Record<'a5052' | 'sus304' | 'ss400', number> = {
  a5052: 1.15,
  sus304: 1.25,
  ss400: 1.0,
};

/**
 * Formats Thai Baht currency cleanly with thousands separators (e.g. "฿2,050").
 */
export function formatThb(amount: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  return `฿${safe.toLocaleString('en-US')}`;
}

/**
 * Preliminary fabrication cost estimate for the electrical cabinet sheet-metal body ONLY
 * (excludes PLC, switches, fans, hinges, handles, locks, gaskets, and electrical wiring).
 */
export function estimateCabinetCost(
  params: EnclosureParams,
  layout: EnclosureComputedLayout,
  materialId: MaterialFinishId = 'a5052',
): CabinetCostEstimate {
  const matKey: 'a5052' | 'sus304' | 'ss400' =
    materialId === 'sus304' || materialId === 'ss400' ? materialId : 'a5052';

  const t = Math.max(0.8, params.wallThickness);
  const includesDoor = Boolean(layout.hasRearDoor && params.includeRearCoverInExport);
  const isDoubleDoor = layout.isDoubleDoor;

  // 1. Sheet metal raw material cost (includes 22% nesting & corner-relief scrap allowance)
  const scrapFactor = 1.22;
  const grossMassKg = Math.max(0, layout.massKg) * scrapFactor;
  const rawMaterialCost = Math.max(
    120,
    grossMassKg * SHEET_MATERIAL_RATE_THB_PER_KG[matKey],
  );

  // 2. CNC Laser cutting cost (outer flat blank + all cutouts across 5 faces)
  const thicknessFactor = 1 + Math.max(0, t - 2.0) * 0.12;
  const matLaserFactor = LASER_MATERIAL_FACTOR[matKey];

  const doorLeafW = isDoubleDoor ? Math.max(20, (params.width - 2) / 2) : params.width;
  const doorLeafCount = isDoubleDoor ? 2 : 1;
  const outerBlankMeters =
    (2 * (params.width + params.height) + 4 * layout.bodyDepth) / 1000 +
    (includesDoor ? (doorLeafCount * 2 * (doorLeafW + params.height)) / 1000 : 0);

  const cutoutFee =
    (layout.totalPlcCount + layout.totalRectCount) * 45 +
    layout.totalFanCount * 55 +
    layout.totalSwitchCount * 18 +
    layout.totalCableCount * 15;

  const rawLaserCost =
    (220 + outerBlankMeters * 38 + cutoutFee) * matLaserFactor * thicknessFactor;

  // 3. Press-brake sheet bending, corner welding/grinding, and surface finishing (cabinet only)
  const bodyBendCount = 12; // 4 main body folds + 4 rear flush folds + 4 sealing lip returns
  const doorBendCount = includesDoor ? (isDoubleDoor ? 8 : 4) : 0;
  const bendRatePerBend = 24 * (1 + Math.max(0, t - 2.0) * 0.14);
  const bendingCost = (bodyBendCount + doorBendCount) * bendRatePerBend;

  const weldingGrindingCost = includesDoor
    ? isDoubleDoor
      ? 460
      : 280
    : 190;

  const surfaceAreaM2 = Math.max(0, layout.surfaceAreaCm2) / 10000;
  const finishingCost =
    matKey === 'ss400'
      ? Math.max(220, surfaceAreaM2 * 380) // powder coat for carbon steel
      : Math.max(120, surfaceAreaM2 * 180); // deburr / hairline finish for A5052 & SUS304

  const rawFabCost = bendingCost + weldingGrindingCost + finishingCost;

  const materialCostThb = Math.round(rawMaterialCost / 10) * 10;
  const laserCostThb = Math.round(rawLaserCost / 10) * 10;
  const fabricationCostThb = Math.round(rawFabCost / 10) * 10;
  const totalThb = materialCostThb + laserCostThb + fabricationCostThb;
  const minThb = Math.round((totalThb * 0.9) / 10) * 10;
  const maxThb = Math.round((totalThb * 1.1) / 10) * 10;

  const totalCutoutFeatures =
    layout.totalPlcCount +
    layout.totalRectCount +
    layout.totalFanCount +
    layout.totalSwitchCount +
    layout.totalCableCount;

  return {
    materialCostThb,
    laserCostThb,
    fabricationCostThb,
    totalThb,
    minThb,
    maxThb,
    grossMassKg,
    totalCutoutFeatures,
    includesDoor,
    isDoubleDoor,
  };
}

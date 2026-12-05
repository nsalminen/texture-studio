import type { MeasurementUnit } from '../types/settings';

export const CM_PER_INCH = 2.54;

export function cmToUnit(cm: number, unit: MeasurementUnit): number {
  switch (unit) {
    case 'in':
      return Number((cm / CM_PER_INCH).toFixed(1));
    case 'mm':
      return Math.round(cm * 10);
    case 'cm':
    default:
      return Number(cm.toFixed(1));
  }
}

export function unitToCm(value: number, unit: MeasurementUnit): number {
  if (!Number.isFinite(value) || value <= 0) return 60;
  switch (unit) {
    case 'in':
      return Number((value * CM_PER_INCH).toFixed(2));
    case 'mm':
      return Number((value / 10).toFixed(2));
    case 'cm':
    default:
      return Number(value.toFixed(2));
  }
}

export function formatPhysicalScale(
  widthCm: number,
  heightCm: number,
  unit: MeasurementUnit
): string {
  const w = cmToUnit(widthCm, unit);
  const h = cmToUnit(heightCm, unit);
  if (unit === 'in') return `${w}" × ${h}"`;
  return `${w} × ${h} ${unit}`;
}

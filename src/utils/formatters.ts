import { PowertrainType, TravelModeOption } from '../types/traffic';

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(sec / 3600);
  const mins = Math.round((sec % 3600) / 60);
  if (hours > 0) {
    return `${hours} hr ${mins} min`;
  }
  return `${Math.max(1, mins)} min`;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function formatFuelLiters(microliters?: number): string {
  if (!microliters || microliters <= 0) return '—';
  const liters = microliters / 1_000_000;
  return `${liters.toFixed(2)} L`;
}

export function formatCo2Kg(microliters?: number, powertrain: PowertrainType = 'petrol'): string {
  if (!microliters || microliters <= 0) return '—';
  if (powertrain === 'ev') return '0.00 kg';
  const liters = microliters / 1_000_000;
  const factor = powertrain === 'cng' ? 1.65 : 2.31;
  return `${(liters * factor).toFixed(2)} kg`;
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(amount)));
}

export function computeIndiaTripCostInr(params: {
  distanceMeters: number;
  fuelMicroliters?: number;
  powertrain: PowertrainType;
  travelMode: TravelModeOption;
  tollInr: number;
  congestionIndex: number;
}): number {
  const { distanceMeters, fuelMicroliters, powertrain, travelMode, tollInr, congestionIndex } =
    params;
  const km = distanceMeters / 1000;

  if (travelMode === 'TRANSIT') {
    // Typical Indian metro/urban bus fare curve
    return Math.round(15 + Math.min(80, km * 2.1));
  }

  if (travelMode === 'TWO_WHEELER') {
    // Avg Indian two-wheeler: ~45 km/L petrol or EV scooter ₹0.45/km
    if (powertrain === 'ev') return Math.round(km * 0.45);
    const liters = (km / 42) * (1 + (congestionIndex / 100) * 0.18);
    return Math.round(liters * 103);
  }

  // Four-wheeler costs (Petrol ~₹103/L, CNG ~₹78/kg, EV ~₹1.45/km) + FASTag toll
  let energyCost = 0;
  if (powertrain === 'ev') {
    energyCost = km * (1.35 + (congestionIndex / 100) * 0.25);
  } else if (powertrain === 'cng') {
    const litersEq = (fuelMicroliters ?? distanceMeters * 85) / 1_000_000;
    energyCost = litersEq * 54; // CNG cost advantage (~45% lower per km than petrol)
  } else {
    const liters = (fuelMicroliters ?? distanceMeters * 85) / 1_000_000;
    energyCost = liters * 103;
  }

  return Math.round(energyCost + tollInr);
}

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const msg =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name} ${err.message}`
        : JSON.stringify(err);
  const upper = msg.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('QUOTA') ||
    upper.includes('429')
  );
}

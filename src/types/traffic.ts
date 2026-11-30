export type TravelModeOption = 'DRIVING' | 'TWO_WHEELER' | 'TRANSIT';

export type WeatherCondition = 'clear' | 'haze' | 'monsoon' | 'waterlogging';

export type PowertrainType = 'petrol' | 'cng' | 'ev';

export type RouteCategory = 'fastest' | 'alternative' | 'arterial_bypass' | 'eco_efficient';

export interface OptimizationWeights {
  time: number;       // 0..100
  reliability: number; // 0..100
  eco: number;         // 0..100
}

export interface PlaceEndpoint {
  label: string;
  address: string;
  location?: google.maps.LatLngLiteral;
  placeId?: string;
}

export interface SpeedSegmentSummary {
  normalRatio: number;
  slowRatio: number;
  jamRatio: number;
}

export interface IndiaRoadFeatures {
  flyoverCount: number;
  narrowRoadCount: number;
  flyoverSegments: Array<{ startIndex: number; endIndex: number }>;
  narrowRoadSegments: Array<{ startIndex: number; endIndex: number }>;
}

export interface EvaluatedRoute {
  id: string;
  name: string;
  category: RouteCategory;
  routeLabels: string[];
  distanceMeters: number;
  liveDurationSec: number;
  staticDurationSec: number;
  delaySec: number;
  fuelMicroliters?: number;
  tollText?: string;
  tollInr: number;
  estimatedCostInr: number;
  speedSummary: SpeedSegmentSummary;
  roadFeatures?: IndiaRoadFeatures;
  warnings: string[];
  optimizedWaypointOrder?: number[];
  // ML-derived metrics
  mlPredictedDurationSec: number;
  mlP10DurationSec: number;
  mlP90DurationSec: number;
  congestionIndex: number; // 0..100
  reliabilityPct: number;  // 0..100
  paretoScore: number;     // 0..100 (higher = better)
  recommendedDepartureOffsetMin: number;
  recommendedDepartureDurationSec: number;
  rawRoute: google.maps.routes.Route;
}

export interface ForecastPoint {
  offsetMinutes: number;
  timestampIso: string;
  timeLabel: string;
  predictedDurationSec: number;
  p10DurationSec: number;
  p90DurationSec: number;
  freeFlowDurationSec: number;
  congestionIndex: number; // 0..100
  predictedSpeedKmh: number;
  incidentRiskPct: number;
  status: 'Nominal' | 'Moderate' | 'Severe';
}

export interface HourlyRhythmPoint {
  hour: number;
  label: string;
  congestionIndex: number;
  predictedDurationSec: number;
  status: 'Nominal' | 'Moderate' | 'Severe';
}

export interface DepartureWindowOption {
  offsetMinutes: number;
  label: string;
  departureTimeLabel: string;
  routeId: string;
  routeName: string;
  predictedDurationSec: number;
  delaySavingsSec: number;
  reliabilityPct: number;
  paretoScore: number;
}

export interface FeatureImportance {
  feature: string;
  weight: number; // percentage 0..100
  direction: 'increases_delay' | 'reduces_delay' | 'non_linear';
}

export interface ValidationSample {
  actualCongestion: number;
  predictedCongestion: number;
  hourOfDay: number;
  isWeekend: boolean;
}

export interface MLModelMetrics {
  architecture: string;
  trainingSamples: number;
  holdoutSamples: number;
  rmse: number;
  mae: number;
  r2: number;
  mapePct: number;
  featureImportances: FeatureImportance[];
  validationSamples: ValidationSample[];
}

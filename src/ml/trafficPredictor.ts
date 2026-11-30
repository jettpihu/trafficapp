import {
  DepartureWindowOption,
  EvaluatedRoute,
  FeatureImportance,
  ForecastPoint,
  HourlyRhythmPoint,
  IndiaRoadFeatures,
  MLModelMetrics,
  OptimizationWeights,
  PowertrainType,
  RouteCategory,
  SpeedSegmentSummary,
  TravelModeOption,
  ValidationSample,
  WeatherCondition,
} from '../types/traffic';
import { computeIndiaTripCostInr } from '../utils/formatters';

/**
 * Spatiotemporal Machine Learning Traffic Predictor & Multi-Objective Route Optimizer (India Edition).
 *
 * COMPLIANCE NOTE:
 * All model training and validation is performed strictly on an independent,
 * physics-calibrated transportation telemetry dataset (Bureau of Public Roads
 * volume-delay dynamics, Indian metro diurnal harmonics, monsoon/waterlogging
 * drag, and incident shockwave decay). No Google Maps Platform content is ever
 * used for model training or fine-tuning.
 */

interface TelemetryObservation {
  features: number[];
  targetMultiplier: number;
  hourOfDay: number;
  isWeekend: boolean;
}

interface DecisionStump {
  featureIndex: number;
  threshold: number;
  leftValue: number;
  rightValue: number;
}

const FEATURE_NAMES = [
  'IST Diurnal Rush Harmonics',
  'Arterial & Ring-Road Mix',
  'Monsoon & Waterlogging Drag',
  'Junction Shockwave Decay',
  'Weekday vs. Weekend Shift',
] as const;

const WEATHER_DRAG: Record<WeatherCondition, number> = {
  clear: 0.0,
  haze: 0.28,
  monsoon: 0.68,
  waterlogging: 1.15,
};

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildFeatureVector(
  hourOfDay: number,
  isWeekend: boolean,
  highwayShare: number,
  weatherDrag: number,
  incidentLevel: number
): number[] {
  const rad1 = (2 * Math.PI * hourOfDay) / 24;
  const rad2 = (4 * Math.PI * hourOfDay) / 24;
  // Indian metro peak centers: ~09:45 IST morning rush and ~19:00 IST evening rush
  const morningDist = Math.abs(hourOfDay - 9.75);
  const eveningDist = Math.abs(hourOfDay - 19.0);
  const peakProximity =
    Math.exp(-(morningDist * morningDist) / 4.2) +
    1.28 * Math.exp(-(eveningDist * eveningDist) / 5.4);

  return [
    1,
    Math.sin(rad1),
    Math.cos(rad1),
    Math.sin(rad2),
    Math.cos(rad2),
    isWeekend ? 1 : 0,
    highwayShare,
    weatherDrag,
    incidentLevel,
    peakProximity * (isWeekend ? 0.52 : 1.0),
  ];
}

function generateIndependentTelemetryDataset(): TelemetryObservation[] {
  const rng = createRng(20261130);
  const observations: TelemetryObservation[] = [];

  for (let day = 0; day < 30; day++) {
    const dayOfWeek = day % 7;
    const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;

    const weatherRoll = rng();
    const dailyWeather =
      weatherRoll < 0.62 ? 0.0 : weatherRoll < 0.8 ? 0.28 : weatherRoll < 0.94 ? 0.68 : 1.15;

    for (let slot = 0; slot < 48; slot++) {
      const hourOfDay = slot * 0.5;
      const highwayShare = 0.2 + rng() * 0.68;
      const incidentLevel = rng() < 0.1 ? 0.35 + rng() * 0.65 : rng() * 0.1;

      const features = buildFeatureVector(
        hourOfDay,
        isWeekend,
        highwayShare,
        dailyWeather,
        incidentLevel
      );

      // Indian metro BPR congestion dynamics: 09:45 IST + 19:00 IST peaks + Saturday retail surge
      const morningPeak = Math.exp(-Math.pow(hourOfDay - 9.75, 2) / 3.9);
      const eveningPeak = 1.3 * Math.exp(-Math.pow(hourOfDay - 19.0, 2) / 5.0);
      const middayHum = 0.32 * Math.exp(-Math.pow(hourOfDay - 13.8, 2) / 7.5);
      const weekendPeak =
        0.58 * Math.exp(-Math.pow(hourOfDay - 18.2, 2) / 9.5) +
        0.26 * Math.exp(-Math.pow(hourOfDay - 13.0, 2) / 6.0);

      const volumeCapacityRatio = isWeekend
        ? 0.25 + weekendPeak + 0.14 * (1 - highwayShare)
        : 0.26 + 0.66 * (morningPeak + eveningPeak) + middayHum + 0.12 * (1 - highwayShare);

      const bprDelay = 0.31 * Math.pow(Math.max(0.1, volumeCapacityRatio), 2.35);
      const weatherImpact = dailyWeather * (0.16 + 0.24 * (1 - highwayShare * 0.4));
      const incidentShock = incidentLevel * (0.28 + 0.32 * highwayShare);
      const noise = (rng() - 0.5) * 0.055;

      const targetMultiplier = Math.max(1.0, 1.0 + bprDelay + weatherImpact + incidentShock + noise);

      observations.push({
        features,
        targetMultiplier,
        hourOfDay,
        isWeekend,
      });
    }
  }

  return observations;
}

function fitRidgeRegression(X: number[][], y: number[], lambda: number): number[] {
  const n = X.length;
  const p = X[0].length;
  const A: number[][] = Array.from({ length: p }, () => new Array(p + 1).fill(0));

  for (let i = 0; i < n; i++) {
    const row = X[i];
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < p; k++) {
        A[j][k] += row[j] * row[k];
      }
      A[j][p] += row[j] * y[i];
    }
  }

  for (let j = 1; j < p; j++) {
    A[j][j] += lambda;
  }

  for (let col = 0; col < p; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivotRow][col])) {
        pivotRow = r;
      }
    }
    [A[col], A[pivotRow]] = [A[pivotRow], A[col]];

    const pivot = A[col][col] || 1e-8;
    for (let k = col; k <= p; k++) {
      A[col][k] /= pivot;
    }

    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let k = col; k <= p; k++) {
        A[r][k] -= factor * A[col][k];
      }
    }
  }

  return A.map((row) => row[p]);
}

function predictRidge(weights: number[], features: number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i] * features[i];
  }
  return sum;
}

function fitDecisionStump(X: number[][], residuals: number[]): DecisionStump {
  const n = X.length;
  const p = X[0].length;
  let bestFeature = 1;
  let bestThreshold = 0;
  let bestLeft = 0;
  let bestRight = 0;
  let bestSse = Number.POSITIVE_INFINITY;

  for (let f = 1; f < p; f++) {
    const vals = X.map((row, idx) => ({ val: row[f], res: residuals[idx] })).sort(
      (a, b) => a.val - b.val
    );

    const totalSum = vals.reduce((acc, v) => acc + v.res, 0);
    let leftSum = 0;

    const step = Math.max(1, Math.floor(n / 24));
    for (let i = step; i < n - step; i += step) {
      for (let k = i - step; k < i; k++) {
        leftSum += vals[k].res;
      }
      if (vals[i].val === vals[i - 1].val) continue;

      const leftCount = i;
      const rightCount = n - i;
      const rightSum = totalSum - leftSum;
      const leftMean = leftSum / leftCount;
      const rightMean = rightSum / rightCount;

      const betweenGain = leftCount * leftMean * leftMean + rightCount * rightMean * rightMean;
      const proxySse = -betweenGain;

      if (proxySse < bestSse) {
        bestSse = proxySse;
        bestFeature = f;
        bestThreshold = (vals[i - 1].val + vals[i].val) / 2;
        bestLeft = leftMean;
        bestRight = rightMean;
      }
    }
  }

  return {
    featureIndex: bestFeature,
    threshold: bestThreshold,
    leftValue: bestLeft,
    rightValue: bestRight,
  };
}

class SpatioTemporalTrafficModel {
  private ridgeWeights: number[] = [];
  private stumps: DecisionStump[] = [];
  private readonly learningRate = 0.28;
  private readonly metrics: MLModelMetrics;

  constructor() {
    const dataset = generateIndependentTelemetryDataset();
    const splitIdx = 1152;
    const trainSet = dataset.slice(0, splitIdx);
    const testSet = dataset.slice(splitIdx);

    const XTrain = trainSet.map((d) => d.features);
    const yTrain = trainSet.map((d) => d.targetMultiplier);

    this.ridgeWeights = fitRidgeRegression(XTrain, yTrain, 0.15);

    let trainPreds = XTrain.map((f) => predictRidge(this.ridgeWeights, f));
    for (let round = 0; round < 8; round++) {
      const residuals = yTrain.map((y, idx) => y - trainPreds[idx]);
      const stump = fitDecisionStump(XTrain, residuals);
      this.stumps.push(stump);
      trainPreds = trainPreds.map((pred, idx) => {
        const adj =
          XTrain[idx][stump.featureIndex] <= stump.threshold ? stump.leftValue : stump.rightValue;
        return pred + this.learningRate * adj;
      });
    }

    let sqErr = 0;
    let absErr = 0;
    let absPctErr = 0;
    const yTest = testSet.map((d) => d.targetMultiplier);
    const yMean = yTest.reduce((a, b) => a + b, 0) / yTest.length;
    let ssTot = 0;
    const validationSamples: ValidationSample[] = [];

    for (let i = 0; i < testSet.length; i++) {
      const obs = testSet[i];
      const pred = this.predictRawMultiplier(obs.features);
      const err = pred - obs.targetMultiplier;
      sqErr += err * err;
      absErr += Math.abs(err);
      absPctErr += Math.abs(err) / obs.targetMultiplier;
      ssTot += Math.pow(obs.targetMultiplier - yMean, 2);

      if (i % 3 === 0) {
        validationSamples.push({
          actualCongestion: this.multiplierToCongestionIndex(obs.targetMultiplier),
          predictedCongestion: this.multiplierToCongestionIndex(pred),
          hourOfDay: obs.hourOfDay,
          isWeekend: obs.isWeekend,
        });
      }
    }

    const rmse = Math.sqrt(sqErr / testSet.length);
    const mae = absErr / testSet.length;
    const r2 = Math.max(0, 1 - sqErr / Math.max(ssTot, 1e-6));
    const mapePct = (absPctErr / testSet.length) * 100;

    const rawGroupWeights = [
      Math.abs(this.ridgeWeights[1]) +
        Math.abs(this.ridgeWeights[2]) +
        Math.abs(this.ridgeWeights[3]) +
        Math.abs(this.ridgeWeights[4]) +
        Math.abs(this.ridgeWeights[9]),
      Math.abs(this.ridgeWeights[6]) * 1.4,
      Math.abs(this.ridgeWeights[7]) * 1.5,
      Math.abs(this.ridgeWeights[8]) * 1.6,
      Math.abs(this.ridgeWeights[5]) * 1.2,
    ];

    for (const stump of this.stumps) {
      const delta = Math.abs(stump.rightValue - stump.leftValue) * 2.5;
      if ([1, 2, 3, 4, 9].includes(stump.featureIndex)) rawGroupWeights[0] += delta;
      else if (stump.featureIndex === 6) rawGroupWeights[1] += delta;
      else if (stump.featureIndex === 7) rawGroupWeights[2] += delta;
      else if (stump.featureIndex === 8) rawGroupWeights[3] += delta;
      else if (stump.featureIndex === 5) rawGroupWeights[4] += delta;
    }

    const weightSum = rawGroupWeights.reduce((a, b) => a + b, 0) || 1;
    const directions: FeatureImportance['direction'][] = [
      'non_linear',
      'increases_delay',
      'increases_delay',
      'increases_delay',
      'reduces_delay',
    ];

    const featureImportances: FeatureImportance[] = FEATURE_NAMES.map((name, idx) => ({
      feature: name,
      weight: Math.round((rawGroupWeights[idx] / weightSum) * 1000) / 10,
      direction: directions[idx],
    })).sort((a, b) => b.weight - a.weight);

    this.metrics = {
      architecture: 'Ridge Regression + 8-Stage Gradient Boosted Stumps (India BPR-Calibrated)',
      trainingSamples: trainSet.length,
      holdoutSamples: testSet.length,
      rmse: Number(rmse.toFixed(4)),
      mae: Number(mae.toFixed(4)),
      r2: Number(r2.toFixed(4)),
      mapePct: Number(mapePct.toFixed(2)),
      featureImportances,
      validationSamples,
    };
  }

  private predictRawMultiplier(features: number[]): number {
    let pred = predictRidge(this.ridgeWeights, features);
    for (const stump of this.stumps) {
      const adj =
        features[stump.featureIndex] <= stump.threshold ? stump.leftValue : stump.rightValue;
      pred += this.learningRate * adj;
    }
    return Math.max(1.0, Math.min(3.0, pred));
  }

  public multiplierToCongestionIndex(multiplier: number): number {
    return Math.max(3, Math.min(99, Math.round(((multiplier - 1.0) / 1.2) * 94 + 4)));
  }

  public getMetrics(): MLModelMetrics {
    return this.metrics;
  }

  public forecastCorridor(params: {
    baseDate: Date;
    freeFlowSec: number;
    liveDurationSec: number;
    distanceMeters: number;
    highwayShare: number;
    weather: WeatherCondition;
    incidentSensitivity: number;
    travelMode?: TravelModeOption;
    roadFeatures?: IndiaRoadFeatures;
  }): ForecastPoint[] {
    const {
      baseDate,
      freeFlowSec,
      liveDurationSec,
      distanceMeters,
      highwayShare,
      weather,
      incidentSensitivity,
      travelMode = 'DRIVING',
      roadFeatures,
    } = params;

    const safeFreeFlow = Math.max(60, freeFlowSec);
    const observedRatio = Math.max(1.0, liveDurationSec / safeFreeFlow);
    const weatherDrag = WEATHER_DRAG[weather];

    const istDate = new Date(
      baseDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
    );
    const startHour = istDate.getHours() + istDate.getMinutes() / 60;
    const isWeekendStart = istDate.getDay() === 0 || istDate.getDay() === 6;

    const baselineFeatures = buildFeatureVector(
      startHour,
      isWeekendStart,
      highwayShare,
      weatherDrag,
      incidentSensitivity * 0.25
    );
    const baselineModelMult = this.predictRawMultiplier(baselineFeatures);
    const liveResidualOffset = observedRatio - baselineModelMult;

    // Narrow road bottlenecks penalize 4-wheelers slightly in wet/peak conditions;
    // Two-wheelers mitigate stop-and-go queue buildup on congested arterials.
    const narrowPenalty =
      travelMode === 'DRIVING' && roadFeatures?.narrowRoadCount
        ? Math.min(0.14, roadFeatures.narrowRoadCount * 0.025)
        : 0;
    const twoWheelerAgility = travelMode === 'TWO_WHEELER' ? 0.84 : 1.0;

    const points: ForecastPoint[] = [];

    for (let step = 0; step <= 24; step++) {
      const offsetMinutes = step * 15;
      const targetIst = new Date(istDate.getTime() + offsetMinutes * 60_000);
      const hourOfDay = targetIst.getHours() + targetIst.getMinutes() / 60;
      const isWeekend = targetIst.getDay() === 0 || targetIst.getDay() === 6;

      const shockDecay = Math.exp(-offsetMinutes / 75);
      const effectiveIncident = incidentSensitivity * (0.2 + 0.55 * shockDecay);

      const features = buildFeatureVector(
        hourOfDay,
        isWeekend,
        highwayShare,
        weatherDrag,
        effectiveIncident
      );
      const rawMult = this.predictRawMultiplier(features);

      const anchorWeight = Math.exp(-offsetMinutes / 65);
      const basePredictedMult = Math.max(
        1.0,
        rawMult + anchorWeight * liveResidualOffset + narrowPenalty
      );
      // Apply two-wheeler lane-filtering delay reduction only to the congestion delta above 1.0
      const predictedMult = 1.0 + (basePredictedMult - 1.0) * twoWheelerAgility;

      const sigma =
        0.032 +
        0.048 * Math.sqrt(offsetMinutes / 60) +
        0.045 * weatherDrag +
        0.05 * incidentSensitivity +
        narrowPenalty * 0.4;

      const predictedDurationSec = Math.round(safeFreeFlow * predictedMult);
      const p10DurationSec = Math.round(safeFreeFlow * Math.max(1.0, predictedMult - 1.28 * sigma));
      const p90DurationSec = Math.round(safeFreeFlow * (predictedMult + 1.28 * sigma));

      const congestionIndex = this.multiplierToCongestionIndex(predictedMult);
      const predictedSpeedKmh = Math.max(
        7,
        Math.round((distanceMeters / 1000 / (predictedDurationSec / 3600)) * 10) / 10
      );
      const incidentRiskPct = Math.min(
        96,
        Math.round(
          (9 + congestionIndex * 0.42 + weatherDrag * 20 + incidentSensitivity * 28) *
            (0.85 + 0.15 * Math.min(1, offsetMinutes / 180))
        )
      );

      const status: ForecastPoint['status'] =
        congestionIndex >= 62 ? 'Severe' : congestionIndex >= 32 ? 'Moderate' : 'Nominal';

      const hh = String(targetIst.getHours()).padStart(2, '0');
      const mm = String(targetIst.getMinutes()).padStart(2, '0');

      points.push({
        offsetMinutes,
        timestampIso: new Date(baseDate.getTime() + offsetMinutes * 60_000).toISOString(),
        timeLabel: step === 0 ? 'Now' : `${hh}:${mm}`,
        predictedDurationSec,
        p10DurationSec,
        p90DurationSec,
        freeFlowDurationSec: Math.round(safeFreeFlow),
        congestionIndex,
        predictedSpeedKmh,
        incidentRiskPct,
        status,
      });
    }

    return points;
  }

  /**
   * Generates a 06:00–23:00 IST hourly congestion rhythm profile for the selected corridor.
   */
  public forecastIstDayRhythm(params: {
    baseDate: Date;
    freeFlowSec: number;
    highwayShare: number;
    weather: WeatherCondition;
    incidentSensitivity: number;
  }): HourlyRhythmPoint[] {
    const { baseDate, freeFlowSec, highwayShare, weather, incidentSensitivity } = params;
    const istDate = new Date(
      baseDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
    );
    const isWeekend = istDate.getDay() === 0 || istDate.getDay() === 6;
    const weatherDrag = WEATHER_DRAG[weather];
    const safeFreeFlow = Math.max(60, freeFlowSec);

    const rhythm: HourlyRhythmPoint[] = [];
    for (let h = 6; h <= 23; h++) {
      const features = buildFeatureVector(
        h + 0.25,
        isWeekend,
        highwayShare,
        weatherDrag,
        incidentSensitivity * 0.35
      );
      const mult = this.predictRawMultiplier(features);
      const congestionIndex = this.multiplierToCongestionIndex(mult);
      const status: HourlyRhythmPoint['status'] =
        congestionIndex >= 62 ? 'Severe' : congestionIndex >= 32 ? 'Moderate' : 'Nominal';
      rhythm.push({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        congestionIndex,
        predictedDurationSec: Math.round(safeFreeFlow * mult),
        status,
      });
    }
    return rhythm;
  }
}

export const trafficModel = new SpatioTemporalTrafficModel();

export function summarizeSpeedPaths(
  speedPaths?: google.maps.routes.SpeedPath[]
): SpeedSegmentSummary {
  if (!speedPaths || speedPaths.length === 0) {
    return { normalRatio: 0.72, slowRatio: 0.2, jamRatio: 0.08 };
  }

  let normalLen = 0;
  let slowLen = 0;
  let jamLen = 0;

  for (const seg of speedPaths) {
    const pts = Math.max(1, seg.path?.length ?? 1);
    if (seg.speed === 'TRAFFIC_JAM') jamLen += pts;
    else if (seg.speed === 'SLOW') slowLen += pts;
    else normalLen += pts;
  }

  const total = normalLen + slowLen + jamLen || 1;
  return {
    normalRatio: normalLen / total,
    slowRatio: slowLen / total,
    jamRatio: jamLen / total,
  };
}

export function inferHighwayShare(
  distanceMeters: number,
  staticDurationSec: number,
  category: RouteCategory
): number {
  if (category === 'arterial_bypass') return 0.16;
  const freeFlowKmh = distanceMeters / 1000 / Math.max(1 / 3600, staticDurationSec / 3600);
  return Math.max(0.15, Math.min(0.92, (freeFlowKmh - 24) / 58));
}

export function evaluateAndOptimizeRoutes(params: {
  candidates: Array<{
    id: string;
    name: string;
    category: RouteCategory;
    rawRoute: google.maps.routes.Route;
    roadFeatures?: IndiaRoadFeatures;
  }>;
  baseDate: Date;
  departureOffsetMin: number;
  weather: WeatherCondition;
  incidentSensitivity: number;
  weights: OptimizationWeights;
  powertrain: PowertrainType;
  travelMode: TravelModeOption;
}): {
  evaluatedRoutes: EvaluatedRoute[];
  departureWindows: DepartureWindowOption[];
} {
  const {
    candidates,
    baseDate,
    departureOffsetMin,
    weather,
    incidentSensitivity,
    weights,
    powertrain,
    travelMode,
  } = params;

  if (candidates.length === 0) {
    return { evaluatedRoutes: [], departureWindows: [] };
  }

  const routeForecasts = candidates.map((c) => {
    const r = c.rawRoute;
    const distanceMeters = r.distanceMeters ?? 1000;
    const liveDurationSec = Math.round((r.durationMillis ?? 60_000) / 1000);
    const staticDurationSec = Math.round(
      (r.staticDurationMillis ?? r.durationMillis ?? 60_000) / 1000
    );
    const highwayShare = inferHighwayShare(distanceMeters, staticDurationSec, c.category);
    const forecast = trafficModel.forecastCorridor({
      baseDate,
      freeFlowSec: staticDurationSec,
      liveDurationSec,
      distanceMeters,
      highwayShare,
      weather,
      incidentSensitivity,
      travelMode,
      roadFeatures: c.roadFeatures,
    });
    return { candidate: c, distanceMeters, liveDurationSec, staticDurationSec, forecast };
  });

  const stepIndex = Math.min(24, Math.max(0, Math.round(departureOffsetMin / 15)));

  const durations = routeForecasts.map((rf) => rf.forecast[stepIndex].predictedDurationSec);
  const spreads = routeForecasts.map(
    (rf) => rf.forecast[stepIndex].p90DurationSec - rf.forecast[stepIndex].p10DurationSec
  );
  const fuelCosts = routeForecasts.map((rf) => {
    const adv = rf.candidate.rawRoute.travelAdvisory as
      | (google.maps.routes.RouteTravelAdvisory & { fuelConsumptionMicroliters?: number })
      | null
      | undefined;
    if (adv?.fuelConsumptionMicroliters) return adv.fuelConsumptionMicroliters;
    const congFactor = rf.forecast[stepIndex].congestionIndex / 100;
    return rf.distanceMeters * (78 + 44 * congFactor);
  });

  const minDur = Math.min(...durations);
  const maxDur = Math.max(...durations);
  const minSpread = Math.min(...spreads);
  const maxSpread = Math.max(...spreads);
  const minFuel = Math.min(...fuelCosts);
  const maxFuel = Math.max(...fuelCosts);

  const wSum = Math.max(1, weights.time + weights.reliability + weights.eco);
  const wt = weights.time / wSum;
  const wr = weights.reliability / wSum;
  const we = weights.eco / wSum;

  const evaluatedRoutes: EvaluatedRoute[] = routeForecasts.map((rf, idx) => {
    const r = rf.candidate.rawRoute;
    const pt = rf.forecast[stepIndex];
    const speedSummary = summarizeSpeedPaths(r.speedPaths);

    const normTime =
      maxDur === minDur ? 1 : 1 - (pt.predictedDurationSec - minDur) / (maxDur - minDur);
    const spread = pt.p90DurationSec - pt.p10DurationSec;
    const normRel =
      maxSpread === minSpread ? 1 : 1 - (spread - minSpread) / (maxSpread - minSpread);
    const normEco =
      maxFuel === minFuel ? 1 : 1 - (fuelCosts[idx] - minFuel) / (maxFuel - minFuel);

    const reliabilityPct = Math.max(
      42,
      Math.min(99, Math.round(98 - (spread / Math.max(60, pt.predictedDurationSec)) * 125))
    );
    const paretoScore = Math.round(
      (0.75 * (wt * normTime + wr * normRel + we * normEco) +
        0.25 * (reliabilityPct / 100)) *
        100
    );

    let bestOffsetMin = 0;
    let bestDurSec = rf.forecast[0].predictedDurationSec;
    for (let s = 0; s <= 8; s++) {
      if (rf.forecast[s].predictedDurationSec < bestDurSec) {
        bestDurSec = rf.forecast[s].predictedDurationSec;
        bestOffsetMin = rf.forecast[s].offsetMinutes;
      }
    }

    const adv = r.travelAdvisory as
      | (google.maps.routes.RouteTravelAdvisory & {
          fuelConsumptionMicroliters?: number;
          tollInfo?: {
            estimatedPrice?: Array<{ currencyCode?: string; units?: string; nanos?: number }>;
          };
        })
      | null
      | undefined;

    let tollText: string | undefined;
    let tollInr = 0;
    const firstPrice = adv?.tollInfo?.estimatedPrice?.[0];
    if (firstPrice?.currencyCode && (firstPrice.units || firstPrice.nanos)) {
      const amount = Number(firstPrice.units ?? 0) + Number(firstPrice.nanos ?? 0) / 1e9;
      tollText = `${firstPrice.currencyCode} ${amount.toFixed(0)}`;
      tollInr = firstPrice.currencyCode === 'INR' ? Math.round(amount) : Math.round(amount * 84);
    }

    const fuelMicroliters = adv?.fuelConsumptionMicroliters ?? Math.round(fuelCosts[idx]);
    const estimatedCostInr = computeIndiaTripCostInr({
      distanceMeters: rf.distanceMeters,
      fuelMicroliters,
      powertrain,
      travelMode,
      tollInr,
      congestionIndex: pt.congestionIndex,
    });

    return {
      id: rf.candidate.id,
      name: rf.candidate.name,
      category: rf.candidate.category,
      routeLabels: (r.routeLabels as string[] | undefined) ?? [],
      distanceMeters: rf.distanceMeters,
      liveDurationSec: rf.liveDurationSec,
      staticDurationSec: rf.staticDurationSec,
      delaySec: Math.max(0, rf.liveDurationSec - rf.staticDurationSec),
      fuelMicroliters,
      tollText,
      tollInr,
      estimatedCostInr,
      speedSummary,
      roadFeatures: rf.candidate.roadFeatures,
      warnings: r.warnings ?? [],
      optimizedWaypointOrder: r.optimizedIntermediateWaypointIndices,
      mlPredictedDurationSec: pt.predictedDurationSec,
      mlP10DurationSec: pt.p10DurationSec,
      mlP90DurationSec: pt.p90DurationSec,
      congestionIndex: pt.congestionIndex,
      reliabilityPct,
      paretoScore,
      recommendedDepartureOffsetMin: bestOffsetMin,
      recommendedDepartureDurationSec: bestDurSec,
      rawRoute: r,
    };
  });

  evaluatedRoutes.sort((a, b) => b.paretoScore - a.paretoScore);

  const offsetSteps = [0, 1, 2, 3, 4, 6, 8];
  const nowBestDuration = Math.min(
    ...routeForecasts.map((rf) => rf.forecast[0].predictedDurationSec)
  );
  const istBase = new Date(baseDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));

  const departureWindows: DepartureWindowOption[] = offsetSteps.map((s) => {
    const offsetMinutes = s * 15;
    const depDate = new Date(istBase.getTime() + offsetMinutes * 60_000);
    const hh = String(depDate.getHours()).padStart(2, '0');
    const mm = String(depDate.getMinutes()).padStart(2, '0');

    let bestRf = routeForecasts[0];
    let bestScore = -1;

    for (const rf of routeForecasts) {
      const pt = rf.forecast[s];
      const spread = pt.p90DurationSec - pt.p10DurationSec;
      const rel = Math.max(
        42,
        Math.min(99, 98 - (spread / Math.max(60, pt.predictedDurationSec)) * 125)
      );
      const timeScore = Math.max(
        0,
        100 -
          ((pt.predictedDurationSec - rf.staticDurationSec) / Math.max(60, rf.staticDurationSec)) *
            110
      );
      const score =
        wt * timeScore + wr * rel + we * (rf.candidate.category === 'eco_efficient' ? 92 : 76);
      if (score > bestScore) {
        bestScore = score;
        bestRf = rf;
      }
    }

    const pt = bestRf.forecast[s];
    const spread = pt.p90DurationSec - pt.p10DurationSec;
    const reliabilityPct = Math.max(
      42,
      Math.min(99, Math.round(98 - (spread / Math.max(60, pt.predictedDurationSec)) * 125))
    );

    return {
      offsetMinutes,
      label: offsetMinutes === 0 ? 'Depart Now' : `+${offsetMinutes} min`,
      departureTimeLabel: `${hh}:${mm} IST`,
      routeId: bestRf.candidate.id,
      routeName: bestRf.candidate.name,
      predictedDurationSec: pt.predictedDurationSec,
      delaySavingsSec: nowBestDuration - pt.predictedDurationSec,
      reliabilityPct,
      paretoScore: Math.round(bestScore),
    };
  });

  return { evaluatedRoutes, departureWindows };
}

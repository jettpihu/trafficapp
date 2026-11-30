import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Layers,
  Loader2,
  Navigation,
  Plus,
  Route as RouteIcon,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { ForecastChart } from './components/ForecastChart';
import { MapCanvas } from './components/MapCanvas';
import { ModelDiagnosticsPanel } from './components/ModelDiagnosticsPanel';
import { PlaceSearchInput } from './components/PlaceSearchInput';
import { RouteComparisonTable } from './components/RouteComparisonTable';
import { QuickGuideModal, ToastBanner, TripSummaryModal } from './components/TripModals';
import {
  evaluateAndOptimizeRoutes,
  inferHighwayShare,
  trafficModel,
} from './ml/trafficPredictor';
import {
  IndiaRoadFeatures,
  OptimizationWeights,
  PlaceEndpoint,
  PowertrainType,
  RouteCategory,
  TravelModeOption,
  WeatherCondition,
} from './types/traffic';
import {
  formatCo2Kg,
  formatDistance,
  formatDuration,
  formatInr,
} from './utils/formatters';

type ActiveSection = 'optimizer' | 'forecast' | 'diagnostics';
type PriorityPreset = 'fastest' | 'balanced' | 'eco';

interface RawRouteCandidate {
  id: string;
  name: string;
  category: RouteCategory;
  rawRoute: google.maps.routes.Route;
  roadFeatures?: IndiaRoadFeatures;
}

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

const PRIORITY_WEIGHTS: Record<PriorityPreset, OptimizationWeights> = {
  fastest: { time: 75, reliability: 15, eco: 10 },
  balanced: { time: 50, reliability: 35, eco: 15 },
  eco: { time: 25, reliability: 25, eco: 50 },
};

const INDIA_PRESET_CORRIDORS: Array<{
  id: string;
  city: string;
  title: string;
  origin: PlaceEndpoint;
  destination: PlaceEndpoint;
}> = [
  {
    id: 'blr-orr',
    city: 'Bengaluru',
    title: 'Bengaluru · Silk Board → Manyata',
    origin: {
      label: 'Silk Board Junction, Bengaluru',
      address: 'Silk Board Junction, Bengaluru, Karnataka, India',
    },
    destination: {
      label: 'Manyata Tech Park, Bengaluru',
      address: 'Manyata Tech Park, Nagavara, Bengaluru, Karnataka, India',
    },
  },
  {
    id: 'bom-airport',
    city: 'Mumbai',
    title: 'Mumbai · Nariman Pt → Airport',
    origin: {
      label: 'Nariman Point, Mumbai',
      address: 'Nariman Point, Mumbai, Maharashtra, India',
    },
    destination: {
      label: 'Mumbai Airport T2 (CSMIA)',
      address: 'Chhatrapati Shivaji Maharaj International Airport, Mumbai, Maharashtra, India',
    },
  },
  {
    id: 'del-ggn',
    city: 'Delhi NCR',
    title: 'Delhi NCR · CP → Gurugram',
    origin: {
      label: 'Connaught Place, New Delhi',
      address: 'Connaught Place, New Delhi, Delhi, India',
    },
    destination: {
      label: 'DLF CyberHub, Gurugram',
      address: 'DLF CyberHub, DLF Cyber City, Gurugram, Haryana, India',
    },
  },
  {
    id: 'hyd-rgia',
    city: 'Hyderabad',
    title: 'Hyderabad · Gachibowli → Airport',
    origin: {
      label: 'Gachibowli, Hyderabad',
      address: 'Gachibowli, Hyderabad, Telangana, India',
    },
    destination: {
      label: 'Rajiv Gandhi Airport (RGIA)',
      address: 'Rajiv Gandhi International Airport, Shamshabad, Hyderabad, Telangana, India',
    },
  },
  {
    id: 'pnq-hinjewadi',
    city: 'Pune',
    title: 'Pune · Shivajinagar → Hinjewadi',
    origin: {
      label: 'Shivajinagar, Pune',
      address: 'Shivajinagar, Pune, Maharashtra, India',
    },
    destination: {
      label: 'Hinjewadi Phase 2, Pune',
      address: 'Hinjewadi Rajiv Gandhi Infotech Park Phase 2, Pune, Maharashtra, India',
    },
  },
];

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [activeSection, setActiveSection] = useState<ActiveSection>('optimizer');

  // Corridor & routing inputs
  const [origin, setOrigin] = useState<PlaceEndpoint>(INDIA_PRESET_CORRIDORS[0].origin);
  const [destination, setDestination] = useState<PlaceEndpoint>(
    INDIA_PRESET_CORRIDORS[0].destination
  );
  const [waypoints, setWaypoints] = useState<PlaceEndpoint[]>([]);
  const [travelMode, setTravelMode] = useState<TravelModeOption>('DRIVING');
  const [powertrain, setPowertrain] = useState<PowertrainType>('petrol');
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [showTrafficLayer, setShowTrafficLayer] = useState(true);
  const [pickingMode, setPickingMode] = useState<'origin' | 'destination' | null>(null);
  const [computeTrigger, setComputeTrigger] = useState(0);

  // Friendly ML scenario & priority controls
  const [departureOffsetMin, setDepartureOffsetMin] = useState(0);
  const [weather, setWeather] = useState<WeatherCondition>('clear');
  const [incidentSensitivity, setIncidentSensitivity] = useState(0.28);
  const [priorityPreset, setPriorityPreset] = useState<PriorityPreset>('balanced');
  const [weights, setWeights] = useState<OptimizationWeights>(PRIORITY_WEIGHTS.balanced);
  const [showAdvancedTuning, setShowAdvancedTuning] = useState(false);

  // Computed Google Maps raw routes + UI modals & toast state
  const [rawCandidates, setRawCandidates] = useState<RawRouteCandidate[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [isComputing, setIsComputing] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const [summaryModalRouteId, setSummaryModalRouteId] = useState<string | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [baseDate] = useState(() => new Date());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  }, []);

  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  const modelMetrics = useMemo(() => trafficModel.getMetrics(), []);

  const { evaluatedRoutes, departureWindows } = useMemo(() => {
    return evaluateAndOptimizeRoutes({
      candidates: rawCandidates,
      baseDate,
      departureOffsetMin,
      weather,
      incidentSensitivity,
      weights,
      powertrain,
      travelMode,
    });
  }, [
    rawCandidates,
    baseDate,
    departureOffsetMin,
    weather,
    incidentSensitivity,
    weights,
    powertrain,
    travelMode,
  ]);

  useEffect(() => {
    if (evaluatedRoutes.length === 0) {
      setSelectedRouteId(null);
      return;
    }
    if (!selectedRouteId || !evaluatedRoutes.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId(evaluatedRoutes[0].id);
    }
  }, [evaluatedRoutes, selectedRouteId]);

  const activeRoute = useMemo(() => {
    if (evaluatedRoutes.length === 0) return null;
    return evaluatedRoutes.find((r) => r.id === selectedRouteId) ?? evaluatedRoutes[0];
  }, [evaluatedRoutes, selectedRouteId]);

  const modalRoute = useMemo(() => {
    if (!summaryModalRouteId) return null;
    return evaluatedRoutes.find((r) => r.id === summaryModalRouteId) ?? activeRoute;
  }, [evaluatedRoutes, summaryModalRouteId, activeRoute]);

  const optimalRoute = evaluatedRoutes[0] ?? null;

  const activeForecast = useMemo(() => {
    if (!activeRoute) return [];
    const highwayShare = inferHighwayShare(
      activeRoute.distanceMeters,
      activeRoute.staticDurationSec,
      activeRoute.category
    );
    return trafficModel.forecastCorridor({
      baseDate,
      freeFlowSec: activeRoute.staticDurationSec,
      liveDurationSec: activeRoute.liveDurationSec,
      distanceMeters: activeRoute.distanceMeters,
      highwayShare,
      weather,
      incidentSensitivity,
      travelMode,
      roadFeatures: activeRoute.roadFeatures,
    });
  }, [activeRoute, baseDate, weather, incidentSensitivity, travelMode]);

  const hourlyRhythm = useMemo(() => {
    if (!activeRoute) return [];
    const highwayShare = inferHighwayShare(
      activeRoute.distanceMeters,
      activeRoute.staticDurationSec,
      activeRoute.category
    );
    return trafficModel.forecastIstDayRhythm({
      baseDate,
      freeFlowSec: activeRoute.staticDurationSec,
      highwayShare,
      weather,
      incidentSensitivity,
    });
  }, [activeRoute, baseDate, weather, incidentSensitivity]);

  const bestDepartureWindow = useMemo(() => {
    if (departureWindows.length === 0) return null;
    return departureWindows.reduce((best, cur) =>
      cur.paretoScore > best.paretoScore ? cur : best
    );
  }, [departureWindows]);

  const handleRoutesComputed = useCallback((candidates: RawRouteCandidate[]) => {
    setRawCandidates(candidates);
    setSelectedRouteId(null);
  }, []);

  const handleSwapEndpoints = () => {
    setOrigin(destination);
    setDestination(origin);
    setPickingMode(null);
    showToast('Swapped start and destination');
  };

  const handleAddStop = () => {
    if (waypoints.length >= 4) return;
    setWaypoints((prev) => [...prev, { label: '', address: '' }]);
  };

  const handleMapPickLocation = (latLng: google.maps.LatLngLiteral) => {
    const coordLabel = `${latLng.lat.toFixed(4)}, ${latLng.lng.toFixed(4)}`;
    const picked: PlaceEndpoint = {
      label: `Pinned Spot (${coordLabel})`,
      address: coordLabel,
      location: latLng,
    };
    if (pickingMode === 'origin') {
      setOrigin(picked);
      showToast('Starting point pinned on map');
    } else if (pickingMode === 'destination') {
      setDestination(picked);
      showToast('Destination pinned on map');
    }
    setPickingMode(null);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = INDIA_PRESET_CORRIDORS.find((p) => p.id === presetId);
    if (!preset) return;
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setWaypoints([]);
    setPickingMode(null);
    showToast(`Loaded ${preset.city} route`);
  };

  const handlePriorityChange = (preset: PriorityPreset) => {
    setPriorityPreset(preset);
    setWeights(PRIORITY_WEIGHTS[preset]);
  };

  const handleDepartureSelect = (offsetMin: number) => {
    setDepartureOffsetMin(offsetMin);
    showToast(
      offsetMin === 0
        ? 'Showing routes for leaving right now'
        : `Updated forecast for leaving in +${offsetMin} min`
    );
  };

  const handleOptimizeAction = () => {
    setActiveSection('optimizer');
    setComputeTrigger((c) => c + 1);
    showToast('Refreshing live traffic & best route options');
  };

  const congestionStatusText = activeRoute
    ? activeRoute.congestionIndex >= 62
      ? 'Heavy Jam'
      : activeRoute.congestionIndex >= 32
        ? 'Busy'
        : 'Smooth'
    : 'Checking';

  const congestionStatusColor = activeRoute
    ? activeRoute.congestionIndex >= 62
      ? 'text-red-700'
      : activeRoute.congestionIndex >= 32
        ? 'text-amber-700'
        : 'text-emerald-700'
    : 'text-slate-500';

  const delayMinutesVsNormal = activeRoute
    ? Math.max(0, Math.round((activeRoute.mlPredictedDurationSec - activeRoute.staticDurationSec) / 60))
    : 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        {/* Tier 1/2 Quota Banner */}
        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        {/* Strict 3-Zone Top Bar Contract */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setActiveSection('optimizer');
              }}
              className="text-lg font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              RoutePulse
            </a>

            <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
              <button
                type="button"
                onClick={() => setActiveSection('optimizer')}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeSection === 'optimizer'
                    ? 'text-slate-900 border-blue-600'
                    : 'text-slate-500 border-transparent hover:text-slate-900'
                }`}
              >
                Plan Trip
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('forecast')}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeSection === 'forecast'
                    ? 'text-slate-900 border-blue-600'
                    : 'text-slate-500 border-transparent hover:text-slate-900'
                }`}
              >
                Best Time to Leave
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('diagnostics')}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeSection === 'diagnostics'
                    ? 'text-slate-900 border-blue-600'
                    : 'text-slate-500 border-transparent hover:text-slate-900'
                }`}
              >
                How Accuracy Works
              </button>
            </nav>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={handleOptimizeAction}
                disabled={isComputing}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isComputing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Navigation className="w-3.5 h-3.5" />
                )}
                Find Best Route
              </button>
            </div>
          </div>

          {/* Mobile section switcher */}
          <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-2 overflow-x-auto">
            {(
              [
                { id: 'optimizer', label: 'Plan Trip' },
                { id: 'forecast', label: 'Best Time to Leave' },
                { id: 'diagnostics', label: 'How Accuracy Works' },
              ] as const
            ).map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSection === sec.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {sec.label}
              </button>
            ))}
          </div>
        </header>

        <APIProvider
          apiKey={GOOGLE_MAPS_API_KEY}
          libraries={['places', 'routes', 'marker']}
          language="en"
          region="IN"
        >
          <main id="top" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
            {/* Friendly KPI Summary Strip */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16 }}
                className="bg-white border border-slate-200 rounded-xl p-4"
              >
                <div className="text-xs text-slate-500">Expected Travel Time</div>
                <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
                  {activeRoute ? formatDuration(activeRoute.mlPredictedDurationSec) : '—'}
                </div>
                <div className="text-xs text-slate-500 mt-1 tabular-nums">
                  {activeRoute
                    ? delayMinutesVsNormal > 1
                      ? `${delayMinutesVsNormal} min slower than empty roads`
                      : 'Running close to free-flow speed'
                    : 'Checking live road speeds'}
                </div>
              </motion.div>

              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16 }}
                className="bg-white border border-slate-200 rounded-xl p-4"
              >
                <div className="text-xs text-slate-500">Traffic Level</div>
                <div
                  className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${congestionStatusColor}`}
                >
                  {activeRoute ? `${congestionStatusText} · ${activeRoute.congestionIndex}%` : '—'}
                </div>
                <div className="text-xs text-slate-500 mt-1 tabular-nums">
                  {activeRoute
                    ? `${Math.round(activeRoute.speedSummary.normalRatio * 100)}% smooth · ${Math.round(activeRoute.speedSummary.jamRatio * 100)}% jam`
                    : 'Reading live traffic segments'}
                </div>
              </motion.div>

              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16 }}
                className="bg-white border border-slate-200 rounded-xl p-4"
              >
                <div className="text-xs text-slate-500">Best Time to Leave</div>
                <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
                  {bestDepartureWindow
                    ? bestDepartureWindow.offsetMinutes === 0
                      ? 'Leave Now'
                      : bestDepartureWindow.label
                    : '—'}
                </div>
                <div className="text-xs text-slate-500 mt-1 tabular-nums">
                  {bestDepartureWindow
                    ? bestDepartureWindow.delaySavingsSec > 60
                      ? `At ${bestDepartureWindow.departureTimeLabel} · Save ${Math.round(bestDepartureWindow.delaySavingsSec / 60)} min`
                      : `Leaving now gives the fastest trip`
                    : 'Checking upcoming rush hours'}
                </div>
              </motion.div>

              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16 }}
                className="bg-white border border-slate-200 rounded-xl p-4"
              >
                <div className="text-xs text-slate-500">Estimated Trip Cost</div>
                <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
                  {activeRoute
                    ? `${formatInr(activeRoute.estimatedCostInr)} · ${activeRoute.reliabilityPct}% sure`
                    : '—'}
                </div>
                <div className="text-xs text-slate-500 mt-1 tabular-nums">
                  {activeRoute
                    ? `${formatDistance(activeRoute.distanceMeters)} · ${formatCo2Kg(activeRoute.fuelMicroliters, powertrain)} CO2`
                    : 'Calculating fuel & FASTag tolls'}
                </div>
              </motion.div>
            </section>

            {/* Helpful 1-click timing tip banner when waiting saves time */}
            <AnimatePresence>
              {bestDepartureWindow &&
                bestDepartureWindow.offsetMinutes > 0 &&
                bestDepartureWindow.delaySavingsSec >= 120 &&
                departureOffsetMin !== bestDepartureWindow.offsetMinutes && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="bg-white border border-blue-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 text-sm text-slate-800">
                      <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>
                        Tip: Waiting until{' '}
                        <strong className="font-mono text-slate-900">
                          {bestDepartureWindow.departureTimeLabel}
                        </strong>{' '}
                        ({bestDepartureWindow.label}) can save about{' '}
                        <strong className="text-emerald-700">
                          {Math.round(bestDepartureWindow.delaySavingsSec / 60)} minutes
                        </strong>{' '}
                        on this route.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDepartureSelect(bestDepartureWindow.offsetMinutes)}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Try {bestDepartureWindow.label}
                    </button>
                  </motion.div>
                )}
            </AnimatePresence>

            <AnimatePresence mode="wait">
              {activeSection === 'optimizer' && (
                <motion.div
                  key="optimizer"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  {/* Split Operational Workspace: Control Rail + Live Map */}
                  <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                    {/* Left Friendly Trip & Preference Controls */}
                    <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                          <h2 className="text-base font-semibold text-slate-900">
                            Where are you going?
                          </h2>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setIsGuideOpen(true)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600 transition-colors cursor-pointer"
                              title="Open quick guide"
                            >
                              <HelpCircle className="w-3.5 h-3.5" />
                              Guide
                            </button>
                            <button
                              type="button"
                              onClick={handleSwapEndpoints}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                              title="Swap start and destination"
                            >
                              <ArrowUpDown className="w-3.5 h-3.5" />
                              Swap
                            </button>
                          </div>
                        </div>

                        {/* Popular Indian Metro Routes */}
                        <div>
                          <div className="text-xs font-medium text-slate-500 mb-1.5">
                            Popular Indian Routes
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {INDIA_PRESET_CORRIDORS.map((preset) => {
                              const isMatch =
                                origin.address === preset.origin.address &&
                                destination.address === preset.destination.address;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() => handleApplyPreset(preset.id)}
                                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                    isMatch
                                      ? 'bg-slate-900 text-white'
                                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                  }`}
                                >
                                  {preset.title}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Origin, Stops, Destination */}
                        <div className="space-y-3">
                          <PlaceSearchInput
                            id="origin-input"
                            label="Starting Point"
                            placeholder="Search area, metro station, or landmark"
                            value={origin}
                            markerTag="A"
                            markerTone="origin"
                            isPickingOnMap={pickingMode === 'origin'}
                            onTogglePickOnMap={() =>
                              setPickingMode((m) => (m === 'origin' ? null : 'origin'))
                            }
                            onSelect={(ep) => {
                              setOrigin(ep);
                              showToast(`Start set to ${ep.label}`);
                            }}
                          />

                          {waypoints.map((wp, idx) => (
                            <PlaceSearchInput
                              key={`wp-${idx}`}
                              id={`waypoint-${idx}`}
                              label={`Stop ${idx + 1} (Auto-ordered)`}
                              placeholder="Search a stop along the way"
                              value={wp}
                              markerTag={String(idx + 1)}
                              markerTone="stop"
                              onSelect={(ep) =>
                                setWaypoints((prev) =>
                                  prev.map((item, i) => (i === idx ? ep : item))
                                )
                              }
                              onRemove={() =>
                                setWaypoints((prev) => prev.filter((_, i) => i !== idx))
                              }
                            />
                          ))}

                          <PlaceSearchInput
                            id="destination-input"
                            label="Destination"
                            placeholder="Search tech park, station, or airport"
                            value={destination}
                            markerTag="B"
                            markerTone="destination"
                            isPickingOnMap={pickingMode === 'destination'}
                            onTogglePickOnMap={() =>
                              setPickingMode((m) => (m === 'destination' ? null : 'destination'))
                            }
                            onSelect={(ep) => {
                              setDestination(ep);
                              showToast(`Destination set to ${ep.label}`);
                            }}
                          />

                          {waypoints.length < 4 && (
                            <button
                              type="button"
                              onClick={handleAddStop}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add a stop along the way
                            </button>
                          )}
                        </div>

                        {/* Ride & Fuel Type */}
                        <div className="pt-3 border-t border-slate-100 space-y-2.5">
                          <div className="text-xs font-semibold text-slate-800">
                            Choose your ride
                          </div>
                          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                            {(
                              [
                                { id: 'DRIVING', label: 'Car / Cab' },
                                { id: 'TWO_WHEELER', label: '2-Wheeler' },
                                { id: 'TRANSIT', label: 'Metro / Bus' },
                              ] as const
                            ).map((mode) => (
                              <button
                                key={mode.id}
                                type="button"
                                onClick={() => setTravelMode(mode.id)}
                                className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                  travelMode === mode.id
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {mode.label}
                              </button>
                            ))}
                          </div>

                          {travelMode !== 'TRANSIT' && (
                            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                              {(
                                [
                                  { id: 'petrol', label: 'Petrol (₹103/L)' },
                                  { id: 'cng', label: 'CNG (₹78/kg)' },
                                  { id: 'ev', label: 'EV (₹1.4/km)' },
                                ] as const
                              ).map((pt) => (
                                <button
                                  key={pt.id}
                                  type="button"
                                  onClick={() => setPowertrain(pt.id)}
                                  className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                                    powertrain === pt.id
                                      ? 'bg-white text-slate-900 shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {pt.label}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700 pt-1">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showTrafficLayer}
                                onChange={(e) => setShowTrafficLayer(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                              />
                              <Layers className="w-3.5 h-3.5 text-slate-500" />
                              Show Live Traffic
                            </label>

                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={avoidTolls}
                                onChange={(e) => setAvoidTolls(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                              />
                              Skip Toll Roads
                            </label>
                          </div>
                        </div>

                        {/* Departure Timing, Weather & Simple Priority Choice */}
                        <div className="pt-3 border-t border-slate-100 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-800">
                              When are you leaving?
                            </span>
                            <span className="text-xs font-mono text-slate-500 tabular-nums">
                              {departureOffsetMin === 0 ? 'Right Now' : `In +${departureOffsetMin} min`}
                            </span>
                          </div>

                          <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 rounded-lg">
                            {[0, 15, 30, 60, 120].map((min) => (
                              <button
                                key={min}
                                type="button"
                                onClick={() => handleDepartureSelect(min)}
                                className={`py-1 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
                                  departureOffsetMin === min
                                    ? 'bg-white text-blue-700 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {min === 0 ? 'Now' : `+${min}m`}
                              </button>
                            ))}
                          </div>

                          <div>
                            <div className="text-xs font-semibold text-slate-800 mb-1.5">
                              Weather on the road
                            </div>
                            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                              {(
                                [
                                  { id: 'clear', label: 'Clear' },
                                  { id: 'haze', label: 'Hazy' },
                                  { id: 'monsoon', label: 'Rainy' },
                                  { id: 'waterlogging', label: 'Waterlog' },
                                ] as const
                              ).map((w) => (
                                <button
                                  key={w.id}
                                  type="button"
                                  onClick={() => setWeather(w.id)}
                                  className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                                    weather === w.id
                                      ? 'bg-white text-slate-900 shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {w.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-semibold text-slate-800">
                                What matters most?
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowAdvancedTuning((s) => !s)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                {showAdvancedTuning ? 'Hide sliders' : 'Fine-tune'}
                              </button>
                            </div>
                            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                              {(
                                [
                                  { id: 'fastest', label: 'Fastest' },
                                  { id: 'balanced', label: 'Balanced' },
                                  { id: 'eco', label: 'Save Money' },
                                ] as const
                              ).map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => handlePriorityChange(p.id)}
                                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                    priorityPreset === p.id
                                      ? 'bg-white text-slate-900 shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {p.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {showAdvancedTuning && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              className="space-y-2 pt-2 border-t border-slate-100 overflow-hidden"
                            >
                              <div>
                                <div className="flex justify-between text-xs text-slate-600 mb-1">
                                  <span>Speed Priority</span>
                                  <span className="font-mono tabular-nums">{weights.time}%</span>
                                </div>
                                <input
                                  type="range"
                                  min={10}
                                  max={90}
                                  value={weights.time}
                                  onChange={(e) =>
                                    setWeights((w) => ({ ...w, time: Number(e.target.value) }))
                                  }
                                  className="w-full accent-blue-600 cursor-pointer"
                                />
                              </div>
                              <div>
                                <div className="flex justify-between text-xs text-slate-600 mb-1">
                                  <span>On-Time Reliability</span>
                                  <span className="font-mono tabular-nums">
                                    {weights.reliability}%
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={10}
                                  max={90}
                                  value={weights.reliability}
                                  onChange={(e) =>
                                    setWeights((w) => ({
                                      ...w,
                                      reliability: Number(e.target.value),
                                    }))
                                  }
                                  className="w-full accent-blue-600 cursor-pointer"
                                />
                              </div>
                              <div>
                                <div className="flex justify-between text-xs text-slate-600 mb-1">
                                  <span>Junction Jam Risk</span>
                                  <span className="font-mono tabular-nums">
                                    {Math.round(incidentSensitivity * 100)}%
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  value={Math.round(incidentSensitivity * 100)}
                                  onChange={(e) =>
                                    setIncidentSensitivity(Number(e.target.value) / 100)
                                  }
                                  className="w-full accent-blue-600 cursor-pointer"
                                />
                              </div>
                            </motion.div>
                          )}
                        </div>
                      </div>

                      {routeError && (
                        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {routeError}
                        </div>
                      )}
                    </aside>

                    {/* Right Dominant Interactive Google Map Viewport */}
                    <div className="lg:col-span-8 flex flex-col gap-4">
                      {GOOGLE_MAPS_API_KEY ? (
                        <MapCanvas
                          origin={origin}
                          destination={destination}
                          waypoints={waypoints}
                          travelMode={travelMode}
                          avoidTolls={avoidTolls}
                          showTrafficLayer={showTrafficLayer}
                          pickingMode={pickingMode}
                          evaluatedRoutes={evaluatedRoutes}
                          selectedRouteId={selectedRouteId}
                          computeTrigger={computeTrigger}
                          onRoutesComputed={handleRoutesComputed}
                          onComputingChange={setIsComputing}
                          onRouteError={setRouteError}
                          onSelectRoute={setSelectedRouteId}
                          onMapPickLocation={handleMapPickLocation}
                        />
                      ) : (
                        <div className="w-full h-[520px] lg:h-[640px] bg-white border border-slate-200 rounded-xl flex items-center justify-center p-8 text-center">
                          <div className="max-w-md space-y-2">
                            <RouteIcon className="w-8 h-8 text-slate-400 mx-auto" />
                            <div className="text-base font-semibold text-slate-900">
                              Google Maps API Key Required
                            </div>
                            <p className="text-sm text-slate-500">
                              Configure{' '}
                              <code className="font-mono text-xs">VITE_GOOGLE_MAPS_API_KEY</code> to
                              view live Indian metro maps, traffic, and routes.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Friendly Roadway Summary & Trip Card Popup Trigger */}
                      {activeRoute && (
                        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="text-xs font-semibold text-slate-900">
                              Road Highlights · {activeRoute.name}
                            </div>
                            <div className="text-xs text-slate-600 tabular-nums">
                              {activeRoute.roadFeatures
                                ? `${activeRoute.roadFeatures.flyoverCount} flyover sections · ${activeRoute.roadFeatures.narrowRoadCount} narrow road stretches`
                                : travelMode === 'TWO_WHEELER'
                                  ? 'Two-wheeler mode adjusts predictions for easier movement in slow traffic'
                                  : travelMode === 'TRANSIT'
                                    ? 'Public transit estimate based on metro & bus schedules'
                                    : 'Live road conditions active'}
                              {activeRoute.tollInr > 0
                                ? ` · FASTag toll ${formatInr(activeRoute.tollInr)}`
                                : ' · No tolls on this route'}
                            </div>
                          </div>

                          <div className="flex items-center gap-4">
                            <div className="w-36 hidden sm:block">
                              <div className="flex justify-between text-[11px] text-slate-500 font-mono tabular-nums mb-1">
                                <span>Road Flow</span>
                                <span>
                                  {Math.round(activeRoute.speedSummary.normalRatio * 100)}% smooth
                                </span>
                              </div>
                              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden flex">
                                <div
                                  className="bg-blue-600 h-full transition-all duration-300"
                                  style={{
                                    width: `${Math.round(activeRoute.speedSummary.normalRatio * 100)}%`,
                                  }}
                                />
                                <div
                                  className="bg-amber-500 h-full transition-all duration-300"
                                  style={{
                                    width: `${Math.round(activeRoute.speedSummary.slowRatio * 100)}%`,
                                  }}
                                />
                                <div
                                  className="bg-red-600 h-full transition-all duration-300"
                                  style={{
                                    width: `${Math.round(activeRoute.speedSummary.jamRatio * 100)}%`,
                                  }}
                                />
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setSummaryModalRouteId(activeRoute.id)}
                              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              View Trip Summary
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Route Comparison Table */}
                  <section>
                    <RouteComparisonTable
                      routes={evaluatedRoutes}
                      selectedRouteId={selectedRouteId}
                      powertrain={powertrain}
                      onSelectRoute={setSelectedRouteId}
                      onInspectRoute={(id) => setSummaryModalRouteId(id)}
                    />
                  </section>

                  {/* Turn-by-Turn Directions */}
                  {activeRoute && activeRoute.rawRoute.legs && activeRoute.rawRoute.legs.length > 0 && (
                    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setShowSteps((s) => !s)}
                        className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div>
                          <span className="text-sm font-semibold text-slate-900">
                            Step-by-Step Directions · {activeRoute.name}
                          </span>
                          <span className="text-xs text-slate-500 ml-3 tabular-nums">
                            {activeRoute.rawRoute.legs.reduce(
                              (acc, leg) => acc + (leg.steps?.length ?? 0),
                              0
                            )}{' '}
                            steps
                            {optimalRoute && activeRoute.id === optimalRoute.id
                              ? ' · Recommended Route'
                              : ''}
                          </span>
                        </div>
                        {showSteps ? (
                          <ChevronUp className="w-4 h-4 text-slate-500" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-500" />
                        )}
                      </button>

                      {showSteps && (
                        <div className="border-t border-slate-100 divide-y divide-slate-100 max-h-80 overflow-y-auto">
                          {activeRoute.rawRoute.legs.map((leg, legIdx) =>
                            (leg.steps ?? []).map((step, stepIdx) => (
                              <div
                                key={`${legIdx}-${stepIdx}`}
                                className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="w-6 text-slate-400 font-mono tabular-nums shrink-0">
                                    {legIdx + 1}.{stepIdx + 1}
                                  </span>
                                  <span className="text-slate-800 truncate">
                                    {step.instructions || 'Continue straight'}
                                  </span>
                                </div>
                                <span className="font-mono tabular-nums text-slate-500 shrink-0">
                                  {step.distanceMeters ? formatDistance(step.distanceMeters) : '—'}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Forecast & Daily Rhythm Preview */}
                  <section>
                    <ForecastChart
                      forecast={activeForecast}
                      departureWindows={departureWindows}
                      hourlyRhythm={hourlyRhythm}
                      selectedOffsetMin={departureOffsetMin}
                      onSelectOffsetMin={handleDepartureSelect}
                    />
                  </section>
                </motion.div>
              )}

              {activeSection === 'forecast' && (
                <motion.div
                  key="forecast"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  <ForecastChart
                    forecast={activeForecast}
                    departureWindows={departureWindows}
                    hourlyRhythm={hourlyRhythm}
                    selectedOffsetMin={departureOffsetMin}
                    onSelectOffsetMin={handleDepartureSelect}
                  />
                  <RouteComparisonTable
                    routes={evaluatedRoutes}
                    selectedRouteId={selectedRouteId}
                    powertrain={powertrain}
                    onSelectRoute={setSelectedRouteId}
                    onInspectRoute={(id) => setSummaryModalRouteId(id)}
                  />
                </motion.div>
              )}

              {activeSection === 'diagnostics' && (
                <motion.div
                  key="diagnostics"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                >
                  <ModelDiagnosticsPanel metrics={modelMetrics} />
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </APIProvider>

        {/* Clean Footer */}
        <footer className="border-t border-slate-200 bg-white mt-auto">
          <div className="max-w-[1440px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
            <span>RoutePulse India · Smart Traffic Prediction &amp; Route Planner</span>
            <span>
              Live maps &amp; routing by Google Maps Platform · Forecasts tailored for Indian metro
              commutes
            </span>
          </div>
        </footer>

        {/* User-Triggered Popups & Toast */}
        <TripSummaryModal
          isOpen={summaryModalRouteId !== null}
          route={modalRoute}
          origin={origin}
          destination={destination}
          travelMode={travelMode}
          powertrain={powertrain}
          departureOffsetMin={departureOffsetMin}
          baseDate={baseDate}
          onClose={() => setSummaryModalRouteId(null)}
          onCopySuccess={() => showToast('Trip summary copied to clipboard')}
        />

        <QuickGuideModal isOpen={isGuideOpen} onClose={() => setIsGuideOpen(false)} />

        <ToastBanner message={toastMessage} onDismiss={() => setToastMessage(null)} />
      </div>
    </MotionConfig>
  );
}

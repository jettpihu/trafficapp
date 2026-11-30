import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, HelpCircle, Navigation, X } from 'lucide-react';
import { EvaluatedRoute, PlaceEndpoint, PowertrainType, TravelModeOption } from '../types/traffic';
import { formatCo2Kg, formatDistance, formatDuration, formatInr } from '../utils/formatters';

interface TripSummaryModalProps {
  isOpen: boolean;
  route: EvaluatedRoute | null;
  origin: PlaceEndpoint;
  destination: PlaceEndpoint;
  travelMode: TravelModeOption;
  powertrain: PowertrainType;
  departureOffsetMin: number;
  baseDate: Date;
  onClose: () => void;
  onCopySuccess: () => void;
}

export const TripSummaryModal: React.FC<TripSummaryModalProps> = ({
  isOpen,
  route,
  origin,
  destination,
  travelMode,
  powertrain,
  departureOffsetMin,
  baseDate,
  onClose,
  onCopySuccess,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!route) return null;

  const departTime = new Date(baseDate.getTime() + departureOffsetMin * 60_000);
  const arriveTime = new Date(departTime.getTime() + route.mlPredictedDurationSec * 1000);

  const fmtIst = (d: Date) =>
    d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });

  const vehicleName =
    travelMode === 'TWO_WHEELER'
      ? 'Two-Wheeler'
      : travelMode === 'TRANSIT'
        ? 'Metro / Bus'
        : powertrain === 'ev'
          ? 'Electric Car'
          : powertrain === 'cng'
            ? 'CNG Car'
            : 'Petrol Car';

  const trafficLabel =
    route.congestionIndex >= 62
      ? 'Heavy traffic expected'
      : route.congestionIndex >= 32
        ? 'Moderate traffic along the way'
        : 'Smooth flow expected';

  const handleCopy = async () => {
    const summaryText = [
      `RoutePulse India Trip Plan`,
      `From: ${origin.label || origin.address}`,
      `To: ${destination.label || destination.address}`,
      `Route: ${route.name} (${formatDistance(route.distanceMeters)})`,
      `Vehicle: ${vehicleName}`,
      `Depart: ${departureOffsetMin === 0 ? 'Right Now' : fmtIst(departTime) + ' IST'}`,
      `Expected Arrival: ${fmtIst(arriveTime)} IST (${formatDuration(route.mlPredictedDurationSec)})`,
      `Estimated Cost: ${formatInr(route.estimatedCostInr)}${route.tollInr > 0 ? ` (includes ${formatInr(route.tollInr)} FASTag toll)` : ''}`,
      `Arrival Confidence: ${route.reliabilityPct}%`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      onCopySuccess();
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked in restricted frames
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trip-summary-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px]"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
              <div>
                <h3 id="trip-summary-title" className="text-base font-semibold text-slate-900">
                  Your Trip Summary
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{route.name}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Close trip summary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Origin -> Destination */}
              <div className="space-y-2.5 text-sm">
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded bg-slate-900 text-white text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                    A
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">Starting Point</div>
                    <div className="font-medium text-slate-900">
                      {origin.label || origin.address}
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded bg-blue-600 text-white text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                    B
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">Destination</div>
                    <div className="font-medium text-slate-900">
                      {destination.label || destination.address}
                    </div>
                  </div>
                </div>
              </div>

              {/* Key Numbers Grid */}
              <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-100 text-sm">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">Expected Travel Time</div>
                  <div className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatDuration(route.mlPredictedDurationSec)}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    Arrive around {fmtIst(arriveTime)} IST
                  </div>
                </div>

                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">Estimated Cost</div>
                  <div className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatInr(route.estimatedCostInr)}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {route.tollInr > 0
                      ? `Includes ${formatInr(route.tollInr)} FASTag toll`
                      : 'No highway tolls'}
                  </div>
                </div>

                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">Road &amp; Traffic Status</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">{trafficLabel}</div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {formatDistance(route.distanceMeters)} · {route.reliabilityPct}% on-time chance
                  </div>
                </div>

                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">Vehicle &amp; Emissions</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">{vehicleName}</div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {formatCo2Kg(route.fuelMicroliters, powertrain)} CO2 footprint
                  </div>
                </div>
              </div>

              {route.roadFeatures && (
                <div className="text-xs text-slate-700 bg-blue-50/70 border border-blue-100 rounded-xl p-3.5">
                  <span className="font-semibold text-slate-900">Roadway Highlights: </span>
                  This route includes{' '}
                  <span className="font-mono font-medium">
                    {route.roadFeatures.flyoverCount}
                  </span>{' '}
                  flyover{route.roadFeatures.flyoverCount === 1 ? '' : 's'} and{' '}
                  <span className="font-mono font-medium">
                    {route.roadFeatures.narrowRoadCount}
                  </span>{' '}
                  narrow road stretch{route.roadFeatures.narrowRoadCount === 1 ? '' : 'es'}.
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : 'Copy Trip Summary'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

interface QuickGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-guide-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px]"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-blue-600" />
                <h3 id="quick-guide-title" className="text-base font-semibold text-slate-900">
                  How to Use RoutePulse India
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Close guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm text-slate-600">
              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div>
                  <div className="font-semibold text-slate-900">Pick Your Start &amp; Destination</div>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Type any Indian landmark, metro station, or tech park, choose one of the popular
                    city routes, or click <strong className="text-slate-700">Pick on map</strong> to
                    tap directly on the map.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div>
                  <div className="font-semibold text-slate-900">Match Your Ride &amp; Weather</div>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Switch between Car/Cab, Two-Wheeler, or Metro/Bus, and choose Petrol, CNG, or EV
                    to see real trip costs in Rupees including FASTag tolls. Set weather to Monsoon
                    or Waterlogging to see realistic slowdown predictions.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <div>
                  <div className="font-semibold text-slate-900">Beat Rush Hour With Smart Timing</div>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Check the <strong className="text-slate-700">Best Time to Leave</strong> chart to
                    see if waiting 15–30 minutes helps you skip peak jam and save fuel.
                  </p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

interface ToastBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ message, onDismiss }) => {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-3 text-xs font-medium"
          role="status"
          aria-live="polite"
        >
          <Navigation className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="flex-1">{message}</span>
          <button
            type="button"
            onClick={onDismiss}
            className="text-slate-400 hover:text-white transition-colors cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

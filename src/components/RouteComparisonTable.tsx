import React from 'react';
import { motion } from 'motion/react';
import { Eye } from 'lucide-react';
import { EvaluatedRoute, PowertrainType } from '../types/traffic';
import { formatCo2Kg, formatDistance, formatDuration, formatInr } from '../utils/formatters';

interface RouteComparisonTableProps {
  routes: EvaluatedRoute[];
  selectedRouteId: string | null;
  powertrain: PowertrainType;
  onSelectRoute: (routeId: string) => void;
  onInspectRoute: (routeId: string) => void;
}

export const RouteComparisonTable: React.FC<RouteComparisonTableProps> = ({
  routes,
  selectedRouteId,
  powertrain,
  onSelectRoute,
  onInspectRoute,
}) => {
  if (routes.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
        Enter a starting point and destination above to compare routes, travel times, and costs.
      </div>
    );
  }

  const activeId = selectedRouteId ?? routes[0].id;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Compare All Available Routes</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Sorted from best overall match to slowest. Click any route to preview it on the map, or
            open its full Trip Summary.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono tabular-nums">
          {routes.length} {routes.length === 1 ? 'route found' : 'routes found'}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
              <th className="py-3 px-4">Route Option</th>
              <th className="py-3 px-3 text-right">Distance</th>
              <th className="py-3 px-3 text-right">Now (Live)</th>
              <th className="py-3 px-3 text-right">Expected Time</th>
              <th className="py-3 px-3 text-right">Traffic</th>
              <th className="py-3 px-3 text-right">Est. Cost</th>
              <th className="py-3 px-3 text-right">CO2</th>
              <th className="py-3 px-3 text-right">On-Time</th>
              <th className="py-3 px-4 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {routes.map((route, idx) => {
              const isSelected = route.id === activeId;
              const congestionLabel =
                route.congestionIndex >= 62
                  ? 'Heavy Jam'
                  : route.congestionIndex >= 32
                    ? 'Busy'
                    : 'Smooth';
              const congestionColor =
                route.congestionIndex >= 62
                  ? 'text-red-700'
                  : route.congestionIndex >= 32
                    ? 'text-amber-700'
                    : 'text-emerald-700';

              return (
                <motion.tr
                  key={route.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, delay: idx * 0.04 }}
                  onClick={() => onSelectRoute(route.id)}
                  className={`transition-colors cursor-pointer ${
                    isSelected ? 'bg-blue-50/75' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-5 h-5 rounded text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{route.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {idx === 0 ? 'Recommended Best Match' : 'Alternative Option'}
                          {route.roadFeatures
                            ? ` · ${route.roadFeatures.flyoverCount} flyovers · ${route.roadFeatures.narrowRoadCount} narrow`
                            : ''}
                          {route.tollInr > 0 ? ` · FASTag ${formatInr(route.tollInr)}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                    {formatDistance(route.distanceMeters)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                    {formatDuration(route.liveDurationSec)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                    {formatDuration(route.mlPredictedDurationSec)}
                  </td>
                  <td className={`py-3 px-3 text-right font-mono tabular-nums ${congestionColor}`}>
                    {congestionLabel} ({route.congestionIndex}%)
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatInr(route.estimatedCostInr)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                    {formatCo2Kg(route.fuelMicroliters, powertrain)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                    {route.reliabilityPct}%
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectRoute(route.id);
                        onInspectRoute(route.id);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Summary
                    </button>
                  </td>
                </motion.tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

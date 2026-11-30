import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { DepartureWindowOption, ForecastPoint, HourlyRhythmPoint } from '../types/traffic';
import { formatDuration } from '../utils/formatters';

interface ForecastChartProps {
  forecast: ForecastPoint[];
  departureWindows: DepartureWindowOption[];
  hourlyRhythm: HourlyRhythmPoint[];
  selectedOffsetMin: number;
  onSelectOffsetMin: (offsetMin: number) => void;
}

function friendlyStatus(status: ForecastPoint['status']): string {
  if (status === 'Severe') return 'Heavy Jam';
  if (status === 'Moderate') return 'Busy';
  return 'Smooth';
}

export const ForecastChart: React.FC<ForecastChartProps> = ({
  forecast,
  departureWindows,
  hourlyRhythm,
  selectedOffsetMin,
  onSelectOffsetMin,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartMetrics = useMemo(() => {
    if (forecast.length === 0) return null;
    const width = 760;
    const height = 240;
    const pad = { top: 20, right: 20, bottom: 34, left: 48 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const allMins = forecast.flatMap((p) => [
      p.p90DurationSec / 60,
      p.freeFlowDurationSec / 60,
    ]);
    const minVal = Math.max(0, Math.floor(Math.min(...allMins) * 0.85));
    const maxVal = Math.ceil(Math.max(...allMins) * 1.08);
    const span = Math.max(1, maxVal - minVal);

    const xFor = (i: number) => pad.left + (i / Math.max(1, forecast.length - 1)) * plotW;
    const yFor = (mins: number) => pad.top + (1 - (mins - minVal) / span) * plotH;

    const linePath = forecast
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.predictedDurationSec / 60).toFixed(1)}`
      )
      .join(' ');

    const freeFlowY = yFor(forecast[0].freeFlowDurationSec / 60);

    const upperPts = forecast.map(
      (p, i) => `${xFor(i).toFixed(1)},${yFor(p.p90DurationSec / 60).toFixed(1)}`
    );
    const lowerPts = [...forecast]
      .reverse()
      .map((p, revI) => {
        const origI = forecast.length - 1 - revI;
        return `${xFor(origI).toFixed(1)},${yFor(p.p10DurationSec / 60).toFixed(1)}`;
      });
    const bandPolygon = [...upperPts, ...lowerPts].join(' ');

    let bestIdx = 0;
    for (let i = 1; i <= Math.min(8, forecast.length - 1); i++) {
      if (forecast[i].predictedDurationSec < forecast[bestIdx].predictedDurationSec) {
        bestIdx = i;
      }
    }

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minVal + span * t;
      return { val: Math.round(val), y: yFor(val) };
    });

    return {
      width,
      height,
      pad,
      plotW,
      plotH,
      xFor,
      yFor,
      linePath,
      freeFlowY,
      bandPolygon,
      bestIdx,
      yTicks,
    };
  }, [forecast]);

  if (!chartMetrics || forecast.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
        Pick a start and destination above to see how traffic will change over the next 6 hours.
      </div>
    );
  }

  const activeIdx =
    hoverIdx !== null
      ? hoverIdx
      : Math.min(forecast.length - 1, Math.max(0, Math.round(selectedOffsetMin / 15)));
  const activePoint = forecast[activeIdx];
  const bestPoint = forecast[chartMetrics.bestIdx];

  const statusColor =
    activePoint.status === 'Severe'
      ? 'text-red-700'
      : activePoint.status === 'Moderate'
        ? 'text-amber-700'
        : 'text-emerald-700';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Main 6-hour ML Forecast Curve */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Next 6 Hours Traffic Outlook (IST)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Hover over the chart to inspect any time. Best window is{' '}
                <span className="font-mono font-medium text-slate-800">
                  {bestPoint.timeLabel === 'Now' ? 'Right Now' : `${bestPoint.timeLabel} IST`}
                </span>{' '}
                ({formatDuration(bestPoint.predictedDurationSec)}).
              </p>
            </div>

            <div className="flex items-center gap-5 text-xs tabular-nums">
              <div>
                <div className="text-slate-500">At Selected Time</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {activePoint.timeLabel === 'Now' ? 'Right Now' : `${activePoint.timeLabel} IST`} ·{' '}
                  {formatDuration(activePoint.predictedDurationSec)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Traffic Level</div>
                <div className={`font-mono font-semibold mt-0.5 ${statusColor}`}>
                  {friendlyStatus(activePoint.status)} ({activePoint.congestionIndex}%)
                </div>
              </div>
              <div>
                <div className="text-slate-500">Avg. Speed</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {activePoint.predictedSpeedKmh.toFixed(0)} km/h
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartMetrics.width} ${chartMetrics.height}`}
              className="w-full h-auto min-w-[540px] select-none"
              role="img"
              aria-label="Next 6 hours expected travel time chart"
            >
              {chartMetrics.yTicks.map((tick, i) => (
                <g key={i}>
                  <line
                    x1={chartMetrics.pad.left}
                    x2={chartMetrics.width - chartMetrics.pad.right}
                    y1={tick.y}
                    y2={tick.y}
                    stroke="#E2E8F0"
                    strokeWidth={1}
                  />
                  <text
                    x={chartMetrics.pad.left - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    {tick.val}m
                  </text>
                </g>
              ))}

              <line
                x1={chartMetrics.pad.left}
                x2={chartMetrics.width - chartMetrics.pad.right}
                y1={chartMetrics.freeFlowY}
                y2={chartMetrics.freeFlowY}
                stroke="#94A3B8"
                strokeWidth={1.25}
                strokeDasharray="4 4"
              />
              <text
                x={chartMetrics.width - chartMetrics.pad.right}
                y={chartMetrics.freeFlowY - 5}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono"
              >
                Zero-Traffic Time ({Math.round(forecast[0].freeFlowDurationSec / 60)}m)
              </text>

              <polygon points={chartMetrics.bandPolygon} fill="#2563EB" fillOpacity={0.12} />

              <path
                d={chartMetrics.linePath}
                fill="none"
                stroke="#2563EB"
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
              />

              <circle
                cx={chartMetrics.xFor(chartMetrics.bestIdx)}
                cy={chartMetrics.yFor(bestPoint.predictedDurationSec / 60)}
                r={5}
                fill="#16A34A"
                stroke="#FFFFFF"
                strokeWidth={2}
              />

              <line
                x1={chartMetrics.xFor(activeIdx)}
                x2={chartMetrics.xFor(activeIdx)}
                y1={chartMetrics.pad.top}
                y2={chartMetrics.height - chartMetrics.pad.bottom}
                stroke="#0F172A"
                strokeWidth={1}
                strokeOpacity={0.35}
              />
              <circle
                cx={chartMetrics.xFor(activeIdx)}
                cy={chartMetrics.yFor(activePoint.predictedDurationSec / 60)}
                r={4.5}
                fill="#0F172A"
                stroke="#FFFFFF"
                strokeWidth={1.75}
              />

              {forecast.map((pt, idx) =>
                idx % 4 === 0 ? (
                  <text
                    key={pt.offsetMinutes}
                    x={chartMetrics.xFor(idx)}
                    y={chartMetrics.height - 10}
                    textAnchor="middle"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {pt.timeLabel}
                  </text>
                ) : null
              )}

              {forecast.map((pt, idx) => {
                const colW = chartMetrics.plotW / forecast.length;
                return (
                  <rect
                    key={`hit-${pt.offsetMinutes}`}
                    x={chartMetrics.xFor(idx) - colW / 2}
                    y={chartMetrics.pad.top}
                    width={colW}
                    height={chartMetrics.plotH}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    onClick={() => {
                      if (pt.offsetMinutes <= 120) {
                        onSelectOffsetMin(pt.offsetMinutes);
                      }
                    }}
                  />
                );
              })}
            </svg>
          </div>

          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-blue-600 inline-block" />
                Expected Time
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-2.5 bg-blue-600/15 inline-block rounded-xs" />
                Likely Range
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                Best Time to Leave
              </span>
            </div>
            <div className="font-mono tabular-nums">
              Typical range: {formatDuration(activePoint.p10DurationSec)} –{' '}
              {formatDuration(activePoint.p90DurationSec)}
            </div>
          </div>
        </div>

        {/* Departure Window Optimizer */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">Best Time to Leave</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tap any departure option below to test how much time you save.
            </p>
          </div>

          <div className="mt-3 divide-y divide-slate-100 flex-1">
            {departureWindows.map((win) => {
              const isSelected = win.offsetMinutes === selectedOffsetMin;
              const savesMin = Math.round(win.delaySavingsSec / 60);
              return (
                <motion.button
                  key={win.offsetMinutes}
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => onSelectOffsetMin(win.offsetMinutes)}
                  className={`w-full text-left py-2.5 px-3 rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50 text-slate-900'
                      : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span
                        className={isSelected ? 'text-blue-700 font-semibold' : 'text-slate-900'}
                      >
                        {win.label}
                      </span>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        {win.departureTimeLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">{win.routeName}</div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-sm font-mono font-semibold text-slate-900">
                      {formatDuration(win.predictedDurationSec)}
                    </div>
                    <div
                      className={`text-[11px] font-mono ${
                        savesMin > 0
                          ? 'text-emerald-700 font-medium'
                          : savesMin < 0
                            ? 'text-amber-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {savesMin > 0
                        ? `Save ${savesMin} min`
                        : savesMin < 0
                          ? `+${Math.abs(savesMin)} min slower`
                          : 'Current time'}
                    </div>
                  </div>
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 06:00–23:00 IST Daily Corridor Rhythm Strip */}
      {hourlyRhythm.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Typical Traffic Through the Day (6 AM – 11 PM IST)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                See when morning and evening rush hours peak on this route so you can plan ahead.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                Smooth
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                Busy
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
                Heavy Jam
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-6 sm:grid-cols-9 lg:grid-cols-18 gap-2">
            {hourlyRhythm.map((slot) => {
              const barColor =
                slot.status === 'Severe'
                  ? 'bg-red-500'
                  : slot.status === 'Moderate'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';
              const textColor =
                slot.status === 'Severe'
                  ? 'text-red-700'
                  : slot.status === 'Moderate'
                    ? 'text-amber-700'
                    : 'text-emerald-700';

              const hr12 = slot.hour === 12 ? '12p' : slot.hour > 12 ? `${slot.hour - 12}p` : `${slot.hour}a`;

              return (
                <div
                  key={slot.hour}
                  className="flex flex-col items-center justify-end p-2 rounded-lg bg-slate-50 border border-slate-100 hover:border-slate-300 transition-colors"
                  title={`${slot.label} IST: ~${Math.round(slot.predictedDurationSec / 60)} min (${friendlyStatus(slot.status)})`}
                >
                  <div className="w-full h-14 flex items-end justify-center">
                    <div
                      className={`w-full rounded-xs transition-all duration-200 ${barColor}`}
                      style={{ height: `${Math.max(16, slot.congestionIndex)}%` }}
                    />
                  </div>
                  <div className="text-[11px] font-mono font-semibold text-slate-800 tabular-nums mt-2">
                    {hr12}
                  </div>
                  <div className={`text-[10px] font-mono tabular-nums ${textColor}`}>
                    {Math.round(slot.predictedDurationSec / 60)}m
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

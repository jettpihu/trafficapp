import React from 'react';
import { MLModelMetrics } from '../types/traffic';

interface ModelDiagnosticsPanelProps {
  metrics: MLModelMetrics;
}

export const ModelDiagnosticsPanel: React.FC<ModelDiagnosticsPanelProps> = ({ metrics }) => {
  const scatterSize = 260;
  const pad = 32;
  const plotSpan = scatterSize - pad * 2;
  const toCoord = (val: number) => pad + (val / 100) * plotSpan;
  const toYCoord = (val: number) => scatterSize - pad - (val / 100) * plotSpan;

  return (
    <div className="space-y-6">
      {/* Friendly Accuracy KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Prediction Accuracy (R²)</div>
          <div className="text-2xl font-mono font-semibold text-emerald-700 tabular-nums mt-1">
            {(metrics.r2 * 100).toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            How closely predictions match real patterns
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Average Margin of Error</div>
          <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
            ±{metrics.mapePct.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Tested across {metrics.holdoutSamples} unseen time slots
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">RMSE Error Score</div>
          <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
            {metrics.rmse.toFixed(4)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            MAE {metrics.mae.toFixed(4)} (lower is better)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Historical Samples Learned</div>
          <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-1">
            {metrics.trainingSamples.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Independent Indian traffic flow profiles
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Feature Importance */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              What Affects Traffic Most?
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Our prediction engine blends two machine learning models ({metrics.architecture}) to
              weigh these five real-world factors:
            </p>
          </div>

          <div className="mt-4 space-y-4">
            {metrics.featureImportances.map((fi) => (
              <div key={fi.feature}>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium text-slate-800">{fi.feature}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {fi.weight.toFixed(1)}% impact
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, fi.weight * 2.2)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-600 leading-relaxed">
            Privacy &amp; Data Note: The machine learning model is trained purely on independent
            road-capacity and rush-hour patterns. Live Google Maps traffic is only used at the
            moment you search so your forecasts stay fresh and accurate.
          </div>
        </div>

        {/* Predicted vs Actual Holdout Scatter */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              Prediction vs. Actual Check
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Dots close to the diagonal line show accurate traffic forecasts on test days.
            </p>
          </div>

          <div className="mt-4 flex-1 flex items-center justify-center">
            <svg
              viewBox={`0 0 ${scatterSize} ${scatterSize}`}
              className="w-full max-w-[280px] h-auto"
              role="img"
              aria-label="Predicted vs actual traffic accuracy chart"
            >
              {[0, 25, 50, 75, 100].map((v) => (
                <g key={v}>
                  <line
                    x1={pad}
                    x2={scatterSize - pad}
                    y1={toYCoord(v)}
                    y2={toYCoord(v)}
                    stroke="#F1F5F9"
                    strokeWidth={1}
                  />
                  <line
                    x1={toCoord(v)}
                    x2={toCoord(v)}
                    y1={pad}
                    y2={scatterSize - pad}
                    stroke="#F1F5F9"
                    strokeWidth={1}
                  />
                  <text
                    x={pad - 6}
                    y={toYCoord(v) + 3}
                    textAnchor="end"
                    className="fill-slate-400 text-[9px] font-mono"
                  >
                    {v}
                  </text>
                  <text
                    x={toCoord(v)}
                    y={scatterSize - pad + 14}
                    textAnchor="middle"
                    className="fill-slate-400 text-[9px] font-mono"
                  >
                    {v}
                  </text>
                </g>
              ))}

              <line
                x1={toCoord(0)}
                y1={toYCoord(0)}
                x2={toCoord(100)}
                y2={toYCoord(100)}
                stroke="#94A3B8"
                strokeWidth={1.25}
                strokeDasharray="3 3"
              />

              {metrics.validationSamples.map((s, idx) => (
                <circle
                  key={idx}
                  cx={toCoord(s.actualCongestion)}
                  cy={toYCoord(s.predictedCongestion)}
                  r={2.8}
                  fill={s.isWeekend ? '#0EA5E9' : '#2563EB'}
                  fillOpacity={0.75}
                />
              ))}

              <text
                x={scatterSize / 2}
                y={scatterSize - 4}
                textAnchor="middle"
                className="fill-slate-500 text-[10px]"
              >
                Actual Traffic Level
              </text>
              <text
                x={10}
                y={scatterSize / 2}
                textAnchor="middle"
                transform={`rotate(-90 10 ${scatterSize / 2})`}
                className="fill-slate-500 text-[10px]"
              >
                Predicted
              </text>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};

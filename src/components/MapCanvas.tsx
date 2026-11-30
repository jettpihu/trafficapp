import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  MapMouseEvent,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  EvaluatedRoute,
  IndiaRoadFeatures,
  PlaceEndpoint,
  RouteCategory,
  TravelModeOption,
} from '../types/traffic';
import { formatDistance, formatDuration, formatInr, isQuotaError } from '../utils/formatters';

interface RawRouteCandidate {
  id: string;
  name: string;
  category: RouteCategory;
  rawRoute: google.maps.routes.Route;
  roadFeatures?: IndiaRoadFeatures;
}

interface MapCanvasProps {
  origin: PlaceEndpoint;
  destination: PlaceEndpoint;
  waypoints: PlaceEndpoint[];
  travelMode: TravelModeOption;
  avoidTolls: boolean;
  showTrafficLayer: boolean;
  pickingMode: 'origin' | 'destination' | null;
  evaluatedRoutes: EvaluatedRoute[];
  selectedRouteId: string | null;
  computeTrigger: number;
  onRoutesComputed: (candidates: RawRouteCandidate[]) => void;
  onComputingChange: (loading: boolean) => void;
  onRouteError: (message: string | null) => void;
  onSelectRoute: (routeId: string) => void;
  onMapPickLocation: (latLng: google.maps.LatLngLiteral) => void;
  onResolvedEndpoints?: (resolved: {
    origin?: google.maps.LatLngLiteral;
    destination?: google.maps.LatLngLiteral;
    waypoints?: google.maps.LatLngLiteral[];
  }) => void;
}

function toLatLngLiteral(
  loc: google.maps.LatLng | google.maps.LatLngLiteral | null | undefined
): google.maps.LatLngLiteral | undefined {
  if (!loc) return undefined;
  if (typeof (loc as google.maps.LatLng).lat === 'function') {
    const ll = loc as google.maps.LatLng;
    return { lat: ll.lat(), lng: ll.lng() };
  }
  const lit = loc as google.maps.LatLngLiteral;
  if (typeof lit.lat === 'number' && typeof lit.lng === 'number') {
    return { lat: lit.lat, lng: lit.lng };
  }
  return undefined;
}

function routeSignature(r: google.maps.routes.Route): string {
  return `${r.distanceMeters ?? 0}_${Math.round((r.staticDurationMillis ?? 0) / 1000)}`;
}

function extractIndiaRoadFeatures(route: google.maps.routes.Route | undefined): IndiaRoadFeatures | undefined {
  if (!route) return undefined;
  const details = (
    route as unknown as {
      polylineDetails?: {
        flyoverInfo?: Array<{
          flyoverPresence?: string;
          polylinePointIndex?: { startIndex?: number; endIndex?: number };
        }>;
        narrowRoadInfo?: Array<{
          narrowRoadPresence?: string;
          polylinePointIndex?: { startIndex?: number; endIndex?: number };
        }>;
      };
    }
  ).polylineDetails;

  if (!details) return undefined;

  const flyoverSegments = (details.flyoverInfo ?? [])
    .filter((f) => f.flyoverPresence === 'EXISTS' && f.polylinePointIndex)
    .map((f) => ({
      startIndex: f.polylinePointIndex?.startIndex ?? 0,
      endIndex: f.polylinePointIndex?.endIndex ?? 0,
    }));

  const narrowRoadSegments = (details.narrowRoadInfo ?? [])
    .filter((n) => n.narrowRoadPresence === 'EXISTS' && n.polylinePointIndex)
    .map((n) => ({
      startIndex: n.polylinePointIndex?.startIndex ?? 0,
      endIndex: n.polylinePointIndex?.endIndex ?? 0,
    }));

  if (flyoverSegments.length === 0 && narrowRoadSegments.length === 0) {
    return undefined;
  }

  return {
    flyoverCount: flyoverSegments.length,
    narrowRoadCount: narrowRoadSegments.length,
    flyoverSegments,
    narrowRoadSegments,
  };
}

const TrafficLayerOverlay: React.FC<{ visible: boolean }> = ({ visible }) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const layerRef = useRef<google.maps.TrafficLayer | null>(null);

  useEffect(() => {
    if (!map || !mapsLib) return;
    if (!layerRef.current) {
      layerRef.current = new mapsLib.TrafficLayer();
    }
    layerRef.current.setMap(visible ? map : null);

    return () => {
      if (layerRef.current) {
        layerRef.current.setMap(null);
      }
    };
  }, [map, mapsLib, visible]);

  return null;
};

const RouteController: React.FC<{
  origin: PlaceEndpoint;
  destination: PlaceEndpoint;
  waypoints: PlaceEndpoint[];
  travelMode: TravelModeOption;
  avoidTolls: boolean;
  evaluatedRoutes: EvaluatedRoute[];
  selectedRouteId: string | null;
  computeTrigger: number;
  onRoutesComputed: (candidates: RawRouteCandidate[]) => void;
  onComputingChange: (loading: boolean) => void;
  onRouteError: (message: string | null) => void;
  onSelectRoute: (routeId: string) => void;
  onResolvedEndpoints?: MapCanvasProps['onResolvedEndpoints'];
}> = ({
  origin,
  destination,
  waypoints,
  travelMode,
  avoidTolls,
  evaluatedRoutes,
  selectedRouteId,
  computeTrigger,
  onRoutesComputed,
  onComputingChange,
  onRouteError,
  onSelectRoute,
  onResolvedEndpoints,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!routesLib || !map) return;
    const originInput = origin.location ?? origin.address;
    const destInput = destination.location ?? destination.address;
    if (!originInput || !destInput) return;

    let cancelled = false;
    onComputingChange(true);
    onRouteError(null);

    const fields = [
      'path',
      'speedPaths',
      'routeLabels',
      'distanceMeters',
      'durationMillis',
      'staticDurationMillis',
      'viewport',
      'legs',
      'travelAdvisory',
      'localizedValues',
      'warnings',
      'optimizedIntermediateWaypointIndices',
    ];

    const validWaypoints = waypoints
      .map((wp) => wp.location ?? wp.address)
      .filter((wp) => Boolean(wp));

    const isMotorized = travelMode === 'DRIVING' || travelMode === 'TWO_WHEELER';

    const baseRequest: google.maps.routes.ComputeRoutesRequest = {
      origin: originInput,
      destination: destInput,
      travelMode: travelMode as google.maps.TravelMode,
      fields,
      ...(validWaypoints.length > 0
        ? {
            intermediates: validWaypoints.map((loc) => ({ location: loc })),
            optimizeWaypointOrder: true,
          }
        : {
            computeAlternativeRoutes: true,
          }),
      ...(isMotorized
        ? {
            routingPreference: 'TRAFFIC_AWARE' as google.maps.routes.RoutingPreference,
            extraComputations: ['TRAFFIC_ON_POLYLINE', 'FUEL_CONSUMPTION', 'TOLLS'],
            routeModifiers: {
              avoidTolls,
            },
          }
        : {}),
    };

    const requests: Array<Promise<{ tag: string; routes: google.maps.routes.Route[] }>> = [
      routesLib.Route.computeRoutes(baseRequest).then((res) => ({
        tag: 'primary',
        routes: res.routes ?? [],
      })),
    ];

    if (travelMode === 'DRIVING' && validWaypoints.length === 0) {
      // Surface arterial bypass (avoiding ring roads / highways)
      requests.push(
        routesLib.Route.computeRoutes({
          origin: originInput,
          destination: destInput,
          travelMode: 'DRIVING' as google.maps.TravelMode,
          routingPreference: 'TRAFFIC_AWARE' as google.maps.routes.RoutingPreference,
          extraComputations: ['TRAFFIC_ON_POLYLINE', 'FUEL_CONSUMPTION', 'TOLLS'],
          routeModifiers: {
            avoidHighways: true,
            avoidTolls,
          },
          fields,
        })
          .then((res) => ({ tag: 'arterial', routes: res.routes ?? [] }))
          .catch(() => ({ tag: 'arterial', routes: [] }))
      );

      // Fuel-efficient reference corridor
      requests.push(
        routesLib.Route.computeRoutes({
          origin: originInput,
          destination: destInput,
          travelMode: 'DRIVING' as google.maps.TravelMode,
          routingPreference: 'TRAFFIC_AWARE' as google.maps.routes.RoutingPreference,
          extraComputations: ['TRAFFIC_ON_POLYLINE', 'FUEL_CONSUMPTION', 'TOLLS'],
          requestedReferenceRoutes: ['FUEL_EFFICIENT' as google.maps.routes.ReferenceRoute],
          routeModifiers: {
            avoidTolls,
            vehicleInfo: {
              emissionType: 'GASOLINE' as google.maps.routes.VehicleEmissionType,
            },
          },
          fields,
        })
          .then((res) => ({ tag: 'eco', routes: res.routes ?? [] }))
          .catch(() => ({ tag: 'eco', routes: [] }))
      );

      // India-exclusive Flyover & Narrow Road geometry enrichment (pre-GA; graceful fallback)
      requests.push(
        routesLib.Route.computeRoutes({
          origin: originInput,
          destination: destInput,
          travelMode: 'DRIVING' as google.maps.TravelMode,
          extraComputations: ['FLYOVER_INFO_ON_POLYLINE', 'NARROW_ROAD_INFO_ON_POLYLINE'],
          fields: ['path', 'polylineDetails'],
        } as unknown as google.maps.routes.ComputeRoutesRequest)
          .then((res) => ({ tag: 'india_details', routes: res.routes ?? [] }))
          .catch(() => ({ tag: 'india_details', routes: [] }))
      );
    }

    Promise.all(requests)
      .then((results) => {
        if (cancelled) return;
        const primaryBatch = results.find((r) => r.tag === 'primary')?.routes ?? [];
        const arterialBatch = results.find((r) => r.tag === 'arterial')?.routes ?? [];
        const ecoBatch = results.find((r) => r.tag === 'eco')?.routes ?? [];
        const indiaDetailsBatch = results.find((r) => r.tag === 'india_details')?.routes ?? [];

        const primaryRoadFeatures = extractIndiaRoadFeatures(indiaDetailsBatch[0]);

        const seenSigs: Record<string, boolean> = {};
        const candidates: RawRouteCandidate[] = [];

        primaryBatch.forEach((route, idx) => {
          const sig = routeSignature(route);
          if (!seenSigs[sig]) {
            seenSigs[sig] = true;
            candidates.push({
              id: idx === 0 ? 'route-primary' : `route-alt-${idx}`,
              name:
                idx === 0
                  ? validWaypoints.length > 0
                    ? 'Optimized Multi-Stop Corridor'
                    : 'Primary Express Corridor'
                  : `Alternative Corridor ${idx}`,
              category: idx === 0 ? 'fastest' : 'alternative',
              rawRoute: route,
              roadFeatures: idx === 0 ? primaryRoadFeatures : undefined,
            });
          }
        });

        arterialBatch.forEach((route, idx) => {
          if (idx > 0) return;
          const sig = routeSignature(route);
          if (!seenSigs[sig]) {
            seenSigs[sig] = true;
            candidates.push({
              id: 'route-arterial',
              name: 'Inner Arterial Bypass (No Highways)',
              category: 'arterial_bypass',
              rawRoute: route,
            });
          }
        });

        ecoBatch.forEach((route) => {
          const labels = (route.routeLabels as string[] | undefined) ?? [];
          const isEco = labels.includes('FUEL_EFFICIENT');
          const sig = routeSignature(route);
          if (isEco && !seenSigs[sig]) {
            seenSigs[sig] = true;
            candidates.push({
              id: 'route-eco',
              name: 'Eco-Optimal Fuel Corridor',
              category: 'eco_efficient',
              rawRoute: route,
            });
          }
        });

        if (candidates.length === 0) {
          onRouteError('No drivable route found between these locations.');
          onRoutesComputed([]);
          onComputingChange(false);
          return;
        }

        const leadRoute = candidates[0].rawRoute;
        if (leadRoute.viewport) {
          map.fitBounds(leadRoute.viewport, 48);
        }

        if (onResolvedEndpoints && leadRoute.legs && leadRoute.legs.length > 0) {
          const firstLeg = leadRoute.legs[0];
          const lastLeg = leadRoute.legs[leadRoute.legs.length - 1];
          const resolvedOrigin = toLatLngLiteral(firstLeg.startLocation);
          const resolvedDest = toLatLngLiteral(lastLeg.endLocation);
          const resolvedWaypoints: google.maps.LatLngLiteral[] = [];
          for (let i = 0; i < leadRoute.legs.length - 1; i++) {
            const pt = toLatLngLiteral(leadRoute.legs[i].endLocation);
            if (pt) resolvedWaypoints.push(pt);
          }
          onResolvedEndpoints({
            origin: resolvedOrigin,
            destination: resolvedDest,
            waypoints: resolvedWaypoints,
          });
        }

        onRoutesComputed(candidates);
        onComputingChange(false);
      })
      .catch((err) => {
        if (cancelled) return;
        onComputingChange(false);
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          onRouteError('Google Maps Platform quota reached.');
        } else {
          onRouteError(
            err instanceof Error
              ? err.message
              : 'Unable to calculate route. Try selecting specific Indian addresses.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    routesLib,
    map,
    origin.address,
    origin.location?.lat,
    origin.location?.lng,
    destination.address,
    destination.location?.lat,
    destination.location?.lng,
    JSON.stringify(waypoints.map((w) => w.location ?? w.address)),
    travelMode,
    avoidTolls,
    computeTrigger,
  ]);

  // Render polylines cleanly whenever selectedRouteId or evaluatedRoutes updates
  useEffect(() => {
    if (!map) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (evaluatedRoutes.length === 0) return;

    const activeId = selectedRouteId ?? evaluatedRoutes[0].id;
    const created: google.maps.Polyline[] = [];

    for (const item of evaluatedRoutes) {
      if (item.id === activeId) continue;
      const altPolylines = item.rawRoute.createPolylines({
        polylineOptions: {
          strokeColor: '#64748B',
          strokeOpacity: 0.45,
          strokeWeight: 4,
          zIndex: 5,
        },
      });
      altPolylines.forEach((poly) => {
        poly.setOptions({
          strokeColor: '#64748B',
          strokeOpacity: 0.45,
          strokeWeight: 4,
          zIndex: 5,
          clickable: true,
        });
        poly.addListener('click', () => onSelectRoute(item.id));
        poly.setMap(map);
        created.push(poly);
      });
    }

    const selected = evaluatedRoutes.find((r) => r.id === activeId) ?? evaluatedRoutes[0];
    if (selected) {
      const activePolylines = selected.rawRoute.createPolylines({
        polylineOptions: (defaults, details) => {
          const speed = details?.speed;
          const color =
            speed === 'TRAFFIC_JAM'
              ? '#DC2626'
              : speed === 'SLOW'
                ? '#D97706'
                : '#2563EB';
          return {
            ...defaults,
            strokeColor: color,
            strokeOpacity: 0.96,
            strokeWeight: 6,
            zIndex: 25,
          };
        },
      });
      activePolylines.forEach((poly) => {
        poly.setMap(map);
        created.push(poly);
      });
    }

    polylinesRef.current = created;

    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, evaluatedRoutes, selectedRouteId, onSelectRoute]);

  return null;
};

const WaypointAdvancedMarker: React.FC<{
  position: google.maps.LatLngLiteral;
  tag: string;
  title: string;
  subtitle?: string;
  background: string;
  borderColor: string;
}> = ({ position, tag, title, subtitle, background, borderColor }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={title}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Pin
          background={background}
          borderColor={borderColor}
          glyphColor="#FFFFFF"
          glyphText={tag}
          scale={1.05}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setOpen(false)} maxWidth={240}>
          <div className="p-1 text-slate-900">
            <div className="text-xs font-semibold">{title}</div>
            {subtitle && <div className="text-[11px] text-slate-600 mt-0.5">{subtitle}</div>}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const MapCanvas: React.FC<MapCanvasProps> = ({
  origin,
  destination,
  waypoints,
  travelMode,
  avoidTolls,
  showTrafficLayer,
  pickingMode,
  evaluatedRoutes,
  selectedRouteId,
  computeTrigger,
  onRoutesComputed,
  onComputingChange,
  onRouteError,
  onSelectRoute,
  onMapPickLocation,
  onResolvedEndpoints,
}) => {
  const [resolvedCoords, setResolvedCoords] = useState<{
    origin?: google.maps.LatLngLiteral;
    destination?: google.maps.LatLngLiteral;
    waypoints?: google.maps.LatLngLiteral[];
  }>({});

  const selectedRoute = useMemo(
    () => evaluatedRoutes.find((r) => r.id === selectedRouteId) ?? evaluatedRoutes[0] ?? null,
    [evaluatedRoutes, selectedRouteId]
  );

  const originPos = origin.location ?? resolvedCoords.origin;
  const destPos = destination.location ?? resolvedCoords.destination;
  const stopPositions = useMemo(() => {
    return waypoints
      .map((wp, i) => wp.location ?? resolvedCoords.waypoints?.[i])
      .filter(Boolean) as google.maps.LatLngLiteral[];
  }, [waypoints, resolvedCoords.waypoints]);

  const handleMapClick = (ev: MapMouseEvent) => {
    if (!pickingMode || !ev.detail.latLng) return;
    onMapPickLocation(ev.detail.latLng);
  };

  return (
    <div className="relative w-full h-[520px] lg:h-[640px] bg-slate-100 rounded-xl overflow-hidden border border-slate-200">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: 12.9716, lng: 77.5946 }}
        defaultZoom={12}
        gestureHandling="greedy"
        mapTypeControl={false}
        streetViewControl={false}
        fullscreenControl={true}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onClick={handleMapClick}
        style={{ width: '100%', height: '100%' }}
      >
        <TrafficLayerOverlay visible={showTrafficLayer} />

        <RouteController
          origin={origin}
          destination={destination}
          waypoints={waypoints}
          travelMode={travelMode}
          avoidTolls={avoidTolls}
          evaluatedRoutes={evaluatedRoutes}
          selectedRouteId={selectedRouteId}
          computeTrigger={computeTrigger}
          onRoutesComputed={onRoutesComputed}
          onComputingChange={onComputingChange}
          onRouteError={onRouteError}
          onSelectRoute={onSelectRoute}
          onResolvedEndpoints={(coords) => {
            setResolvedCoords(coords);
            onResolvedEndpoints?.(coords);
          }}
        />

        {originPos && (
          <WaypointAdvancedMarker
            position={originPos}
            tag="A"
            title={origin.label || 'Origin'}
            subtitle={origin.address}
            background="#0F172A"
            borderColor="#020617"
          />
        )}

        {stopPositions.map((pos, idx) => (
          <WaypointAdvancedMarker
            key={`stop-${idx}`}
            position={pos}
            tag={String(idx + 1)}
            title={waypoints[idx]?.label || `Stop ${idx + 1}`}
            subtitle={waypoints[idx]?.address}
            background="#475569"
            borderColor="#1E293B"
          />
        ))}

        {destPos && (
          <WaypointAdvancedMarker
            position={destPos}
            tag="B"
            title={destination.label || 'Destination'}
            subtitle={destination.address}
            background="#2563EB"
            borderColor="#1D4ED8"
          />
        )}
      </GoogleMap>

      {/* Top-left floating corridor telemetry summary */}
      {selectedRoute && (
        <div className="pointer-events-none absolute top-3 left-3 right-14 flex flex-wrap items-center gap-2">
          <div className="pointer-events-auto bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-3.5 py-2 shadow-sm">
            <div className="text-xs font-semibold text-slate-900">{selectedRoute.name}</div>
            <div className="text-xs text-slate-600 font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>{formatDistance(selectedRoute.distanceMeters)}</span>
              <span aria-hidden="true">·</span>
              <span>Live {formatDuration(selectedRoute.liveDurationSec)}</span>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 font-medium">
                Forecast {formatDuration(selectedRoute.mlPredictedDurationSec)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatInr(selectedRoute.estimatedCostInr)}</span>
              {selectedRoute.roadFeatures && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {selectedRoute.roadFeatures.flyoverCount} flyovers /{' '}
                    {selectedRoute.roadFeatures.narrowRoadCount} narrow stretches
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {pickingMode && (
        <div className="absolute bottom-14 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-xs font-medium px-4 py-2 rounded-lg shadow-md">
          Tap anywhere on the map to set{' '}
          {pickingMode === 'origin' ? 'Starting Point (A)' : 'Destination (B)'}
        </div>
      )}

      {/* Bottom-left traffic speed legend */}
      <div
        className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-3 py-1.5 shadow-sm flex items-center gap-4 text-[11px] text-slate-700"
        aria-label="Map route traffic legend"
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-blue-600" />
          Smooth Flow
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-amber-600" />
          Slow
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-red-600" />
          Heavy Jam
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-slate-400" />
          Alternative
        </span>
      </div>
    </div>
  );
};

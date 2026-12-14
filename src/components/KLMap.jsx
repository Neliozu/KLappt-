import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import { KL_CENTER } from '../lib/constants';
import { getModeStyle } from '../lib/modeStyles';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createEndpointIcon(color, label) {
  const safeLabel = escapeHtml(label);
  return L.divIcon({
    className: 'custom-map-pin',
    html: `<div style="
      background:${color};
      color:#ffffff;
      font-weight:600;
      font-size:11px;
      letter-spacing:0.01em;
      padding:3px 8px;
      border-radius:6px;
      border:1.5px solid #ffffff;
      box-shadow:0 1px 4px rgba(0,0,0,0.28);
      white-space:nowrap;
      transform:translate(-50%,-50%);
    ">${safeLabel}</div>`,
    iconSize: [0, 0],
  });
}

function createTransferDot(color) {
  return L.divIcon({
    className: 'custom-transfer-pin',
    html: `<div style="
      width:12px;
      height:12px;
      border-radius:9999px;
      background:#ffffff;
      border:3px solid ${color};
      box-shadow:0 1px 4px rgba(0,0,0,0.32);
      transform:translate(-50%,-50%);
    "></div>`,
    iconSize: [0, 0],
  });
}

const VEHICLE_META = {
  bike: {
    bg: '#059669',
    label: 'Leihrad',
    // Fahrrad-Icon (Lucide-Stil)
    svg: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>',
  },
  scooter: {
    bg: '#6d28d9',
    label: 'E-Scooter',
    // E-Scooter-Silhouette
    svg: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 18h7"/><path d="M17.5 15.5L15 6h-2.5"/><path d="M5 15.5l2-3.5"/></svg>',
  },
  car: {
    bg: '#be185d',
    label: 'Carsharing',
    // Auto-Icon
    svg: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>',
  },
};

function createVehicleIcon(type, count = 1) {
  const cfg = VEHICLE_META[type] || VEHICLE_META.car;

  if (count <= 1) {
    return L.divIcon({
      className: 'custom-vehicle-pin',
      html: `<div style="
        background:${cfg.bg};
        color:#ffffff;
        width:26px;
        height:26px;
        border-radius:9999px;
        border:2px solid #ffffff;
        display:flex;
        align-items:center;
        justify-content:center;
        box-shadow:0 2px 5px rgba(0,0,0,0.28);
        transform:translate(-50%,-50%);
      ">${cfg.svg}</div>`,
      iconSize: [0, 0],
    });
  }

  // Cluster-Größe skaliert mit Anzahl (z. B. 2–4, 5–9, 10+)
  const size = count >= 10 ? 40 : count >= 5 ? 35 : 31;
  return L.divIcon({
    className: 'custom-vehicle-cluster',
    html: `<div style="
      position:relative;
      background:${cfg.bg};
      color:#ffffff;
      width:${size}px;
      height:${size}px;
      border-radius:9999px;
      border:2.5px solid #ffffff;
      display:flex;
      flex-direction:column;
      align-items:center;
      justify-content:center;
      gap:0px;
      box-shadow:0 2px 8px rgba(0,0,0,0.34);
      transform:translate(-50%,-50%);
      cursor:pointer;
    ">
      <div style="display:flex;align-items:center;justify-content:center;opacity:0.95;transform:scale(0.82);margin-top:-2px;">${cfg.svg}</div>
      <span style="font-size:10px;font-weight:800;line-height:1;margin-top:-2px;">${count}</span>
    </div>`,
    iconSize: [0, 0],
  });
}

function clusterVehiclesByType(vehicles, map, radiusPx = 34) {
  if (!vehicles.length || !map) return [];
  const buckets = new Map();

  for (const v of vehicles) {
    if (!Array.isArray(v.coords) || v.coords.length < 2) continue;
    const type = v.type || 'car';
    if (!buckets.has(type)) buckets.set(type, []);
    buckets.get(type).push({
      vehicle: v,
      px: map.latLngToLayerPoint(v.coords),
    });
  }

  const clusters = [];
  for (const [type, entries] of buckets.entries()) {
    const used = new Array(entries.length).fill(false);
    for (let i = 0; i < entries.length; i += 1) {
      if (used[i]) continue;
      used[i] = true;
      const group = [entries[i].vehicle];
      let sumLat = entries[i].vehicle.coords[0];
      let sumLng = entries[i].vehicle.coords[1];

      for (let j = i + 1; j < entries.length; j += 1) {
        if (used[j]) continue;
        const dx = entries[i].px.x - entries[j].px.x;
        const dy = entries[i].px.y - entries[j].px.y;
        if (dx * dx + dy * dy <= radiusPx * radiusPx) {
          used[j] = true;
          group.push(entries[j].vehicle);
          sumLat += entries[j].vehicle.coords[0];
          sumLng += entries[j].vehicle.coords[1];
        }
      }

      clusters.push({
        type,
        vehicles: group,
        center: [sumLat / group.length, sumLng / group.length],
      });
    }
  }
  return clusters;
}

function renderVehicleClusters(group, map, vehicles, loaded) {
  if (!group || !map) return;
  group.clearLayers();
  if (!loaded) return;

  const clusters = clusterVehiclesByType(vehicles, map);
  clusters.forEach((cluster) => {
    const count = cluster.vehicles.length;
    const marker = L.marker(cluster.center, {
      icon: createVehicleIcon(cluster.type, count),
      zIndexOffset: count > 1 ? 100 + Math.min(count, 50) : 50,
    });

    if (count === 1) {
      const v = cluster.vehicles[0];
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.4"><strong>${escapeHtml(v.provider)}</strong><br/>${escapeHtml(v.label)}<br/><span style="color:#047857;font-weight:600">${escapeHtml(v.price)}</span></div>`
      );
    } else {
      const meta = VEHICLE_META[cluster.type] || VEHICLE_META.car;
      const providers = [...new Set(cluster.vehicles.map((v) => v.provider).filter(Boolean))];
      const samplePrice = cluster.vehicles.find((v) => v.price)?.price || '';
      const first = cluster.vehicles[0].coords;
      const hasSpread = cluster.vehicles.some(
        (v) => Math.abs(v.coords[0] - first[0]) > 0.00015 || Math.abs(v.coords[1] - first[1]) > 0.00015
      );
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.45"><strong>${count}× ${escapeHtml(meta.label)}</strong><br/>${escapeHtml(providers.join(', '))}${samplePrice ? `<br/><span style="color:#047857;font-weight:600">${escapeHtml(samplePrice)}</span>` : ''}</div>`
      );
      marker.on('click', () => {
        if (hasSpread && map.getZoom() < 17) {
          const bounds = L.latLngBounds(cluster.vehicles.map((v) => v.coords));
          map.fitBounds(bounds, { padding: [60, 60], maxZoom: 17 });
        }
      });
    }

    marker.addTo(group);
  });
}

export default function KLMap({
  scenario,
  activeRoute,
  liveVehicles = [],
  hasLiveVehiclesLoaded = false,
  disruptionActive = false,
  easyMode = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const routeLayerRef = useRef(null);
  const vehicleLayerRef = useRef(null);
  const vehiclesStateRef = useRef({ vehicles: [], loaded: false });

  // Dynamische Legende für alle Verkehrsmittel in der aktiven Route
  const legendItems = useMemo(() => {
    if (!activeRoute?.steps?.length) return [];
    const seen = new Set();
    const items = [];
    for (const st of activeRoute.steps) {
      if (st.mode === 'wait') continue;
      const style = getModeStyle(st.mode, st.provider);
      if (seen.has(style.key)) continue;
      seen.add(style.key);
      items.push(style);
    }
    return items;
  }, [activeRoute]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: KL_CENTER,
      zoom: 13,
      maxZoom: 19,
      zoomControl: false,
    });

    maplibreGL({
      style: 'https://tiles.openfreemap.org/styles/positron',
      attributionControl: {
        customAttribution:
          '&copy; <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      },
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    mapRef.current = map;
    vehicleLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);

    const handleZoomEnd = () => {
      const { vehicles, loaded } = vehiclesStateRef.current;
      renderVehicleClusters(vehicleLayerRef.current, map, vehicles, loaded);
    };

    map.on('zoomend', handleZoomEnd);

    return () => {
      map.off('zoomend', handleZoomEnd);
      map.remove();
      mapRef.current = null;
      vehicleLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 240);
    return () => clearTimeout(timer);
  }, [easyMode]);

  // Fahrzeuge rendern & je nach Zoom-Stufe clustern
  useEffect(() => {
    vehiclesStateRef.current = { vehicles: liveVehicles, loaded: hasLiveVehiclesLoaded };
    renderVehicleClusters(vehicleLayerRef.current, mapRef.current, liveVehicles, hasLiveVehiclesLoaded);
  }, [liveVehicles, hasLiveVehiclesLoaded]);

  // Routen & Haltepunkte rendern
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (scenario?.from?.coords && scenario?.to?.coords) {
      const { from, to } = scenario;
      const allBoundPoints = [from.coords, to.coords];

      const routedSteps = (activeRoute?.steps || []).filter(
        (st) => st.mode !== 'wait' && Array.isArray(st.path) && st.path.length >= 2
      );

      if (routedSteps.length > 0) {
        routedSteps.forEach((st, idx) => {
          const style = getModeStyle(st.mode, st.provider);
          const isDisruptedTransit =
            disruptionActive && activeRoute?.isPublicTransit && st.mode !== 'walk';
          const segColor = isDisruptedTransit ? '#d81920' : style.color;
          const segDash = isDisruptedTransit ? '7, 7' : style.dashArray;

          // Weiße Außenkontur für klaren Kontrast auf OpenStreetMap
          L.polyline(st.path, {
            color: '#ffffff',
            weight: (style.weight || 4.5) + 3,
            opacity: 0.9,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(group);

          // Eigentliches farbiges Segment mit Hover-Tooltip
          const poly = L.polyline(st.path, {
            color: segColor,
            weight: style.weight || 4.5,
            opacity: 0.95,
            dashArray: segDash,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(group);

          const tooltipHtml = `<div style="font-size:11px;line-height:1.35"><strong>${escapeHtml(
            style.label
          )}</strong> · ${escapeHtml(st.durationMin)} Min<br/>${escapeHtml(st.label)}</div>`;
          poly.bindTooltip(tooltipHtml, { sticky: true, direction: 'top' });

          st.path.forEach((pt) => allBoundPoints.push(pt));

          // Umstiegs-/Fahrzeugwechsel-Punkt zwischen aufeinanderfolgenden Abschnitten
          if (idx > 0) {
            const prev = routedSteps[idx - 1];
            const prevStyle = getModeStyle(prev.mode, prev.provider);
            const changePt = st.fromCoords || st.path[0];
            if (changePt) {
              L.marker(changePt, { icon: createTransferDot(segColor), zIndexOffset: 200 })
                .bindTooltip(
                  `<div style="font-size:11px;line-height:1.35"><strong>Wechsel:</strong> ${escapeHtml(
                    prevStyle.label
                  )} → ${escapeHtml(style.label)}<br/>${escapeHtml(st.label)}</div>`,
                  { direction: 'top' }
                )
                .addTo(group);
            }
          }
        });
      } else {
        // Fallback falls eine Route keine step-spezifischen Pfade hat
        const path = activeRoute?.path?.length >= 2 ? activeRoute.path : [from.coords, to.coords];
        const lineColor =
          disruptionActive && activeRoute?.isPublicTransit
            ? '#d81920'
            : activeRoute?.color || '#042449';

        L.polyline(path, {
          color: '#ffffff',
          weight: 7.5,
          opacity: 0.85,
        }).addTo(group);

        L.polyline(path, {
          color: lineColor,
          weight: 4.5,
          opacity: 0.92,
          dashArray: disruptionActive && activeRoute?.isPublicTransit ? '7, 7' : undefined,
        }).addTo(group);

        path.forEach((pt) => allBoundPoints.push(pt));
      }

      L.marker(from.coords, {
        icon: createEndpointIcon('#042449', from.shortName || 'Start'),
        zIndexOffset: 400,
      }).addTo(group);

      L.marker(to.coords, {
        icon: createEndpointIcon('#d81920', to.shortName || 'Ziel'),
        zIndexOffset: 400,
      }).addTo(group);

      map.fitBounds(allBoundPoints, { padding: [52, 52], maxZoom: 16 });
    }
  }, [scenario, activeRoute, disruptionActive]);

  return (
    <div className="relative h-full w-full bg-neutral-100">
      <div ref={containerRef} className="h-full w-full" />

      {/* Kompakte dynamische Routen-Legende */}
      {legendItems.length > 0 && scenario?.from?.coords && scenario?.to?.coords && (
        <div className="pointer-events-auto absolute bottom-4 left-3 z-[400] max-w-[calc(100%-64px)] rounded-lg border border-[#d7e2ee] bg-white/95 px-3 py-2 shadow-md backdrop-blur-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-medium text-[#042449]">
            {legendItems.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-1.5">
                {item.lineStyle === 'dotted' ? (
                  <span
                    className="inline-block w-5 border-t-[3px] border-dotted"
                    style={{ borderColor: item.color }}
                  />
                ) : item.lineStyle === 'dashed' ? (
                  <span
                    className="inline-block w-5 border-t-[3px] border-dashed"
                    style={{ borderColor: item.color }}
                  />
                ) : (
                  <span
                    className="inline-block h-[3.5px] w-5 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                )}
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

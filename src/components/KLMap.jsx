import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { KL_CENTER, KL_MAP_VEHICLES } from '../data/klMobilityData';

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

function createVehicleDot(type) {
  const cfg =
    type === 'bike'
      ? { bg: '#047857', label: 'R' }
      : type === 'scooter'
      ? { bg: '#4f46e5', label: 'S' }
      : { bg: '#be185d', label: 'C' };

  return L.divIcon({
    className: 'custom-vehicle-pin',
    html: `<div style="
      background:${cfg.bg};
      color:#ffffff;
      width:20px;
      height:20px;
      border-radius:9999px;
      border:1.5px solid #ffffff;
      display:flex;
      align-items:center;
      justify-content:center;
      font-size:10px;
      font-weight:700;
      box-shadow:0 1px 3px rgba(0,0,0,0.25);
      transform:translate(-50%,-50%);
    ">${cfg.label}</div>`,
    iconSize: [0, 0],
  });
}

export default function KLMap({
  scenario,
  activeRoute,
  liveVehicles = [],
  hasLiveVehiclesLoaded = false,
  gbfsMeta = null,
  disruptionActive = false,
  easyMode = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: KL_CENTER,
      zoom: 13,
      zoomControl: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18,
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    mapRef.current = map;
    layerGroupRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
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

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const markersToRender = hasLiveVehiclesLoaded
      ? liveVehicles
      : liveVehicles.length > 0
      ? liveVehicles
      : KL_MAP_VEHICLES;
    markersToRender.forEach((v) => {
      L.marker(v.coords, { icon: createVehicleDot(v.type) })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4"><strong>${escapeHtml(v.provider)}</strong><br/>${escapeHtml(v.label)}<br/><span style="color:#047857;font-weight:600">${escapeHtml(v.price)}</span></div>`
        )
        .addTo(group);
    });

    if (scenario?.from?.coords && scenario?.to?.coords) {
      const { from, to } = scenario;
      L.marker(from.coords, {
        icon: createEndpointIcon('#042449', from.shortName || 'Start'),
      }).addTo(group);

      L.marker(to.coords, {
        icon: createEndpointIcon('#d81920', to.shortName || 'Ziel'),
      }).addTo(group);

      const path = activeRoute?.path?.length >= 2 ? activeRoute.path : [from.coords, to.coords];
      const lineColor =
        disruptionActive && activeRoute?.isPublicTransit
          ? '#d81920'
          : activeRoute?.color || '#042449';

      L.polyline(path, {
        color: lineColor,
        weight: 4.5,
        opacity: 0.92,
        dashArray: disruptionActive && activeRoute?.isPublicTransit ? '7, 7' : undefined,
      }).addTo(group);

      map.fitBounds(path, { padding: [52, 52], maxZoom: 15 });
    }
  }, [scenario, activeRoute, liveVehicles, hasLiveVehiclesLoaded, disruptionActive]);

  return (
    <div className="relative h-full w-full bg-neutral-100">
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}

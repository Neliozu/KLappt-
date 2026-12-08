import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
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

function createVehicleDot(type) {
  const cfg =
    type === 'bike'
      ? { bg: '#059669', label: 'R' }
      : type === 'scooter'
      ? { bg: '#6d28d9', label: 'S' }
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
  disruptionActive = false,
  easyMode = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);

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

    // Nur echte Live-Fahrzeuge zeigen. Früher erschienen hier bei einem Ladefehler
    // erfundene Beispiel-Fahrzeuge, die wie echte aussahen.
    const markersToRender = hasLiveVehiclesLoaded ? liveVehicles : [];

    markersToRender.forEach((v) => {
      L.marker(v.coords, { icon: createVehicleDot(v.type) })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4"><strong>${escapeHtml(v.provider)}</strong><br/>${escapeHtml(v.label)}<br/><span style="color:#047857;font-weight:600">${escapeHtml(v.price)}</span></div>`
        )
        .addTo(group);
    });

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
  }, [scenario, activeRoute, liveVehicles, hasLiveVehiclesLoaded, disruptionActive]);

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

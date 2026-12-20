import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Building, City, HistoricalPhoto, LiveSession, Tour } from '../types';
import { calculateBearingDeg, haversineMeters, parseRoutePolyline, type LatLng } from '../lib/geo';

interface HeritageMapProps {
  city: City | null;
  buildings: Building[];
  activeTour: Tour | null;
  resolvedRoutePoints?: [number, number][] | null;
  selectedBuildingId: string | null;
  selectedPhoto: HistoricalPhoto | null;
  visitedIds: string[];
  userLocation: LatLng | null;
  liveSession: LiveSession | null;
  onSelectBuilding: (building: Building) => void;
}

export const HeritageMap: React.FC<HeritageMapProps> = ({
  city,
  buildings,
  activeTour,
  resolvedRoutePoints,
  selectedBuildingId,
  selectedPhoto,
  visitedIds,
  userLocation,
  liveSession,
  onSelectBuilding,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const lastCityIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = city
      ? [city.centerLat, city.centerLng]
      : [-41.13345, -71.3072];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: city?.defaultZoom || 15,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      className: 'archival-tiles',
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !city) return;
    if (lastCityIdRef.current !== city.id) {
      map.setView([city.centerLat, city.centerLng], city.defaultZoom || 15, {
        animate: true,
      });
      lastCityIdRef.current = city.id;
    }
  }, [city]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // 1. Active tour street-following route polyline
    if (activeTour) {
      const savedPts = parseRoutePolyline(activeTour.routePolylineJson);
      const fallbackPts: [number, number][] = activeTour.stopIds
        .map((id) => buildings.find((b) => b.id === id))
        .filter((b): b is Building => Boolean(b))
        .map((b) => [b.lat, b.lng]);

      const linePts =
        resolvedRoutePoints && resolvedRoutePoints.length >= 2
          ? resolvedRoutePoints
          : savedPts.length >= 2
            ? savedPts
            : fallbackPts;

      if (linePts.length >= 2) {
        L.polyline(linePts, {
          color: '#FFFFFF',
          weight: 8,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);

        L.polyline(linePts, {
          color: '#A65D2E',
          weight: 4.5,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }
    }

    // 2. Vantage point indicator for selected photo
    if (selectedPhoto) {
      const vantage: [number, number] = [selectedPhoto.vantageLat, selectedPhoto.vantageLng];
      const target: [number, number] = [selectedPhoto.targetLat, selectedPhoto.targetLng];
      L.polyline([vantage, target], {
        color: '#C88A4B',
        weight: 2.5,
        dashArray: '4 4',
        opacity: 0.9,
      }).addTo(group);

      const vantageIcon = L.divIcon({
        className: 'custom-vantage-pin',
        html: `<div style="width:22px;height:22px;border-radius:999px;background:#231C16;border:2px solid #C88A4B;color:#FCF9F3;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 4px 10px rgba(0,0,0,0.3)" title="Punto ideal de cámara">◎</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker(vantage, { icon: vantageIcon })
        .bindTooltip('Parate acá para la vista AR', { direction: 'top', offset: [0, -10] })
        .addTo(group);
    }

    // 3. Building markers
    const stopIndexMap = new Map<string, number>();
    if (activeTour) {
      activeTour.stopIds.forEach((id, idx) => stopIndexMap.set(id, idx + 1));
    }

    buildings.forEach((b) => {
      const stopNum = stopIndexMap.get(b.id);
      const isSelected = b.id === selectedBuildingId;
      const isVisited = visitedIds.includes(b.id);
      const isLiveActive = liveSession?.status === 'active' && liveSession.activeStopId === b.id;

      const bgColor = isLiveActive
        ? '#234239'
        : isSelected
          ? '#A65D2E'
          : isVisited
            ? '#2D5448'
            : stopNum
              ? '#231C16'
              : '#5E5245';

      const borderColor = isSelected || isLiveActive ? '#F5E6D3' : '#FCF9F3';
      const label = stopNum ? String(stopNum) : '✦';
      const size = isSelected || isLiveActive ? 38 : 32;

      const icon = L.divIcon({
        className: 'custom-heritage-marker',
        html: `
          <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">
            ${
              isSelected || isLiveActive
                ? `<span class="pulse-ring" style="position:absolute;inset:-4px;border-radius:999px;border:2px solid ${bgColor};"></span>`
                : ''
            }
            <div style="width:${size}px;height:${size}px;border-radius:999px;background:${bgColor};border:2.5px solid ${borderColor};color:#FCF9F3;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:${
              stopNum ? '13px' : '14px'
            };box-shadow:0 6px 16px rgba(35,28,22,0.32);cursor:pointer;">
              ${label}
            </div>
          </div>
        `,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([b.lat, b.lng], { icon }).addTo(group);
      marker.bindTooltip(`${b.name} (${b.yearBuilt})`, {
        direction: 'top',
        offset: [0, -16],
      });
      marker.on('click', () => onSelectBuilding(b));
    });

    // 4. Tourist GPS marker
    if (userLocation) {
      const userIcon = L.divIcon({
        className: 'custom-user-gps',
        html: `
          <div style="position:relative;width:18px;height:18px;">
            <span class="pulse-ring" style="position:absolute;inset:-6px;border-radius:999px;background:rgba(37,99,235,0.28);"></span>
            <div style="width:18px;height:18px;border-radius:999px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>
          </div>
        `,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([userLocation.lat, userLocation.lng], { icon: userIcon, zIndexOffset: 500 })
        .bindTooltip('Tu ubicación', { direction: 'top' })
        .addTo(group);
    }

    // 5. Live guide GPS marker
    if (
      liveSession &&
      liveSession.status === 'active' &&
      liveSession.shareGuideLocation &&
      Number.isFinite(liveSession.guideLat) &&
      Number.isFinite(liveSession.guideLng) &&
      (liveSession.guideLat !== 0 || liveSession.guideLng !== 0)
    ) {
      const guideIcon = L.divIcon({
        className: 'custom-guide-gps',
        html: `
          <div style="position:relative;display:flex;align-items:center;gap:4px;">
            <span class="pulse-ring" style="position:absolute;left:-4px;top:-4px;width:36px;height:36px;border-radius:999px;background:rgba(45,84,72,0.35);"></span>
            <div style="width:28px;height:28px;border-radius:999px;background:#234239;border:2.5px solid #F5E6D3;color:#FCF9F3;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;box-shadow:0 4px 12px rgba(0,0,0,0.35);">
              G
            </div>
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker([liveSession.guideLat, liveSession.guideLng], {
        icon: guideIcon,
        zIndexOffset: 600,
      })
        .bindTooltip(`Guía: ${liveSession.guideName}`, { direction: 'top', permanent: true })
        .addTo(group);
    }
  }, [buildings, activeTour, resolvedRoutePoints, selectedBuildingId, selectedPhoto, visitedIds, userLocation, liveSession, onSelectBuilding]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedBuildingId) return;
    const b = buildings.find((item) => item.id === selectedBuildingId);
    if (b) {
      const isMobile = window.innerWidth < 768;
      if (isMobile) {
        const point = map.project([b.lat, b.lng], map.getZoom());
        const offsetY = Math.round(map.getSize().y * 0.24);
        const shifted = map.unproject(point.add([0, offsetY]), map.getZoom());
        map.panTo(shifted, { animate: true, duration: 0.45 });
      } else {
        map.panTo([b.lat, b.lng], { animate: true, duration: 0.45 });
      }
    }
  }, [selectedBuildingId, buildings]);

  return <div ref={containerRef} className="h-full w-full" />;
};

interface CoordinatePickerMapProps {
  center: LatLng;
  targetPin: LatLng;
  vantagePin?: LatLng | null;
  pickMode: 'target' | 'vantage';
  routePolyline?: [number, number][];
  onPick: (coords: LatLng) => void;
}

export const CoordinatePickerMap: React.FC<CoordinatePickerMapProps> = ({
  center,
  targetPin,
  vantagePin,
  pickMode,
  routePolyline,
  onPick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: 16,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
      className: 'archival-tiles',
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      onPickRef.current({
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (routePolyline && routePolyline.length >= 2) {
      L.polyline(routePolyline, { color: '#A65D2E', weight: 4, dashArray: '6 5' }).addTo(group);
    }

    const targetIcon = L.divIcon({
      className: 'picker-target',
      html: `<div style="width:28px;height:28px;border-radius:999px;background:#A65D2E;border:2.5px solid #FCF9F3;color:#FFF;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 3px 10px rgba(0,0,0,0.3)">E</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([targetPin.lat, targetPin.lng], { icon: targetIcon })
      .bindTooltip('Edificio histórico')
      .addTo(group);

    if (vantagePin) {
      const bearing = calculateBearingDeg(vantagePin, targetPin);
      const dist = Math.round(haversineMeters(vantagePin, targetPin));
      L.polyline(
        [
          [vantagePin.lat, vantagePin.lng],
          [targetPin.lat, targetPin.lng],
        ],
        { color: '#234239', weight: 3, dashArray: '5 5' }
      ).addTo(group);

      const vantageIcon = L.divIcon({
        className: 'picker-vantage',
        html: `<div style="width:28px;height:28px;border-radius:999px;background:#234239;border:2.5px solid #F5E6D3;color:#FFF;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 3px 10px rgba(0,0,0,0.3)">C</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker([vantagePin.lat, vantagePin.lng], { icon: vantageIcon })
        .bindTooltip(`Punto de cámara · Rumbo ${bearing}° (${dist} m)`)
        .addTo(group);
    }
  }, [targetPin, vantagePin, routePolyline, pickMode]);

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-xl border border-paper-300">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[400] rounded-lg bg-ink-900/85 px-2.5 py-1 text-xs font-medium text-paper-50 shadow">
        Hacé clic en el mapa para ubicar:{' '}
        <span className="text-copper-400">
          {pickMode === 'target' ? 'Edificio (E)' : 'Punto donde pararse (C)'}
        </span>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Compass,
  Heart,
  MapPin,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { Building, HistoricalPhoto } from '../types';
import { cardinalDirectionEs, formatDistance, haversineMeters, type LatLng } from '../lib/geo';

interface BuildingDrawerProps {
  building: Building;
  photos: HistoricalPhoto[];
  selectedPhotoId: string | null;
  userLocation: LatLng | null;
  isFavorite: boolean;
  isVisited: boolean;
  isAdmin: boolean;
  onSelectPhoto: (photo: HistoricalPhoto) => void;
  onOpenAR: (photo: HistoricalPhoto, calibratorMode?: boolean) => void;
  onToggleFavorite: () => void;
  onMarkVisited: () => void;
  onClose: () => void;
}

export const BuildingDrawer: React.FC<BuildingDrawerProps> = ({
  building,
  photos,
  selectedPhotoId,
  userLocation,
  isFavorite,
  isVisited,
  isAdmin,
  onSelectPhoto,
  onOpenAR,
  onToggleFavorite,
  onMarkVisited,
  onClose,
}) => {
  const activePhoto =
    photos.find((p) => p.id === selectedPhotoId) || photos[0] || null;
  const [expanded, setExpanded] = useState(false);

  const distToBuilding = userLocation
    ? haversineMeters(userLocation, { lat: building.lat, lng: building.lng })
    : null;

  return (
    <div className="flex max-h-[82vh] flex-col overflow-hidden rounded-t-3xl border border-paper-300 bg-paper-50 shadow-editorial md:max-h-full md:rounded-2xl">
      {/* Header image */}
      <div className="relative h-48 shrink-0 overflow-hidden bg-ink-900">
        <img
          src={activePhoto?.imageUrl || building.coverPhotoUrl}
          alt={building.name}
          className="h-full w-full object-cover opacity-90"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-ink-900/90 via-ink-900/25 to-transparent" />

        <div className="absolute right-3 top-3 flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleFavorite}
            className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur transition ${
              isFavorite
                ? 'border-copper-400 bg-copper-500 text-paper-50'
                : 'border-white/25 bg-ink-900/55 text-paper-50 hover:bg-ink-900/80'
            }`}
            title={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
          >
            <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-ink-900/55 text-paper-50 backdrop-blur hover:bg-ink-900/80"
            title="Cerrar ficha"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="absolute bottom-3 left-4 right-4 text-paper-50">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-copper-500/90 px-2.5 py-0.5 font-mono font-medium">
              {building.yearBuilt}
            </span>
            <span className="rounded-full bg-black/45 px-2.5 py-0.5 backdrop-blur">
              {building.style}
            </span>
            {distToBuilding !== null && (
              <span className="rounded-full bg-pine-700/85 px-2.5 py-0.5 font-mono">
                {formatDistance(distToBuilding)}
              </span>
            )}
          </div>
          <h2 className="font-editorial text-2xl font-bold leading-tight">{building.name}</h2>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-paper-200">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-copper-400" />
            {building.address}
          </p>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Primary AR CTA */}
        {activePhoto && (
          <div className="rounded-2xl border border-copper-400/40 bg-copper-100/55 p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-copper-600">
                  Escena lista para Realidad Aumentada
                </p>
                <p className="text-sm font-semibold text-ink-900">{activePhoto.eraLabel}</p>
              </div>
              <span className="flex items-center gap-1 rounded-lg bg-paper-50 px-2 py-1 font-mono text-xs text-ink-700 shadow-sm">
                <Compass className="h-3.5 w-3.5 text-copper-500" />
                {activePhoto.azimuthDeg}° {cardinalDirectionEs(activePhoto.azimuthDeg)}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenAR(activePhoto, false)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink-900 px-4 py-2.5 text-sm font-semibold text-paper-50 shadow hover:bg-ink-700"
              >
                <Camera className="h-4 w-4 text-copper-400" />
                Ver época en Cámara AR
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenAR(activePhoto, true)}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-copper-500 bg-paper-50 px-3 py-2.5 text-xs font-semibold text-copper-600 hover:bg-copper-100"
                  title="Calibrar perspectiva desde el celular frente al edificio"
                >
                  <Sliders className="h-4 w-4" />
                  Calibrar
                </button>
              )}
            </div>
          </div>
        )}

        {/* Timeline of historical photos */}
        {photos.length > 0 && (
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-editorial text-lg font-bold text-ink-900">
                Archivo fotográfico ({photos.length})
              </h3>
              <span className="text-xs text-ink-500">Tocá una época para proyectarla</span>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {photos.map((photo) => {
                const isSelected = activePhoto?.id === photo.id;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => onSelectPhoto(photo)}
                    className={`group w-40 shrink-0 overflow-hidden rounded-xl border text-left transition ${
                      isSelected
                        ? 'border-copper-500 bg-paper-100 ring-2 ring-copper-400/40'
                        : 'border-paper-300 bg-paper-50 hover:border-copper-400'
                    }`}
                  >
                    <div className="relative h-24 w-full overflow-hidden bg-ink-900">
                      <img
                        src={photo.imageUrl}
                        alt={photo.title}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                      <span className="absolute left-1.5 top-1.5 rounded bg-ink-900/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-paper-50">
                        {photo.year}
                      </span>
                    </div>
                    <div className="p-2">
                      <p className="truncate text-xs font-semibold text-ink-900">{photo.title}</p>
                      <p className="truncate text-[11px] text-ink-500">{photo.eraLabel}</p>
                    </div>
                  </button>
                );
              })}
            </div>
            {activePhoto && (
              <p className="mt-2 text-xs italic text-ink-500">
                {activePhoto.description} — <span className="not-italic">{activePhoto.credit}</span>
              </p>
            )}
          </div>
        )}

        {/* Historical facts */}
        <div className="rounded-2xl border border-paper-300 bg-paper-100/70 p-3.5 text-sm">
          <div className="mb-2 grid grid-cols-2 gap-2 border-b border-paper-300 pb-2.5 text-xs">
            <div>
              <span className="block text-ink-400">Arquitecto / Autor</span>
              <span className="font-semibold text-ink-900">{building.architect}</span>
            </div>
            <div>
              <span className="block text-ink-400">Año de inauguración</span>
              <span className="font-mono font-semibold text-ink-900">{building.yearBuilt}</span>
            </div>
          </div>
          <p className={`leading-relaxed text-ink-700 ${expanded ? '' : 'line-clamp-4'}`}>
            {building.summary}
          </p>
          {building.summary.length > 180 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 text-xs font-semibold text-copper-600 hover:underline"
            >
              {expanded ? 'Ver menos' : 'Leer reseña completa'}
            </button>
          )}
        </div>

        {/* Curiosities */}
        {building.curiosities.length > 0 && (
          <div className="space-y-2">
            <h3 className="flex items-center gap-1.5 font-editorial text-lg font-bold text-ink-900">
              <Sparkles className="h-4 w-4 text-copper-500" />
              Datos y curiosidades
            </h3>
            <ul className="space-y-1.5">
              {building.curiosities.map((item, idx) => (
                <li
                  key={idx}
                  className="rounded-xl border border-paper-200 bg-paper-100/60 px-3 py-2 text-xs leading-relaxed text-ink-700"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Tags + Visited action */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-paper-200 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {building.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-paper-300 bg-paper-100 px-2.5 py-0.5 text-[11px] font-medium text-ink-600"
              >
                #{tag}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={onMarkVisited}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              isVisited
                ? 'bg-pine-100 text-pine-700'
                : 'border border-pine-600 text-pine-700 hover:bg-pine-100/60'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {isVisited ? 'Visitado' : 'Marcar visitado'}
          </button>
        </div>
      </div>
    </div>
  );
};

import React from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Compass,
  Heart,
  MapPin,
  Sliders,
  Sparkles,
  Type,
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
  onOpenTypography: () => void;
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
  onOpenTypography,
  onToggleFavorite,
  onMarkVisited,
  onClose,
}) => {
  const activePhoto = photos.find((p) => p.id === selectedPhotoId) || photos[0] || null;

  const distToBuilding = userLocation
    ? haversineMeters(userLocation, { lat: building.lat, lng: building.lng })
    : null;

  return (
    <div
      className="fixed inset-0 z-[950] flex h-[100dvh] w-full flex-col overflow-hidden bg-paper-50 text-ink-900 md:static md:z-auto md:h-full md:rounded-2xl md:border md:border-paper-300 md:shadow-editorial"
      role="dialog"
      aria-label={`Ficha histórica de ${building.name}`}
    >
      {/* Sticky Top Navigation Bar (always accessible while reading) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-paper-300 bg-paper-50/95 px-3 py-2.5 backdrop-blur">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-ink-900 hover:bg-paper-200"
        >
          <ArrowLeft className="h-4 w-4 md:hidden" />
          <X className="hidden h-4 w-4 md:block" />
          <span className="md:hidden">Volver</span>
        </button>

        <span className="min-w-0 flex-1 truncate text-center font-editorial text-base font-bold text-ink-900">
          {building.name}
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenTypography}
            className="flex h-9 items-center gap-1 rounded-xl border border-paper-300 bg-paper-100 px-2.5 text-xs font-bold text-ink-900 hover:bg-paper-200"
            title="Ajustar tamaño y tipografía"
          >
            <Type className="h-3.5 w-3.5 text-copper-600" />
            <span>Aa</span>
          </button>
          <button
            type="button"
            onClick={onToggleFavorite}
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              isFavorite
                ? 'border-copper-500 bg-copper-500 text-paper-50'
                : 'border-paper-300 bg-paper-100 text-ink-700 hover:bg-paper-200'
            }`}
            title={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
          >
            <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      {/* Unified Smooth Scrollable Content (Hero + Complete Review + Photos + Curiosities) */}
      <div className="touch-scroll min-h-0 flex-1 overflow-y-auto">
        {/* Scrollable Hero Photo */}
        <div className="relative aspect-[16/10] max-h-60 w-full overflow-hidden bg-ink-900">
          <img
            src={activePhoto?.imageUrl || building.coverPhotoUrl}
            alt={building.name}
            className="h-full w-full object-cover opacity-95"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-900/90 via-ink-900/20 to-transparent" />
          <div className="absolute bottom-3 left-4 right-4 text-paper-50">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="rounded-full bg-copper-500 px-2.5 py-0.5 font-mono font-semibold">
                {building.yearBuilt}
              </span>
              {distToBuilding !== null && (
                <span className="rounded-full bg-pine-700/90 px-2.5 py-0.5 font-mono font-medium">
                  {formatDistance(distToBuilding)}
                </span>
              )}
              {activePhoto && (
                <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-0.5 font-mono backdrop-blur">
                  <Compass className="h-3 w-3 text-copper-400" />
                  {activePhoto.azimuthDeg}° {cardinalDirectionEs(activePhoto.azimuthDeg)}
                </span>
              )}
            </div>
            <h2 className="font-editorial text-2xl font-bold leading-tight">{building.name}</h2>
          </div>
        </div>

        {/* Full Readable Body */}
        <div className="space-y-5 p-4 pb-8">
          {/* Structured Architectural Metadata */}
          <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-paper-300 bg-paper-100/80 p-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Ubicación
              </span>
              <p className="reading-copy mt-0.5 flex items-start gap-1.5 text-sm text-ink-900">
                <MapPin className="mt-1 h-4 w-4 shrink-0 text-copper-600" />
                <span>{building.address}</span>
              </p>
            </div>
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Arquitecto / Autor
              </span>
              <p className="reading-copy mt-0.5 text-sm font-semibold text-ink-900">
                {building.architect}
              </p>
            </div>
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Estilo arquitectónico
              </span>
              <p className="reading-copy mt-0.5 text-sm font-semibold text-ink-900">
                {building.style}
              </p>
            </div>
          </div>

          {/* Complete Historical Review (Never Clamped) */}
          <section className="space-y-2">
            <h3 className="font-editorial text-xl font-bold text-ink-900">Reseña histórica</h3>
            <p className="reading-copy text-base text-ink-700">{building.summary}</p>
          </section>

          {/* Timeline of Historical Photos */}
          {photos.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <h3 className="font-editorial text-xl font-bold text-ink-900">
                  Archivo de época ({photos.length})
                </h3>
                <span className="text-xs text-ink-500">Elegí la escena para proyectar en AR</span>
              </div>

              <div className="flex gap-3 overflow-x-auto pb-1">
                {photos.map((photo) => {
                  const isSelected = activePhoto?.id === photo.id;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => onSelectPhoto(photo)}
                      className={`group w-44 shrink-0 overflow-hidden rounded-2xl border text-left transition ${
                        isSelected
                          ? 'border-copper-500 bg-copper-100/40 ring-2 ring-copper-400/50'
                          : 'border-paper-300 bg-paper-50 hover:border-copper-400'
                      }`}
                    >
                      <div className="relative h-24 w-full overflow-hidden bg-ink-900">
                        <img
                          src={photo.imageUrl}
                          alt={photo.title}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                        <span className="absolute left-2 top-2 rounded-md bg-ink-900/85 px-1.5 py-0.5 font-mono text-[11px] font-bold text-paper-50">
                          {photo.year}
                        </span>
                      </div>
                      <div className="p-2.5">
                        <p className="text-xs font-bold leading-snug text-ink-900">{photo.title}</p>
                        <p className="mt-0.5 text-[11px] text-ink-500">{photo.eraLabel}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {activePhoto && (
                <div className="rounded-2xl border border-paper-300 bg-paper-100/70 p-3">
                  <p className="reading-copy text-sm text-ink-700">{activePhoto.description}</p>
                  <p className="mt-1.5 text-xs text-ink-500">
                    Crédito: <span className="font-medium text-ink-700">{activePhoto.credit}</span>
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Curiosities */}
          {building.curiosities.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-1.5 font-editorial text-xl font-bold text-ink-900">
                <Sparkles className="h-4 w-4 text-copper-500" />
                Datos y curiosidades
              </h3>
              <ul className="space-y-2">
                {building.curiosities.map((item, idx) => (
                  <li
                    key={idx}
                    className="reading-copy rounded-2xl border border-paper-300/80 bg-paper-100/70 px-3.5 py-2.5 text-sm text-ink-700"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Tags */}
          {building.tags.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {building.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-paper-300 bg-paper-100 px-3 py-1 text-xs font-medium text-ink-600"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Bottom Action Bar (Always Reachable With One Thumb) */}
      <div className="safe-bottom shrink-0 border-t border-paper-300 bg-paper-50/95 px-3 pt-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          {activePhoto && (
            <button
              type="button"
              onClick={() => onOpenAR(activePhoto, false)}
              className="flex min-w-[180px] flex-1 items-center justify-center gap-2 rounded-2xl bg-ink-900 px-4 py-3 text-sm font-bold text-paper-50 shadow hover:bg-ink-700 active:scale-[0.99]"
            >
              <Camera className="h-4 w-4 text-copper-400" />
              <span>Ver {activePhoto.year} en AR</span>
            </button>
          )}

          <button
            type="button"
            onClick={onMarkVisited}
            className={`inline-flex items-center justify-center gap-1.5 rounded-2xl px-3.5 py-3 text-xs font-bold transition ${
              isVisited
                ? 'bg-pine-100 text-pine-700'
                : 'border border-pine-600 bg-paper-50 text-pine-700 hover:bg-pine-100/60'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{isVisited ? 'Visitado' : 'Visité'}</span>
          </button>

          {isAdmin && activePhoto && (
            <button
              type="button"
              onClick={() => onOpenAR(activePhoto, true)}
              className="inline-flex items-center justify-center gap-1 rounded-2xl border border-copper-500 bg-copper-100/50 px-3 py-3 text-xs font-bold text-copper-600 hover:bg-copper-100"
              title="Calibrar perspectiva en campo"
            >
              <Sliders className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

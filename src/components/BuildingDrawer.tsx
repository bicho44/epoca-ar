import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Heart,
  MapPin,
  Maximize2,
  Minimize2,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { Building, HistoricalPhoto } from '../types';
import { cardinalDirectionEs, formatDistance, haversineMeters, type LatLng } from '../lib/geo';
import { FormattedText } from './FormattedText';

interface BuildingDrawerProps {
  building: Building;
  photos: HistoricalPhoto[];
  selectedPhotoId: string | null;
  userLocation: LatLng | null;
  isFavorite: boolean;
  isVisited: boolean;
  isAdmin: boolean;
  onSelectPhoto: (photo: HistoricalPhoto) => void;
  onOpenAR: (
    photo: HistoricalPhoto,
    calibratorMode?: boolean,
    initialMode?: 'facade' | 'selfie',
    initialCompareMode?: 'portal' | 'fade' | 'curtain'
  ) => void;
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
  const activePhoto = photos.find((p) => p.id === selectedPhotoId) || photos[0] || null;
  const [sheetMode, setSheetMode] = useState<'card' | 'full'>('card');
  const [dragDeltaY, setDragDeltaY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [building.id]);

  const distToBuilding = userLocation
    ? haversineMeters(userLocation, { lat: building.lat, lng: building.lng })
    : null;

  const isExpanded = sheetMode === 'full';

  const handleDragStart = (clientY: number) => {
    dragStartYRef.current = clientY;
    setIsDragging(true);
    setDragDeltaY(0);
  };

  const handleDragMove = (clientY: number) => {
    if (dragStartYRef.current === null) return;
    const delta = clientY - dragStartYRef.current;
    const clamped = isExpanded
      ? Math.max(-24, Math.min(240, delta))
      : Math.max(-220, Math.min(220, delta));
    setDragDeltaY(clamped);
  };

  const handleDragEnd = () => {
    if (dragStartYRef.current === null) return;
    const delta = dragDeltaY;
    dragStartYRef.current = null;
    setIsDragging(false);
    setDragDeltaY(0);

    if (!isExpanded) {
      if (delta < -42) {
        setSheetMode('full');
      } else if (delta > 75) {
        onClose();
      }
    } else if (delta > 52) {
      setSheetMode('card');
    }
  };

  // Smooth transition from translucent frosted card over map -> solid pure white (#FFFFFF) when expanded
  const mobileSheetClasses = isExpanded
    ? 'fixed inset-0 z-[950] h-[100dvh] rounded-none border-0 bg-white backdrop-blur-none shadow-none'
    : 'fixed inset-x-2.5 bottom-2.5 z-[950] h-[54dvh] max-h-[54dvh] rounded-3xl border border-paper-300/90 bg-white/80 backdrop-blur-md shadow-[0_-12px_38px_-8px_rgba(35,28,22,0.34)]';

  const chromeSurfaceClasses = isExpanded
    ? 'bg-white border-paper-300'
    : 'bg-white/75 backdrop-blur-md border-paper-300/75';

  return (
    <div
      className={`${mobileSheetClasses} flex flex-col overflow-hidden text-ink-900 md:static md:inset-auto md:z-auto md:h-full md:max-h-full md:w-full md:rounded-2xl md:border md:border-paper-300 md:bg-white md:backdrop-blur-none md:shadow-editorial ${
        isDragging ? '' : 'transition-all duration-300 ease-out'
      }`}
      style={dragDeltaY !== 0 ? { transform: `translateY(${dragDeltaY}px)` } : undefined}
      role="dialog"
      aria-label={`Ficha histórica de ${building.name}`}
    >
      {/* Mobile Draggable Handle & Top Control Bar */}
      <div
        onTouchStart={(e) => handleDragStart(e.touches[0].clientY)}
        onTouchMove={(e) => handleDragMove(e.touches[0].clientY)}
        onTouchEnd={handleDragEnd}
        onTouchCancel={handleDragEnd}
        className={`${chromeSurfaceClasses} shrink-0 touch-none select-none border-b px-3 pb-2.5 pt-2 transition-colors duration-300 ease-out md:border-paper-300 md:bg-white`}
      >
        {/* Mobile grab pill */}
        <button
          type="button"
          onClick={() => setSheetMode((m) => (m === 'card' ? 'full' : 'card'))}
          className="mx-auto mb-2 flex w-full flex-col items-center justify-center py-0.5 md:hidden"
          aria-label={isExpanded ? 'Contraer tarjeta al mapa' : 'Ampliar ficha a pantalla completa'}
        >
          <span className="h-1.5 w-12 rounded-full bg-ink-400/40" />
          <span className="mt-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-500">
            {isExpanded ? (
              <>
                <ChevronDown className="h-3 w-3" /> Deslizá o tocá para volver al mapa
              </>
            ) : (
              <>
                <ChevronUp className="h-3 w-3 text-copper-600" /> Deslizá o tocá para ampliar
              </>
            )}
          </span>
        </button>

        {/* Compact Header Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {!isExpanded && (
              <img
                src={activePhoto?.imageUrl || building.coverPhotoUrl}
                alt={building.name}
                className="h-11 w-12 shrink-0 rounded-xl border border-paper-300 object-cover md:hidden"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-copper-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-copper-600">
                  {building.yearBuilt}
                </span>
                {distToBuilding !== null && (
                  <span className="rounded-md bg-pine-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-pine-700">
                    {formatDistance(distToBuilding)}
                  </span>
                )}
                {activePhoto && (
                  <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-ink-500">
                    <Compass className="h-3 w-3 text-copper-500" />
                    {activePhoto.azimuthDeg}° {cardinalDirectionEs(activePhoto.azimuthDeg)}
                  </span>
                )}
              </div>
              <h2 className="truncate font-editorial text-lg font-bold leading-tight text-ink-900">
                {building.name}
              </h2>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSheetMode((m) => (m === 'card' ? 'full' : 'card'))}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-copper-400/50 bg-copper-100/70 text-copper-600 hover:bg-copper-100 md:hidden"
              title={isExpanded ? 'Minimizar sobre el mapa' : 'Ampliar a pantalla completa'}
              aria-label={isExpanded ? 'Minimizar ficha' : 'Ampliar ficha'}
            >
              {isExpanded ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onToggleFavorite}
              className={`flex h-8 w-8 items-center justify-center rounded-xl border transition ${
                isFavorite
                  ? 'border-copper-500 bg-copper-500 text-paper-50'
                  : 'border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200'
              }`}
              title={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
            >
              <Heart className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200"
              title="Cerrar ficha"
              aria-label="Cerrar ficha"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Unified Smooth Scrollable Content */}
      <div
        ref={scrollBodyRef}
        className={`touch-scroll min-h-0 flex-1 overflow-y-auto transition-colors duration-300 ease-out ${
          isExpanded ? 'bg-white' : 'bg-transparent md:bg-white'
        }`}
      >
        {/* Full Hero Photo: expanded mobile & desktop */}
        <div
          className={`${
            isExpanded ? 'block' : 'hidden md:block'
          } relative aspect-[16/10] max-h-56 w-full overflow-hidden bg-ink-900`}
        >
          <img
            src={activePhoto?.imageUrl || building.coverPhotoUrl}
            alt={building.name}
            className="h-full w-full object-cover opacity-95"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-900/85 via-ink-900/20 to-transparent" />
          <div className="absolute bottom-3 left-4 right-4 text-paper-50">
            <p className="text-xs text-paper-200">{building.style}</p>
            <h3 className="font-editorial text-2xl font-bold leading-tight">{building.name}</h3>
          </div>
        </div>

        {/* Complete Readable Body */}
        <div className="space-y-4 p-4 pb-8">
          {!isExpanded && (
            <button
              type="button"
              onClick={() => setSheetMode('full')}
              className="flex w-full items-center justify-between rounded-2xl border border-copper-400/40 bg-copper-100/65 px-3.5 py-2 text-left text-xs font-semibold text-copper-600 hover:bg-copper-100 md:hidden"
            >
              <span>Ampliar ficha completa</span>
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}

          {/* Structured Architectural Metadata */}
          <div
            className={`grid grid-cols-1 gap-2 rounded-2xl border border-paper-300 p-3 transition-colors duration-300 sm:grid-cols-2 ${
              isExpanded ? 'bg-paper-50' : 'bg-white/75 md:bg-paper-50'
            }`}
          >
            <div className="sm:col-span-2">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                Ubicación
              </span>
              <p className="reading-copy mt-0.5 flex items-start gap-1.5 text-sm text-ink-900">
                <MapPin className="mt-1 h-4 w-4 shrink-0 text-copper-600" />
                <span>{building.address}</span>
              </p>
            </div>
            <div>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                Arquitecto / Autor
              </span>
              <p className="reading-copy mt-0.5 text-sm font-semibold text-ink-900">
                {building.architect}
              </p>
            </div>
            <div>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                Estilo arquitectónico
              </span>
              <p className="reading-copy mt-0.5 text-sm font-semibold text-ink-900">
                {building.style}
              </p>
            </div>
          </div>

          {/* Complete Historical Review */}
          <section className="space-y-1.5">
            <h3 className="font-editorial text-xl font-bold text-ink-900">Reseña histórica</h3>
            <FormattedText text={building.summary} className="text-base text-ink-700" />
          </section>

          {/* Timeline of Historical Photos */}
          {photos.length > 0 && (
            <section className="space-y-2">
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
                          : 'border-paper-300 bg-white hover:border-copper-400'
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
                <div className="rounded-2xl border border-paper-300 bg-paper-50 p-3">
                  <FormattedText
                    text={activePhoto.description}
                    className="text-sm text-ink-700"
                  />
                  <p className="mt-1.5 text-xs text-ink-500">
                    Crédito: <span className="font-medium text-ink-700">{activePhoto.credit}</span>
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Curiosities */}
          {building.curiosities.length > 0 && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 font-editorial text-xl font-bold text-ink-900">
                <Sparkles className="h-4 w-4 text-copper-500" />
                Datos y curiosidades
              </h3>
              <ul className="space-y-2">
                {building.curiosities.map((item, idx) => (
                  <li
                    key={idx}
                    className="reading-copy rounded-2xl border border-paper-300/80 bg-paper-50 px-3.5 py-2.5 text-sm text-ink-700"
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
                  className="rounded-full border border-paper-300 bg-paper-50 px-3 py-1 text-xs font-medium text-ink-600"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div
        className={`${chromeSurfaceClasses} safe-bottom shrink-0 border-t px-3 pt-2.5 transition-colors duration-300 ease-out md:border-paper-300 md:bg-white`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {activePhoto && (
            <>
              <button
                type="button"
                onClick={() =>
                  onOpenAR(
                    activePhoto,
                    false,
                    'facade',
                    window.innerWidth >= 768 ? 'portal' : 'fade'
                  )
                }
                className="flex min-w-[130px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-ink-900 px-3.5 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-ink-700 active:scale-[0.99] sm:text-sm"
              >
                <Camera className="h-4 w-4 shrink-0 text-copper-400" />
                <span className="truncate">Ver {activePhoto.year} AR</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAR(activePhoto, false, 'selfie')}
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-copper-500 px-3.5 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600 active:scale-[0.99] sm:text-sm"
                title="Sacarte una selfie con esta foto antigua de fondo"
              >
                <Sparkles className="h-4 w-4 shrink-0" />
                <span>Selfie</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onMarkVisited}
            className={`inline-flex items-center justify-center gap-1.5 rounded-2xl px-3 py-2.5 text-xs font-bold transition ${
              isVisited
                ? 'bg-pine-100 text-pine-700'
                : 'border border-pine-600 bg-white text-pine-700 hover:bg-pine-100/60'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{isVisited ? 'Visitado' : 'Visité'}</span>
          </button>

          {isAdmin && activePhoto && (
            <button
              type="button"
              onClick={() => onOpenAR(activePhoto, true, 'facade')}
              className="inline-flex items-center justify-center gap-1 rounded-2xl border border-copper-500 bg-copper-100/50 px-3 py-2.5 text-xs font-bold text-copper-600 hover:bg-copper-100"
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

import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  DownloadCloud,
  ExternalLink,
  Heart,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Radio,
  Route as RouteIcon,
  Settings,
  ShieldCheck,
  Sparkles,
  Tablet,
  User as UserIcon,
  WifiOff,
  X,
} from 'lucide-react';
import { doc, getDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { useAuth } from './context/AuthContext';
import { useCatalogData } from './hooks/useCatalogData';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import { formatDistance, haversineMeters, parseRoutePolyline, type LatLng } from './lib/geo';
import { cacheTourOffline } from './lib/offline';
import type { Building, HistoricalPhoto, LiveSession, Tour } from './types';
import { HeritageMap } from './components/HeritageMap';
import { BuildingDrawer } from './components/BuildingDrawer';
import { ARViewer } from './components/ARViewer';
import { GuideConsole } from './components/GuideConsole';
import { AdminPanel } from './components/AdminPanel';
import { UserProfileSheet } from './components/UserProfileSheet';
import { FormattedText, stripFormatting } from './components/FormattedText';

type AppView = 'explore' | 'guide' | 'admin';
type MobileExploreTab = 'map' | 'guide';

export default function App() {
  const {
    user,
    profile,
    progress,
    isAdmin,
    isGuide,
    authError,
    needsExternalBrowser,
    standaloneUrl,
    signInWithGoogle,
    toggleFavoriteBuilding,
    markBuildingVisited,
  } = useAuth();

  const { cities, buildings, photos, tours, loading, seedBarilocheClient } =
    useCatalogData(isAdmin);

  const [view, setView] = useState<AppView>('explore');
  const [mobileTab, setMobileTab] = useState<MobileExploreTab>('map');
  const [showProfileSheet, setShowProfileSheet] = useState(false);

  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [resolvedRoutesByTourId, setResolvedRoutesByTourId] = useState<
    Record<string, [number, number][]>
  >({});
  const [stepByStepMode, setStepByStepMode] = useState(false);
  const [currentStopIdx, setCurrentStopIdx] = useState(0);

  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);

  // AR full-screen state
  const [arContext, setArContext] = useState<{
    building: Building;
    photo: HistoricalPhoto;
    calibratorMode: boolean;
    initialMode?: 'facade' | 'selfie';
    initialCompareMode?: 'portal' | 'fade' | 'curtain';
  } | null>(null);

  // Tourist GPS & Bariloche simulator
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [simulatingBariloche, setSimulatingBariloche] = useState(false);

  // Live Tour joining & Tablet Kiosk mode
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinAsKiosk, setJoinAsKiosk] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinedSessionCode, setJoinedSessionCode] = useState<string | null>(null);
  const [kioskMode, setKioskMode] = useState(false);
  const [liveSession, setLiveSession] = useState<LiveSession | null>(null);

  // Offline status & tour offline cache state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [cachedTourIds, setCachedTourIds] = useState<string[]>([]);
  const [cachingTourId, setCachingTourId] = useState<string | null>(null);
  const [bannerToast, setBannerToast] = useState<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!selectedCityId && cities.length > 0) {
      const brc = cities.find((c) => c.id === 'bariloche') || cities[0];
      setSelectedCityId(brc.id);
    }
  }, [cities, selectedCityId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const liveParam = params.get('live');
    const kioskParam = params.get('kiosk');
    if (liveParam) {
      const clean = liveParam.trim().toUpperCase();
      if (/^[A-Z0-9]{6,10}$/.test(clean)) {
        setJoinedSessionCode(clean);
        if (kioskParam === '1' || kioskParam === 'true') {
          setKioskMode(true);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!joinedSessionCode) {
      setLiveSession(null);
      return;
    }

    const sessionRef = doc(db, 'liveSessions', joinedSessionCode);
    const unsub: Unsubscribe = onSnapshot(
      sessionRef,
      (snap) => {
        if (!snap.exists()) {
          setLiveSession(null);
          setJoinedSessionCode(null);
          setKioskMode(false);
          setArContext(null);
          setBannerToast('No se encontró un recorrido en vivo activo con ese código.');
          return;
        }
        const data = snap.data() as LiveSession;
        if (data.status === 'ended') {
          setLiveSession(null);
          setJoinedSessionCode(null);
          setKioskMode(false);
          setArContext(null);
          setBannerToast(`El guía finalizó el recorrido "${data.tourName}".`);
          return;
        }
        setLiveSession(data);
        if (data.cityId) setSelectedCityId(data.cityId);
        if (data.tourId) setActiveTourId(data.tourId);
      },
      (err) => {
        const code = (err as { code?: string })?.code || '';
        if (code === 'permission-denied') {
          setLiveSession(null);
          setJoinedSessionCode(null);
          setKioskMode(false);
          setArContext(null);
          setBannerToast('El recorrido en vivo finalizó o ya no está activo.');
          return;
        }
        try {
          handleFirestoreError(err, OperationType.GET, `liveSessions/${joinedSessionCode}`);
        } catch {
          // logged
        }
      }
    );

    return () => unsub();
  }, [joinedSessionCode]);

  // Keep Tablet Kiosk Mode synced remotely to guide's active stop & historical photo
  useEffect(() => {
    if (!kioskMode || !liveSession || liveSession.status !== 'active') return;
    if (buildings.length === 0 || photos.length === 0) return;

    const targetBuilding =
      buildings.find((b) => b.id === liveSession.activeStopId) ||
      buildings.find((b) => b.cityId === liveSession.cityId) ||
      null;
    if (!targetBuilding) return;

    const targetPhoto =
      photos.find((p) => p.id === liveSession.activePhotoId) ||
      photos.find((p) => p.buildingId === targetBuilding.id) ||
      null;
    if (!targetPhoto) return;

    setSelectedBuildingId(targetBuilding.id);
    setSelectedPhotoId(targetPhoto.id);
    setArContext((prev) => {
      if (
        prev &&
        prev.building.id === targetBuilding.id &&
        prev.photo.id === targetPhoto.id &&
        prev.initialCompareMode === 'portal' &&
        !prev.calibratorMode
      ) {
        return prev;
      }
      return {
        building: targetBuilding,
        photo: targetPhoto,
        calibratorMode: false,
        initialMode: 'facade',
        initialCompareMode: 'portal',
      };
    });
  }, [kioskMode, liveSession, buildings, photos]);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === selectedCityId) || cities[0] || null,
    [cities, selectedCityId]
  );

  const cityBuildings = useMemo(
    () => buildings.filter((b) => !activeCity || b.cityId === activeCity.id),
    [buildings, activeCity]
  );

  const cityTours = useMemo(
    () => tours.filter((t) => !activeCity || t.cityId === activeCity.id),
    [tours, activeCity]
  );

  const activeTour: Tour | null = useMemo(
    () => cityTours.find((t) => t.id === activeTourId) || null,
    [cityTours, activeTourId]
  );

  // Ensure any active tour with an old short/estimated polyline resolves real streets via /api/route
  useEffect(() => {
    if (!activeTour) return;
    if (resolvedRoutesByTourId[activeTour.id]) return;
    const saved = parseRoutePolyline(activeTour.routePolylineJson);
    if (saved.length >= 15) return;

    const waypoints = activeTour.stopIds
      .map((id) => buildings.find((b) => b.id === id))
      .filter((b): b is Building => Boolean(b))
      .map((b) => ({ lat: b.lat, lng: b.lng }));

    if (waypoints.length < 2) return;
    let cancelled = false;
    fetch('/api/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waypoints }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.coordinates?.length >= 2) {
          setResolvedRoutesByTourId((prev) => ({
            ...prev,
            [activeTour.id]: data.coordinates,
          }));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeTour, buildings, resolvedRoutesByTourId]);

  const selectedBuilding: Building | null = useMemo(
    () => buildings.find((b) => b.id === selectedBuildingId) || null,
    [buildings, selectedBuildingId]
  );

  const selectedBuildingPhotos = useMemo(
    () => (selectedBuilding ? photos.filter((p) => p.buildingId === selectedBuilding.id) : []),
    [photos, selectedBuilding]
  );

  const selectedPhoto: HistoricalPhoto | null = useMemo(() => {
    if (!selectedBuilding) return null;
    return (
      selectedBuildingPhotos.find((p) => p.id === selectedPhotoId) ||
      selectedBuildingPhotos[0] ||
      null
    );
  }, [selectedBuilding, selectedBuildingPhotos, selectedPhotoId]);

  const activeStepBuilding: Building | null = useMemo(() => {
    if (!activeTour || !stepByStepMode) return null;
    const stopId = activeTour.stopIds[currentStopIdx];
    return buildings.find((b) => b.id === stopId) || null;
  }, [activeTour, stepByStepMode, currentStopIdx, buildings]);

  const proximityMeters = useMemo(() => {
    if (!userLocation || !activeStepBuilding) return null;
    return haversineMeters(userLocation, {
      lat: activeStepBuilding.lat,
      lng: activeStepBuilding.lng,
    });
  }, [userLocation, activeStepBuilding]);

  const notify = (msg: string) => {
    setBannerToast(msg);
    setTimeout(() => setBannerToast((prev) => (prev === msg ? null : prev)), 3600);
  };

  const locateMe = () => {
    setSimulatingBariloche(false);
    if (!navigator.geolocation) {
      notify('Tu navegador no soporta GPS; podés usar "Simular en sitio".');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        notify('Ubicación GPS actualizada');
      },
      () => {
        notify('No se pudo obtener GPS. Probá activar "Simular en sitio".');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const toggleSimulateBariloche = () => {
    if (simulatingBariloche) {
      setSimulatingBariloche(false);
      setUserLocation(null);
      return;
    }
    const target = activeStepBuilding || selectedBuilding || cityBuildings[0];
    const targetPhoto = target ? photos.find((p) => p.buildingId === target.id) : null;
    const simPos: LatLng = targetPhoto
      ? { lat: targetPhoto.vantageLat, lng: targetPhoto.vantageLng }
      : { lat: -41.13338, lng: -71.30985 };
    setSimulatingBariloche(true);
    setUserLocation(simPos);
    notify('Ubicación simulada frente al edificio histórico');
  };

  const handleSelectBuilding = (b: Building) => {
    setSelectedBuildingId(b.id);
    const firstPhoto = photos.find((p) => p.buildingId === b.id);
    setSelectedPhotoId(firstPhoto?.id || null);
    setMobileTab('map');
  };

  const handleStartTour = (tour: Tour, guidedStepMode: boolean) => {
    setActiveTourId(tour.id);
    setStepByStepMode(guidedStepMode);
    setCurrentStopIdx(0);
    setMobileTab('map');
    if (guidedStepMode) {
      // On mobile, show the map + step HUD first instead of immediately covering the map
      setSelectedBuildingId(null);
    } else if (tour.stopIds[0]) {
      const firstB = buildings.find((b) => b.id === tour.stopIds[0]);
      if (firstB && window.innerWidth >= 768) handleSelectBuilding(firstB);
    }
  };

  const handleSaveTourOffline = async (tour: Tour) => {
    setCachingTourId(tour.id);
    const tourPhotos = photos.filter((p) => tour.stopIds.includes(p.buildingId));
    const mediaUrls = [
      ...tourPhotos.map((p) => p.imageUrl),
      ...buildings.filter((b) => tour.stopIds.includes(b.id)).map((b) => b.coverPhotoUrl),
    ];
    const result = await cacheTourOffline(tour.id, mediaUrls);
    setCachingTourId(null);
    if (result.ok) {
      setCachedTourIds((prev) => (prev.includes(tour.id) ? prev : [...prev, tour.id]));
      notify(`Recorrido guardado sin conexión (${result.cachedCount} fotos en caché)`);
    } else {
      notify('No se pudo preparar la caché sin conexión en este navegador.');
    }
  };

  const handleJoinLiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const code = joinCodeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,10}$/.test(code)) {
      setJoinError('Ingresá un código válido de 6 caracteres (ej. BRC4K9).');
      return;
    }
    try {
      const snap = await getDoc(doc(db, 'liveSessions', code));
      if (!snap.exists()) {
        setJoinError(
          'No encontramos un recorrido en vivo activo con ese código (puede haber finalizado).'
        );
        return;
      }
      const data = snap.data() as LiveSession;
      if (data.status !== 'active') {
        setJoinError('Ese recorrido en vivo ya finalizó.');
        return;
      }
      setJoinedSessionCode(code);
      if (joinAsKiosk) {
        setKioskMode(true);
      }
      setShowJoinModal(false);
      setJoinCodeInput('');
      setJoinAsKiosk(false);
      setView('explore');
      setMobileTab('map');
      notify(
        joinAsKiosk
          ? `Tablet vinculada al tour guiado de ${data.guideName}`
          : `Conectado al tour en vivo de ${data.guideName}`
      );
    } catch (err) {
      const errCode = (err as { code?: string })?.code || '';
      if (errCode === 'permission-denied') {
        setJoinError(
          'No encontramos un recorrido en vivo activo con ese código (puede haber finalizado).'
        );
      } else {
        setJoinError('No se pudo verificar el código. Revisá tu conexión.');
      }
    }
  };

  const openGuideActiveSceneInAR = (enterKiosk = false) => {
    if (!liveSession) return;
    const b = buildings.find((item) => item.id === liveSession.activeStopId);
    if (!b) return;
    const p =
      photos.find((item) => item.id === liveSession.activePhotoId) ||
      photos.find((item) => item.buildingId === b.id);
    if (!p) return;
    setSelectedBuildingId(b.id);
    setSelectedPhotoId(p.id);
    if (enterKiosk) {
      setKioskMode(true);
    }
    setArContext({
      building: b,
      photo: p,
      calibratorMode: false,
      initialMode: 'facade',
      initialCompareMode: enterKiosk || window.innerWidth >= 768 ? 'portal' : 'fade',
    });
  };

  const visitedIds = progress?.visitedBuildingIds || [];
  const favoriteIds = progress?.favoriteBuildingIds || [];

  // Reusable editorial catalog list (used in mobile full-screen "Guía" tab AND desktop sidebar)
  const renderCatalogFeed = () => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-paper-300 bg-paper-100/90 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate font-editorial text-lg font-bold leading-tight text-ink-900">
            {activeCity?.name || 'Destinos Patrimoniales'}
          </p>
          <p className="text-xs text-ink-500">
            {cityBuildings.length} edificios · {cityTours.length} recorridos
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowJoinModal(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-pine-700 px-3 py-2 text-xs font-semibold text-paper-50 shadow-sm hover:bg-pine-600"
        >
          <Radio className="h-3.5 w-3.5" />
          Unirme en vivo
        </button>
      </div>

      {!loading && cityBuildings.length === 0 && (
        <div className="m-4 space-y-3 rounded-2xl border border-copper-400/40 bg-copper-100/50 p-4 text-center">
          <Sparkles className="mx-auto h-6 w-6 text-copper-600" />
          <p className="font-editorial text-xl font-bold text-ink-900">
            Catálogo listo para inicializar
          </p>
          <p className="reading-copy text-xs text-ink-600">
            Iniciá sesión como administrador para precargar el recorrido patrimonial de San Carlos de
            Bariloche o sumar tus propios edificios.
          </p>
          {isAdmin ? (
            <button
              type="button"
              onClick={seedBarilocheClient}
              className="rounded-xl bg-copper-500 px-4 py-2 text-xs font-bold text-paper-50 hover:bg-copper-600"
            >
              Cargar datos históricos de Bariloche
            </button>
          ) : (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="rounded-xl bg-ink-900 px-4 py-2 text-xs font-bold text-paper-50"
            >
              Ingresar como Administrador
            </button>
          )}
        </div>
      )}

      <div className="touch-scroll min-h-0 flex-1 space-y-6 overflow-y-auto p-4 pb-8">
        {/* Curated Tours */}
        {cityTours.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-editorial text-xl font-bold text-ink-900">Recorridos sugeridos</h2>
              {activeTour && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTourId(null);
                    setStepByStepMode(false);
                  }}
                  className="text-xs font-semibold text-copper-600 hover:underline"
                >
                  Ver mapa libre
                </button>
              )}
            </div>

            {cityTours.map((tour) => {
              const isSelected = activeTour?.id === tour.id;
              const visitedCount = tour.stopIds.filter((id) => visitedIds.includes(id)).length;
              const isCached = cachedTourIds.includes(tour.id);

              return (
                <div
                  key={tour.id}
                  className={`rounded-2xl border p-4 transition ${
                    isSelected
                      ? 'border-copper-500 bg-copper-100/45 shadow-sm'
                      : 'border-paper-300 bg-paper-50 hover:border-copper-400'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-editorial text-lg font-bold leading-snug text-ink-900">
                        {tour.name}
                      </h3>
                      <p className="mt-0.5 text-xs font-medium text-ink-500">
                        {tour.stopIds.length} paradas · {tour.distanceKm} km · {tour.durationMin}{' '}
                        min
                      </p>
                    </div>
                    {visitedCount > 0 && (
                      <span className="shrink-0 rounded-full bg-pine-100 px-2.5 py-0.5 font-mono text-xs font-bold text-pine-700">
                        {visitedCount}/{tour.stopIds.length}
                      </span>
                    )}
                  </div>
                  <FormattedText text={tour.description} className="mt-2 text-sm text-ink-700" />

                  <div className="mt-3.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleStartTour(tour, true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-ink-900 px-3.5 py-2 text-xs font-bold text-paper-50 hover:bg-ink-700"
                    >
                      <Navigation className="h-3.5 w-3.5 text-copper-400" />
                      Paso a paso
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartTour(tour, false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-xs font-semibold text-ink-900 hover:bg-paper-200"
                    >
                      <RouteIcon className="h-3.5 w-3.5" />
                      Ver en mapa
                    </button>
                    <button
                      type="button"
                      disabled={cachingTourId === tour.id}
                      onClick={() => handleSaveTourOffline(tour)}
                      className={`ml-auto inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                        isCached
                          ? 'bg-pine-100 text-pine-700'
                          : 'border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200'
                      }`}
                    >
                      <DownloadCloud className="h-3.5 w-3.5" />
                      {cachingTourId === tour.id
                        ? 'Guardando...'
                        : isCached
                          ? 'Offline listo'
                          : 'Offline'}
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* Historic Buildings */}
        <section className="space-y-3">
          <h2 className="font-editorial text-xl font-bold text-ink-900">Edificios históricos</h2>
          <div className="space-y-3">
            {cityBuildings.map((b) => {
              const bPhotos = photos.filter((p) => p.buildingId === b.id);
              const isVisited = visitedIds.includes(b.id);
              const isFav = favoriteIds.includes(b.id);
              const dist = userLocation
                ? haversineMeters(userLocation, { lat: b.lat, lng: b.lng })
                : null;

              return (
                <article
                  key={b.id}
                  onClick={() => handleSelectBuilding(b)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && handleSelectBuilding(b)}
                  className="group cursor-pointer overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 shadow-sm transition hover:border-copper-400 hover:shadow-card"
                >
                  <div className="flex items-start gap-3 p-3">
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-ink-900">
                      <img
                        src={b.coverPhotoUrl}
                        alt={b.name}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                      <span className="absolute bottom-1.5 left-1.5 rounded bg-ink-900/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-paper-50">
                        {b.yearBuilt}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        {isVisited && (
                          <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-pine-700" />
                        )}
                        <h3 className="font-editorial text-lg font-bold leading-snug text-ink-900">
                          {b.name}
                        </h3>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-500">{b.address}</p>
                      <p className="reading-copy mt-1.5 line-clamp-2 text-xs text-ink-700">
                        {stripFormatting(b.summary)}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-full bg-copper-100 px-2.5 py-0.5 font-semibold text-copper-600">
                          {bPhotos.length} {bPhotos.length === 1 ? 'foto AR' : 'épocas AR'}
                        </span>
                        {dist !== null && (
                          <span className="font-mono text-ink-500">{formatDistance(dist)}</span>
                        )}
                        {isFav && (
                          <Heart className="ml-auto h-4 w-4 fill-copper-500 text-copper-500" />
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-paper-100 text-ink-900">
      {/* Compact Mobile-First Header */}
      <header className="z-30 flex shrink-0 items-center justify-between gap-2 border-b border-paper-300 bg-paper-50/95 px-3 py-2 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setView('explore');
              setSelectedBuildingId(null);
            }}
            className="flex shrink-0 items-center gap-2 text-left"
          >
            <img
              src="/icons/icon-192.png"
              alt="Época AR"
              className="h-8 w-8 rounded-xl border border-copper-400/40 shadow-sm sm:h-9 sm:w-9"
            />
            <div className="hidden xs:block sm:block">
              <span className="block font-editorial text-lg font-bold leading-none text-ink-900 sm:text-xl">
                Época AR
              </span>
              <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-copper-600 sm:block">
                Patrimonio Vivo
              </span>
            </div>
          </button>

          {cities.length > 0 && view === 'explore' && (
            <select
              value={activeCity?.id || ''}
              onChange={(e) => {
                setSelectedCityId(e.target.value);
                setActiveTourId(null);
                setSelectedBuildingId(null);
              }}
              className="max-w-[145px] truncate rounded-xl border border-paper-300 bg-paper-100 px-2 py-1.5 text-xs font-semibold text-ink-900 sm:max-w-[210px] sm:px-2.5"
              aria-label="Seleccionar ciudad"
            >
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Desktop Nav + Always-Available Aa Typography Control + Account */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <nav className="hidden items-center gap-1 md:flex">
            <button
              type="button"
              onClick={() => setView('explore')}
              className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                view === 'explore'
                  ? 'bg-ink-900 text-paper-50'
                  : 'text-ink-700 hover:bg-paper-200'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              Explorar
            </button>

            {isGuide && (
              <button
                type="button"
                onClick={() => setView('guide')}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  view === 'guide'
                    ? 'bg-pine-700 text-paper-50'
                    : 'text-pine-700 hover:bg-pine-100'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                Guía en Vivo
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setView('admin')}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  view === 'admin'
                    ? 'bg-copper-500 text-paper-50'
                    : 'text-copper-600 hover:bg-copper-100'
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                Admin
              </button>
            )}
          </nav>

          {/* User Profile & Reading Settings Trigger (Typography lives inside User Profile) */}
          {user ? (
            <button
              type="button"
              onClick={() => setShowProfileSheet(true)}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-paper-300 bg-paper-100 pl-1.5 pr-2.5 text-xs font-semibold text-ink-900 transition hover:bg-paper-200"
              title="Abrir ficha de usuario y tipografía"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Usuario'}
                  className="h-6 w-6 rounded-full"
                />
              ) : (
                <ShieldCheck className="h-4 w-4 text-copper-600" />
              )}
              <span className="hidden max-w-[110px] truncate sm:inline">
                {profile?.displayName || user.displayName}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowProfileSheet(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-copper-500 bg-paper-50 px-2.5 text-xs font-semibold text-copper-600 hover:bg-copper-100 sm:px-3"
              title="Abrir ficha de usuario, ingreso con Google y tipografía"
            >
              <UserIcon className="h-3.5 w-3.5" />
              <span>Mi perfil</span>
            </button>
          )}
        </div>
      </header>

      {/* Offline / Auth Banners */}
      {isOffline && (
        <div className="flex shrink-0 items-center justify-center gap-2 bg-ink-900 px-3 py-1.5 text-xs font-medium text-copper-400">
          <WifiOff className="h-3.5 w-3.5" />
          Modo sin conexión activo — usando fichas y fotos guardadas.
        </div>
      )}

      {(authError || needsExternalBrowser) && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-b border-copper-400/40 bg-copper-100 px-3 py-2 text-xs text-ink-900">
          <span>
            {authError || 'Para iniciar sesión con Google, abrí la app en una pestaña nueva.'}
          </span>
          <a
            href={standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg bg-ink-900 px-2.5 py-1 font-semibold text-paper-50 hover:bg-ink-700"
          >
            <ExternalLink className="h-3 w-3" />
            Abrir en el navegador
          </a>
        </div>
      )}

      {bannerToast && (
        <div className="fixed bottom-20 left-1/2 z-[1100] max-w-[90vw] -translate-x-1/2 rounded-full bg-ink-900 px-4 py-2 text-center text-xs font-semibold text-paper-50 shadow-xl md:bottom-5">
          {bannerToast}
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {view === 'admin' && isAdmin && user ? (
          <div className="touch-scroll h-full overflow-x-hidden overflow-y-auto">
            <AdminPanel
              adminUid={user.uid}
              adminEmail={user.email || ''}
              cities={cities}
              buildings={buildings}
              photos={photos}
              tours={tours}
              onOpenFieldCalibrator={(building, photo) =>
                setArContext({ building, photo, calibratorMode: true })
              }
              onSeedDemoData={seedBarilocheClient}
            />
          </div>
        ) : view === 'guide' && isGuide && user ? (
          <div className="touch-scroll h-full overflow-y-auto">
            <GuideConsole
              guideUid={user.uid}
              guideName={profile?.displayName || user.displayName || 'Guía'}
              tours={tours.filter((t) => t.isPublished)}
              buildings={buildings}
              photos={photos}
              onOpenARPreview={(building, photo) =>
                setArContext({ building, photo, calibratorMode: false })
              }
            />
          </div>
        ) : (
          /* MOBILE-FIRST EXPLORE VIEW */
          <div className="relative flex h-full w-full flex-col md:flex-row">
            {/* Desktop Sidebar (md+) & Mobile Full-Screen Guide Tab (<md) */}
            <aside
              className={`${
                mobileTab === 'guide' ? 'flex' : 'hidden'
              } min-h-0 w-full flex-1 flex-col bg-paper-50 md:flex md:w-[430px] md:flex-none md:shrink-0 md:border-r md:border-paper-300`}
            >
              {selectedBuilding ? (
                <div className="hidden h-full min-h-0 md:block md:p-3">
                  <BuildingDrawer
                    building={selectedBuilding}
                    photos={selectedBuildingPhotos}
                    selectedPhotoId={selectedPhoto?.id || null}
                    userLocation={userLocation}
                    isFavorite={favoriteIds.includes(selectedBuilding.id)}
                    isVisited={visitedIds.includes(selectedBuilding.id)}
                    isAdmin={isAdmin}
                    onSelectPhoto={(p) => setSelectedPhotoId(p.id)}
                    onOpenAR={(
                      photo,
                      calibratorMode = false,
                      initialMode = 'facade',
                      initialCompareMode
                    ) =>
                      setArContext({
                        building: selectedBuilding,
                        photo,
                        calibratorMode,
                        initialMode,
                        initialCompareMode,
                      })
                    }
                    onToggleFavorite={() => toggleFavoriteBuilding(selectedBuilding.id)}
                    onMarkVisited={() =>
                      markBuildingVisited(
                        selectedBuilding.id,
                        activeTour?.id,
                        activeTour?.stopIds
                      )
                    }
                    onClose={() => setSelectedBuildingId(null)}
                  />
                </div>
              ) : null}

              {/* On mobile Guide tab, render catalog feed; on desktop, render catalog when no building selected */}
              <div
                className={`${
                  selectedBuilding ? 'flex md:hidden' : 'flex'
                } min-h-0 flex-1 flex-col`}
              >
                {renderCatalogFeed()}
              </div>
            </aside>

            {/* Full-Height Interactive Map Area (100% height on mobile "Mapa" tab, right pane on desktop) */}
            <section
              className={`${
                mobileTab === 'map' ? 'flex' : 'hidden'
              } relative min-h-0 flex-1 flex-col md:flex`}
            >
              <HeritageMap
                city={activeCity}
                buildings={cityBuildings}
                activeTour={activeTour}
                resolvedRoutePoints={activeTour ? resolvedRoutesByTourId[activeTour.id] || null : null}
                selectedBuildingId={selectedBuildingId}
                selectedPhoto={selectedPhoto}
                visitedIds={visitedIds}
                userLocation={userLocation}
                liveSession={liveSession}
                onSelectBuilding={handleSelectBuilding}
              />

              {/* Map Top Floating Controls */}
              <div className="pointer-events-none absolute left-3 right-3 top-3 z-[500] flex flex-wrap items-start justify-between gap-2">
                <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={locateMe}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-paper-300 bg-paper-50/95 px-3 py-2 text-xs font-semibold text-ink-900 shadow backdrop-blur hover:bg-paper-100"
                  >
                    <LocateFixed className="h-3.5 w-3.5 text-copper-600" />
                    Mi GPS
                  </button>
                  <button
                    type="button"
                    onClick={toggleSimulateBariloche}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow backdrop-blur transition ${
                      simulatingBariloche
                        ? 'border-pine-600 bg-pine-700 text-paper-50'
                        : 'border-paper-300 bg-paper-50/95 text-ink-700 hover:bg-paper-100'
                    }`}
                  >
                    <Compass className="h-3.5 w-3.5" />
                    {simulatingBariloche ? 'En Bariloche' : 'Simular sitio'}
                  </button>
                </div>

                {/* Live Tour Synced Floating Banner */}
                {liveSession && liveSession.status === 'active' && (
                  <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-pine-600/50 bg-pine-700/95 p-3 text-paper-50 shadow-editorial backdrop-blur">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                        <Radio className="h-3.5 w-3.5 animate-pulse" />
                        Tour en vivo · {liveSession.guideName}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setJoinedSessionCode(null);
                          setLiveSession(null);
                          setKioskMode(false);
                        }}
                        className="rounded-full p-1 hover:bg-white/10"
                        title="Salir del tour en vivo"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {liveSession.announcement && (
                      <p className="reading-copy mt-1 text-xs text-paper-100">
                        {liveSession.announcement}
                      </p>
                    )}
                    {liveSession.activeStopId && (
                      <div className="mt-2 space-y-2 rounded-xl bg-black/25 px-2.5 py-2">
                        <div className="min-w-0">
                          <span className="block text-[10px] uppercase text-emerald-200">
                            Parada actual del guía
                          </span>
                          <span className="block truncate text-xs font-bold">
                            {buildings.find((b) => b.id === liveSession.activeStopId)?.name ||
                              'Cargando...'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openGuideActiveSceneInAR(false)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-copper-500 px-2.5 py-1.5 text-xs font-bold text-paper-50 hover:bg-copper-600"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            Ver en AR
                          </button>
                          <button
                            type="button"
                            onClick={() => openGuideActiveSceneInAR(true)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-emerald-300/40 bg-emerald-600/35 px-2.5 py-1.5 text-xs font-bold text-emerald-100 hover:bg-emerald-600/55"
                            title="Abrir en pantalla completa sincronizada para tablet"
                          >
                            <Tablet className="h-3.5 w-3.5" />
                            Ventana Tablet
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom Map Overlay: Step-by-Step Tour HUD OR Mobile Quick Swipeable Cards */}
              {activeTour && stepByStepMode && activeStepBuilding ? (
                <div className="pointer-events-auto absolute bottom-3 left-3 right-14 z-[500] max-w-md rounded-2xl border border-paper-300 bg-paper-50/95 p-3.5 shadow-editorial backdrop-blur">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-ink-900 px-2.5 py-0.5 font-mono text-[11px] font-bold text-copper-400">
                      Parada {currentStopIdx + 1} de {activeTour.stopIds.length}
                    </span>
                    {proximityMeters !== null && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          proximityMeters <= 35
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-paper-200 text-ink-700'
                        }`}
                      >
                        <MapPin className="h-3 w-3" />
                        {proximityMeters <= 35
                          ? '¡Llegaste!'
                          : `A ${formatDistance(proximityMeters)}`}
                      </span>
                    )}
                  </div>

                  <p className="mt-1 font-editorial text-xl font-bold text-ink-900">
                    {activeStepBuilding.name}
                  </p>

                  <div className="mt-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentStopIdx === 0}
                      onClick={() => setCurrentStopIdx((i) => Math.max(0, i - 1))}
                      className="rounded-xl border border-paper-300 bg-paper-100 p-2 text-ink-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectBuilding(activeStepBuilding)}
                      className="rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-xs font-bold text-ink-900"
                    >
                      Ver ficha
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const photo = photos.find((p) => p.buildingId === activeStepBuilding.id);
                        if (photo) {
                          setArContext({
                            building: activeStepBuilding,
                            photo,
                            calibratorMode: false,
                          });
                        }
                      }}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-copper-500 px-3 py-2 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
                    >
                      <Camera className="h-4 w-4" />
                      Cámara AR
                    </button>

                    <button
                      type="button"
                      disabled={currentStopIdx >= activeTour.stopIds.length - 1}
                      onClick={() =>
                        setCurrentStopIdx((i) => Math.min(activeTour.stopIds.length - 1, i + 1))
                      }
                      className="rounded-xl border border-paper-300 bg-paper-100 p-2 text-ink-700 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ) : (
                /* Mobile Quick-Peek Horizontal Carousel Over Map */
                !selectedBuilding && cityBuildings.length > 0 && (
                  <div className="pointer-events-auto absolute bottom-3 left-0 right-0 z-[500] flex snap-x gap-2.5 overflow-x-auto px-3 pb-1 md:hidden">
                    {cityBuildings.map((b) => {
                      const bPhotos = photos.filter((p) => p.buildingId === b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => handleSelectBuilding(b)}
                          className="flex w-64 shrink-0 snap-start items-center gap-2.5 rounded-2xl border border-paper-300 bg-paper-50/95 p-2 text-left shadow-editorial backdrop-blur active:scale-[0.99]"
                        >
                          <img
                            src={b.coverPhotoUrl}
                            alt={b.name}
                            className="h-14 w-16 shrink-0 rounded-xl object-cover"
                          />
                          <div className="min-w-0 flex-1">
                            <span className="font-mono text-[10px] font-bold text-copper-600">
                              {b.yearBuilt} · {bPhotos.length} AR
                            </span>
                            <p className="truncate font-editorial text-base font-bold leading-tight text-ink-900">
                              {b.name}
                            </p>
                            <p className="truncate text-[11px] text-ink-500">Tocá para leer reseña</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              )}
            </section>

            {/* Mobile Full-Screen Building Detail Sheet (<md only; desktop renders inside sidebar) */}
            {selectedBuilding && (
              <div className="md:hidden">
                <BuildingDrawer
                  building={selectedBuilding}
                  photos={selectedBuildingPhotos}
                  selectedPhotoId={selectedPhoto?.id || null}
                  userLocation={userLocation}
                  isFavorite={favoriteIds.includes(selectedBuilding.id)}
                  isVisited={visitedIds.includes(selectedBuilding.id)}
                  isAdmin={isAdmin}
                  onSelectPhoto={(p) => setSelectedPhotoId(p.id)}
                  onOpenAR={(
                    photo,
                    calibratorMode = false,
                    initialMode = 'facade',
                    initialCompareMode
                  ) =>
                    setArContext({
                      building: selectedBuilding,
                      photo,
                      calibratorMode,
                      initialMode,
                      initialCompareMode,
                    })
                  }
                  onToggleFavorite={() => toggleFavoriteBuilding(selectedBuilding.id)}
                  onMarkVisited={() =>
                    markBuildingVisited(
                      selectedBuilding.id,
                      activeTour?.id,
                      activeTour?.stopIds
                    )
                  }
                  onClose={() => setSelectedBuildingId(null)}
                />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Thumb-Friendly Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegación principal móvil"
        className="safe-bottom z-30 flex shrink-0 items-center justify-around border-t border-paper-300 bg-paper-50/95 px-2 pt-2 backdrop-blur md:hidden"
      >
        <button
          type="button"
          onClick={() => {
            setView('explore');
            setMobileTab('map');
          }}
          className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'explore' && mobileTab === 'map' ? 'text-copper-600' : 'text-ink-500'
          }`}
        >
          <MapIcon className="h-5 w-5" />
          <span>Mapa</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('explore');
            setMobileTab('guide');
          }}
          className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'explore' && mobileTab === 'guide' ? 'text-copper-600' : 'text-ink-500'
          }`}
        >
          <BookOpen className="h-5 w-5" />
          <span>Guía y Tours</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isGuide) {
              setView('guide');
            } else {
              setShowJoinModal(true);
            }
          }}
          className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
            view === 'guide' || liveSession?.status === 'active'
              ? 'text-pine-700'
              : 'text-ink-500'
          }`}
        >
          <Radio className="h-5 w-5" />
          <span>{isGuide ? 'Guía Vivo' : 'Tour Guiado'}</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setView('admin')}
            className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition ${
              view === 'admin' ? 'text-copper-600' : 'text-ink-500'
            }`}
          >
            <Settings className="h-5 w-5" />
            <span>Admin</span>
          </button>
        )}
      </nav>

      {/* Join Live Tour Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-[1150] flex items-center justify-center bg-ink-900/65 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleJoinLiveSubmit}
            className="w-full max-w-sm space-y-4 rounded-3xl border border-paper-300 bg-paper-50 p-6 shadow-editorial"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-pine-700">
                  Opcional · Solo grupos con guía
                </p>
                <h2 className="font-editorial text-2xl font-bold text-ink-900">
                  Unirme a un Tour en Vivo
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowJoinModal(false)}
                className="rounded-full p-1 text-ink-500 hover:bg-paper-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="reading-copy text-xs text-ink-600">
              Si estás acompañando a un guía presencial, ingresá su código de 6 caracteres (o
              escaneá su QR). Para recorrer por tu cuenta o usar la cámara AR no necesitás código.
            </p>
            <input
              type="text"
              maxLength={10}
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
              placeholder="Ej. BRC4K9"
              className="w-full rounded-2xl border border-paper-300 bg-paper-100 px-4 py-3 text-center font-mono text-xl font-bold uppercase tracking-[0.2em] text-ink-900 focus:border-pine-700 focus:outline-none"
              autoFocus
            />
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-paper-300 bg-paper-100/75 px-3 py-2.5 text-xs text-ink-700">
              <input
                type="checkbox"
                checked={joinAsKiosk}
                onChange={(e) => setJoinAsKiosk(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-copper-600"
              />
              <span>
                Abrir directo en <strong>Modo Tablet / Ventana al Pasado</strong> (pantalla
                completa sincronizada con el guía).
              </span>
            </label>
            {joinError && <p className="text-xs font-medium text-red-600">{joinError}</p>}
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-pine-700 px-4 py-3 text-sm font-bold text-paper-50 shadow hover:bg-pine-600"
            >
              {joinAsKiosk ? <Tablet className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
              {joinAsKiosk ? 'Vincular como Ventana Tablet' : 'Conectar al recorrido'}
            </button>
          </form>
        </div>
      )}

      {/* User Profile Sheet (Identity + Passport + Variable Typography Controls) */}
      {showProfileSheet && <UserProfileSheet onClose={() => setShowProfileSheet(false)} />}

      {/* Full-Screen AR Camera / Tablet Window / On-Site Calibrator Overlay */}
      {arContext && (
        <ARViewer
          building={arContext.building}
          photos={photos.filter((p) => p.buildingId === arContext.building.id)}
          initialPhoto={arContext.photo}
          userLocation={userLocation}
          calibratorMode={arContext.calibratorMode}
          calibratorUid={user?.uid}
          initialMode={arContext.initialMode}
          initialCompareMode={arContext.initialCompareMode}
          kioskMode={kioskMode && !arContext.calibratorMode && Boolean(liveSession)}
          liveGuideName={liveSession?.guideName}
          liveAnnouncement={liveSession?.announcement}
          onExitKiosk={() => {
            setKioskMode(false);
            setArContext(null);
          }}
          onClose={() => setArContext(null)}
          onCalibrated={() => notify('Calibración AR actualizada')}
        />
      )}
    </div>
  );
}

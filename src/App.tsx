import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  DownloadCloud,
  ExternalLink,
  Heart,
  LocateFixed,
  LogIn,
  LogOut,
  Map as MapIcon,
  MapPin,
  Navigation,
  Radio,
  Route as RouteIcon,
  Settings,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { doc, getDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { useAuth } from './context/AuthContext';
import { useCatalogData } from './hooks/useCatalogData';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import { formatDistance, haversineMeters, type LatLng } from './lib/geo';
import { cacheTourOffline } from './lib/offline';
import type { Building, HistoricalPhoto, LiveSession, Tour } from './types';
import { HeritageMap } from './components/HeritageMap';
import { BuildingDrawer } from './components/BuildingDrawer';
import { ARViewer } from './components/ARViewer';
import { GuideConsole } from './components/GuideConsole';
import { AdminPanel } from './components/AdminPanel';

type AppView = 'explore' | 'guide' | 'admin';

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
    signOut,
    toggleFavoriteBuilding,
    markBuildingVisited,
  } = useAuth();

  const { cities, buildings, photos, tours, loading, seedBarilocheClient } =
    useCatalogData(isAdmin);

  const [view, setView] = useState<AppView>('explore');
  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [stepByStepMode, setStepByStepMode] = useState(false);
  const [currentStopIdx, setCurrentStopIdx] = useState(0);

  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);

  // AR full-screen state
  const [arContext, setArContext] = useState<{
    building: Building;
    photo: HistoricalPhoto;
    calibratorMode: boolean;
  } | null>(null);

  // Tourist GPS & Bariloche simulator (for easy testing away from Bariloche)
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [simulatingBariloche, setSimulatingBariloche] = useState(false);

  // Live Tour joining (Tourist side)
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinedSessionCode, setJoinedSessionCode] = useState<string | null>(null);
  const [liveSession, setLiveSession] = useState<LiveSession | null>(null);

  // Offline status & tour offline cache state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [cachedTourIds, setCachedTourIds] = useState<string[]>([]);
  const [cachingTourId, setCachingTourId] = useState<string | null>(null);
  const [bannerToast, setBannerToast] = useState<string | null>(null);

  // Track online/offline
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

  // Select default city once loaded
  useEffect(() => {
    if (!selectedCityId && cities.length > 0) {
      const brc = cities.find((c) => c.id === 'bariloche') || cities[0];
      setSelectedCityId(brc.id);
    }
  }, [cities, selectedCityId]);

  // Check URL ?live=CODE on mount for instant QR live tour join
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const liveParam = params.get('live');
    if (liveParam) {
      const clean = liveParam.trim().toUpperCase();
      if (/^[A-Z0-9]{6,10}$/.test(clean)) {
        setJoinedSessionCode(clean);
      }
    }
  }, []);

  // Subscribe to joined Live Session in real time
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
          setBannerToast('No se encontró un recorrido en vivo activo con ese código.');
          return;
        }
        const data = snap.data() as LiveSession;
        if (data.status === 'ended') {
          setLiveSession(null);
          setJoinedSessionCode(null);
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

  const selectedBuilding: Building | null = useMemo(
    () => buildings.find((b) => b.id === selectedBuildingId) || null,
    [buildings, selectedBuildingId]
  );

  const selectedBuildingPhotos = useMemo(
    () =>
      selectedBuilding
        ? photos.filter((p) => p.buildingId === selectedBuilding.id)
        : [],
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

  // Step-by-step active stop & proximity check (within 35 meters)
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
      notify('Tu navegador no soporta GPS; podés usar el modo simulador en Bariloche.');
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
        notify('No se pudo obtener GPS. Probá activar "Simular en Bariloche".');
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
  };

  const handleStartTour = (tour: Tour, guidedStepMode: boolean) => {
    setActiveTourId(tour.id);
    setStepByStepMode(guidedStepMode);
    setCurrentStopIdx(0);
    if (tour.stopIds[0]) {
      const firstB = buildings.find((b) => b.id === tour.stopIds[0]);
      if (firstB) handleSelectBuilding(firstB);
    }
  };

  const handleSaveTourOffline = async (tour: Tour) => {
    setCachingTourId(tour.id);
    const tourPhotos = photos.filter((p) => tour.stopIds.includes(p.buildingId));
    const mediaUrls = [
      ...tourPhotos.map((p) => p.imageUrl),
      ...buildings
        .filter((b) => tour.stopIds.includes(b.id))
        .map((b) => b.coverPhotoUrl),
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
        setJoinError('No encontramos un recorrido en vivo activo con ese código (puede haber finalizado).');
        return;
      }
      const data = snap.data() as LiveSession;
      if (data.status !== 'active') {
        setJoinError('Ese recorrido en vivo ya finalizó.');
        return;
      }
      setJoinedSessionCode(code);
      setShowJoinModal(false);
      setJoinCodeInput('');
      setView('explore');
      notify(`Conectado al tour en vivo de ${data.guideName}`);
    } catch (err) {
      const errCode = (err as { code?: string })?.code || '';
      if (errCode === 'permission-denied') {
        setJoinError('No encontramos un recorrido en vivo activo con ese código (puede haber finalizado).');
      } else {
        setJoinError('No se pudo verificar el código. Revisá tu conexión.');
      }
    }
  };

  const openGuideActiveSceneInAR = () => {
    if (!liveSession) return;
    const b = buildings.find((item) => item.id === liveSession.activeStopId);
    if (!b) return;
    const p =
      photos.find((item) => item.id === liveSession.activePhotoId) ||
      photos.find((item) => item.buildingId === b.id);
    if (!p) return;
    setSelectedBuildingId(b.id);
    setSelectedPhotoId(p.id);
    setArContext({ building: b, photo: p, calibratorMode: false });
  };

  const visitedIds = progress?.visitedBuildingIds || [];
  const favoriteIds = progress?.favoriteBuildingIds || [];

  return (
    <div className="flex h-full flex-col bg-paper-100 text-ink-900">
      {/* Top Editorial Navigation Bar */}
      <header className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-paper-300 bg-paper-50/95 px-3 py-2.5 backdrop-blur sm:px-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView('explore')}
            className="flex items-center gap-2.5 text-left"
          >
            <img
              src="/icons/icon-192.png"
              alt="Época AR"
              className="h-9 w-9 rounded-xl border border-copper-400/40 shadow-sm"
            />
            <div>
              <span className="block font-editorial text-xl font-bold leading-none text-ink-900">
                Época AR
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-copper-600">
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
              className="hidden rounded-xl border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs font-semibold text-ink-900 sm:block"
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

        {/* Center/Right Navigation */}
        <div className="flex items-center gap-1.5 sm:gap-2">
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
              <span className="hidden sm:inline">Guía en Vivo</span>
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
              <span className="hidden sm:inline">Admin</span>
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-paper-300 bg-paper-100 py-1 pl-2 pr-1.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Usuario'}
                  className="h-6 w-6 rounded-full"
                />
              ) : (
                <ShieldCheck className="h-4 w-4 text-copper-600" />
              )}
              <span className="hidden max-w-[110px] truncate text-xs font-semibold sm:inline">
                {profile?.displayName || user.displayName}
              </span>
              <button
                type="button"
                onClick={signOut}
                className="rounded-lg p-1 text-ink-500 hover:bg-paper-200 hover:text-ink-900"
                title="Cerrar sesión"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="flex items-center gap-1.5 rounded-xl border border-copper-500 bg-paper-50 px-3 py-1.5 text-xs font-semibold text-copper-600 hover:bg-copper-100"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Ingresar con Google</span>
            </button>
          )}
        </div>
      </header>

      {/* Offline / Auth / Toast Banners */}
      {isOffline && (
        <div className="flex items-center justify-center gap-2 bg-ink-900 px-3 py-1.5 text-xs font-medium text-copper-400">
          <WifiOff className="h-3.5 w-3.5" />
          Modo sin conexión activo — usando fichas y fotos guardadas localmente.
        </div>
      )}

      {(authError || needsExternalBrowser) && (
        <div className="flex flex-wrap items-center justify-center gap-3 border-b border-copper-400/40 bg-copper-100 px-4 py-2 text-xs text-ink-900">
          <span>{authError || 'Para iniciar sesión con Google, abrí la app en una pestaña nueva.'}</span>
          <a
            href={standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg bg-ink-900 px-2.5 py-1 font-semibold text-paper-50 hover:bg-ink-700"
          >
            <ExternalLink className="h-3 w-3" />
            Abrir en el navegador para iniciar sesión
          </a>
        </div>
      )}

      {bannerToast && (
        <div className="fixed bottom-4 left-1/2 z-[1100] -translate-x-1/2 rounded-full bg-ink-900 px-4 py-2 text-xs font-semibold text-paper-50 shadow-xl">
          {bannerToast}
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="relative flex-1 overflow-y-auto">
        {view === 'admin' && isAdmin && user ? (
          <AdminPanel
            adminUid={user.uid}
            cities={cities}
            buildings={buildings}
            photos={photos}
            tours={tours}
            onOpenFieldCalibrator={(building, photo) =>
              setArContext({ building, photo, calibratorMode: true })
            }
            onSeedDemoData={seedBarilocheClient}
          />
        ) : view === 'guide' && isGuide && user ? (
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
        ) : (
          /* EXPLORE & TOURS VIEW */
          <div className="relative flex h-full flex-col md:flex-row">
            {/* Left Sidebar (Desktop) / Scrollable Catalog */}
            <aside className="order-2 flex h-[44vh] w-full flex-col border-t border-paper-300 bg-paper-50 md:order-1 md:h-full md:w-[390px] md:shrink-0 md:border-r md:border-t-0">
              {selectedBuilding ? (
                <div className="h-full overflow-hidden p-0 md:p-3">
                  <BuildingDrawer
                    building={selectedBuilding}
                    photos={selectedBuildingPhotos}
                    selectedPhotoId={selectedPhoto?.id || null}
                    userLocation={userLocation}
                    isFavorite={favoriteIds.includes(selectedBuilding.id)}
                    isVisited={visitedIds.includes(selectedBuilding.id)}
                    isAdmin={isAdmin}
                    onSelectPhoto={(p) => setSelectedPhotoId(p.id)}
                    onOpenAR={(photo, calibratorMode = false) =>
                      setArContext({ building: selectedBuilding, photo, calibratorMode })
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
              ) : (
                <div className="flex h-full flex-col overflow-hidden">
                  {/* Live Tour Join Action Strip */}
                  <div className="flex items-center justify-between gap-2 border-b border-paper-300 bg-paper-100/80 px-4 py-2.5">
                    <div>
                      <p className="font-editorial text-lg font-bold leading-tight text-ink-900">
                        {activeCity?.name || 'Destinos Patrimoniales'}
                      </p>
                      <p className="text-[11px] text-ink-500">
                        {cityBuildings.length} sitios históricos · {cityTours.length} recorridos
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowJoinModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-pine-700 px-3 py-2 text-xs font-semibold text-paper-50 shadow-sm hover:bg-pine-600"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Tour en Vivo
                    </button>
                  </div>

                  {/* Empty catalog helper (e.g. local start before first admin seed) */}
                  {!loading && cityBuildings.length === 0 && (
                    <div className="m-4 space-y-3 rounded-2xl border border-copper-400/40 bg-copper-100/50 p-4 text-center">
                      <Sparkles className="mx-auto h-6 w-6 text-copper-600" />
                      <p className="font-editorial text-xl font-bold text-ink-900">
                        Catálogo listo para inicializar
                      </p>
                      <p className="text-xs text-ink-600">
                        Iniciá sesión como administrador para precargar el recorrido patrimonial de
                        San Carlos de Bariloche o sumar tus propios edificios.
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

                  {/* Scrollable Tours + Buildings List */}
                  <div className="flex-1 space-y-5 overflow-y-auto p-4">
                    {/* Curated Tours */}
                    {cityTours.length > 0 && (
                      <section className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <h2 className="font-editorial text-xl font-bold text-ink-900">
                            Recorridos sugeridos
                          </h2>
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
                          const visitedCount = tour.stopIds.filter((id) =>
                            visitedIds.includes(id)
                          ).length;
                          const isCached = cachedTourIds.includes(tour.id);

                          return (
                            <div
                              key={tour.id}
                              className={`rounded-2xl border p-3.5 transition ${
                                isSelected
                                  ? 'border-copper-500 bg-copper-100/45 shadow-sm'
                                  : 'border-paper-300 bg-paper-100/50 hover:border-copper-400'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <h3 className="font-editorial text-lg font-bold leading-snug text-ink-900">
                                    {tour.name}
                                  </h3>
                                  <p className="mt-0.5 text-[11px] font-medium text-ink-500">
                                    {tour.stopIds.length} paradas · {tour.distanceKm} km ·{' '}
                                    {tour.durationMin} min
                                  </p>
                                </div>
                                {visitedCount > 0 && (
                                  <span className="rounded-full bg-pine-100 px-2 py-0.5 font-mono text-[10px] font-bold text-pine-700">
                                    {visitedCount}/{tour.stopIds.length}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1.5 line-clamp-2 text-xs text-ink-700">
                                {tour.description}
                              </p>

                              <div className="mt-3 flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleStartTour(tour, true)}
                                  className="inline-flex items-center gap-1 rounded-xl bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper-50 hover:bg-ink-700"
                                >
                                  <Navigation className="h-3.5 w-3.5 text-copper-400" />
                                  Seguir paso a paso
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStartTour(tour, false)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-paper-300 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-800 hover:bg-paper-200"
                                >
                                  <RouteIcon className="h-3.5 w-3.5" />
                                  A mi ritmo
                                </button>
                                <button
                                  type="button"
                                  disabled={cachingTourId === tour.id}
                                  onClick={() => handleSaveTourOffline(tour)}
                                  className={`ml-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                                    isCached
                                      ? 'bg-pine-100 text-pine-700'
                                      : 'border border-paper-300 bg-paper-50 text-ink-600 hover:bg-paper-200'
                                  }`}
                                  title="Guardar fotos y recorrido para usar sin señal"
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

                    {/* Buildings List */}
                    <section className="space-y-2.5">
                      <h2 className="font-editorial text-xl font-bold text-ink-900">
                        Edificios históricos
                      </h2>
                      <div className="space-y-2.5">
                        {cityBuildings.map((b) => {
                          const bPhotos = photos.filter((p) => p.buildingId === b.id);
                          const isVisited = visitedIds.includes(b.id);
                          const isFav = favoriteIds.includes(b.id);
                          const dist = userLocation
                            ? haversineMeters(userLocation, { lat: b.lat, lng: b.lng })
                            : null;

                          return (
                            <div
                              key={b.id}
                              onClick={() => handleSelectBuilding(b)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && handleSelectBuilding(b)}
                              className="group flex cursor-pointer items-center gap-3 rounded-2xl border border-paper-300 bg-paper-50 p-2.5 shadow-sm transition hover:border-copper-400 hover:shadow-card"
                            >
                              <div className="relative h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-ink-900">
                                <img
                                  src={b.coverPhotoUrl}
                                  alt={b.name}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                />
                                <span className="absolute bottom-1 left-1 rounded bg-ink-900/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-paper-50">
                                  {b.yearBuilt}
                                </span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  {isVisited && (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-pine-700" />
                                  )}
                                  <h3 className="truncate font-editorial text-lg font-bold leading-tight text-ink-900">
                                    {b.name}
                                  </h3>
                                </div>
                                <p className="truncate text-xs text-ink-500">{b.address}</p>
                                <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                                  <span className="rounded-full bg-copper-100 px-2 py-0.5 font-semibold text-copper-600">
                                    {bPhotos.length}{' '}
                                    {bPhotos.length === 1 ? 'foto AR' : 'épocas AR'}
                                  </span>
                                  {dist !== null && (
                                    <span className="font-mono text-ink-500">
                                      {formatDistance(dist)}
                                    </span>
                                  )}
                                  {isFav && (
                                    <Heart className="ml-auto h-3.5 w-3.5 fill-copper-500 text-copper-500" />
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                </div>
              )}
            </aside>

            {/* Right / Top Interactive Map Area */}
            <section className="relative order-1 flex-1 md:order-2">
              <HeritageMap
                city={activeCity}
                buildings={cityBuildings}
                activeTour={activeTour}
                selectedBuildingId={selectedBuildingId}
                selectedPhoto={selectedPhoto}
                visitedIds={visitedIds}
                userLocation={userLocation}
                liveSession={liveSession}
                onSelectBuilding={handleSelectBuilding}
              />

              {/* Map Top Floating Controls (GPS + Simulate in Bariloche) */}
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
                    {simulatingBariloche ? 'Simulando en Bariloche' : 'Simular en sitio'}
                  </button>
                </div>

                {/* Live Tour Synced Floating Banner */}
                {liveSession && liveSession.status === 'active' && (
                  <div className="pointer-events-auto max-w-sm rounded-2xl border border-pine-600/50 bg-pine-700/95 p-3 text-paper-50 shadow-editorial backdrop-blur">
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
                        }}
                        className="rounded-full p-1 hover:bg-white/10"
                        title="Salir del tour en vivo"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {liveSession.announcement && (
                      <p className="mt-1 text-xs text-paper-100">{liveSession.announcement}</p>
                    )}
                    {liveSession.activeStopId && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-black/25 px-2.5 py-2">
                        <div className="min-w-0">
                          <span className="block text-[10px] uppercase text-emerald-200">
                            Parada actual del guía
                          </span>
                          <span className="block truncate text-xs font-bold">
                            {buildings.find((b) => b.id === liveSession.activeStopId)?.name ||
                              'Cargando...'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={openGuideActiveSceneInAR}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-copper-500 px-2.5 py-1.5 text-xs font-bold text-paper-50 hover:bg-copper-600"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Ver en AR
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step-by-Step Tour HUD Card (Bottom of map) */}
              {activeTour && stepByStepMode && activeStepBuilding && (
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
                          ? '¡Llegaste al punto!'
                          : `A ${formatDistance(proximityMeters)}`}
                      </span>
                    )}
                  </div>

                  <p className="mt-1 font-editorial text-xl font-bold text-ink-900">
                    {activeStepBuilding.name}
                  </p>

                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentStopIdx === 0}
                      onClick={() => {
                        const prevIdx = Math.max(0, currentStopIdx - 1);
                        setCurrentStopIdx(prevIdx);
                        const b = buildings.find((item) => item.id === activeTour.stopIds[prevIdx]);
                        if (b) handleSelectBuilding(b);
                      }}
                      className="rounded-xl border border-paper-300 bg-paper-100 p-2 text-ink-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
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
                      Abrir Cámara AR
                    </button>

                    <button
                      type="button"
                      disabled={currentStopIdx >= activeTour.stopIds.length - 1}
                      onClick={() => {
                        const nextIdx = Math.min(activeTour.stopIds.length - 1, currentStopIdx + 1);
                        setCurrentStopIdx(nextIdx);
                        const b = buildings.find((item) => item.id === activeTour.stopIds[nextIdx]);
                        if (b) handleSelectBuilding(b);
                      }}
                      className="rounded-xl border border-paper-300 bg-paper-100 p-2 text-ink-700 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>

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
                  Acompañando el tour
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
            <p className="text-xs text-ink-600">
              Ingresá el código de 6 caracteres que te compartió el guía (o escaneá su QR directo con
              la cámara del teléfono).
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
            {joinError && <p className="text-xs font-medium text-red-600">{joinError}</p>}
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-pine-700 px-4 py-3 text-sm font-bold text-paper-50 shadow hover:bg-pine-600"
            >
              <Radio className="h-4 w-4" />
              Conectar al recorrido
            </button>
          </form>
        </div>
      )}

      {/* Full-Screen AR Camera / On-Site Calibrator Overlay */}
      {arContext && (
        <ARViewer
          building={arContext.building}
          photos={photos.filter((p) => p.buildingId === arContext.building.id)}
          initialPhoto={arContext.photo}
          userLocation={userLocation}
          calibratorMode={arContext.calibratorMode}
          calibratorUid={user?.uid}
          onClose={() => setArContext(null)}
          onCalibrated={() => notify('Calibración AR actualizada')}
        />
      )}
    </div>
  );
}

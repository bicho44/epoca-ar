import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  Copy,
  MapPin,
  Radio,
  Send,
  StopCircle,
  Tablet,
  Users,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateSessionCode } from '../lib/geo';
import type { Building, HistoricalPhoto, LiveSession, Tour } from '../types';

interface GuideConsoleProps {
  guideUid: string;
  guideName: string;
  tours: Tour[];
  buildings: Building[];
  photos: HistoricalPhoto[];
  onOpenARPreview: (building: Building, photo: HistoricalPhoto) => void;
}

export const GuideConsole: React.FC<GuideConsoleProps> = ({
  guideUid,
  guideName,
  tours,
  buildings,
  photos,
  onOpenARPreview,
}) => {
  const [selectedTourId, setSelectedTourId] = useState<string>(tours[0]?.id || '');
  const [activeSession, setActiveSession] = useState<LiveSession | null>(null);
  const [qrMode, setQrMode] = useState<'tourist' | 'kiosk'>('tourist');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [announcementText, setAnnouncementText] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const lastGpsPushRef = useRef<number>(0);

  useEffect(() => {
    if (!selectedTourId && tours.length > 0) {
      setSelectedTourId(tours[0].id);
    }
  }, [tours, selectedTourId]);

  // Listen to this guide's active session
  useEffect(() => {
    const q = query(
      collection(db, 'liveSessions'),
      where('guideUid', '==', guideUid),
      where('status', '==', 'active')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          setActiveSession(null);
        } else {
          const docSnap = snap.docs[0];
          setActiveSession(docSnap.data() as LiveSession);
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'liveSessions');
        } catch {
          // logged
        }
      }
    );
    return () => unsub();
  }, [guideUid]);

  // Generate QR code whenever session or QR mode (tourist vs tablet kiosk) changes
  useEffect(() => {
    if (!activeSession) {
      setQrDataUrl('');
      return;
    }
    const shareUrl =
      qrMode === 'kiosk'
        ? `${window.location.origin}/?live=${activeSession.sessionCode}&kiosk=1`
        : `${window.location.origin}/?live=${activeSession.sessionCode}`;
    QRCode.toDataURL(shareUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#231C16', light: '#FCF9F3' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [activeSession?.sessionCode, qrMode]);

  // Watch GPS when shareGuideLocation is active
  useEffect(() => {
    if (!activeSession || !activeSession.shareGuideLocation || activeSession.status !== 'active') {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!navigator.geolocation) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastGpsPushRef.current < 4000) return;
        lastGpsPushRef.current = now;
        try {
          await updateDoc(doc(db, 'liveSessions', activeSession.sessionCode), {
            guideLat: Number(pos.coords.latitude.toFixed(6)),
            guideLng: Number(pos.coords.longitude.toFixed(6)),
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // ignore transient offline GPS push errors
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000 }
    );

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [activeSession?.sessionCode, activeSession?.shareGuideLocation, activeSession?.status]);

  const startLiveSession = async () => {
    const tour = tours.find((t) => t.id === selectedTourId);
    if (!tour) return;
    setBusy(true);
    try {
      const code = generateSessionCode();
      const firstStopId = tour.stopIds[0] || '';
      const firstPhoto = photos.find((p) => p.buildingId === firstStopId && p.isPublished);
      const now = new Date().toISOString();

      const payload: LiveSession = {
        sessionCode: code,
        tourId: tour.id,
        cityId: tour.cityId,
        tourName: tour.name,
        guideUid,
        guideName,
        status: 'active',
        activeStopId: firstStopId,
        activePhotoId: firstPhoto?.id || '',
        shareGuideLocation: false,
        guideLat: 0,
        guideLng: 0,
        announcement: `Bienvenidos al recorrido "${tour.name}". ¡Seguí las paradas en tiempo real!`,
        announcementAt: now,
        createdAt: now,
        updatedAt: now,
      };

      await setDoc(doc(db, 'liveSessions', code), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'liveSessions');
    } finally {
      setBusy(false);
    }
  };

  const broadcastStop = async (stopId: string, photoId?: string) => {
    if (!activeSession) return;
    const defaultPhoto = photos.find((p) => p.buildingId === stopId);
    const chosenPhotoId = photoId || defaultPhoto?.id || '';
    try {
      await updateDoc(doc(db, 'liveSessions', activeSession.sessionCode), {
        activeStopId: stopId,
        activePhotoId: chosenPhotoId,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `liveSessions/${activeSession.sessionCode}`);
    }
  };

  const toggleShareLocation = async () => {
    if (!activeSession) return;
    const nextVal = !activeSession.shareGuideLocation;
    try {
      await updateDoc(doc(db, 'liveSessions', activeSession.sessionCode), {
        shareGuideLocation: nextVal,
        ...(nextVal ? {} : { guideLat: 0, guideLng: 0 }),
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `liveSessions/${activeSession.sessionCode}`);
    }
  };

  const sendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !announcementText.trim()) return;
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'liveSessions', activeSession.sessionCode), {
        announcement: announcementText.trim().slice(0, 280),
        announcementAt: now,
        updatedAt: now,
      });
      setAnnouncementText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `liveSessions/${activeSession.sessionCode}`);
    }
  };

  const endSession = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'liveSessions', activeSession.sessionCode), {
        status: 'ended',
        shareGuideLocation: false,
        guideLat: 0,
        guideLng: 0,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `liveSessions/${activeSession.sessionCode}`);
    } finally {
      setBusy(false);
    }
  };

  const copyLink = () => {
    if (!activeSession) return;
    const shareUrl =
      qrMode === 'kiosk'
        ? `${window.location.origin}/?live=${activeSession.sessionCode}&kiosk=1`
        : `${window.location.origin}/?live=${activeSession.sessionCode}`;
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const activeTour = activeSession
    ? tours.find((t) => t.id === activeSession.tourId) || null
    : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 pb-12 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-paper-300 pb-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-copper-600">
            Consola de Guía
          </p>
          <h1 className="font-editorial text-3xl font-bold text-ink-900">
            Tours en Vivo con Grupo
          </h1>
          <p className="text-sm text-ink-500">
            Sincronizá la parada y la escena AR de celulares y tablets mediante código o QR.
          </p>
        </div>
        {activeSession && (
          <span className="inline-flex items-center gap-2 rounded-full bg-pine-700 px-3.5 py-1.5 text-xs font-semibold text-paper-50">
            <Radio className="h-3.5 w-3.5 animate-pulse text-emerald-300" />
            En vivo · {activeSession.sessionCode}
          </span>
        )}
      </div>

      {!activeSession ? (
        <div className="rounded-2xl border border-paper-300 bg-paper-50 p-6 shadow-card">
          <h2 className="font-editorial text-2xl font-bold text-ink-900">
            Iniciar una nueva sesión guiada
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            Elegí el recorrido que vas a conducir hoy. Se generará un código corto y un QR para que
            el grupo o una tablet en Modo Ventana se sumen sin necesidad de registrarse.
          </p>

          <div className="mt-4 space-y-3">
            <label className="block text-xs font-semibold uppercase tracking-wider text-ink-500">
              Recorrido a guiar
            </label>
            <select
              value={selectedTourId}
              onChange={(e) => setSelectedTourId(e.target.value)}
              className="w-full rounded-xl border border-paper-300 bg-paper-100 px-3.5 py-2.5 text-sm font-medium text-ink-900 focus:border-copper-500 focus:outline-none"
            >
              {tours.map((tour) => (
                <option key={tour.id} value={tour.id}>
                  {tour.name} ({tour.stopIds.length} paradas · {tour.durationMin} min)
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!selectedTourId || busy}
              onClick={startLiveSession}
              className="inline-flex items-center gap-2 rounded-xl bg-pine-700 px-5 py-3 text-sm font-semibold text-paper-50 shadow hover:bg-pine-600 disabled:opacity-50"
            >
              <Radio className="h-4 w-4" />
              {busy ? 'Iniciando sesión...' : 'Iniciar Tour en Vivo'}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-[290px_1fr]">
          {/* Left column: QR, Code & Guide GPS */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-paper-300 bg-paper-50 p-4 text-center shadow-card">
              <div className="mb-3 flex rounded-xl border border-paper-300 bg-paper-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setQrMode('tourist')}
                  className={`flex-1 rounded-lg px-2 py-1.5 transition ${
                    qrMode === 'tourist'
                      ? 'bg-ink-900 text-paper-50 shadow-sm'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  QR Turistas
                </button>
                <button
                  type="button"
                  onClick={() => setQrMode('kiosk')}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 transition ${
                    qrMode === 'kiosk'
                      ? 'bg-copper-500 text-paper-50 shadow-sm'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  <Tablet className="h-3.5 w-3.5" />
                  QR Tablet
                </button>
              </div>

              <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">
                {qrMode === 'kiosk' ? 'Código Ventana Kiosco' : 'Código para turistas'}
              </p>
              <p className="mt-1 font-mono text-3xl font-bold tracking-[0.22em] text-copper-600">
                {activeSession.sessionCode}
              </p>
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt={
                    qrMode === 'kiosk'
                      ? 'Código QR para vincular tablet en Modo Kiosco'
                      : 'Código QR para unirse al tour en vivo'
                  }
                  className="mx-auto my-3 h-48 w-48 rounded-xl border border-paper-300 bg-paper-50 p-1.5"
                />
              )}
              <p className="mb-2.5 text-[11px] leading-snug text-ink-500">
                {qrMode === 'kiosk'
                  ? 'Abrí este QR en la tablet (Chrome): queda en pantalla completa y cambia sola cuando avanzás de parada o época.'
                  : 'Los turistas escanean este QR para seguir el mapa, tus avisos y la parada activa desde su celular.'}
              </p>
              <button
                type="button"
                onClick={copyLink}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-xs font-semibold text-ink-900 hover:bg-paper-200"
              >
                {copied ? <Check className="h-4 w-4 text-pine-700" /> : <Copy className="h-4 w-4" />}
                {copied
                  ? 'Enlace copiado'
                  : qrMode === 'kiosk'
                    ? 'Copiar enlace Tablet Kiosco'
                    : 'Copiar enlace directo'}
              </button>
            </div>

            <div className="space-y-3 rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                  <MapPin className="h-4 w-4 text-pine-700" />
                  Mi GPS en el mapa
                </div>
                <button
                  type="button"
                  onClick={toggleShareLocation}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    activeSession.shareGuideLocation
                      ? 'bg-pine-700 text-paper-50'
                      : 'bg-paper-200 text-ink-700'
                  }`}
                >
                  {activeSession.shareGuideLocation ? 'Compartiendo' : 'Apagado'}
                </button>
              </div>
              <p className="text-xs text-ink-500">
                Activá esta opción para que los turistas vean tu marcador en tiempo real en el mapa.
              </p>

              <button
                type="button"
                disabled={busy}
                onClick={endSession}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700 hover:bg-red-100"
              >
                <StopCircle className="h-4 w-4" />
                Finalizar Tour en Vivo
              </button>
            </div>
          </div>

          {/* Right column: Live Stop Broadcaster & Announcements */}
          <div className="space-y-4">
            <form
              onSubmit={sendAnnouncement}
              className="rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-card"
            >
              <label className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">
                <Users className="h-3.5 w-3.5 text-copper-600" />
                Aviso en pantalla para el grupo
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={280}
                  value={announcementText}
                  onChange={(e) => setAnnouncementText(e.target.value)}
                  placeholder="Ej: Nos reunimos en 5 min frente a la Torre del Reloj..."
                  className="flex-1 rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm text-ink-900 focus:border-copper-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-xl bg-ink-900 px-4 py-2 text-xs font-semibold text-paper-50 hover:bg-ink-700"
                >
                  <Send className="h-3.5 w-3.5" />
                  Enviar
                </button>
              </div>
              {activeSession.announcement && (
                <p className="mt-2 rounded-lg bg-copper-100/70 px-3 py-1.5 text-xs text-ink-700">
                  Último aviso activo: <strong>{activeSession.announcement}</strong>
                </p>
              )}
            </form>

            <div className="rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-card">
              <h3 className="font-editorial text-xl font-bold text-ink-900">
                Paradas de «{activeSession.tourName}»
              </h3>
              <p className="mb-3 text-xs text-ink-500">
                Tocá una parada o una época específica para destacarla instantáneamente en el
                celular de cada visitante.
              </p>

              <div className="space-y-3">
                {(activeTour?.stopIds || []).map((stopId, index) => {
                  const b = buildings.find((item) => item.id === stopId);
                  if (!b) return null;
                  const bPhotos = photos.filter((p) => p.buildingId === b.id);
                  const isCurrentStop = activeSession.activeStopId === b.id;

                  return (
                    <div
                      key={b.id}
                      className={`rounded-xl border p-3 transition ${
                        isCurrentStop
                          ? 'border-pine-600 bg-pine-100/55 ring-1 ring-pine-600/30'
                          : 'border-paper-300 bg-paper-100/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                              isCurrentStop
                                ? 'bg-pine-700 text-paper-50'
                                : 'bg-ink-900 text-paper-50'
                            }`}
                          >
                            {index + 1}
                          </span>
                          <div>
                            <p className="text-sm font-bold text-ink-900">{b.name}</p>
                            <p className="text-xs text-ink-500">{b.address}</p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => broadcastStop(b.id)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                            isCurrentStop
                              ? 'bg-pine-700 text-paper-50'
                              : 'border border-ink-900 text-ink-900 hover:bg-ink-900 hover:text-paper-50'
                          }`}
                        >
                          {isCurrentStop ? 'Activa ahora' : 'Activar parada'}
                        </button>
                      </div>

                      {bPhotos.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-2 border-t border-paper-300/70 pt-2.5">
                          {bPhotos.map((p) => {
                            const isCurrentPhoto = activeSession.activePhotoId === p.id;
                            return (
                              <div key={p.id} className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => broadcastStop(b.id, p.id)}
                                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                    isCurrentPhoto
                                      ? 'bg-copper-500 text-paper-50'
                                      : 'bg-paper-50 text-ink-700 ring-1 ring-paper-300 hover:bg-copper-100'
                                  }`}
                                >
                                  {p.eraLabel}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenARPreview(b, p)}
                                  className="rounded-full p-1 text-ink-500 hover:bg-paper-200 hover:text-ink-900"
                                  title="Previsualizar en AR"
                                >
                                  <Camera className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

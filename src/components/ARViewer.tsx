import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  Check,
  Compass,
  Download,
  Eye,
  Lock,
  RotateCcw,
  Save,
  Sliders,
  SplitSquareHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cardinalDirectionEs,
  formatDistance,
  haversineMeters,
  shortestAngleDelta,
  type LatLng,
} from '../lib/geo';
import type { Building, HistoricalPhoto } from '../types';
import { GuideSilhouette } from './GuideSilhouette';
import { SelfieMode } from './SelfieMode';

interface ARViewerProps {
  building: Building;
  photos: HistoricalPhoto[];
  initialPhoto: HistoricalPhoto;
  userLocation: LatLng | null;
  calibratorMode?: boolean;
  calibratorUid?: string;
  initialMode?: 'facade' | 'selfie';
  onClose: () => void;
  onCalibrated?: () => void;
}

interface OrientationPermissionEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

export const ARViewer: React.FC<ARViewerProps> = ({
  building,
  photos,
  initialPhoto,
  userLocation,
  calibratorMode = false,
  calibratorUid,
  initialMode = 'facade',
  onClose,
  onCalibrated,
}) => {
  const [cameraMode, setCameraMode] = useState<'facade' | 'selfie'>(
    calibratorMode ? 'facade' : initialMode
  );
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [activePhoto, setActivePhoto] = useState<HistoricalPhoto>(initialPhoto);
  const [compareMode, setCompareMode] = useState<'fade' | 'curtain'>('fade');
  const [opacity, setOpacity] = useState(0.68);
  const [curtainPos, setCurtainPos] = useState(52);
  const [showSilhouette, setShowSilhouette] = useState(true);
  const [sensorLocked, setSensorLocked] = useState(false);
  const [showTuning, setShowTuning] = useState(calibratorMode);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rearStreamRef = useRef<MediaStream | null>(null);
  const switchTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'live' | 'simulated'>('starting');

  // Sensors state (heading 0-360, pitch -45..45)
  const [sensorActive, setSensorActive] = useState(false);
  const [needsIOSPermission, setNeedsIOSPermission] = useState(false);
  const [liveHeading, setLiveHeading] = useState<number>(initialPhoto.azimuthDeg);
  const [livePitch, setLivePitch] = useState<number>(initialPhoto.pitchDeg);

  // Perspective & alignment adjustment (starts from calibrated DB parameters)
  const [scale, setScale] = useState(initialPhoto.scale || 1);
  const [offsetX, setOffsetX] = useState(initialPhoto.offsetX || 0);
  const [offsetY, setOffsetY] = useState(initialPhoto.offsetY || 0);
  const [rollDeg, setRollDeg] = useState(initialPhoto.rollDeg || 0);
  const [fovDeg, setFovDeg] = useState(initialPhoto.fovDeg || 58);
  const [skewX, setSkewX] = useState(initialPhoto.perspectiveSkewX || 0);
  const [skewY, setSkewY] = useState(initialPhoto.perspectiveSkewY || 0);
  const [vantageLat, setVantageLat] = useState(initialPhoto.vantageLat);
  const [vantageLng, setVantageLng] = useState(initialPhoto.vantageLng);
  const [azimuthDeg, setAzimuthDeg] = useState(initialPhoto.azimuthDeg);
  const [pitchDeg, setPitchDeg] = useState(initialPhoto.pitchDeg);

  // Feedback / capture / saving
  const [toast, setToast] = useState<string | null>(null);
  const [savingCalibration, setSavingCalibration] = useState(false);

  // Dragging state for 1-finger fine alignment
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  // Sync calibration parameters when switching eras in timeline
  const selectEraPhoto = useCallback((photo: HistoricalPhoto) => {
    setActivePhoto(photo);
    setScale(photo.scale || 1);
    setOffsetX(photo.offsetX || 0);
    setOffsetY(photo.offsetY || 0);
    setRollDeg(photo.rollDeg || 0);
    setFovDeg(photo.fovDeg || 58);
    setSkewX(photo.perspectiveSkewX || 0);
    setSkewY(photo.perspectiveSkewY || 0);
    setVantageLat(photo.vantageLat);
    setVantageLng(photo.vantageLng);
    setAzimuthDeg(photo.azimuthDeg);
    setPitchDeg(photo.pitchDeg);
    if (!sensorActive) {
      setLiveHeading(photo.azimuthDeg);
      setLivePitch(photo.pitchDeg);
    }
  }, [sensorActive]);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const stopRearCamera = useCallback(() => {
    if (rearStreamRef.current) {
      rearStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      rearStreamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, []);

  const handleSwitchCameraMode = useCallback(
    (nextMode: 'facade' | 'selfie') => {
      if (nextMode === cameraMode || switchingCamera) return;
      stopRearCamera();
      setSwitchingCamera(true);
      setCameraMode(nextMode);
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
      switchTimerRef.current = window.setTimeout(() => {
        setSwitchingCamera(false);
        switchTimerRef.current = null;
      }, 280);
    },
    [cameraMode, switchingCamera, stopRearCamera]
  );

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
      stopRearCamera();
    };
  }, [stopRearCamera]);

  // Start rear camera only when in Fachada AR mode (release cleanly for Selfie front camera)
  useEffect(() => {
    if (cameraMode !== 'facade' || switchingCamera) return;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) setCameraStatus('simulated');
        return;
      }
      setCameraStatus('starting');
      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false },
      ];

      let stream: MediaStream | null = null;
      for (let i = 0; i < attempts.length; i += 1) {
        if (!active) return;
        try {
          stream = await navigator.mediaDevices.getUserMedia(attempts[i]);
          break;
        } catch {
          if (i < attempts.length - 1) {
            await new Promise((r) => setTimeout(r, 320));
          }
        }
      }

      if (!active) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (!stream) {
        setCameraStatus('simulated');
        return;
      }

      rearStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraStatus('live');
    }

    startCamera();
    return () => {
      active = false;
      stopRearCamera();
    };
  }, [cameraMode, switchingCamera, stopRearCamera]);

  // Check iOS DeviceOrientation permission requirement and attach listener
  const attachOrientationListener = useCallback(() => {
    const handler = (ev: DeviceOrientationEvent) => {
      const ext = ev as OrientationPermissionEvent;
      let heading: number | null = null;
      if (typeof ext.webkitCompassHeading === 'number' && !Number.isNaN(ext.webkitCompassHeading)) {
        heading = ext.webkitCompassHeading;
      } else if (typeof ev.alpha === 'number' && !Number.isNaN(ev.alpha)) {
        heading = (360 - ev.alpha) % 360;
      }

      if (heading !== null) {
        setSensorActive(true);
        setLiveHeading((prev) => {
          const delta = shortestAngleDelta(prev, heading!);
          return (prev + delta * 0.25 + 360) % 360;
        });
      }

      if (typeof ev.beta === 'number' && !Number.isNaN(ev.beta)) {
        // Holding phone upright ≈ beta 90° -> pitch 0°
        const pitch = Math.max(-45, Math.min(45, ev.beta - 90));
        setLivePitch((prev) => prev + (pitch - prev) * 0.25);
      }
    };

    window.addEventListener('deviceorientationabsolute', handler as EventListener, true);
    window.addEventListener('deviceorientation', handler, true);
    return () => {
      window.removeEventListener('deviceorientationabsolute', handler as EventListener, true);
      window.removeEventListener('deviceorientation', handler, true);
    };
  }, []);

  useEffect(() => {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (DOE && typeof DOE.requestPermission === 'function') {
      setNeedsIOSPermission(true);
      return;
    }
    return attachOrientationListener();
  }, [attachOrientationListener]);

  const requestIOSCompass = async () => {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (DOE?.requestPermission) {
      try {
        const res = await DOE.requestPermission();
        if (res === 'granted') {
          setNeedsIOSPermission(false);
          attachOrientationListener();
          showNotice('Brújula y giroscopio activados');
        } else {
          showNotice('Permiso denegado: podés alinear manualmente con el dedo.');
        }
      } catch {
        showNotice('No se pudo activar el sensor; usá el ajuste táctil.');
      }
    }
  };

  // Compute 3D perspective projection deltas from live compass/gyro vs calibrated target
  const headingDelta = sensorLocked ? 0 : shortestAngleDelta(liveHeading, azimuthDeg);
  const pitchDelta = sensorLocked ? 0 : pitchDeg - livePitch;
  const isAligned = Math.abs(headingDelta) <= 12 && Math.abs(pitchDelta) <= 10;

  // Map angular difference to viewport translation & 3D perspective rotation
  const clampedHeading = Math.max(-55, Math.min(55, headingDelta));
  const clampedPitch = Math.max(-35, Math.min(35, pitchDelta));
  const pxPerDegX = 100 / Math.max(30, fovDeg);
  const translateXPct = clampedHeading * pxPerDegX + offsetX * 100;
  const translateYPct = -clampedPitch * (pxPerDegX * 0.85) + offsetY * 100;

  const rotateYDeg = -clampedHeading * 0.35 + skewX;
  const rotateXDeg = clampedPitch * 0.3 + skewY;

  const distToVantage = userLocation
    ? haversineMeters(userLocation, { lat: vantageLat, lng: vantageLng })
    : null;

  // Pointer drag for manual fine nudge
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offsetX,
      origY: offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragRef.current.startX) / rect.width;
    const dy = (e.clientY - dragRef.current.startY) / rect.height;
    setOffsetX(Math.max(-0.6, Math.min(0.6, Number((dragRef.current.origX + dx).toFixed(3)))));
    setOffsetY(Math.max(-0.6, Math.min(0.6, Number((dragRef.current.origY + dy).toFixed(3)))));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const resetAlignment = () => {
    setScale(activePhoto.scale || 1);
    setOffsetX(activePhoto.offsetX || 0);
    setOffsetY(activePhoto.offsetY || 0);
    setRollDeg(activePhoto.rollDeg || 0);
    setSkewX(activePhoto.perspectiveSkewX || 0);
    setSkewY(activePhoto.perspectiveSkewY || 0);
    setLiveHeading(azimuthDeg);
    setLivePitch(pitchDeg);
    showNotice('Encuadre restablecido a la calibración original');
  };

  const captureCurrentSensorsForCalibration = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setVantageLat(Number(pos.coords.latitude.toFixed(6)));
          setVantageLng(Number(pos.coords.longitude.toFixed(6)));
        },
        () => {}
      );
    }
    setAzimuthDeg(Math.round(liveHeading));
    setPitchDeg(Math.round(livePitch));
    showNotice(`Capturado rumbo ${Math.round(liveHeading)}° e inclinación ${Math.round(livePitch)}°`);
  };

  const saveFieldCalibration = async () => {
    setSavingCalibration(true);
    try {
      const normAzimuth = ((Math.round(azimuthDeg) % 360) + 360) % 360;
      const normPitch = Math.max(-45, Math.min(45, Math.round(pitchDeg)));
      const normRoll = Math.max(-45, Math.min(45, Number(rollDeg.toFixed(1))));
      const normFov = Math.max(20, Math.min(120, Math.round(fovDeg)));
      const normScale = Math.max(0.2, Math.min(4, Number(scale.toFixed(2))));

      await updateDoc(doc(db, 'historicalPhotos', activePhoto.id), {
        vantageLat,
        vantageLng,
        azimuthDeg: normAzimuth,
        pitchDeg: normPitch,
        rollDeg: normRoll,
        fovDeg: normFov,
        scale: normScale,
        offsetX: Number(offsetX.toFixed(3)),
        offsetY: Number(offsetY.toFixed(3)),
        perspectiveSkewX: Number(skewX.toFixed(1)),
        perspectiveSkewY: Number(skewY.toFixed(1)),
        calibratedBy: calibratorUid || activePhoto.calibratedBy,
        updatedAt: new Date().toISOString(),
      });
      showNotice('Calibración AR guardada en la base de datos');
      onCalibrated?.();
    } catch (err) {
      showNotice('Error al guardar la calibración');
      try {
        handleFirestoreError(err, OperationType.UPDATE, `historicalPhotos/${activePhoto.id}`);
      } catch {
        // logged
      }
    } finally {
      setSavingCalibration(false);
    }
  };

  // Composite live camera + aligned vintage photo into downloadable souvenir PNG
  const captureSouvenirPhoto = async () => {
    try {
      const canvas = document.createElement('canvas');
      const w = 1280;
      const h = 960;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Background (live camera frame or warm archival street simulator)
      if (cameraStatus === 'live' && videoRef.current && videoRef.current.videoWidth > 0) {
        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        const scaleCover = Math.max(w / vw, h / vh);
        const dw = vw * scaleCover;
        const dh = vh * scaleCover;
        ctx.drawImage(videoRef.current, (w - dw) / 2, (h - dh) / 2, dw, dh);
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#36312B');
        grad.addColorStop(0.58, '#4F473E');
        grad.addColorStop(1, '#231C16');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Historical photo layer with opacity or split-curtain clip
      const histImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('No se pudo cargar la foto histórica para exportar.'));
        img.src = activePhoto.imageUrl;
      });

      ctx.save();
      if (compareMode === 'curtain') {
        ctx.beginPath();
        ctx.rect(0, 0, (w * curtainPos) / 100, h);
        ctx.clip();
        ctx.globalAlpha = 0.96;
      } else {
        ctx.globalAlpha = opacity;
      }

      const fitScale = Math.min(w / histImg.width, h / histImg.height) * scale;
      const drawW = histImg.width * fitScale;
      const drawH = histImg.height * fitScale;
      const cx = w / 2 + (translateXPct / 100) * w;
      const cy = h / 2 + (translateYPct / 100) * h;

      ctx.translate(cx, cy);
      ctx.rotate((rollDeg * Math.PI) / 180);
      ctx.transform(1, Math.tan((skewY * Math.PI) / 360), Math.tan((skewX * Math.PI) / 360), 1, 0, 0);
      ctx.drawImage(histImg, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      if (compareMode === 'curtain') {
        const dividerX = (w * curtainPos) / 100;
        ctx.strokeStyle = '#F5E6D3';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(dividerX, 0);
        ctx.lineTo(dividerX, h);
        ctx.stroke();
      }

      // 3. Editorial archival stamp footer
      ctx.fillStyle = 'rgba(35, 28, 22, 0.82)';
      ctx.fillRect(0, h - 84, w, 84);
      ctx.fillStyle = '#FCF9F3';
      ctx.font = 'bold 28px Georgia, serif';
      ctx.fillText(`${building.name} · ${activePhoto.year}`, 36, h - 44);
      ctx.fillStyle = '#E6B980';
      ctx.font = '500 18px sans-serif';
      ctx.fillText(`Época AR — ${activePhoto.eraLabel}`, 36, h - 18);

      const url = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `epoca-ar-${building.id}-${activePhoto.year}.png`;
      link.href = url;
      link.click();
      showNotice('Foto recuerdo descargada');
    } catch {
      showNotice('No se pudo exportar esta imagen (verificá permisos o origen de la foto).');
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] flex h-[100dvh] flex-col bg-ink-900 text-paper-50 select-none">
      {/* Top HUD */}
      <div className="relative z-20 shrink-0 space-y-2 bg-gradient-to-b from-black/90 via-black/65 to-transparent px-3 pb-3 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {calibratorMode ? (
                <span className="rounded-full bg-copper-500 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-paper-50">
                  Modo Calibrador
                </span>
              ) : (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-[11px] text-copper-400">
                  {activePhoto.year}
                </span>
              )}
              {cameraMode === 'facade' && (
                <span
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] ${
                    isAligned
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : 'bg-amber-500/25 text-amber-200'
                  }`}
                >
                  <Compass className="h-3 w-3" />
                  {Math.round(liveHeading)}° → {azimuthDeg}° {cardinalDirectionEs(azimuthDeg)}
                </span>
              )}
            </div>
            <h2 className="truncate font-editorial text-xl font-bold">{building.name}</h2>
            {cameraMode === 'facade' && (
              <p className="truncate text-[11px] text-paper-200/80">
                {distToVantage !== null
                  ? `A ${formatDistance(distToVantage)} del punto de toma`
                  : `Orientá la cámara al ${azimuthDeg}° ${cardinalDirectionEs(azimuthDeg)}`}
                {cameraStatus === 'simulated' ? ' · Simulador de cámara activo' : ''}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-paper-50 ring-1 ring-white/20 hover:bg-black/80"
            title="Salir de Realidad Aumentada"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switcher: Fachada AR vs Selfie de Época */}
        {!calibratorMode && (
          <div className="mx-auto flex w-full max-w-xs rounded-2xl border border-white/15 bg-black/55 p-1 text-xs backdrop-blur">
            <button
              type="button"
              disabled={switchingCamera}
              onClick={() => handleSwitchCameraMode('facade')}
              className={`flex-1 rounded-xl px-3 py-1.5 font-semibold transition ${
                cameraMode === 'facade'
                  ? 'bg-copper-500 text-paper-50 shadow'
                  : 'text-paper-200 hover:text-white'
              }`}
            >
              Fachada AR
            </button>
            <button
              type="button"
              disabled={switchingCamera}
              onClick={() => handleSwitchCameraMode('selfie')}
              className={`flex-1 rounded-xl px-3 py-1.5 font-semibold transition ${
                cameraMode === 'selfie'
                  ? 'bg-copper-500 text-paper-50 shadow'
                  : 'text-paper-200 hover:text-white'
              }`}
            >
              Selfie de Época
            </button>
          </div>
        )}
      </div>

      {switchingCamera ? (
        <div className="flex flex-1 items-center justify-center bg-ink-900 text-sm font-semibold text-paper-200">
          Cambiando de cámara...
        </div>
      ) : cameraMode === 'selfie' && !calibratorMode ? (
        <SelfieMode
          building={building}
          photos={photos}
          activePhoto={activePhoto}
          onSelectPhoto={selectEraPhoto}
        />
      ) : (
        <>
      {/* Main Camera & 3D AR Projection Stage */}
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative flex-1 touch-none overflow-hidden bg-black"
      >
        {/* Live Camera Video */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`absolute inset-0 h-full w-full object-cover ${
            cameraStatus === 'live' ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Desktop / No-camera scenic viewfinder simulation */}
        {cameraStatus === 'simulated' && (
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,#4a433b_0%,#25201b_70%,#15120f_100%)]">
            <div
              className="absolute inset-0 opacity-20"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(245,230,211,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(245,230,211,0.22) 1px, transparent 1px)',
                backgroundSize: '48px 48px',
              }}
            />
            <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-paper-200 backdrop-blur">
              Vista simulada (en celular usa tu cámara trasera) · Arrastrá para ajustar encuadre
            </div>
          </div>
        )}

        {/* 3D Perspective-Projected Historical Photo Layer */}
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          style={{
            perspective: `${Math.round(700 + (90 - fovDeg) * 8)}px`,
            clipPath:
              compareMode === 'curtain'
                ? `inset(0 ${Math.max(0, 100 - curtainPos)}% 0 0)`
                : undefined,
          }}
        >
          <img
            src={activePhoto.imageUrl}
            alt={activePhoto.title}
            draggable={false}
            className="max-h-full max-w-full object-contain shadow-2xl transition-transform duration-75 will-change-transform"
            style={{
              opacity: compareMode === 'fade' ? opacity : 0.96,
              transform: `translate3d(${translateXPct}%, ${translateYPct}%, 0) rotateY(${rotateYDeg}deg) rotateX(${rotateXDeg}deg) rotateZ(${rollDeg}deg) scale(${scale})`,
            }}
          />
        </div>

        {/* Split Curtain Divider Line */}
        {compareMode === 'curtain' && (
          <div
            className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 bg-paper-50 shadow-[0_0_12px_rgba(0,0,0,0.9)]"
            style={{ left: `${curtainPos}%` }}
          >
            <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-paper-50 bg-ink-900/90 text-copper-400 shadow-lg">
              <SplitSquareHorizontal className="h-4 w-4" />
            </div>
            <span className="absolute left-2 top-3 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] uppercase">
              Hoy
            </span>
            <span className="absolute right-2 top-3 rounded bg-copper-600/90 px-1.5 py-0.5 font-mono text-[10px] uppercase">
              {activePhoto.year}
            </span>
          </div>
        )}

        {/* Architectural Guide Silhouette */}
        {showSilhouette && <GuideSilhouette preset={activePhoto.guidePreset} aligned={isAligned} />}

        {/* Alignment Direction Hint */}
        {!sensorLocked && Math.abs(headingDelta) > 14 && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full bg-black/70 px-3.5 py-1.5 text-xs font-medium text-amber-200 backdrop-blur">
            Girando {headingDelta > 0 ? 'a la derecha →' : '← a la izquierda'} (
            {Math.abs(Math.round(headingDelta))}°)
          </div>
        )}

        {/* iOS Sensor Permission Prompt */}
        {needsIOSPermission && (
          <button
            type="button"
            onClick={requestIOSCompass}
            className="absolute left-1/2 top-14 z-20 -translate-x-1/2 rounded-full bg-copper-500 px-4 py-2 text-xs font-semibold text-paper-50 shadow-lg hover:bg-copper-600"
          >
            Activar brújula y giroscopio (iOS)
          </button>
        )}

        {/* Toast feedback */}
        {toast && (
          <div className="absolute bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-full bg-pine-700 px-4 py-2 text-xs font-semibold text-paper-50 shadow-xl">
            {toast}
          </div>
        )}
      </div>

      {/* Bottom Controls Dock */}
      <div className="relative z-20 space-y-2.5 border-t border-white/10 bg-ink-900/95 px-3 pb-4 pt-3 backdrop-blur">
        {/* Era timeline selector */}
        {photos.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {photos.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => selectEraPhoto(p)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                  p.id === activePhoto.id
                    ? 'bg-copper-500 text-paper-50'
                    : 'bg-white/10 text-paper-200 hover:bg-white/20'
                }`}
              >
                {p.eraLabel}
              </button>
            ))}
          </div>
        )}

        {/* Fade / Curtain Primary Slider */}
        <div className="flex items-center gap-3">
          <div className="flex overflow-hidden rounded-lg border border-white/15 bg-white/5 text-xs">
            <button
              type="button"
              onClick={() => setCompareMode('fade')}
              className={`px-2.5 py-1.5 font-medium ${
                compareMode === 'fade' ? 'bg-copper-500 text-paper-50' : 'text-paper-200'
              }`}
            >
              Opacidad
            </button>
            <button
              type="button"
              onClick={() => setCompareMode('curtain')}
              className={`px-2.5 py-1.5 font-medium ${
                compareMode === 'curtain' ? 'bg-copper-500 text-paper-50' : 'text-paper-200'
              }`}
            >
              Cortina
            </button>
          </div>

          {compareMode === 'fade' ? (
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="editorial-range flex-1"
              aria-label="Opacidad de foto histórica"
            />
          ) : (
            <input
              type="range"
              min={5}
              max={95}
              step={1}
              value={curtainPos}
              onChange={(e) => setCurtainPos(Number(e.target.value))}
              className="editorial-range flex-1"
              aria-label="Posición de cortina antes y después"
            />
          )}

          <span className="w-10 text-right font-mono text-xs text-paper-200">
            {compareMode === 'fade' ? `${Math.round(opacity * 100)}%` : `${curtainPos}%`}
          </span>
        </div>

        {/* Fine-Tuning & Perspective Controls Drawer */}
        {showTuning && (
          <div className="space-y-2 rounded-2xl border border-white/10 bg-black/45 p-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between text-paper-200">
                  <span>Zoom / Escala</span>
                  <span className="font-mono">{scale.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={2.2}
                  step={0.02}
                  value={scale}
                  onChange={(e) => setScale(Number(e.target.value))}
                  className="editorial-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-paper-200">
                  <span>Rotación (Roll)</span>
                  <span className="font-mono">{rollDeg.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min={-25}
                  max={25}
                  step={0.5}
                  value={rollDeg}
                  onChange={(e) => setRollDeg(Number(e.target.value))}
                  className="editorial-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-paper-200">
                  <span>Perspectiva Horiz.</span>
                  <span className="font-mono">{skewX.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={30}
                  step={0.5}
                  value={skewX}
                  onChange={(e) => setSkewX(Number(e.target.value))}
                  className="editorial-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-paper-200">
                  <span>Perspectiva Vert.</span>
                  <span className="font-mono">{skewY.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={30}
                  step={0.5}
                  value={skewY}
                  onChange={(e) => setSkewY(Number(e.target.value))}
                  className="editorial-range w-full"
                />
              </label>
            </div>

            {!sensorActive && (
              <label className="block space-y-1 border-t border-white/10 pt-2">
                <div className="flex justify-between text-paper-200">
                  <span>Simular giro de brújula (escritorio)</span>
                  <span className="font-mono">{Math.round(liveHeading)}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={359}
                  step={1}
                  value={Math.round(liveHeading)}
                  onChange={(e) => setLiveHeading(Number(e.target.value))}
                  className="editorial-range w-full"
                />
              </label>
            )}

            {calibratorMode && (
              <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2">
                <button
                  type="button"
                  onClick={captureCurrentSensorsForCalibration}
                  className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 font-semibold text-paper-50 hover:bg-white/20"
                >
                  <Compass className="h-3.5 w-3.5 text-copper-400" />
                  Capturar GPS y rumbo actuales
                </button>
                <button
                  type="button"
                  disabled={savingCalibration}
                  onClick={saveFieldCalibration}
                  className="ml-auto flex items-center gap-1.5 rounded-lg bg-copper-500 px-3.5 py-1.5 font-semibold text-paper-50 hover:bg-copper-600 disabled:opacity-50"
                >
                  {savingCalibration ? (
                    <Check className="h-3.5 w-3.5 animate-pulse" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {savingCalibration ? 'Guardando...' : 'Guardar calibración'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Action Toolbar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSilhouette((v) => !v)}
              className={`flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium ${
                showSilhouette ? 'bg-white/20 text-copper-400' : 'bg-white/10 text-paper-200'
              }`}
            >
              <Eye className="h-4 w-4" />
              <span className="hidden sm:inline">Silueta</span>
            </button>

            <button
              type="button"
              onClick={() => setSensorLocked((v) => !v)}
              className={`flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium ${
                sensorLocked ? 'bg-pine-600 text-paper-50' : 'bg-white/10 text-paper-200'
              }`}
              title="Fijar encuadre para pausar el movimiento de la brújula"
            >
              {sensorLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
              <span className="hidden sm:inline">{sensorLocked ? 'Fijado' : 'Seguir'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTuning((v) => !v)}
              className={`flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium ${
                showTuning ? 'bg-copper-500 text-paper-50' : 'bg-white/10 text-paper-200'
              }`}
            >
              <Sliders className="h-4 w-4" />
              <span>Perspectiva</span>
            </button>

            <button
              type="button"
              onClick={resetAlignment}
              className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-2 text-xs text-paper-200 hover:bg-white/20"
              title="Restablecer ajuste"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={captureSouvenirPhoto}
            className="flex items-center gap-1.5 rounded-xl bg-paper-50 px-3.5 py-2 text-xs font-bold text-ink-900 shadow hover:bg-paper-200"
          >
            <Camera className="h-4 w-4 text-copper-600" />
            <Download className="h-3.5 w-3.5" />
            Foto recuerdo
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
};

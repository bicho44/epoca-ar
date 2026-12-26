import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Anchor,
  Camera,
  Check,
  Compass,
  Crosshair,
  Download,
  Eye,
  Layers,
  Lock,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  SplitSquareHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cardinalDirectionEs,
  computeCameraOrientationFromEuler,
  formatDistance,
  haversineMeters,
  shortestAngleDelta,
  type LatLng,
} from '../lib/geo';
import {
  checkWebXRArSupport,
  startWebXRWindowSession,
  WebXRUnavailableError,
  type BlendMode,
  type WebXRWindowController,
} from '../lib/webxrWindow';
import type { Building, HistoricalPhoto } from '../types';
import { GuideSilhouette } from './GuideSilhouette';
import { SelfieMode } from './SelfieMode';

const WEBXR_UNAVAILABLE_SESSION_KEY = 'epoca_ar_webxr_unavailable';

interface ARViewerProps {
  building: Building;
  photos: HistoricalPhoto[];
  initialPhoto: HistoricalPhoto;
  userLocation: LatLng | null;
  calibratorMode?: boolean;
  calibratorUid?: string;
  initialMode?: 'facade' | 'selfie';
  initialCompareMode?: BlendMode;
  kioskMode?: boolean;
  liveGuideName?: string;
  liveAnnouncement?: string;
  onExitKiosk?: () => void;
  onClose: () => void;
  onCalibrated?: () => void;
}

interface OrientationPermissionEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

type DockPanel = 'none' | 'blend' | 'perspective';

export const ARViewer: React.FC<ARViewerProps> = ({
  building,
  photos,
  initialPhoto,
  userLocation,
  calibratorMode = false,
  calibratorUid,
  initialMode = 'facade',
  initialCompareMode,
  kioskMode = false,
  liveGuideName,
  liveAnnouncement,
  onExitKiosk,
  onClose,
  onCalibrated,
}) => {
  const defaultCompareMode: BlendMode =
    initialCompareMode || (kioskMode || window.innerWidth >= 768 ? 'portal' : 'fade');

  const [cameraMode, setCameraMode] = useState<'facade' | 'selfie'>(
    calibratorMode || kioskMode ? 'facade' : initialMode
  );
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [activePhoto, setActivePhoto] = useState<HistoricalPhoto>(initialPhoto);
  const [compareMode, setCompareMode] = useState<BlendMode>(defaultCompareMode);
  const [opacity, setOpacity] = useState(defaultCompareMode === 'portal' ? 0.86 : 0.72);
  const [portalFeather, setPortalFeather] = useState(0.32);
  const [curtainPos, setCurtainPos] = useState(52);
  const [showSilhouette, setShowSilhouette] = useState(!kioskMode);
  const [sensorLocked, setSensorLocked] = useState(false);

  // macOS-dock style floating HUD & collapsible control panels
  const [hudVisible, setHudVisible] = useState(true);
  const [activePanel, setActivePanel] = useState<DockPanel>(
    calibratorMode ? 'perspective' : 'none'
  );
  const [hudActivityNonce, setHudActivityNonce] = useState(0);
  const [showTapHint, setShowTapHint] = useState(false);

  const [timeTravelPlaying, setTimeTravelPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sceneBadge, setSceneBadge] = useState<string | null>(null);

  // WebXR 3D ARCore state (Samsung Galaxy Tab S9 / compatible Android Chrome)
  const [webxrSupported, setWebxrSupported] = useState(false);
  const [webxrActive, setWebxrActive] = useState(false);
  const [webxrStarting, setWebxrStarting] = useState(false);
  const [cameraRestartNonce, setCameraRestartNonce] = useState(0);
  const [xrHudVisible, setXrHudVisible] = useState(true);
  const [xrShowBlend, setXrShowBlend] = useState(false);
  const xrControllerRef = useRef<WebXRWindowController | null>(null);
  const xrOverlayRef = useRef<HTMLDivElement | null>(null);

  // Root container, camera video, stage
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rearStreamRef = useRef<MediaStream | null>(null);
  const switchTimerRef = useRef<number | null>(null);
  const fsAutoHideTimerRef = useRef<number | null>(null);
  const tapHintTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'live' | 'simulated'>('starting');

  // Sensors state (heading 0-360, pitch -45..45)
  const [sensorActive, setSensorActive] = useState(false);
  const [orientationMode, setOrientationMode] = useState<'none' | 'relative' | 'absolute'>('none');
  const [needsIOSPermission, setNeedsIOSPermission] = useState(false);
  const [liveHeading, setLiveHeading] = useState<number>(initialPhoto.azimuthDeg);
  const [livePitch, setLivePitch] = useState<number>(initialPhoto.pitchDeg);
  const [gyroAnchor, setGyroAnchor] = useState<{ heading: number; pitch: number } | null>(null);
  const hasAbsoluteCompassRef = useRef(false);
  const hasSensorSampleRef = useRef(false);
  const hasAutoCenteredRelativeRef = useRef(false);
  const gyroAnchorSourceRef = useRef<'none' | 'auto' | 'manual'>('none');
  const smoothedHeadingRef = useRef<number>(initialPhoto.azimuthDeg);
  const smoothedPitchRef = useRef<number>(initialPhoto.pitchDeg);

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
  const sceneBadgeTimerRef = useRef<number | null>(null);

  // Active pointers for 1-finger drag + 2-finger pinch-to-zoom + tap-to-toggle HUD
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const pinchRef = useRef<{ startDist: number; startScale: number } | null>(null);
  const tapStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const wasPinchingRef = useRef(false);

  // Keep previous prop IDs so guide remote updates sync smoothly without overriding local era clicks
  const prevBuildingIdRef = useRef(building.id);
  const prevInitialPhotoIdRef = useRef(initialPhoto.id);

  const showNotice = useCallback((msg: string, durationMs = 3200) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), durationMs);
  }, []);

  const flashSceneBadge = useCallback((label: string) => {
    setSceneBadge(label);
    if (sceneBadgeTimerRef.current !== null) {
      window.clearTimeout(sceneBadgeTimerRef.current);
    }
    sceneBadgeTimerRef.current = window.setTimeout(() => {
      setSceneBadge(null);
      sceneBadgeTimerRef.current = null;
    }, 3400);
  }, []);

  // Sync calibration parameters when switching eras
  const selectEraPhoto = useCallback(
    (photo: HistoricalPhoto, announce = false) => {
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
      if (xrControllerRef.current) {
        void xrControllerRef.current.updatePhoto(photo.imageUrl);
      }
      if (announce) {
        // Gentle fade-in feel when changing stop/era remotely
        if (compareMode !== 'curtain') {
          setOpacity(0.18);
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              setOpacity(compareMode === 'portal' ? 0.88 : 0.78);
            });
          });
        }
        flashSceneBadge(`${building.name} · ${photo.eraLabel}`);
      }
    },
    [sensorActive, building.name, compareMode, flashSceneBadge]
  );

  // React to remote guide stop/photo updates without unmounting the camera or WebXR session
  useEffect(() => {
    const buildingChanged = prevBuildingIdRef.current !== building.id;
    const photoChanged = prevInitialPhotoIdRef.current !== initialPhoto.id;
    if (buildingChanged || photoChanged) {
      prevBuildingIdRef.current = building.id;
      prevInitialPhotoIdRef.current = initialPhoto.id;
      if (buildingChanged) {
        if (hasSensorSampleRef.current && !hasAbsoluteCompassRef.current && !calibratorMode) {
          gyroAnchorSourceRef.current = 'auto';
          setGyroAnchor({
            heading: smoothedHeadingRef.current,
            pitch: smoothedPitchRef.current,
          });
        } else if (hasAbsoluteCompassRef.current && gyroAnchorSourceRef.current === 'manual') {
          gyroAnchorSourceRef.current = 'none';
          setGyroAnchor(null);
        }
      }
      selectEraPhoto(initialPhoto, true);
    }
  }, [building.id, initialPhoto, selectEraPhoto, calibratorMode]);

  // Keep kiosk mode locked to facade camera
  useEffect(() => {
    if (kioskMode && cameraMode !== 'facade') {
      setCameraMode('facade');
    }
  }, [kioskMode, cameraMode]);

  // Detect WebXR immersive-ar support (Samsung Galaxy Tab S9 in Chrome, etc.)
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(WEBXR_UNAVAILABLE_SESSION_KEY) === '1') {
        setWebxrSupported(false);
        return;
      }
    } catch {
      // ignore storage errors
    }
    let mounted = true;
    checkWebXRArSupport().then((supported) => {
      if (mounted) setWebxrSupported(supported);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Push latest visual parameters to active WebXR 3D session in real time
  useEffect(() => {
    xrControllerRef.current?.updateParams({
      compareMode,
      opacity,
      curtainPos,
      scale,
      offsetX,
      offsetY,
      rollDeg,
      skewX,
      skewY,
      portalFeather,
    });
  }, [compareMode, opacity, curtainPos, scale, offsetX, offsetY, rollDeg, skewX, skewY, portalFeather]);

  // Keep screen awake on tablet while AR viewer is open
  useEffect(() => {
    let sentinel: WakeLockSentinelLike | null = null;
    let disposed = false;

    const requestWake = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        };
        if (nav.wakeLock && !disposed) {
          sentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // unsupported or battery saver active
      }
    };

    void requestWake();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestWake();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      sentinel?.release().catch(() => {});
    };
  }, []);

  const triggerTapHint = useCallback(() => {
    setShowTapHint(true);
    if (tapHintTimerRef.current !== null) {
      window.clearTimeout(tapHintTimerRef.current);
    }
    tapHintTimerRef.current = window.setTimeout(() => {
      setShowTapHint(false);
      tapHintTimerRef.current = null;
    }, 3000);
  }, []);

  const bumpHudActivity = useCallback(() => {
    setHudActivityNonce((n) => n + 1);
  }, []);

  const toggleHud = useCallback(() => {
    setActivePanel((currentPanel) => {
      if (currentPanel !== 'none') {
        bumpHudActivity();
        return 'none';
      }
      setHudVisible((prev) => {
        const next = !prev;
        if (!next) {
          triggerTapHint();
        } else {
          setShowTapHint(false);
          bumpHudActivity();
        }
        return next;
      });
      return 'none';
    });
  }, [bumpHudActivity, triggerTapHint]);

  // Sync fullscreen state & auto-slide dock away like macOS fullscreen
  useEffect(() => {
    const onFsChange = () => {
      const nextFs = Boolean(document.fullscreenElement);
      setIsFullscreen(nextFs);
      if (fsAutoHideTimerRef.current !== null) {
        window.clearTimeout(fsAutoHideTimerRef.current);
        fsAutoHideTimerRef.current = null;
      }
      if (nextFs) {
        fsAutoHideTimerRef.current = window.setTimeout(() => {
          setActivePanel('none');
          setHudVisible(false);
          triggerTapHint();
          fsAutoHideTimerRef.current = null;
        }, 550);
      } else {
        setHudVisible(true);
        setShowTapHint(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (fsAutoHideTimerRef.current !== null) {
        window.clearTimeout(fsAutoHideTimerRef.current);
      }
      if (tapHintTimerRef.current !== null) {
        window.clearTimeout(tapHintTimerRef.current);
      }
    };
  }, [triggerTapHint]);

  // Auto-hide dock after 5s of inactivity in fullscreen or kiosk mode when no panel is open
  useEffect(() => {
    if (!hudVisible || activePanel !== 'none' || calibratorMode || webxrActive) return;
    if (!isFullscreen && !kioskMode) return;
    const timer = window.setTimeout(() => {
      setHudVisible(false);
      triggerTapHint();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [hudVisible, activePanel, calibratorMode, webxrActive, isFullscreen, kioskMode, hudActivityNonce, triggerTapHint]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      }
    } catch {
      showNotice('Tu navegador no permitió pantalla completa.');
    }
  };

  // Prevent WebXR select events when tapping overlay UI controls
  useEffect(() => {
    const rootEl = xrOverlayRef.current;
    if (!rootEl) return;
    const stopXRSelect = (ev: Event) => {
      ev.preventDefault();
    };
    rootEl.addEventListener('beforexrselect', stopXRSelect);
    return () => {
      rootEl.removeEventListener('beforexrselect', stopXRSelect);
    };
  }, []);

  // Smooth animated "Viaje en el tiempo" (Hoy ↔ Época)
  useEffect(() => {
    if (!timeTravelPlaying) return;
    let rafId = 0;
    const startTs = performance.now();
    const startOp = opacity;

    const step = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      // Smooth 7-second breathing cycle between present (0%) and past (94%)
      const phase = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * startOp))) / Math.PI;
      const wave = 0.5 - 0.5 * Math.cos((elapsedSec * (2 * Math.PI)) / 7 + phase * Math.PI);
      const nextOp = Number((wave * 0.94).toFixed(3));
      setOpacity(nextOp);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeTravelPlaying]);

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

  const stopWebXR = useCallback(async () => {
    const ctrl = xrControllerRef.current;
    xrControllerRef.current = null;
    if (ctrl) {
      await ctrl.stop();
    }
    setWebxrActive(false);
    setWebxrStarting(false);
  }, []);

  const startWebXR = useCallback(async () => {
    if (webxrActive || webxrStarting) return;
    stopRearCamera();
    setWebxrStarting(true);
    try {
      const overlayEl = xrOverlayRef.current;
      const ctrl = await startWebXRWindowSession({
        imageUrl: activePhoto.imageUrl,
        overlayRoot: overlayEl,
        params: {
          compareMode,
          opacity,
          curtainPos,
          scale,
          offsetX,
          offsetY,
          rollDeg,
          skewX,
          skewY,
          portalFeather,
        },
        onSessionEnded: () => {
          xrControllerRef.current = null;
          setWebxrActive(false);
          setWebxrStarting(false);
        },
        onError: (msg) => showNotice(msg),
      });
      xrControllerRef.current = ctrl;
      setXrHudVisible(true);
      setXrShowBlend(false);
      setWebxrActive(true);
      setWebxrStarting(false);
      showNotice('Escena anclada en 3D — tocá la pantalla para ocultar o mostrar controles');
    } catch (err) {
      setWebxrActive(false);
      setWebxrStarting(false);
      setCameraRestartNonce((n) => n + 1);
      const isUnsupported =
        (err instanceof WebXRUnavailableError && err.code === 'unsupported') ||
        (err instanceof Error &&
          (err.name === 'NotSupportedError' ||
            err.message.toLowerCase().includes('not supported') ||
            err.message.toLowerCase().includes('configuration')));
      if (isUnsupported) {
        setWebxrSupported(false);
        try {
          window.sessionStorage.setItem(WEBXR_UNAVAILABLE_SESSION_KEY, '1');
        } catch {
          // ignore storage errors
        }
      }
      const msg =
        err instanceof WebXRUnavailableError
          ? err.message
          : isUnsupported
            ? 'Este dispositivo no soporta anclaje 3D (ARCore). Seguimos en modo cámara.'
            : 'No se pudo iniciar el anclaje 3D. Seguimos en modo cámara.';
      showNotice(msg, 4800);
    }
  }, [
    webxrActive,
    webxrStarting,
    stopRearCamera,
    activePhoto.imageUrl,
    compareMode,
    opacity,
    curtainPos,
    scale,
    offsetX,
    offsetY,
    rollDeg,
    skewX,
    skewY,
    portalFeather,
    showNotice,
  ]);

  const handleSwitchCameraMode = useCallback(
    (nextMode: 'facade' | 'selfie') => {
      if (nextMode === cameraMode || switchingCamera) return;
      if (webxrActive) {
        void stopWebXR();
      }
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
    [cameraMode, switchingCamera, webxrActive, stopWebXR, stopRearCamera]
  );

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
      if (sceneBadgeTimerRef.current !== null) {
        window.clearTimeout(sceneBadgeTimerRef.current);
      }
      void stopWebXR();
      stopRearCamera();
    };
  }, [stopWebXR, stopRearCamera]);

  // Start rear camera only when in Fachada AR mode and WebXR is NOT taking over the camera
  useEffect(() => {
    if (cameraMode !== 'facade' || switchingCamera || webxrActive || webxrStarting) return;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) setCameraStatus('simulated');
        return;
      }
      setCameraStatus('starting');
      // Brief pause so ARCore/WebXR or selfie lens fully releases hardware
      await new Promise((r) => setTimeout(r, 250));
      if (!active) return;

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
    void cameraRestartNonce;
    return () => {
      active = false;
      stopRearCamera();
    };
  }, [cameraMode, switchingCamera, webxrActive, webxrStarting, cameraRestartNonce, stopRearCamera]);

  // Landscape- and portrait-safe DeviceOrientation tracking (supports both compass & gyro-only tablets)
  const attachOrientationListener = useCallback(() => {
    const processOrientation = (ev: DeviceOrientationEvent, isAbsoluteEvent: boolean) => {
      const ext = ev as OrientationPermissionEvent;
      const hasWebkitCompass =
        typeof ext.webkitCompassHeading === 'number' && !Number.isNaN(ext.webkitCompassHeading);
      const hasEuler =
        typeof ev.alpha === 'number' &&
        !Number.isNaN(ev.alpha) &&
        typeof ev.beta === 'number' &&
        !Number.isNaN(ev.beta) &&
        typeof ev.gamma === 'number' &&
        !Number.isNaN(ev.gamma);

      // Ignore dummy (0, 0, 0) initial events emitted by some Android Chromium builds before sensors wake up
      if (hasEuler && !hasWebkitCompass && ev.alpha === 0 && ev.beta === 0 && ev.gamma === 0) {
        return;
      }

      const effectiveAbsolute = isAbsoluteEvent || Boolean(ev.absolute) || hasWebkitCompass;
      // Once absolute compass events arrive, ignore relative deviceorientation so they never fight each other
      if (!effectiveAbsolute && hasAbsoluteCompassRef.current) {
        return;
      }

      let heading: number | null = null;
      let pitch: number | null = null;

      if (hasEuler) {
        const computed = computeCameraOrientationFromEuler(ev.alpha!, ev.beta!, ev.gamma!);
        heading = computed.headingDeg;
        pitch = computed.pitchDeg;
      }

      if (hasWebkitCompass) {
        heading = ext.webkitCompassHeading!;
      }

      if (heading === null) return;

      let snapImmediately = !hasSensorSampleRef.current;

      if (effectiveAbsolute) {
        if (!hasAbsoluteCompassRef.current) {
          hasAbsoluteCompassRef.current = true;
          snapImmediately = true;
          setOrientationMode('absolute');
          if (gyroAnchorSourceRef.current === 'auto') {
            gyroAnchorSourceRef.current = 'none';
            setGyroAnchor(null);
          }
        }
      } else {
        setOrientationMode((prev) => (prev === 'absolute' ? prev : 'relative'));
      }

      const resolvedPitch =
        pitch !== null
          ? pitch
          : typeof ev.beta === 'number' && !Number.isNaN(ev.beta)
            ? Math.max(-45, Math.min(45, ev.beta - 90))
            : smoothedPitchRef.current;

      if (snapImmediately) {
        smoothedHeadingRef.current = heading;
        smoothedPitchRef.current = resolvedPitch;
      } else {
        const delta = shortestAngleDelta(smoothedHeadingRef.current, heading);
        smoothedHeadingRef.current = (smoothedHeadingRef.current + delta * 0.28 + 360) % 360;
        smoothedPitchRef.current =
          smoothedPitchRef.current + (resolvedPitch - smoothedPitchRef.current) * 0.28;
      }

      hasSensorSampleRef.current = true;

      // Gyro-only tablets (no magnetometer, e.g. onn 100110027): auto-center on startup direction
      if (!effectiveAbsolute && !hasAutoCenteredRelativeRef.current && !calibratorMode) {
        hasAutoCenteredRelativeRef.current = true;
        gyroAnchorSourceRef.current = 'auto';
        setGyroAnchor({
          heading: smoothedHeadingRef.current,
          pitch: smoothedPitchRef.current,
        });
      }

      setSensorActive(true);
      setLiveHeading(smoothedHeadingRef.current);
      setLivePitch(smoothedPitchRef.current);
    };

    const onAbsolute = (ev: Event) => processOrientation(ev as DeviceOrientationEvent, true);
    const onRelative = (ev: Event) => processOrientation(ev as DeviceOrientationEvent, false);

    window.addEventListener('deviceorientationabsolute', onAbsolute, true);
    window.addEventListener('deviceorientation', onRelative, true);
    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbsolute, true);
      window.removeEventListener('deviceorientation', onRelative, true);
    };
  }, [calibratorMode]);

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

  // Compute 3D perspective projection deltas from live compass/gyro vs target (or anchored gyro view)
  const targetHeading = gyroAnchor ? gyroAnchor.heading : azimuthDeg;
  const targetPitch = gyroAnchor ? gyroAnchor.pitch : pitchDeg;
  const headingDelta = sensorLocked ? 0 : shortestAngleDelta(liveHeading, targetHeading);
  const pitchDelta = sensorLocked ? 0 : targetPitch - livePitch;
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

  // 1-finger drag (pan), 2-finger pinch-to-zoom, and clean tap to toggle floating dock
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, label, [data-hud-panel]')) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: offsetX,
        origY: offsetY,
      };
      tapStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
      wasPinchingRef.current = false;
      pinchRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchRef.current = { startDist: Math.max(10, dist), startScale: scale };
      dragRef.current = null;
      tapStartRef.current = null;
      wasPinchingRef.current = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const ratio = dist / pinchRef.current.startDist;
      setScale(Math.max(0.4, Math.min(2.4, Number((pinchRef.current.startScale * ratio).toFixed(2)))));
      return;
    }

    if (pointersRef.current.size === 1 && dragRef.current && stageRef.current) {
      if (tapStartRef.current && !tapStartRef.current.moved) {
        if (Math.hypot(e.clientX - tapStartRef.current.x, e.clientY - tapStartRef.current.y) > 8) {
          tapStartRef.current.moved = true;
        }
      }
      if (!tapStartRef.current || tapStartRef.current.moved) {
        const rect = stageRef.current.getBoundingClientRect();
        const dx = (e.clientX - dragRef.current.startX) / rect.width;
        const dy = (e.clientY - dragRef.current.startY) / rect.height;
        setOffsetX(Math.max(-0.6, Math.min(0.6, Number((dragRef.current.origX + dx).toFixed(3)))));
        setOffsetY(Math.max(-0.6, Math.min(0.6, Number((dragRef.current.origY + dy).toFixed(3)))));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const hadPointer = pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      const isCleanTap =
        hadPointer &&
        e.type !== 'pointercancel' &&
        !wasPinchingRef.current &&
        tapStartRef.current !== null &&
        !tapStartRef.current.moved;
      dragRef.current = null;
      tapStartRef.current = null;
      wasPinchingRef.current = false;
      if (isCleanTap) {
        toggleHud();
      }
    }
  };

  const recenterOnCurrentView = useCallback(() => {
    setSensorLocked(false);
    setOffsetX(0);
    setOffsetY(0);
    if (hasSensorSampleRef.current) {
      gyroAnchorSourceRef.current = 'manual';
      setGyroAnchor({
        heading: smoothedHeadingRef.current,
        pitch: smoothedPitchRef.current,
      });
      showNotice('Vista anclada acá — mové el equipo para recorrer el edificio');
    } else {
      setLiveHeading(azimuthDeg);
      setLivePitch(pitchDeg);
      showNotice('Foto centrada en pantalla');
    }
    xrControllerRef.current?.reanchor();
  }, [azimuthDeg, pitchDeg, showNotice]);

  const resetAlignment = () => {
    setScale(activePhoto.scale || 1);
    setOffsetX(activePhoto.offsetX || 0);
    setOffsetY(activePhoto.offsetY || 0);
    setRollDeg(activePhoto.rollDeg || 0);
    setSkewX(activePhoto.perspectiveSkewX || 0);
    setSkewY(activePhoto.perspectiveSkewY || 0);
    if (hasSensorSampleRef.current && orientationMode === 'relative') {
      gyroAnchorSourceRef.current = 'auto';
      setGyroAnchor({
        heading: smoothedHeadingRef.current,
        pitch: smoothedPitchRef.current,
      });
    } else {
      gyroAnchorSourceRef.current = 'none';
      setGyroAnchor(null);
      if (!hasSensorSampleRef.current) {
        setLiveHeading(azimuthDeg);
        setLivePitch(pitchDeg);
      }
    }
    xrControllerRef.current?.reanchor();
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

  // Composite live camera + aligned vintage photo (with optional organic portal mask) into PNG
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

      // 2. Historical photo layer with portal mask, opacity, or split curtain
      const histImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('No se pudo cargar la foto histórica para exportar.'));
        img.src = activePhoto.imageUrl;
      });

      const fitScale = Math.min(w / histImg.width, h / histImg.height) * scale;
      const drawW = histImg.width * fitScale;
      const drawH = histImg.height * fitScale;
      const cx = w / 2 + (translateXPct / 100) * w;
      const cy = h / 2 + (translateYPct / 100) * h;

      let layerSource: HTMLImageElement | HTMLCanvasElement = histImg;
      if (compareMode === 'portal') {
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(drawW));
        off.height = Math.max(1, Math.round(drawH));
        const offCtx = off.getContext('2d');
        if (offCtx) {
          offCtx.drawImage(histImg, 0, 0, off.width, off.height);
          offCtx.save();
          offCtx.globalCompositeOperation = 'destination-in';
          offCtx.translate(off.width / 2, off.height / 2);
          offCtx.scale(off.width / 2, off.height / 2);
          const innerStop = Math.max(0.2, 0.68 - portalFeather * 1.15);
          const rg = offCtx.createRadialGradient(0, 0, innerStop, 0, 0, 0.98);
          rg.addColorStop(0, 'rgba(0,0,0,1)');
          rg.addColorStop(0.75, 'rgba(0,0,0,0.8)');
          rg.addColorStop(1, 'rgba(0,0,0,0)');
          offCtx.fillStyle = rg;
          offCtx.beginPath();
          offCtx.arc(0, 0, 1, 0, Math.PI * 2);
          offCtx.fill();
          offCtx.restore();
          layerSource = off;
        }
      }

      ctx.save();
      if (compareMode === 'curtain') {
        ctx.beginPath();
        ctx.rect(0, 0, (w * curtainPos) / 100, h);
        ctx.clip();
        ctx.globalAlpha = 0.96;
      } else {
        ctx.globalAlpha = opacity;
      }

      ctx.translate(cx, cy);
      ctx.rotate((rollDeg * Math.PI) / 180);
      ctx.transform(1, Math.tan((skewY * Math.PI) / 360), Math.tan((skewX * Math.PI) / 360), 1, 0, 0);
      ctx.drawImage(layerSource, -drawW / 2, -drawH / 2, drawW, drawH);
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

  const portalInnerPct = Math.round(Math.max(24, 62 - portalFeather * 100));
  const portalMaskCss =
    compareMode === 'portal'
      ? `radial-gradient(ellipse 50% 50% at 50% 50%, rgba(0,0,0,1) ${portalInnerPct}%, rgba(0,0,0,0.8) ${Math.min(
          84,
          portalInnerPct + 16
        )}%, rgba(0,0,0,0) 99%)`
      : undefined;

  const handleCloseAll = () => {
    void stopWebXR();
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onClose();
  };

  const renderBlendModeToggle = (compact = false) => (
    <div className="flex shrink-0 overflow-hidden rounded-lg border border-white/15 bg-white/5 text-xs">
      {([
        { id: 'portal', label: 'Portal' },
        { id: 'fade', label: compact ? 'Opac.' : 'Opacidad' },
        { id: 'curtain', label: 'Cortina' },
      ] as const).map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => setCompareMode(m.id)}
          className={`px-2.5 py-1.5 font-medium transition ${
            compareMode === m.id ? 'bg-copper-500 text-paper-50' : 'text-paper-200 hover:text-white'
          }`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[1200] h-[100dvh] w-full overflow-hidden bg-black text-paper-50 select-none"
    >
      {/* Dedicated WebXR DOM Overlay HUD (full-bleed transparent with macOS-style sliding bars) */}
      <div
        ref={xrOverlayRef}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, input, label, [data-hud-panel]')) return;
          setXrHudVisible((prev) => {
            if (prev) setXrShowBlend(false);
            return !prev;
          });
        }}
        className={
          webxrActive
            ? 'fixed inset-0 z-[1300] overflow-hidden'
            : 'pointer-events-none hidden'
        }
      >
        {/* WebXR Top Bar */}
        <div
          data-hud-panel="true"
          className={`absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3 py-2.5 transition-all duration-300 ease-out sm:px-5 ${
            xrHudVisible
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none -translate-y-full opacity-0'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200 backdrop-blur">
                <Anchor className="h-3 w-3" />
                3D ARCore
              </span>
              <span className="rounded-full bg-black/50 px-2 py-0.5 font-mono text-[11px] text-copper-400">
                {activePhoto.year}
              </span>
              {kioskMode && (
                <span className="inline-flex items-center gap-1 rounded-full bg-pine-700/90 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                  <Radio className="h-3 w-3 animate-pulse" />
                  {liveGuideName || 'Kiosco'}
                </span>
              )}
              <h2 className="truncate font-editorial text-sm font-bold text-paper-50 sm:text-lg">
                {building.name}
              </h2>
            </div>
            {kioskMode && liveAnnouncement && (
              <p className="mt-0.5 truncate text-[11px] text-paper-100/90">{liveAnnouncement}</p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                xrControllerRef.current?.reanchor();
                showNotice('Re-anclado frente a tu mirada');
              }}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-copper-500/95 px-3 text-xs font-bold text-paper-50 shadow-lg backdrop-blur"
            >
              <Anchor className="h-3.5 w-3.5" />
              <span className="hidden xs:inline sm:inline">Re-anclar</span>
            </button>
            <button
              type="button"
              onClick={() => void stopWebXR()}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-black/65 px-3 text-xs font-semibold text-paper-50 ring-1 ring-white/25 backdrop-blur"
            >
              <X className="h-4 w-4" />
              <span>Salir 3D</span>
            </button>
          </div>
        </div>

        {/* WebXR Bottom Floating Dock + Popover */}
        <div
          data-hud-panel="true"
          className={`safe-bottom absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-3 transition-all duration-300 ease-out ${
            xrHudVisible
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-full opacity-0'
          }`}
        >
          {xrShowBlend && (
            <div className="max-h-[45dvh] w-full max-w-md space-y-2.5 overflow-y-auto rounded-2xl border border-white/15 bg-ink-900/88 p-3 shadow-2xl backdrop-blur-md">
              {photos.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {photos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectEraPhoto(p, true)}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                        p.id === activePhoto.id
                          ? 'bg-copper-500 text-paper-50'
                          : 'bg-white/10 text-paper-200'
                      }`}
                    >
                      {p.eraLabel}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {renderBlendModeToggle(true)}
                <span className="font-mono text-xs text-paper-200">
                  {compareMode === 'curtain' ? `${curtainPos}%` : `${Math.round(opacity * 100)}%`}
                </span>
              </div>

              {compareMode === 'curtain' ? (
                <input
                  type="range"
                  min={5}
                  max={95}
                  step={1}
                  value={curtainPos}
                  onChange={(e) => setCurtainPos(Number(e.target.value))}
                  className="editorial-range w-full"
                  aria-label="Posición de cortina"
                />
              ) : (
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={opacity}
                  onChange={(e) => {
                    setTimeTravelPlaying(false);
                    setOpacity(Number(e.target.value));
                  }}
                  className="editorial-range w-full"
                  aria-label="Fusión Hoy y Época"
                />
              )}

              {compareMode === 'portal' && (
                <label className="flex items-center gap-2.5 text-[11px] text-paper-200">
                  <span className="shrink-0">Fundido bordes</span>
                  <input
                    type="range"
                    min={0.08}
                    max={0.48}
                    step={0.02}
                    value={portalFeather}
                    onChange={(e) => setPortalFeather(Number(e.target.value))}
                    className="editorial-range flex-1"
                  />
                  <span className="w-8 text-right font-mono">
                    {Math.round(portalFeather * 100)}%
                  </span>
                </label>
              )}
            </div>
          )}

          <div className="flex w-fit max-w-full items-center gap-1.5 rounded-2xl border border-white/15 bg-ink-900/78 px-2 py-1.5 shadow-2xl backdrop-blur-md">
            <button
              type="button"
              onClick={() => setXrShowBlend((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                xrShowBlend
                  ? 'bg-copper-500 text-paper-50'
                  : 'bg-white/10 text-paper-50 hover:bg-white/20'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Fusión</span>
            </button>

            <button
              type="button"
              onClick={() => setTimeTravelPlaying((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                timeTravelPlaying
                  ? 'bg-copper-500 text-paper-50'
                  : 'bg-white/10 text-paper-50 hover:bg-white/20'
              }`}
            >
              {timeTravelPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{timeTravelPlaying ? 'Pausar' : 'Viaje'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                xrControllerRef.current?.reanchor();
                showNotice('Re-anclado frente a tu mirada');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-paper-50"
            >
              <Anchor className="h-3.5 w-3.5" />
              <span>Re-anclar</span>
            </button>
          </div>
        </div>

        {/* Tiny bottom indicator when WebXR HUD is hidden */}
        {!xrHudVisible && (
          <div className="pointer-events-none fixed inset-x-0 bottom-2 flex justify-center">
            <span className="h-1 w-10 rounded-full bg-white/45 shadow" />
          </div>
        )}
      </div>

      {/* FULL-BLEED CAMERA / SELFIE STAGE (always 100% of viewport, never squeezed by bars) */}
      {switchingCamera ? (
        <div className="absolute inset-0 flex items-center justify-center bg-ink-900 text-sm font-semibold text-paper-200">
          Cambiando de cámara...
        </div>
      ) : cameraMode === 'selfie' && !calibratorMode && !kioskMode ? (
        <div className="absolute inset-0 h-full w-full">
          <SelfieMode
            building={building}
            photos={photos}
            activePhoto={activePhoto}
            hudVisible={hudVisible}
            onToggleHud={toggleHud}
            onPanelInteraction={bumpHudActivity}
            onSelectPhoto={(p) => selectEraPhoto(p, false)}
          />
        </div>
      ) : (
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="absolute inset-0 h-full w-full touch-none overflow-hidden bg-black"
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
              {hudVisible && (
                <div className="pointer-events-none absolute left-1/2 top-14 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/55 px-3 py-1 text-[11px] text-paper-200 backdrop-blur">
                  Vista simulada · En tablet o celular usa tu cámara trasera
                </div>
              )}
            </div>
          )}

          {/* 3D Perspective-Projected Historical Photo Layer (with organic Portal blending) */}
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
              className={`max-h-full max-w-full object-contain transition-[transform,opacity] duration-150 will-change-transform ${
                compareMode === 'portal' ? 'shadow-none' : 'shadow-2xl'
              }`}
              style={{
                opacity: compareMode === 'curtain' ? 0.96 : opacity,
                maskImage: portalMaskCss,
                WebkitMaskImage: portalMaskCss,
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
              <span className="absolute left-2 top-14 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                Hoy
              </span>
              <span className="absolute right-2 top-14 rounded bg-copper-600/90 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                {activePhoto.year}
              </span>
            </div>
          )}

          {/* Architectural Guide Silhouette */}
          {showSilhouette && hudVisible && (
            <GuideSilhouette preset={activePhoto.guidePreset} aligned={isAligned} />
          )}

          {/* Scene Transition Badge (remote stop/era change) */}
          {sceneBadge && (
            <div className="pointer-events-none absolute left-1/2 top-14 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-copper-400/50 bg-ink-900/90 px-4 py-1.5 text-xs font-bold text-paper-50 shadow-2xl backdrop-blur">
              <Sparkles className="h-3.5 w-3.5 text-copper-400" />
              <span>{sceneBadge}</span>
            </div>
          )}

          {/* Alignment Direction Hint */}
          {!sceneBadge && hudVisible && !sensorLocked && Math.abs(headingDelta) > 14 && (
            <div className="pointer-events-none absolute left-1/2 top-14 z-20 -translate-x-1/2 rounded-full bg-black/70 px-3.5 py-1 text-xs font-medium text-amber-200 backdrop-blur">
              Girando {headingDelta > 0 ? 'a la derecha →' : '← a la izquierda'} (
              {Math.abs(Math.round(headingDelta))}°)
            </div>
          )}

          {/* iOS Sensor Permission Prompt */}
          {needsIOSPermission && hudVisible && (
            <button
              type="button"
              onClick={requestIOSCompass}
              className="absolute left-1/2 top-24 z-20 -translate-x-1/2 rounded-full bg-copper-500 px-4 py-2 text-xs font-semibold text-paper-50 shadow-lg hover:bg-copper-600"
            >
              Activar brújula y giroscopio (iOS)
            </button>
          )}
        </div>
      )}

      {/* FLOATING SINGLE-ROW TOP BAR (slides up smoothly like macOS fullscreen menu bar) */}
      <div
        data-hud-panel="true"
        onPointerDown={bumpHudActivity}
        className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/82 via-black/48 to-transparent px-3 pb-3 pt-2 transition-all duration-300 ease-out sm:px-4 ${
          hudVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-full opacity-0'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          {/* Compact Left Title + Year + Compass/Kiosk Badge */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {calibratorMode ? (
              <span className="shrink-0 rounded-full bg-copper-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-paper-50">
                Calibrador
              </span>
            ) : kioskMode ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-pine-700/95 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                <Radio className="h-3 w-3 animate-pulse" />
                <span className="hidden sm:inline">{liveGuideName || 'Kiosco'}</span>
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[11px] font-semibold text-copper-400 ring-1 ring-white/15">
                {activePhoto.year}
              </span>
            )}

            <h2 className="truncate font-editorial text-sm font-bold leading-tight text-paper-50 drop-shadow sm:text-lg">
              {building.name}
            </h2>

            {cameraMode === 'facade' && (
              <span
                className={`hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] sm:inline-flex ${
                  isAligned
                    ? 'bg-emerald-500/30 text-emerald-200'
                    : 'bg-amber-500/30 text-amber-200'
                }`}
                title={
                  gyroAnchor
                    ? 'Anclado al giroscopio — tocá Centrar para reajustar donde apuntás'
                    : distToVantage !== null
                      ? `A ${formatDistance(distToVantage)} del punto de toma`
                      : `Orientá la cámara al ${azimuthDeg}° ${cardinalDirectionEs(azimuthDeg)}`
                }
              >
                {gyroAnchor ? (
                  <>
                    <Crosshair className="h-3 w-3" />
                    Giroscopio
                  </>
                ) : (
                  <>
                    <Compass className="h-3 w-3" />
                    {azimuthDeg}° {cardinalDirectionEs(azimuthDeg)}
                  </>
                )}
              </span>
            )}
          </div>

          {/* Right Action Cluster: compact AR/Selfie switch + Fullscreen + Close */}
          <div className="flex shrink-0 items-center gap-1.5">
            {!calibratorMode && !kioskMode && (
              <div className="flex rounded-full border border-white/15 bg-black/55 p-0.5 text-[11px] backdrop-blur">
                <button
                  type="button"
                  disabled={switchingCamera}
                  onClick={() => handleSwitchCameraMode('facade')}
                  className={`rounded-full px-2.5 py-1 font-semibold transition ${
                    cameraMode === 'facade'
                      ? 'bg-copper-500 text-paper-50 shadow'
                      : 'text-paper-200 hover:text-white'
                  }`}
                >
                  AR
                </button>
                <button
                  type="button"
                  disabled={switchingCamera}
                  onClick={() => handleSwitchCameraMode('selfie')}
                  className={`rounded-full px-2.5 py-1 font-semibold transition ${
                    cameraMode === 'selfie'
                      ? 'bg-copper-500 text-paper-50 shadow'
                      : 'text-paper-200 hover:text-white'
                  }`}
                >
                  Selfie
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-paper-50 ring-1 ring-white/20 backdrop-blur hover:bg-black/80"
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                if (kioskMode && onExitKiosk) {
                  void stopWebXR();
                  if (document.fullscreenElement) {
                    document.exitFullscreen().catch(() => {});
                  }
                  onExitKiosk();
                } else {
                  handleCloseAll();
                }
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-paper-50 ring-1 ring-white/20 backdrop-blur hover:bg-black/80"
              title={kioskMode ? 'Salir del modo Tablet Kiosco' : 'Salir de Realidad Aumentada'}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Optional single-line live guide announcement in Kiosk mode */}
        {kioskMode && liveAnnouncement && (
          <p className="mt-1 truncate text-[11px] text-paper-100/90 drop-shadow">
            {liveAnnouncement}
          </p>
        )}
      </div>

      {/* FLOATING BOTTOM macOS-STYLE DOCK (Ventana AR mode; SelfieMode renders its own minimal dock) */}
      {cameraMode === 'facade' && !switchingCamera && (
        <div
          data-hud-panel="true"
          onPointerDown={bumpHudActivity}
          className={`safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 px-2.5 transition-all duration-300 ease-out sm:px-4 ${
            hudVisible
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-full opacity-0'
          }`}
        >
          {/* Toast feedback above dock */}
          {toast && (
            <div className="pointer-events-none max-w-[90vw] rounded-full bg-pine-700/95 px-3.5 py-1.5 text-center text-xs font-semibold text-paper-50 shadow-xl backdrop-blur">
              {toast}
            </div>
          )}

          {/* Collapsible Fusión Popover (Portal / Opacidad / Cortina + sliders + eras) */}
          {activePanel === 'blend' && (
            <div className="max-h-[46dvh] w-full max-w-lg space-y-2.5 overflow-y-auto rounded-2xl border border-white/15 bg-ink-900/90 p-3 shadow-2xl backdrop-blur-md">
              <div className="flex items-center justify-between gap-2">
                {renderBlendModeToggle(false)}
                <span className="font-mono text-xs font-semibold text-copper-400">
                  {compareMode === 'curtain' ? `${curtainPos}%` : `${Math.round(opacity * 100)}%`}
                </span>
              </div>

              <label className="block space-y-1 text-[11px] text-paper-200">
                <div className="flex justify-between">
                  <span>{compareMode === 'curtain' ? 'Posición de cortina' : 'Opacidad histórica'}</span>
                  <span className="font-mono">
                    {compareMode === 'curtain' ? `${curtainPos}%` : `${Math.round(opacity * 100)}%`}
                  </span>
                </div>
                {compareMode === 'curtain' ? (
                  <input
                    type="range"
                    min={5}
                    max={95}
                    step={1}
                    value={curtainPos}
                    onChange={(e) => setCurtainPos(Number(e.target.value))}
                    className="editorial-range w-full"
                    aria-label="Posición de cortina antes y después"
                  />
                ) : (
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={opacity}
                    onChange={(e) => {
                      setTimeTravelPlaying(false);
                      setOpacity(Number(e.target.value));
                    }}
                    className="editorial-range w-full"
                    aria-label="Fusión entre hoy y la foto de época"
                  />
                )}
              </label>

              {compareMode === 'portal' && (
                <label className="block space-y-1 text-[11px] text-paper-200">
                  <div className="flex justify-between">
                    <span>Fundido de bordes</span>
                    <span className="font-mono">{Math.round(portalFeather * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.08}
                    max={0.48}
                    step={0.02}
                    value={portalFeather}
                    onChange={(e) => setPortalFeather(Number(e.target.value))}
                    className="editorial-range w-full"
                  />
                </label>
              )}

              {photos.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto border-t border-white/10 pt-2">
                  {photos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectEraPhoto(p, true)}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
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
            </div>
          )}

          {/* Collapsible Perspectiva Popover (Silueta, Fijar, Reset + sliders + Calibrador) */}
          {activePanel === 'perspective' && (
            <div className="max-h-[46dvh] w-full max-w-xl space-y-2.5 overflow-y-auto rounded-2xl border border-white/15 bg-ink-900/90 p-3 text-xs shadow-2xl backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 pb-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSilhouette((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                      showSilhouette ? 'bg-white/20 text-copper-400' : 'bg-white/10 text-paper-200'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Silueta
                  </button>
                  <button
                    type="button"
                    onClick={() => setSensorLocked((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                      sensorLocked ? 'bg-pine-600 text-paper-50' : 'bg-white/10 text-paper-200'
                    }`}
                  >
                    {sensorLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                    {sensorLocked ? 'Fijado' : 'Seguir'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={resetAlignment}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-paper-200 hover:bg-white/20"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restablecer
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="space-y-1">
                  <div className="flex justify-between text-paper-200">
                    <span>Zoom / Escala</span>
                    <span className="font-mono">{scale.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={2.4}
                    step={0.02}
                    value={scale}
                    onChange={(e) => setScale(Number(e.target.value))}
                    className="editorial-range w-full"
                  />
                </label>

                <label className="space-y-1">
                  <div className="flex justify-between text-paper-200">
                    <span>Rotación</span>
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
                    <span>Persp. Horiz.</span>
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
                    <span>Persp. Vert.</span>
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
                    Capturar GPS y rumbo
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

          {/* Subtle quick era chips when no popover is open */}
          {activePanel === 'none' && photos.length > 1 && (
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5">
              {photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectEraPhoto(p, true)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur transition ${
                    p.id === activePhoto.id
                      ? 'bg-copper-500 text-paper-50 shadow'
                      : 'bg-black/55 text-paper-200 ring-1 ring-white/15 hover:bg-black/75'
                  }`}
                >
                  {p.year}
                </button>
              ))}
            </div>
          )}

          {/* Compact Single-Row macOS-style Floating Dock */}
          <div className="flex w-fit max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/15 bg-ink-900/78 px-2 py-1.5 shadow-2xl backdrop-blur-md">
            {webxrSupported && !calibratorMode && (
              <button
                type="button"
                disabled={webxrStarting}
                onClick={() => void startWebXR()}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 py-2 text-xs font-bold text-paper-50 shadow hover:bg-emerald-500 disabled:opacity-60 sm:px-3"
                title="Anclar la foto histórica en el espacio 3D real con ARCore"
              >
                <Anchor className="h-3.5 w-3.5" />
                <span>{webxrStarting ? '...' : 'Anclar 3D'}</span>
              </button>
            )}

            {!calibratorMode && (
              <button
                type="button"
                onClick={recenterOnCurrentView}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition sm:px-3 ${
                  !webxrSupported && sensorActive
                    ? 'bg-emerald-600/90 font-bold text-paper-50 shadow hover:bg-emerald-500'
                    : 'bg-white/10 text-paper-100 hover:bg-white/20'
                }`}
                title="Centrar y anclar la foto histórica donde estás apuntando ahora"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span className={webxrSupported ? 'hidden sm:inline' : 'inline'}>
                  <span className="sm:hidden">Centrar</span>
                  <span className="hidden sm:inline">Centrar acá</span>
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'blend' ? 'none' : 'blend'))}
              className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition sm:px-3 ${
                activePanel === 'blend'
                  ? 'bg-copper-500 text-paper-50 shadow'
                  : 'bg-white/10 text-paper-100 hover:bg-white/20'
              }`}
              title="Mostrar controles de Portal, Opacidad, Cortina y Fundido de bordes"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Fusión</span>
            </button>

            <button
              type="button"
              onClick={() => setTimeTravelPlaying((v) => !v)}
              className={`flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold transition sm:px-3 ${
                timeTravelPlaying
                  ? 'bg-copper-500 text-paper-50 shadow'
                  : 'bg-white/10 text-paper-100 hover:bg-white/20'
              }`}
              title="Animar transición suave Hoy ↔ Época"
            >
              {timeTravelPlaying ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span className="hidden xs:inline sm:inline">
                {timeTravelPlaying ? 'Pausar' : 'Viaje'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'perspective' ? 'none' : 'perspective'))}
              className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition sm:px-3 ${
                activePanel === 'perspective'
                  ? 'bg-copper-500 text-paper-50 shadow'
                  : 'bg-white/10 text-paper-100 hover:bg-white/20'
              }`}
              title="Perspectiva, silueta guía y fijación"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Perspectiva</span>
            </button>

            <button
              type="button"
              onClick={captureSouvenirPhoto}
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-paper-50 px-3 py-2 text-xs font-bold text-ink-900 shadow hover:bg-paper-200"
              title="Guardar foto recuerdo"
            >
              <Camera className="h-3.5 w-3.5 text-copper-600" />
              <Download className="hidden h-3 w-3 sm:block" />
              <span>Foto</span>
            </button>
          </div>
        </div>
      )}

      {/* Subtle bottom handle + brief hint when HUD is hidden */}
      {!hudVisible && !webxrActive && (
        <div className="pointer-events-none fixed inset-x-0 bottom-2.5 z-30 flex flex-col items-center gap-1.5">
          {toast && (
            <div className="max-w-[90vw] rounded-full bg-pine-700/95 px-3.5 py-1.5 text-center text-xs font-semibold text-paper-50 shadow-xl backdrop-blur">
              {toast}
            </div>
          )}
          <span
            className={`rounded-full bg-black/55 px-3 py-1 text-[11px] font-medium text-paper-100 backdrop-blur transition-opacity duration-500 ${
              showTapHint ? 'opacity-90' : 'opacity-0'
            }`}
          >
            Tocá la pantalla para controles
          </span>
          <span className="h-1 w-10 rounded-full bg-white/50 shadow" />
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Eye,
  FlipHorizontal2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { Building, HistoricalPhoto } from '../types';

type VintageTone = 'auto' | 'silver1940' | 'sepia1935' | 'kodachrome58' | 'natural';

interface SelfieModeProps {
  building: Building;
  photos: HistoricalPhoto[];
  activePhoto: HistoricalPhoto;
  onSelectPhoto: (photo: HistoricalPhoto) => void;
}

interface StoredMask {
  data: Float32Array;
  w: number;
  h: number;
}

function detectBackgroundTone(img: HTMLImageElement): Exclude<VintageTone, 'auto'> {
  try {
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext('2d');
    if (!ctx) return 'sepia1935';
    ctx.drawImage(img, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let satSum = 0;
    let warmthSum = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      satSum += max === 0 ? 0 : (max - min) / max;
      warmthSum += r - b;
    }
    const avgSat = satSum / count;
    const avgWarmth = warmthSum / count;
    if (avgSat < 0.14) {
      return avgWarmth > 10 ? 'sepia1935' : 'silver1940';
    }
    return 'kodachrome58';
  } catch {
    return 'sepia1935';
  }
}

function getToneCssFilter(tone: Exclude<VintageTone, 'auto'>): string {
  switch (tone) {
    case 'silver1940':
      return 'grayscale(96%) sepia(14%) contrast(1.1) brightness(0.97)';
    case 'sepia1935':
      return 'grayscale(82%) sepia(42%) contrast(1.06) brightness(0.96)';
    case 'kodachrome58':
      return 'sepia(18%) saturate(0.82) contrast(1.08) brightness(0.97)';
    case 'natural':
    default:
      return 'none';
  }
}

function describeCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permiso de cámara bloqueado. Habilitá el acceso a la cámara en el navegador y tocá "Reintentar cámara".';
  }
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
    return 'La cámara estaba ocupada por otra pestaña o app. Tocá "Reintentar cámara".';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No detectamos una cámara activa en este equipo. Podés subir una selfie desde tu galería.';
  }
  if (name === 'SecurityError') {
    return 'El navegador requiere conexión segura (HTTPS) y abrir el sitio en Chrome o Safari.';
  }
  return 'No pudimos encender la cámara automáticamente. Tocá "Reintentar cámara" o elegí una foto de tu galería.';
}

export const SelfieMode: React.FC<SelfieModeProps> = ({
  building,
  photos,
  activePhoto,
  onSelectPhoto,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);

  // Offscreen canvases for fast mobile-safe compositing
  const personCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastLiveMaskRef = useRef<StoredMask | null>(null);
  const uploadedMaskRef = useRef<StoredMask | null>(null);
  const lastSegWallMsRef = useRef<number>(0);
  const lastSegTsRef = useRef<number>(0);
  const segFailStreakRef = useRef<number>(0);

  const segmenterRef = useRef<{
    segmentForVideo: (
      video: HTMLVideoElement,
      timestampMs: number
    ) => {
      confidenceMasks?: Array<{
        getAsFloat32Array: () => Float32Array;
        width: number;
        height: number;
      }>;
      close?: () => void;
    };
    segment: (image: HTMLImageElement) => {
      confidenceMasks?: Array<{
        getAsFloat32Array: () => Float32Array;
        width: number;
        height: number;
      }>;
      close?: () => void;
    };
    setOptions: (opts: { runningMode: 'VIDEO' | 'IMAGE' }) => Promise<void>;
    close: () => void;
  } | null>(null);
  const segmenterModeRef = useRef<'VIDEO' | 'IMAGE'>('VIDEO');

  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [cameraState, setCameraState] = useState<'starting' | 'live' | 'upload-needed'>('starting');
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string>('');
  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [mirrored, setMirrored] = useState(true);
  const [showProportionGuide, setShowProportionGuide] = useState(true);

  // Proportion & vintage tone controls
  const [personScale, setPersonScale] = useState(0.74);
  const [personX, setPersonX] = useState(0);
  const [personY, setPersonY] = useState(0.04);
  const [bgZoom, setBgZoom] = useState(1.02);
  const [toneMode, setToneMode] = useState<VintageTone>('auto');
  const [detectedTone, setDetectedTone] = useState<Exclude<VintageTone, 'auto'>>('sepia1935');
  const [hasUploadedSelfie, setHasUploadedSelfie] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  // Mutable ref so rAF loop reads latest UI sliders without restarting
  const paramsRef = useRef({
    personScale,
    personX,
    personY,
    bgZoom,
    mirrored,
    facingMode,
    effectiveTone: detectedTone as Exclude<VintageTone, 'auto'>,
  });
  paramsRef.current = {
    personScale,
    personX,
    personY,
    bgZoom,
    mirrored,
    facingMode,
    effectiveTone: toneMode === 'auto' ? detectedTone : toneMode,
  };

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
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

  // Load historical backdrop image & auto-detect archival film tone
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      bgImgRef.current = img;
      setDetectedTone(detectBackgroundTone(img));
    };
    img.src = activePhoto.imageUrl;
  }, [activePhoto.imageUrl]);

  // Initialize MediaPipe Selfie Segmenter on CPU WASM (zero WebGL crashes on mobile!)
  useEffect(() => {
    let disposed = false;

    async function initSegmenter() {
      setEngineState('loading');
      segFailStreakRef.current = 0;
      try {
        const visionMod = await import('@mediapipe/tasks-vision');
        if (disposed) return;
        const fileset = await visionMod.FilesetResolver.forVisionTasks('/mediapipe');
        if (disposed) return;

        // CPU delegate runs MediaPipe 244KB selfie_segmenter fast via WASM without risking mobile WebGL context crashes
        const seg = await visionMod.ImageSegmenter.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: '/mediapipe/selfie_segmenter.tflite',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });

        if (disposed) {
          try {
            seg.close();
          } catch {
            // ignore
          }
          return;
        }
        segmenterRef.current = seg as unknown as typeof segmenterRef.current;
        segmenterModeRef.current = 'VIDEO';
        setEngineState('ready');
      } catch (err) {
        console.warn('MediaPipe Selfie Segmenter fallback:', err);
        if (!disposed) setEngineState('fallback');
      }
    }

    initSegmenter();

    return () => {
      disposed = true;
      try {
        segmenterRef.current?.close();
      } catch {
        // ignore
      }
      segmenterRef.current = null;
      lastLiveMaskRef.current = null;
    };
  }, []);

  // Start selfie camera with mobile-safe delay, progressive constraint fallbacks & explicit metadata wait
  useEffect(() => {
    let active = true;
    lastLiveMaskRef.current = null;

    async function startCam() {
      stopCameraStream();
      setCameraErrorMsg('');

      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) {
          setCameraErrorMsg(
            'Este navegador no habilita acceso a la cámara. Probá abrir el enlace en Chrome o Safari, o subí una selfie.'
          );
          setCameraState('upload-needed');
        }
        return;
      }

      setCameraState('starting');

      // Short breathing room so Android/iOS camera HAL finishes releasing any prior track
      await new Promise((r) => setTimeout(r, 180));
      if (!active) return;

      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        },
        {
          video: { facingMode },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let acquired: MediaStream | null = null;
      let lastErr: unknown = null;

      for (let i = 0; i < attempts.length; i += 1) {
        if (!active) return;
        try {
          acquired = await navigator.mediaDevices.getUserMedia(attempts[i]);
          break;
        } catch (err) {
          lastErr = err;
          const errName = (err as { name?: string })?.name || '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            break;
          }
          if (i < attempts.length - 1) {
            await new Promise((r) => setTimeout(r, 420));
          }
        }
      }

      if (!active) {
        acquired?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!acquired) {
        setCameraErrorMsg(describeCameraError(lastErr));
        setCameraState('upload-needed');
        return;
      }

      streamRef.current = acquired;
      const video = videoRef.current;
      if (video) {
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
        video.srcObject = acquired;

        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (!done) {
              done = true;
              resolve();
            }
          };
          const timer = window.setTimeout(finish, 2500);
          const onReady = () => {
            window.clearTimeout(timer);
            finish();
          };
          if (video.readyState >= 2 && video.videoWidth > 0) {
            onReady();
          } else {
            video.addEventListener('loadeddata', onReady, { once: true });
            video.addEventListener('loadedmetadata', onReady, { once: true });
          }
          video.play().catch(() => {});
        });

        await video.play().catch(() => {});
      }

      if (active) {
        setCameraState('live');
      }
    }

    startCam();

    return () => {
      active = false;
      stopCameraStream();
    };
  }, [facingMode, cameraRetryNonce, stopCameraStream]);

  // Draw one composited frame (shared between live rAF loop, fallback soft portrait, and postcard export)
  const renderCompositeFrame = useCallback(
    (
      outCanvas: HTMLCanvasElement,
      source: HTMLVideoElement | HTMLImageElement | null,
      mask: StoredMask | null,
      includeStamp = false
    ) => {
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;
      const w = outCanvas.width;
      const h = outCanvas.height;
      const p = paramsRef.current;

      ctx.clearRect(0, 0, w, h);

      // 1. Historical photo backdrop
      const bg = bgImgRef.current;
      if (bg && bg.naturalWidth > 0) {
        const cover = Math.max(w / bg.naturalWidth, h / bg.naturalHeight) * p.bgZoom;
        const dw = bg.naturalWidth * cover;
        const dh = bg.naturalHeight * cover;
        ctx.drawImage(bg, (w - dw) / 2, (h - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = '#2A221B';
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Tourist Foreground (AI cutout when mask exists, or smooth soft-oval portrait while loading/fallback)
      if (source) {
        const rawW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
        const rawH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;

        if (rawW > 0 && rawH > 0) {
          // Downscale offscreen working canvas on live frames for smooth mobile FPS
          const maxSide = includeStamp ? 960 : 480;
          const downRatio = Math.min(1, maxSide / Math.max(rawW, rawH));
          const sw = Math.max(1, Math.round(rawW * downRatio));
          const sh = Math.max(1, Math.round(rawH * downRatio));

          if (!personCanvasRef.current) personCanvasRef.current = document.createElement('canvas');
          const pCanvas = personCanvasRef.current;
          if (pCanvas.width !== sw || pCanvas.height !== sh) {
            pCanvas.width = sw;
            pCanvas.height = sh;
          }
          const pCtx = pCanvas.getContext('2d');
          if (pCtx) {
            const shouldMirror =
              p.mirrored && p.facingMode === 'user' && source instanceof HTMLVideoElement;

            pCtx.clearRect(0, 0, sw, sh);
            pCtx.save();
            if ('filter' in pCtx) {
              pCtx.filter = getToneCssFilter(p.effectiveTone);
            }
            if (shouldMirror) {
              pCtx.translate(sw, 0);
              pCtx.scale(-1, 1);
            }
            pCtx.drawImage(source, 0, 0, sw, sh);
            pCtx.restore();

            // Subtle archival tint wash (helps Safari iOS where ctx.filter can be ignored)
            if (p.effectiveTone === 'sepia1935' || p.effectiveTone === 'silver1940') {
              pCtx.save();
              pCtx.globalCompositeOperation = 'source-atop';
              pCtx.fillStyle =
                p.effectiveTone === 'sepia1935'
                  ? 'rgba(112, 74, 34, 0.22)'
                  : 'rgba(60, 56, 50, 0.18)';
              pCtx.fillRect(0, 0, sw, sh);
              pCtx.restore();
            }

            if (mask && mask.w > 0 && mask.h > 0) {
              if (!maskCanvasRef.current) maskCanvasRef.current = document.createElement('canvas');
              const mCanvas = maskCanvasRef.current;
              if (mCanvas.width !== mask.w || mCanvas.height !== mask.h) {
                mCanvas.width = mask.w;
                mCanvas.height = mask.h;
              }
              const mCtx = mCanvas.getContext('2d');
              if (mCtx) {
                const imgData = mCtx.createImageData(mask.w, mask.h);
                const buf = imgData.data;
                const arr = mask.data;
                for (let i = 0; i < arr.length; i += 1) {
                  const t = Math.max(0, Math.min(1, (arr[i] - 0.34) / 0.36));
                  const alpha = Math.round(t * t * (3 - 2 * t) * 255);
                  const j = i * 4;
                  buf[j] = 255;
                  buf[j + 1] = 255;
                  buf[j + 2] = 255;
                  buf[j + 3] = alpha;
                }
                mCtx.putImageData(imgData, 0, 0);

                pCtx.save();
                pCtx.globalCompositeOperation = 'destination-in';
                pCtx.imageSmoothingEnabled = true;
                if (shouldMirror) {
                  pCtx.translate(sw, 0);
                  pCtx.scale(-1, 1);
                }
                pCtx.drawImage(mCanvas, 0, 0, sw, sh);
                pCtx.restore();
              }
            } else {
              // While AI model finishes loading (or in fallback mode), blend softly with a feathered portrait mask
              pCtx.save();
              pCtx.globalCompositeOperation = 'destination-in';
              const grad = pCtx.createRadialGradient(
                sw * 0.5,
                sh * 0.52,
                Math.min(sw, sh) * 0.22,
                sw * 0.5,
                sh * 0.52,
                Math.min(sw, sh) * 0.52
              );
              grad.addColorStop(0, 'rgba(255,255,255,1)');
              grad.addColorStop(0.75, 'rgba(255,255,255,0.92)');
              grad.addColorStop(1, 'rgba(255,255,255,0)');
              pCtx.fillStyle = grad;
              pCtx.fillRect(0, 0, sw, sh);
              pCtx.restore();
            }

            // Place person proportionally onto scene (anchored cleanly near lower foreground)
            const aspect = sw / sh;
            const drawH = h * p.personScale;
            const drawW = drawH * aspect;
            const dx = (w - drawW) / 2 + p.personX * w;
            const dy = h - drawH + p.personY * h;

            ctx.save();
            ctx.shadowColor = 'rgba(20, 14, 9, 0.32)';
            ctx.shadowBlur = 16;
            ctx.shadowOffsetY = 5;
            ctx.drawImage(pCanvas, dx, dy, drawW, drawH);
            ctx.restore();
          }
        }
      }

      // 3. Subtle unified archival vignette
      const rad = ctx.createRadialGradient(w / 2, h / 2, w * 0.32, w / 2, h / 2, w * 0.85);
      rad.addColorStop(0, 'rgba(0,0,0,0)');
      rad.addColorStop(1, 'rgba(26, 18, 12, 0.32)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, w, h);

      // 4. Optional vintage postcard footer stamp on download export
      if (includeStamp) {
        const barH = Math.round(h * 0.095);
        ctx.fillStyle = 'rgba(35, 28, 22, 0.86)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = '#FCF9F3';
        ctx.font = `bold ${Math.round(barH * 0.36)}px Georgia, serif`;
        ctx.fillText(`${building.name} · ${activePhoto.year}`, 28, h - barH * 0.48);
        ctx.fillStyle = '#E6B980';
        ctx.font = `600 ${Math.round(barH * 0.22)}px sans-serif`;
        ctx.fillText(`Época AR · Selfie de época (${activePhoto.eraLabel})`, 28, h - barH * 0.18);
      }
    },
    [building.name, activePhoto.year, activePhoto.eraLabel]
  );

  // Real-time mobile-friendly render loop (always draws camera; throttles AI segmentation cleanly)
  useEffect(() => {
    let rafId = 0;
    let cancelled = false;
    let lastVideoTime = -1;
    let switchingMode = false;

    const tick = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      const video = videoRef.current;
      const seg = segmenterRef.current;

      if (canvas) {
        if (hasUploadedSelfie && uploadedImgRef.current) {
          renderCompositeFrame(canvas, uploadedImgRef.current, uploadedMaskRef.current);
        } else if (
          cameraState === 'live' &&
          video &&
          video.readyState >= 2 &&
          video.videoWidth > 0
        ) {
          const nowMs = performance.now();

          if (
            seg &&
            engineState === 'ready' &&
            !switchingMode &&
            nowMs - lastSegWallMsRef.current >= 75 &&
            video.currentTime !== lastVideoTime
          ) {
            if (segmenterModeRef.current !== 'VIDEO') {
              switchingMode = true;
              seg
                .setOptions({ runningMode: 'VIDEO' })
                .then(() => {
                  segmenterModeRef.current = 'VIDEO';
                })
                .catch(() => {})
                .finally(() => {
                  switchingMode = false;
                });
            } else {
              lastVideoTime = video.currentTime;
              lastSegWallMsRef.current = nowMs;
              const segTs = Math.max(lastSegTsRef.current + 1, Math.round(nowMs));
              lastSegTsRef.current = segTs;
              try {
                const res = seg.segmentForVideo(video, segTs);
                const cm = res.confidenceMasks?.[0];
                if (cm) {
                  lastLiveMaskRef.current = {
                    data: new Float32Array(cm.getAsFloat32Array()),
                    w: cm.width,
                    h: cm.height,
                  };
                  segFailStreakRef.current = 0;
                }
                res.close?.();
              } catch {
                segFailStreakRef.current += 1;
                if (segFailStreakRef.current >= 4) {
                  setEngineState('fallback');
                }
              }
            }
          }

          // ALWAYS draw the live camera (with latest AI mask if available, or soft portrait fade while loading)
          renderCompositeFrame(canvas, video, lastLiveMaskRef.current);
        } else {
          renderCompositeFrame(canvas, null, null);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [cameraState, engineState, hasUploadedSelfie, renderCompositeFrame]);

  // Handle uploading a gallery selfie (works on desktop AND mobile)
  const handleUploadSelfie = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        uploadedImgRef.current = img;
        uploadedMaskRef.current = null;
        if (segmenterRef.current && engineState === 'ready') {
          try {
            if (segmenterModeRef.current !== 'IMAGE') {
              await segmenterRef.current.setOptions({ runningMode: 'IMAGE' });
              segmenterModeRef.current = 'IMAGE';
            }
            const res = segmenterRef.current.segment(img);
            const cm = res.confidenceMasks?.[0];
            if (cm) {
              uploadedMaskRef.current = {
                data: new Float32Array(cm.getAsFloat32Array()),
                w: cm.width,
                h: cm.height,
              };
            }
            res.close?.();
          } catch {
            // fallback without mask
          }
        }
        setHasUploadedSelfie(true);
        showNotice('Selfie integrada — arrastrá para ajustar tu posición y proporción');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  // Drag person on canvas to match architectural scale & position
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, label')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: personX,
      origY: personY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragRef.current.startX) / rect.width;
    const dy = (e.clientY - dragRef.current.startY) / rect.height;
    setPersonX(Math.max(-0.45, Math.min(0.45, Number((dragRef.current.origX + dx).toFixed(3)))));
    setPersonY(Math.max(-0.35, Math.min(0.35, Number((dragRef.current.origY + dy).toFixed(3)))));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const captureSelfiePostcard = async () => {
    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = 1080;
      exportCanvas.height = 1350;

      if (hasUploadedSelfie && uploadedImgRef.current) {
        renderCompositeFrame(exportCanvas, uploadedImgRef.current, uploadedMaskRef.current, true);
      } else if (cameraState === 'live' && videoRef.current && videoRef.current.videoWidth > 0) {
        renderCompositeFrame(exportCanvas, videoRef.current, lastLiveMaskRef.current, true);
      } else {
        renderCompositeFrame(exportCanvas, null, null, true);
      }

      const dataUrl = exportCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `epoca-ar-selfie-${building.id}-${activePhoto.year}.png`;
      link.href = dataUrl;
      link.click();
      showNotice('¡Selfie de época guardada en tu dispositivo!');
    } catch {
      showNotice('No se pudo exportar la selfie en este dispositivo.');
    }
  };

  const toneButtons: { id: VintageTone; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'silver1940', label: 'Plata 1940' },
    { id: 'sepia1935', label: 'Sepia' },
    { id: 'kodachrome58', label: 'Vintage 58' },
    { id: 'natural', label: 'Color' },
  ];

  const statusBadgeText =
    cameraState === 'starting'
      ? 'Encendiendo cámara selfie...'
      : engineState === 'loading'
        ? 'Cámara activa · Preparando recorte IA...'
        : engineState === 'ready'
          ? 'Recorte en vivo activo · Arrastrá para acomodarte'
          : 'Cámara en vivo · Modo retrato suave';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-black text-paper-50">
      {/* Rendered (non-display:none) source video so iOS Safari & Android Chrome always decode live frames */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="pointer-events-none fixed left-0 top-0 h-[2px] w-[2px] opacity-[0.001]"
      />

      {/* Interactive Selfie Compositor Stage */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-ink-900"
      >
        <canvas
          ref={canvasRef}
          width={720}
          height={900}
          className="h-full w-full object-contain"
        />

        {/* Proportion Human Silhouette Guide */}
        {showProportionGuide && (
          <svg
            viewBox="0 0 360 450"
            className="pointer-events-none absolute inset-0 h-full w-full"
            preserveAspectRatio="xMidYMid meet"
          >
            <line
              x1="24"
              y1="285"
              x2="336"
              y2="285"
              stroke="#E6B980"
              strokeWidth="1.2"
              strokeDasharray="6 6"
              strokeOpacity="0.65"
            />
            <g
              stroke="#F5E6D3"
              strokeWidth="1.8"
              strokeDasharray="6 5"
              strokeOpacity="0.65"
              fill="none"
            >
              <circle cx="180" cy="215" r="34" />
              <path d="M 96 425 C 102 325 128 282 180 282 C 232 282 258 325 264 425" />
            </g>
          </svg>
        )}

        {/* Loading / Status Badges */}
        <div className="pointer-events-none absolute left-3 right-3 top-2 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1 text-[11px] font-semibold text-paper-50 backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 text-copper-400" />
            {statusBadgeText}
          </span>

          {hasUploadedSelfie && (
            <button
              type="button"
              onClick={() => {
                setHasUploadedSelfie(false);
                uploadedImgRef.current = null;
                uploadedMaskRef.current = null;
                setCameraRetryNonce((n) => n + 1);
              }}
              className="pointer-events-auto rounded-full bg-copper-500 px-3 py-1 text-[11px] font-bold text-paper-50 shadow"
            >
              Volver a cámara en vivo
            </button>
          )}
        </div>

        {/* Camera unavailable helper with direct retry + gallery fallback */}
        {cameraState === 'upload-needed' && !hasUploadedSelfie && (
          <div className="absolute inset-x-4 top-1/2 mx-auto max-w-sm -translate-y-1/2 rounded-2xl border border-white/15 bg-black/80 p-4 text-center backdrop-blur">
            <p className="font-editorial text-lg font-bold text-paper-50">
              No se pudo encender la cámara
            </p>
            <p className="mt-1 text-xs text-paper-200">
              {cameraErrorMsg ||
                `Podés reintentar encender tu cámara selfie o elegir una foto de tu galería para integrarte dentro de ${building.name} (${activePhoto.year}).`}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setCameraRetryNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-copper-500 px-3.5 py-2 text-xs font-bold text-paper-50 hover:bg-copper-600"
              >
                <Camera className="h-4 w-4" />
                Reintentar cámara
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-bold text-paper-50 hover:bg-white/20">
                <Upload className="h-4 w-4" />
                Elegir de galería
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleUploadSelfie}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        )}

        {toast && (
          <div className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-pine-700 px-4 py-2 text-xs font-semibold text-paper-50 shadow-xl">
            {toast}
          </div>
        )}
      </div>

      {/* Selfie Controls Dock */}
      <div className="safe-bottom shrink-0 space-y-2.5 border-t border-white/10 bg-ink-900/95 px-3 pt-2.5 backdrop-blur">
        {/* Era Switcher */}
        {photos.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {photos.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPhoto(p)}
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

        {/* Proportion Scale & Background Zoom */}
        <div className="grid grid-cols-2 gap-3 text-[11px]">
          <label className="space-y-1">
            <div className="flex justify-between text-paper-200">
              <span>Tu proporción</span>
              <span className="font-mono">{Math.round(personScale * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1.35}
              step={0.02}
              value={personScale}
              onChange={(e) => setPersonScale(Number(e.target.value))}
              className="editorial-range w-full"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-paper-200">
              <span>Zoom fondo {activePhoto.year}</span>
              <span className="font-mono">{bgZoom.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.9}
              max={1.8}
              step={0.02}
              value={bgZoom}
              onChange={(e) => setBgZoom(Number(e.target.value))}
              className="editorial-range w-full"
            />
          </label>
        </div>

        {/* Vintage Tone Matching Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {toneButtons.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setToneMode(t.id)}
              className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                toneMode === t.id
                  ? 'bg-paper-50 text-ink-900'
                  : 'bg-white/10 text-paper-200 hover:bg-white/20'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Bottom Action Buttons */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowProportionGuide((v) => !v)}
              className={`rounded-xl p-2 text-xs ${
                showProportionGuide ? 'bg-white/20 text-copper-400' : 'bg-white/10 text-paper-200'
              }`}
              title="Mostrar u ocultar guía de proporción humana"
            >
              <Eye className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
              className="rounded-xl bg-white/10 p-2 text-paper-200 hover:bg-white/20"
              title="Cambiar cámara frontal / trasera"
            >
              <RefreshCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setMirrored((m) => !m)}
              className={`rounded-xl p-2 ${
                mirrored ? 'bg-white/20 text-copper-400' : 'bg-white/10 text-paper-200'
              }`}
              title="Espejar cámara"
            >
              <FlipHorizontal2 className="h-4 w-4" />
            </button>

            <label
              className="flex cursor-pointer items-center justify-center rounded-xl bg-white/10 p-2 text-paper-200 hover:bg-white/20"
              title="Subir selfie desde galería"
            >
              <Upload className="h-4 w-4" />
              <input
                type="file"
                accept="image/*"
                onChange={handleUploadSelfie}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                setPersonScale(0.74);
                setPersonX(0);
                setPersonY(0.04);
                setBgZoom(1.02);
              }}
              className="rounded-xl bg-white/10 p-2 text-paper-200 hover:bg-white/20"
              title="Restablecer encuadre"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={captureSelfiePostcard}
            className="inline-flex items-center gap-1.5 rounded-xl bg-copper-500 px-3.5 py-2 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
          >
            {cameraState === 'live' && !hasUploadedSelfie ? (
              <Camera className="h-4 w-4" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>Guardar selfie</span>
          </button>
        </div>
      </div>
    </div>
  );
};

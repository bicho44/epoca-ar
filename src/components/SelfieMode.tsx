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
      return 'grayscale(98%) sepia(14%) contrast(1.12) brightness(0.96)';
    case 'sepia1935':
      return 'grayscale(85%) sepia(42%) contrast(1.06) brightness(0.95)';
    case 'kodachrome58':
      return 'sepia(18%) saturate(0.82) contrast(1.08) brightness(0.97)';
    case 'natural':
    default:
      return 'none';
  }
}

export const SelfieMode: React.FC<SelfieModeProps> = ({
  building,
  photos,
  activePhoto,
  onSelectPhoto,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);

  // Offscreen canvases for clean soft-mask compositing
  const personCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const segmenterRef = useRef<{
    segmentForVideo: (
      video: HTMLVideoElement,
      timestampMs: number
    ) => { confidenceMasks?: Array<{ getAsFloat32Array: () => Float32Array; width: number; height: number }>; close?: () => void };
    segment: (
      image: HTMLImageElement
    ) => { confidenceMasks?: Array<{ getAsFloat32Array: () => Float32Array; width: number; height: number }>; close?: () => void };
    setOptions: (opts: { runningMode: 'VIDEO' | 'IMAGE' }) => Promise<void>;
    close: () => void;
  } | null>(null);
  const segmenterModeRef = useRef<'VIDEO' | 'IMAGE'>('VIDEO');

  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [cameraState, setCameraState] = useState<'starting' | 'live' | 'upload-needed'>('starting');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [mirrored, setMirrored] = useState(true);
  const [showProportionGuide, setShowProportionGuide] = useState(true);

  // Proportion & vintage tone controls
  const [personScale, setPersonScale] = useState(0.72);
  const [personX, setPersonX] = useState(0); // -0.45 .. 0.45 of canvas width
  const [personY, setPersonY] = useState(0.06); // vertical nudge relative to bottom edge
  const [bgZoom, setBgZoom] = useState(1.02);
  const [toneMode, setToneMode] = useState<VintageTone>('auto');
  const [detectedTone, setDetectedTone] = useState<Exclude<VintageTone, 'auto'>>('sepia1935');
  const [hasUploadedSelfie, setHasUploadedSelfie] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  // Mutable ref to pass latest UI state into requestAnimationFrame without restarting loop
  const paramsRef = useRef({
    personScale,
    personX,
    personY,
    bgZoom,
    mirrored,
    effectiveTone: detectedTone as Exclude<VintageTone, 'auto'>,
  });
  paramsRef.current = {
    personScale,
    personX,
    personY,
    bgZoom,
    mirrored,
    effectiveTone: toneMode === 'auto' ? detectedTone : toneMode,
  };

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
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

  // Initialize MediaPipe Selfie Segmenter locally (zero cloud cost!)
  useEffect(() => {
    let disposed = false;

    async function initSegmenter() {
      setEngineState('loading');
      try {
        const visionMod = await import('@mediapipe/tasks-vision');
        const fileset = await visionMod.FilesetResolver.forVisionTasks('/mediapipe');

        const createWithDelegate = async (delegate: 'GPU' | 'CPU') =>
          visionMod.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: '/mediapipe/selfie_segmenter.tflite',
              delegate,
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });

        let seg;
        try {
          seg = await createWithDelegate('GPU');
        } catch {
          seg = await createWithDelegate('CPU');
        }

        if (disposed) {
          seg.close();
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
      segmenterRef.current?.close();
      segmenterRef.current = null;
    };
  }, []);

  // Start camera stream (front selfie by default, switchable to rear)
  useEffect(() => {
    let stream: MediaStream | null = null;
    let active = true;

    async function startCam() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) setCameraState('upload-needed');
        return;
      }
      setCameraState('starting');
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('live');
      } catch {
        if (active) setCameraState('upload-needed');
      }
    }

    startCam();
    return () => {
      active = false;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [facingMode]);

  // Draw one composited frame (shared between live rAF loop and static uploaded selfie)
  const renderCompositeFrame = useCallback(
    (
      outCanvas: HTMLCanvasElement,
      source: HTMLVideoElement | HTMLImageElement | null,
      maskFloat: Float32Array | null,
      maskW: number,
      maskH: number,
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

      // 2. Segmented Tourist Foreground aligned proportionally to ground/horizon
      if (source) {
        const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
        const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;

        if (sw > 0 && sh > 0) {
          if (!personCanvasRef.current) personCanvasRef.current = document.createElement('canvas');
          const pCanvas = personCanvasRef.current;
          if (pCanvas.width !== sw || pCanvas.height !== sh) {
            pCanvas.width = sw;
            pCanvas.height = sh;
          }
          const pCtx = pCanvas.getContext('2d');
          if (pCtx) {
            pCtx.clearRect(0, 0, sw, sh);
            pCtx.save();
            pCtx.filter = getToneCssFilter(p.effectiveTone);
            if (p.mirrored && source instanceof HTMLVideoElement) {
              pCtx.translate(sw, 0);
              pCtx.scale(-1, 1);
            }
            pCtx.drawImage(source, 0, 0, sw, sh);
            pCtx.restore();

            // Apply soft feathered person confidence mask
            if (maskFloat && maskW > 0 && maskH > 0) {
              if (!maskCanvasRef.current) maskCanvasRef.current = document.createElement('canvas');
              const mCanvas = maskCanvasRef.current;
              if (mCanvas.width !== maskW || mCanvas.height !== maskH) {
                mCanvas.width = maskW;
                mCanvas.height = maskH;
              }
              const mCtx = mCanvas.getContext('2d');
              if (mCtx) {
                const imgData = mCtx.createImageData(maskW, maskH);
                const buf = imgData.data;
                for (let i = 0; i < maskFloat.length; i += 1) {
                  const raw = maskFloat[i];
                  // Smoothstep edge feathering for natural hair/shoulders
                  const t = Math.max(0, Math.min(1, (raw - 0.32) / 0.38));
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
                pCtx.filter = 'blur(1.5px)';
                if (p.mirrored && source instanceof HTMLVideoElement) {
                  pCtx.translate(sw, 0);
                  pCtx.scale(-1, 1);
                }
                pCtx.drawImage(mCanvas, 0, 0, sw, sh);
                pCtx.restore();
              }
            }

            // Place person proportionally onto scene (anchored cleanly near lower foreground)
            const aspect = sw / sh;
            const drawH = h * p.personScale;
            const drawW = drawH * aspect;
            const dx = (w - drawW) / 2 + p.personX * w;
            const dy = h - drawH + p.personY * h;

            ctx.save();
            // Subtle warm shadow behind shoulders for visual depth
            ctx.shadowColor = 'rgba(20, 14, 9, 0.35)';
            ctx.shadowBlur = 18;
            ctx.shadowOffsetY = 6;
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

  // Store last static uploaded mask so dragging/scaling an uploaded selfie stays instant at 60fps
  const uploadedMaskRef = useRef<{ data: Float32Array; w: number; h: number } | null>(null);

  // Real-time render loop
  useEffect(() => {
    let rafId = 0;
    let lastVideoTime = -1;

    const tick = async () => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      const seg = segmenterRef.current;

      if (canvas) {
        if (hasUploadedSelfie && uploadedImgRef.current) {
          renderCompositeFrame(
            canvas,
            uploadedImgRef.current,
            uploadedMaskRef.current?.data || null,
            uploadedMaskRef.current?.w || 0,
            uploadedMaskRef.current?.h || 0
          );
        } else if (
          cameraState === 'live' &&
          video &&
          video.readyState >= 2 &&
          video.videoWidth > 0
        ) {
          let maskData: Float32Array | null = null;
          let maskW = 0;
          let maskH = 0;

          if (seg && engineState === 'ready') {
            if (segmenterModeRef.current !== 'VIDEO') {
              await seg.setOptions({ runningMode: 'VIDEO' }).catch(() => {});
              segmenterModeRef.current = 'VIDEO';
            }
            if (video.currentTime !== lastVideoTime) {
              lastVideoTime = video.currentTime;
              try {
                const res = seg.segmentForVideo(video, performance.now());
                const cm = res.confidenceMasks?.[0];
                if (cm) {
                  maskData = new Float32Array(cm.getAsFloat32Array());
                  maskW = cm.width;
                  maskH = cm.height;
                }
                res.close?.();
              } catch {
                // ignore single frame error
              }
            }
          }

          if (maskData || engineState !== 'ready') {
            renderCompositeFrame(canvas, video, maskData, maskW, maskH);
          }
        } else {
          // Backdrop-only preview while awaiting camera or gallery upload
          renderCompositeFrame(canvas, null, null, 0, 0);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [cameraState, engineState, hasUploadedSelfie, renderCompositeFrame]);

  // Handle uploading a gallery selfie (works great on desktop AND mobile!)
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
        renderCompositeFrame(
          exportCanvas,
          uploadedImgRef.current,
          uploadedMaskRef.current?.data || null,
          uploadedMaskRef.current?.w || 0,
          uploadedMaskRef.current?.h || 0,
          true
        );
      } else if (cameraState === 'live' && videoRef.current && videoRef.current.videoWidth > 0) {
        let maskData: Float32Array | null = null;
        let maskW = 0;
        let maskH = 0;
        if (segmenterRef.current && engineState === 'ready') {
          if (segmenterModeRef.current !== 'VIDEO') {
            await segmenterRef.current.setOptions({ runningMode: 'VIDEO' }).catch(() => {});
            segmenterModeRef.current = 'VIDEO';
          }
          const res = segmenterRef.current.segmentForVideo(videoRef.current, performance.now());
          const cm = res.confidenceMasks?.[0];
          if (cm) {
            maskData = new Float32Array(cm.getAsFloat32Array());
            maskW = cm.width;
            maskH = cm.height;
          }
          res.close?.();
        }
        renderCompositeFrame(exportCanvas, videoRef.current, maskData, maskW, maskH, true);
      } else {
        renderCompositeFrame(exportCanvas, null, null, 0, 0, true);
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-black text-paper-50">
      {/* Hidden source video for live MediaPipe segmentation */}
      <video ref={videoRef} playsInline muted autoPlay className="hidden" />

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
            {/* Suggested horizon / sidewalk ground line */}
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
            {/* Suggested human upper-body proportion silhouette */}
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
            {engineState === 'loading'
              ? 'Preparando recorte en vivo...'
              : engineState === 'ready'
                ? 'Recorte en vivo activo · Arrastrá para acomodarte'
                : 'Modo superposición básica'}
          </span>

          {hasUploadedSelfie && (
            <button
              type="button"
              onClick={() => {
                setHasUploadedSelfie(false);
                uploadedImgRef.current = null;
                uploadedMaskRef.current = null;
              }}
              className="pointer-events-auto rounded-full bg-copper-500 px-3 py-1 text-[11px] font-bold text-paper-50 shadow"
            >
              Volver a cámara en vivo
            </button>
          )}
        </div>

        {/* Camera unavailable helper */}
        {cameraState === 'upload-needed' && !hasUploadedSelfie && (
          <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-2xl border border-white/15 bg-black/75 p-4 text-center backdrop-blur">
            <p className="font-editorial text-lg font-bold text-paper-50">
              Cámara no disponible en este equipo
            </p>
            <p className="mt-1 text-xs text-paper-200">
              Podés subir una foto o selfie de tu galería para integrarte automáticamente dentro de{' '}
              <strong>
                {building.name} ({activePhoto.year})
              </strong>
              .
            </p>
            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-copper-500 px-4 py-2 text-xs font-bold text-paper-50 hover:bg-copper-600">
              <Upload className="h-4 w-4" />
              Elegir foto / selfie
              <input type="file" accept="image/*" onChange={handleUploadSelfie} className="hidden" />
            </label>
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
              <input type="file" accept="image/*" onChange={handleUploadSelfie} className="hidden" />
            </label>

            <button
              type="button"
              onClick={() => {
                setPersonScale(0.72);
                setPersonX(0);
                setPersonY(0.06);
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
            <Camera className="h-4 w-4" />
            <Download className="h-3.5 w-3.5" />
            Sacar Selfie
          </button>
        </div>
      </div>
    </div>
  );
};

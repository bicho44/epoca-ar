// Minimal local WebXR types so TypeScript compiles cleanly without @types/webxr
interface XRSystemLike {
  isSessionSupported(mode: 'immersive-ar' | 'immersive-vr' | 'inline'): Promise<boolean>;
  requestSession(
    mode: 'immersive-ar' | 'immersive-vr' | 'inline',
    options?: Record<string, unknown>
  ): Promise<XRSessionLike>;
}

interface XRViewportLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface XRWebGLLayerLike {
  framebuffer: WebGLFramebuffer | null;
  getViewport(view: XRViewLike): XRViewportLike | null;
}

interface XRRenderStateLike {
  baseLayer?: XRWebGLLayerLike;
}

interface XRReferenceSpaceLike {
  readonly __brand?: 'XRReferenceSpace';
}

interface XRRigidTransformLike {
  matrix: Float32Array;
  inverse: { matrix: Float32Array };
}

interface XRViewLike {
  projectionMatrix: Float32Array;
  transform: XRRigidTransformLike;
}

interface XRViewerPoseLike {
  transform: XRRigidTransformLike;
  views: XRViewLike[];
}

interface XRFrameLike {
  getViewerPose(referenceSpace: XRReferenceSpaceLike): XRViewerPoseLike | null;
}

interface XRSessionLike extends EventTarget {
  renderState: XRRenderStateLike;
  updateRenderState(state: { baseLayer: XRWebGLLayerLike }): void;
  requestReferenceSpace(type: 'local' | 'local-floor' | 'viewer'): Promise<XRReferenceSpaceLike>;
  requestAnimationFrame(cb: (time: number, frame: XRFrameLike) => void): number;
  cancelAnimationFrame(handle: number): void;
  end(): Promise<void>;
}

type XRWebGLContext = (WebGLRenderingContext | WebGL2RenderingContext) & {
  makeXRCompatible?: () => Promise<void>;
};

type NavigatorWithXR = Navigator & {
  xr?: XRSystemLike;
};

type XRWebGLLayerConstructor = new (
  session: XRSessionLike,
  context: WebGLRenderingContext | WebGL2RenderingContext
) => XRWebGLLayerLike;

export type BlendMode = 'portal' | 'fade' | 'curtain';

export interface WebXRWindowParams {
  compareMode: BlendMode;
  opacity: number;
  curtainPos: number; // 0..100
  scale: number;
  offsetX: number;
  offsetY: number;
  rollDeg: number;
  skewX: number;
  skewY: number;
  portalFeather: number; // 0.08..0.48
}

export interface WebXRWindowController {
  reanchor: () => void;
  updatePhoto: (imageUrl: string) => Promise<void>;
  updateParams: (params: WebXRWindowParams) => void;
  stop: () => Promise<void>;
}

export interface StartWebXRWindowOptions {
  imageUrl: string;
  overlayRoot: HTMLElement | null;
  params: WebXRWindowParams;
  onSessionEnded: () => void;
  onError?: (msg: string) => void;
}

export type WebXRUnavailableCode = 'unsupported' | 'permission' | 'runtime';

export class WebXRUnavailableError extends Error {
  code: WebXRUnavailableCode;
  constructor(code: WebXRUnavailableCode, message: string) {
    super(message);
    this.name = 'WebXRUnavailableError';
    this.code = code;
  }
}

function classifyWebXRError(err: unknown): WebXRUnavailableError {
  const name = (err as { name?: string })?.name || '';
  const raw = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (
    name === 'NotAllowedError' ||
    name === 'SecurityError' ||
    raw.includes('permission') ||
    raw.includes('denied')
  ) {
    return new WebXRUnavailableError(
      'permission',
      'Permiso de cámara o Realidad Aumentada bloqueado en Chrome. Seguimos en modo cámara.'
    );
  }
  if (
    name === 'NotSupportedError' ||
    raw.includes('not supported') ||
    raw.includes('configuration') ||
    raw.includes('no xr') ||
    raw.includes('arcore')
  ) {
    return new WebXRUnavailableError(
      'unsupported',
      'Este dispositivo no soporta anclaje 3D (ARCore). Seguimos en modo cámara.'
    );
  }
  return new WebXRUnavailableError(
    'runtime',
    'No se pudo iniciar el anclaje 3D. Seguimos en modo cámara.'
  );
}

const VERTEX_SHADER_SRC = `
  attribute vec2 aPos;
  attribute vec2 aUv;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uProjection * uView * uModel * vec4(aPos, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SRC = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform float uOpacity;
  uniform float uCurtain;
  uniform float uFeather;
  uniform int uBlendMode;
  varying vec2 vUv;

  void main() {
    vec4 tex = texture2D(uTex, vUv);
    float edgeMask = 1.0;

    if (uBlendMode == 0) {
      // Organic elliptical portal mask with soft feathered edge
      vec2 centered = (vUv - vec2(0.5)) * vec2(1.92, 1.98);
      float dist = length(centered);
      // Subtle organic wobble so it feels like a seamless time window rather than a hard frame
      float angle = atan(centered.y, centered.x);
      float wobble = sin(angle * 3.0) * 0.025 + cos(angle * 5.0) * 0.015;
      float outer = 1.0 + wobble;
      float inner = max(0.18, outer - clamp(uFeather * 1.45, 0.16, 0.65));
      edgeMask = 1.0 - smoothstep(inner, outer, dist);
      // Extra soft horizontal/vertical clamp so image corners never clip harshly
      float rectX = smoothstep(0.0, 0.08, vUv.x) * smoothstep(0.0, 0.08, 1.0 - vUv.x);
      float rectY = smoothstep(0.0, 0.08, vUv.y) * smoothstep(0.0, 0.08, 1.0 - vUv.y);
      edgeMask *= rectX * rectY;
    } else if (uBlendMode == 1) {
      // Classic opacity with subtle 4% edge feather
      float rectX = smoothstep(0.0, 0.04, vUv.x) * smoothstep(0.0, 0.04, 1.0 - vUv.x);
      float rectY = smoothstep(0.0, 0.04, vUv.y) * smoothstep(0.0, 0.04, 1.0 - vUv.y);
      edgeMask = rectX * rectY;
    } else {
      // Split curtain (Hoy | Época) with clean soft divider line
      float split = clamp(uCurtain, 0.02, 0.98);
      float mask = 1.0 - smoothstep(split - 0.004, split + 0.004, vUv.x);
      float line = (1.0 - smoothstep(0.0, 0.006, abs(vUv.x - split))) * 0.9;
      vec3 lineColor = vec3(0.96, 0.90, 0.83);
      float a = max(mask * 0.96, line);
      vec3 col = mix(tex.rgb, lineColor, line);
      gl_FragColor = vec4(col * a, a);
      return;
    }

    float alpha = clamp(uOpacity * edgeMask * tex.a, 0.0, 1.0);
    // Warm subtle archival integration tint near outer border in portal mode
    gl_FragColor = vec4(tex.rgb * alpha, alpha);
  }
`;

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('No se pudo crear shader WebGL.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Error compilando shader';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const program = gl.createProgram();
  if (!program) throw new Error('No se pudo crear programa WebGL.');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Error enlazando shader';
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen histórica.'));
    img.src = url;
  });
}

function uploadTexture(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  texture: WebGLTexture,
  img: HTMLImageElement
): void {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
}

interface AnchorBasis {
  cx: number;
  cy: number;
  cz: number;
  xx: number;
  xy: number;
  xz: number;
  yx: number;
  yy: number;
  yz: number;
  zx: number;
  zy: number;
  zz: number;
}

const ANCHOR_DISTANCE_M = 4.5;

function computeAnchorFromViewerMatrix(m: Float32Array): AnchorBasis {
  const px = m[12];
  const py = m[13];
  const pz = m[14];

  // Viewer forward direction is -Z column of the viewer transform matrix
  const rawFx = -m[8];
  const rawFy = -m[9];
  const rawFz = -m[10];
  const fLen = Math.hypot(rawFx, rawFy, rawFz) || 1;
  const fx = rawFx / fLen;
  const fy = rawFy / fLen;
  const fz = rawFz / fLen;

  const cx = px + fx * ANCHOR_DISTANCE_M;
  const cy = py + fy * ANCHOR_DISTANCE_M;
  const cz = pz + fz * ANCHOR_DISTANCE_M;

  // Plane normal Z faces horizontally back toward the viewer, with world-up Y=(0,1,0)
  const hLen = Math.hypot(fx, fz);
  const zx = hLen > 1e-4 ? -fx / hLen : 0;
  const zy = 0;
  const zz = hLen > 1e-4 ? -fz / hLen : 1;

  // Right axis X = Y × Z = (Z.z, 0, -Z.x)
  const xx = zz;
  const xy = 0;
  const xz = -zx;

  return { cx, cy, cz, xx, xy, xz, yx: 0, yy: 1, yz: 0, zx, zy, zz };
}

/**
 * Column-major 4x4 model matrix placing the historical quad at the anchored 3D basis
 * with dynamic scale, offset, roll, and perspective skew adjustments.
 */
function buildModelMatrix(
  out: Float32Array,
  anchor: AnchorBasis,
  imageAspect: number,
  params: WebXRWindowParams
): void {
  const quadH = 3.2 * Math.max(0.35, Math.min(2.5, params.scale));
  const quadW = quadH * imageAspect;

  const radRoll = (params.rollDeg * Math.PI) / 180;
  const cosR = Math.cos(radRoll);
  const sinR = Math.sin(radRoll);

  // Subtle horizontal/vertical perspective tilt in local anchor plane
  const tiltY = (params.skewX * Math.PI) / 180;
  const tiltX = (params.skewY * Math.PI) / 180;
  const tanSkewX = Math.tan(tiltX * 0.5);
  const tanSkewY = Math.tan(tiltY * 0.5);

  // Basis columns after roll + mild skew in XY plane
  const lx0 = cosR * quadW;
  const lx1 = (sinR + tanSkewX * cosR) * quadW;
  const lx2 = -Math.sin(tiltY) * quadW * 0.35;

  const ly0 = (-sinR + tanSkewY * cosR) * quadH;
  const ly1 = cosR * quadH;
  const ly2 = Math.sin(tiltX) * quadH * 0.35;

  const localShiftX = params.offsetX * quadW;
  const localShiftY = -params.offsetY * quadH;

  // Transform local axes through anchor basis (column-major)
  out[0] = anchor.xx * lx0 + anchor.yx * lx1 + anchor.zx * lx2;
  out[1] = anchor.xy * lx0 + anchor.yy * lx1 + anchor.zy * lx2;
  out[2] = anchor.xz * lx0 + anchor.yz * lx1 + anchor.zz * lx2;
  out[3] = 0;

  out[4] = anchor.xx * ly0 + anchor.yx * ly1 + anchor.zx * ly2;
  out[5] = anchor.xy * ly0 + anchor.yy * ly1 + anchor.zy * ly2;
  out[6] = anchor.xz * ly0 + anchor.yz * ly1 + anchor.zz * ly2;
  out[7] = 0;

  out[8] = anchor.zx;
  out[9] = anchor.zy;
  out[10] = anchor.zz;
  out[11] = 0;

  out[12] = anchor.cx + anchor.xx * localShiftX + anchor.yx * localShiftY;
  out[13] = anchor.cy + anchor.xy * localShiftX + anchor.yy * localShiftY;
  out[14] = anchor.cz + anchor.xz * localShiftX + anchor.yz * localShiftY;
  out[15] = 1;
}

export async function checkWebXRArSupport(): Promise<boolean> {
  try {
    const nav = navigator as NavigatorWithXR;
    if (!nav.xr || typeof nav.xr.isSessionSupported !== 'function') return false;
    return await nav.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

/**
 * Starts an inline WebXR `immersive-ar` session anchored in 3D space (for ARCore tablets like
 * Samsung Galaxy Tab S9 in Chrome). MUST be called directly from a user gesture handler.
 */
export async function startWebXRWindowSession(
  options: StartWebXRWindowOptions
): Promise<WebXRWindowController> {
  const nav = navigator as NavigatorWithXR;
  if (!nav.xr) {
    throw new WebXRUnavailableError(
      'unsupported',
      'Este dispositivo no soporta anclaje 3D (ARCore). Seguimos en modo cámara.'
    );
  }

  const sessionOptions: Record<string, unknown> = {
    optionalFeatures: options.overlayRoot
      ? ['local', 'local-floor', 'dom-overlay']
      : ['local', 'local-floor'],
  };
  if (options.overlayRoot) {
    sessionOptions.domOverlay = { root: options.overlayRoot };
  }

  // Request session immediately to preserve the user activation gesture in Chrome Android
  let session: XRSessionLike;
  try {
    session = await nav.xr.requestSession('immersive-ar', sessionOptions);
  } catch (err) {
    throw classifyWebXRError(err);
  }

  const canvas = document.createElement('canvas');
  const gl = (canvas.getContext('webgl2', {
    xrCompatible: true,
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  }) ||
    canvas.getContext('webgl', {
      xrCompatible: true,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    })) as XRWebGLContext | null;

  if (!gl) {
    await session.end().catch(() => {});
    throw new Error('No se pudo inicializar WebGL para Realidad Aumentada 3D.');
  }

  if (typeof gl.makeXRCompatible === 'function') {
    await gl.makeXRCompatible();
  }

  const LayerCtor = (window as unknown as { XRWebGLLayer?: XRWebGLLayerConstructor }).XRWebGLLayer;
  if (!LayerCtor) {
    await session.end().catch(() => {});
    throw new Error('XRWebGLLayer no soportado en este navegador.');
  }

  const baseLayer = new LayerCtor(session, gl);
  session.updateRenderState({ baseLayer });

  let refSpace: XRReferenceSpaceLike;
  try {
    refSpace = await session.requestReferenceSpace('local');
  } catch {
    refSpace = await session.requestReferenceSpace('viewer');
  }
  const program = createProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);

  const posLoc = gl.getAttribLocation(program, 'aPos');
  const uvLoc = gl.getAttribLocation(program, 'aUv');
  const projLoc = gl.getUniformLocation(program, 'uProjection');
  const viewLoc = gl.getUniformLocation(program, 'uView');
  const modelLoc = gl.getUniformLocation(program, 'uModel');
  const texLoc = gl.getUniformLocation(program, 'uTex');
  const opacityLoc = gl.getUniformLocation(program, 'uOpacity');
  const curtainLoc = gl.getUniformLocation(program, 'uCurtain');
  const featherLoc = gl.getUniformLocation(program, 'uFeather');
  const blendModeLoc = gl.getUniformLocation(program, 'uBlendMode');

  // Unit quad (-0.5..0.5) with UVs (0..1)
  const vertices = new Float32Array([
    -0.5, -0.5, 0, 0,
     0.5, -0.5, 1, 0,
    -0.5,  0.5, 0, 1,
     0.5,  0.5, 1, 1,
  ]);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

  const texture = gl.createTexture();
  let imageReady = false;
  let imageAspect = 4 / 3;
  let currentParams: WebXRWindowParams = { ...options.params };
  let anchor: AnchorBasis | null = null;
  let needsReanchor = true;
  let ended = false;
  let rafHandle = 0;
  let activePhotoToken = 0;
  const modelMatrix = new Float32Array(16);

  const loadIntoTexture = async (url: string) => {
    const token = ++activePhotoToken;
    try {
      const img = await loadImage(url);
      if (ended || token !== activePhotoToken || !texture) return;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        imageAspect = img.naturalWidth / img.naturalHeight;
      }
      uploadTexture(gl, texture, img);
      imageReady = true;
    } catch (err) {
      if (token === activePhotoToken) {
        options.onError?.(
          err instanceof Error ? err.message : 'No se pudo cargar la foto histórica en 3D.'
        );
      }
    }
  };

  // Start loading the initial archival image into GL texture
  void loadIntoTexture(options.imageUrl);

  const cleanup = () => {
    if (ended) return;
    ended = true;
    if (rafHandle) {
      try {
        session.cancelAnimationFrame(rafHandle);
      } catch {
        // ignore
      }
      rafHandle = 0;
    }
    try {
      if (texture) gl.deleteTexture(texture);
      if (vbo) gl.deleteBuffer(vbo);
      gl.deleteProgram(program);
    } catch {
      // ignore GL disposal errors
    }
    options.onSessionEnded();
  };

  session.addEventListener('end', cleanup);

  const onXRFrame = (_time: number, frame: XRFrameLike) => {
    if (ended) return;
    rafHandle = session.requestAnimationFrame(onXRFrame);

    const pose = frame.getViewerPose(refSpace);
    const layer = session.renderState.baseLayer;
    if (!pose || !layer) return;

    if (needsReanchor || !anchor) {
      anchor = computeAnchorFromViewerMatrix(pose.transform.matrix);
      needsReanchor = false;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (!imageReady || !texture) return;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (texLoc) gl.uniform1i(texLoc, 0);

    buildModelMatrix(modelMatrix, anchor, imageAspect, currentParams);
    if (modelLoc) gl.uniformMatrix4fv(modelLoc, false, modelMatrix);

    const modeInt =
      currentParams.compareMode === 'portal' ? 0 : currentParams.compareMode === 'fade' ? 1 : 2;
    if (blendModeLoc) gl.uniform1i(blendModeLoc, modeInt);
    if (opacityLoc) gl.uniform1f(opacityLoc, currentParams.opacity);
    if (curtainLoc) gl.uniform1f(curtainLoc, currentParams.curtainPos / 100);
    if (featherLoc) gl.uniform1f(featherLoc, currentParams.portalFeather);

    for (const view of pose.views) {
      const vp = layer.getViewport(view);
      if (!vp) continue;
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      if (projLoc) gl.uniformMatrix4fv(projLoc, false, view.projectionMatrix);
      if (viewLoc) gl.uniformMatrix4fv(viewLoc, false, view.transform.inverse.matrix);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  };

  rafHandle = session.requestAnimationFrame(onXRFrame);

  return {
    reanchor: () => {
      needsReanchor = true;
    },
    updatePhoto: async (nextImageUrl: string) => {
      await loadIntoTexture(nextImageUrl);
    },
    updateParams: (nextParams: WebXRWindowParams) => {
      currentParams = { ...nextParams };
    },
    stop: async () => {
      if (!ended) {
        try {
          await session.end();
        } catch {
          cleanup();
        }
      }
    },
  };
}

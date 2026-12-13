import type { CpuDepthSample, Quaternion } from './xrDepth';

/**
 * ARCore through WebXR (Chrome for Android): an `immersive-ar` session with
 *  - depth-sensing (required, CPU path): metric depth per frame,
 *  - camera-access (optional): the camera image, copied into a canvas so the existing
 *    detector, memory and cloud capture keep working on a `<video>` fed by that canvas,
 *  - dom-overlay (optional): our own UI stays on screen during the session,
 *  - local-floor (optional): the camera's height above the floor.
 *
 * ARCore owns the camera during the session, so the app's own getUserMedia stream is stopped
 * while it runs and restarted when it ends (see runtime.ts).
 */

export interface XrPose {
  orientation: Quaternion;
  /** Height above the floor (local-floor space), or null when only `local` is available. */
  floorY: number | null;
}

export interface XrSessionCallbacks {
  /** One depth frame, at most every DEPTH_INTERVAL_MS. `portrait` describes the view. */
  onDepth(info: CpuDepthSample, portrait: boolean, pose: XrPose): void;
  /** The session ended (user pressed back, the page hid, or `end()` was called). */
  onEnd(): void;
}

export interface XrSessionOptions {
  /** Element kept visible over the camera view (the app root). */
  overlayRoot: Element;
  /** Receives the camera image (camera-access), scaled to CAMERA_LONG_EDGE. */
  cameraCanvas: HTMLCanvasElement;
  callbacks: XrSessionCallbacks;
}

const DEPTH_INTERVAL_MS = 100; // 10 Hz is plenty for walking speed; saves battery
const CAMERA_INTERVAL_MS = 66; // ~15 FPS into the canvas (the detector runs slower anyway)
const CAMERA_LONG_EDGE = 640;

/** True when this browser can run an ARCore session (Chrome for Android, ARCore device). */
export async function isXrDepthSupported(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('xr' in navigator) || !navigator.xr) return false;
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

/** Copies an XR camera texture into a 2D canvas (scaled down with a framebuffer blit). */
class CameraCopier {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly readFbo: WebGLFramebuffer | null;
  private readonly drawFbo: WebGLFramebuffer | null;
  private readonly color: WebGLRenderbuffer | null;
  private width = 0;
  private height = 0;
  private pixels = new Uint8Array(0);
  private image: ImageData | null = null;

  constructor(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement) {
    this.gl = gl;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: false });
    this.readFbo = gl.createFramebuffer();
    this.drawFbo = gl.createFramebuffer();
    this.color = gl.createRenderbuffer();
  }

  /** Copies one camera texture; the caller restores the XR layer framebuffer afterwards. */
  copy(texture: WebGLTexture, srcWidth: number, srcHeight: number): boolean {
    const { gl, ctx } = this;
    if (!ctx || !this.readFbo || !this.drawFbo || !this.color) return false;
    const scale = Math.min(1, CAMERA_LONG_EDGE / Math.max(srcWidth, srcHeight));
    const w = Math.max(1, Math.round(srcWidth * scale));
    const h = Math.max(1, Math.round(srcHeight * scale));
    if (w !== this.width || h !== this.height) this.resize(w, h);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.readFbo);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.drawFbo);
    gl.blitFramebuffer(0, 0, srcWidth, srcHeight, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.drawFbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);

    const image = this.image;
    if (!image) return false;
    // GL rows run bottom-up; canvas rows top-down.
    const row = w * 4;
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * row;
      image.data.set(this.pixels.subarray(src, src + row), y * row);
    }
    ctx.putImageData(image, 0, 0);
    return true;
  }

  private resize(w: number, h: number): void {
    const { gl } = this;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.pixels = new Uint8Array(w * h * 4);
    this.image = this.ctx ? this.ctx.createImageData(w, h) : null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.color);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.drawFbo);
    gl.framebufferRenderbuffer(
      gl.DRAW_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.RENDERBUFFER,
      this.color,
    );
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteFramebuffer(this.readFbo);
    gl.deleteFramebuffer(this.drawFbo);
    gl.deleteRenderbuffer(this.color);
  }
}

/** The frame's CPU depth, or null while depth sensing is not active yet. */
function readDepthInfo(frame: XRFrame, view: XRView): XRCPUDepthInformation | null {
  try {
    return frame.getDepthInformation(view) ?? null;
  } catch {
    return null;
  }
}

/** A running ARCore session. Create with `XrDepthSession.start()` inside a user gesture. */
export class XrDepthSession {
  private ended = false;
  private lastDepthAt = Number.NEGATIVE_INFINITY;
  private lastCameraAt = Number.NEGATIVE_INFINITY;
  /** Camera images copied so far (0 when camera-access was not granted). */
  cameraFrames = 0;

  private constructor(
    private readonly session: XRSession,
    private readonly gl: WebGL2RenderingContext,
    private readonly layer: XRWebGLLayer,
    private readonly space: XRReferenceSpace,
    private readonly floorSpace: boolean,
    private readonly binding: XRWebGLBinding | null,
    private readonly copier: CameraCopier | null,
    private readonly callbacks: XrSessionCallbacks,
  ) {}

  static async start(options: XrSessionOptions): Promise<XrDepthSession> {
    const xr = typeof navigator !== 'undefined' ? navigator.xr : undefined;
    if (!xr) throw new Error('WebXR not available');
    const session = await xr.requestSession('immersive-ar', {
      requiredFeatures: ['depth-sensing'],
      optionalFeatures: ['dom-overlay', 'camera-access', 'local-floor'],
      depthSensing: {
        usagePreference: ['cpu-optimized'],
        dataFormatPreference: ['luminance-alpha', 'float32'],
      },
      domOverlay: { root: options.overlayRoot },
    });
    try {
      const glCanvas = document.createElement('canvas');
      const gl = glCanvas.getContext('webgl2', { xrCompatible: true, alpha: true });
      if (!gl) throw new Error('WebGL2 not available');
      const layer = new XRWebGLLayer(session, gl);
      await session.updateRenderState({ baseLayer: layer });
      let space: XRReferenceSpace;
      let floorSpace = true;
      try {
        space = await session.requestReferenceSpace('local-floor');
      } catch {
        floorSpace = false;
        space = await session.requestReferenceSpace('local');
      }
      const cameraGranted = session.enabledFeatures?.includes('camera-access') ?? true;
      const binding = cameraGranted ? new XRWebGLBinding(session, gl) : null;
      const copier = binding ? new CameraCopier(gl, options.cameraCanvas) : null;
      const running = new XrDepthSession(
        session,
        gl,
        layer,
        space,
        floorSpace,
        binding,
        copier,
        options.callbacks,
      );
      running.begin();
      return running;
    } catch (err) {
      await session.end().catch(() => undefined);
      throw err;
    }
  }

  /** Ends the session (the `onEnd` callback still fires once). */
  async end(): Promise<void> {
    if (this.ended) return;
    await this.session.end().catch(() => undefined);
  }

  private begin(): void {
    this.session.addEventListener('end', () => {
      if (this.ended) return;
      this.ended = true;
      this.copier?.dispose();
      this.callbacks.onEnd();
    });
    this.session.requestAnimationFrame(this.onFrame);
  }

  private readonly onFrame = (time: number, frame: XRFrame): void => {
    if (this.ended) return;
    this.session.requestAnimationFrame(this.onFrame);
    const { gl, layer } = this;
    const pose = frame.getViewerPose(this.space);
    // Nothing of ours is drawn: keep the layer transparent over ARCore's camera background.
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const view = pose?.views[0];
    if (!pose || !view) return;

    if (
      this.binding &&
      this.copier &&
      view.camera &&
      time - this.lastCameraAt >= CAMERA_INTERVAL_MS
    ) {
      const texture = this.binding.getCameraImage(view.camera);
      if (texture && this.copier.copy(texture, view.camera.width, view.camera.height)) {
        this.lastCameraAt = time;
        this.cameraFrames++;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    }

    if (time - this.lastDepthAt < DEPTH_INTERVAL_MS) return;
    const depth = readDepthInfo(frame, view);
    if (!depth) return;
    this.lastDepthAt = time;
    const viewport = layer.getViewport(view);
    const portrait = viewport ? viewport.height > viewport.width : false;
    const { orientation, position } = pose.transform;
    this.callbacks.onDepth(depth, portrait, {
      orientation: { x: orientation.x, y: orientation.y, z: orientation.z, w: orientation.w },
      floorY: this.floorSpace ? position.y : null,
    });
  };
}

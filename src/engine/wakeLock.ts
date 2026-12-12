/**
 * Screen-off survival for the web demo (V2 spec §1.2 "screen sleeps", defect 6).
 *
 * A chest-mounted phone sleeps its screen; the browser then suspends rAF/rVFC, may end the
 * camera track and suspends the AudioContext, so hazard alerts silently stop. The Screen
 * Wake Lock keeps the screen on while the app is visible. The browser drops the lock whenever
 * the page is hidden, so it is re-acquired on `visibilitychange`, and the perception chain
 * (camera → audio → sentinel) is revived through `onResume`.
 *
 * (The native Android shell replaces this with a foreground service.)
 */

export interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

export interface WakeLockApiLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface VisibilityDocumentLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface ScreenWakeLockOptions {
  /** Defaults to navigator.wakeLock (undefined where unsupported). */
  wakeLock?: WakeLockApiLike | null;
  /** Defaults to the global document. */
  document?: VisibilityDocumentLike | null;
  /** Runs each time the page becomes visible again while enabled. */
  onResume?: () => void | Promise<void>;
  /** Lock held / lost, for the HUD. */
  onChange?: (held: boolean) => void;
}

function defaultWakeLock(): WakeLockApiLike | null {
  if (typeof navigator === 'undefined') return null;
  const api = (navigator as { wakeLock?: WakeLockApiLike }).wakeLock;
  return api && typeof api.request === 'function' ? api : null;
}

function defaultDocument(): VisibilityDocumentLike | null {
  return typeof document === 'undefined' ? null : document;
}

export class ScreenWakeLock {
  private readonly api: WakeLockApiLike | null;
  private readonly doc: VisibilityDocumentLike | null;
  private readonly opts: ScreenWakeLockOptions;
  private sentinel: WakeLockSentinelLike | null = null;
  private pending: Promise<boolean> | null = null;
  private enabled = false;

  constructor(options: ScreenWakeLockOptions = {}) {
    this.opts = options;
    this.api = options.wakeLock === undefined ? defaultWakeLock() : options.wakeLock;
    this.doc = options.document === undefined ? defaultDocument() : options.document;
  }

  isSupported(): boolean {
    return this.api !== null;
  }

  isHeld(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Starts holding the lock and watching visibility. Resolves true if the lock is held. */
  enable(): Promise<boolean> {
    if (!this.enabled) {
      this.enabled = true;
      this.doc?.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    return this.acquire();
  }

  /** Releases the lock and stops watching visibility. */
  async disable(): Promise<void> {
    if (this.enabled) {
      this.enabled = false;
      this.doc?.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel && !sentinel.released) await sentinel.release().catch(() => undefined);
  }

  /**
   * Requests the lock if enabled, visible and not already held. Safe to call repeatedly
   * (e.g. again inside a user gesture, which some browsers require). Never throws.
   */
  acquire(): Promise<boolean> {
    if (!this.enabled || !this.api) return Promise.resolve(false);
    if (this.isHeld()) return Promise.resolve(true);
    if (this.doc && this.doc.visibilityState !== 'visible') return Promise.resolve(false);
    this.pending ??= this.request(this.api).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async request(api: WakeLockApiLike): Promise<boolean> {
    try {
      const sentinel = await api.request('screen');
      if (!this.enabled) {
        await sentinel.release().catch(() => undefined);
        return false;
      }
      this.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) this.sentinel = null;
        this.opts.onChange?.(false);
      });
      this.opts.onChange?.(true);
      return true;
    } catch {
      // NotAllowedError: page hidden, battery saver, or a permissions policy.
      return false;
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (!this.enabled || this.doc?.visibilityState !== 'visible') return;
    void this.acquire();
    const onResume = this.opts.onResume;
    if (onResume) {
      void Promise.resolve()
        .then(() => onResume())
        .catch((error: unknown) => {
          console.error('[WakeLock] resume failed:', error);
        });
    }
  };
}

/** The steps the runtime takes when the page becomes visible again. */
export interface ResumeSteps {
  /** True if the camera track is still live (and the video is playing again). */
  ensureCameraPlaying: () => Promise<boolean>;
  /** Re-opens the camera after the track died. */
  restartCamera: () => Promise<void>;
  /** Re-resumes the (suspended) AudioContext so alarm tones can sound. */
  resumeAudio: () => Promise<void> | void;
  /** Re-arms the vision scheduler (its rVFC/rAF callbacks may never fire again otherwise). */
  restartSentinel: () => void;
}

export interface ResumeReport {
  cameraRestarted: boolean;
  cameraFailed: boolean;
}

/**
 * Revives the perception chain in a fixed order: camera first (the sentinel needs live
 * frames), then audio, then the sentinel. A camera failure is reported, not thrown, and the
 * remaining steps still run, so alarms work for whatever the camera does deliver.
 */
export async function resumePerception(steps: ResumeSteps): Promise<ResumeReport> {
  const report: ResumeReport = { cameraRestarted: false, cameraFailed: false };
  try {
    if (!(await steps.ensureCameraPlaying())) {
      await steps.restartCamera();
      report.cameraRestarted = true;
    }
  } catch (error) {
    console.error('[WakeLock] camera restart failed:', error);
    report.cameraFailed = true;
  }
  try {
    await steps.resumeAudio();
  } catch (error) {
    console.error('[WakeLock] audio resume failed:', error);
  }
  steps.restartSentinel();
  return report;
}

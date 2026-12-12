import { DRISHTI_CONFIG } from '../../config/constants';

export type CameraErrorCode = 'PERMISSION_DENIED' | 'NO_CAMERA' | 'INSECURE_CONTEXT' | 'UNKNOWN';

export class CameraError extends Error {
  constructor(
    readonly code: CameraErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CameraError';
  }
}

function mapMediaError(error: unknown): CameraError {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return new CameraError('PERMISSION_DENIED', error.message);
    }
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
      return new CameraError('NO_CAMERA', error.message);
    }
  }
  return new CameraError('UNKNOWN', error instanceof Error ? error.message : String(error));
}

/**
 * Constraint ladder, most to least specific. All values are `ideal` so a capable browser
 * never rejects step 1; the later steps cover old WebViews that throw OverconstrainedError
 * on unknown keys, laptops without a rear camera, and browsers that only accept `true`.
 */
export function cameraConstraintLadder(): MediaStreamConstraints[] {
  const V = DRISHTI_CONFIG.VISION;
  return [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: V.CAMERA_IDEAL_WIDTH },
        height: { ideal: V.CAMERA_IDEAL_HEIGHT },
        frameRate: { ideal: V.CAMERA_IDEAL_FRAME_RATE, max: 30 },
      },
    },
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: V.FRAME_WIDTH },
        height: { ideal: V.FRAME_HEIGHT },
      },
    },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];
}

/** Errors that mean "try a looser constraint set" rather than "give up". */
function isRetryableMediaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  return (
    error.name === 'OverconstrainedError' ||
    error.name === 'NotFoundError' ||
    error.name === 'NotReadableError' ||
    error.name === 'AbortError' ||
    error.name === 'TypeError'
  );
}

/**
 * Requests the rear camera at 1280×720, walking the constraint ladder on retryable
 * failures. Permission/security errors stop immediately (retrying would re-prompt).
 */
export async function requestCameraStream(
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>,
): Promise<MediaStream> {
  let lastError: unknown = null;
  for (const constraints of cameraConstraintLadder()) {
    try {
      return await mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      if (!isRetryableMediaError(error)) break;
    }
  }
  throw mapMediaError(lastError);
}

/**
 * Rear-camera MediaStream capture bound to a <video> element.
 * The privacy curtain disables the video track: the browser delivers black frames,
 * the camera indicator may stay on, and the stream resumes instantly without re-prompting.
 */
export class CameraController {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private curtain = false;

  async start(video: HTMLVideoElement): Promise<void> {
    if (!window.isSecureContext) {
      throw new CameraError('INSECURE_CONTEXT', 'Camera requires HTTPS or localhost');
    }
    // mediaDevices is undefined on insecure origins and some embedded webviews.
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.getUserMedia !== 'function') {
      throw new CameraError('NO_CAMERA', 'getUserMedia is not available');
    }
    this.stop();
    this.stream = await requestCameraStream(mediaDevices);
    video.muted = true;
    video.playsInline = true;
    video.srcObject = this.stream;
    this.video = video;
    this.applyCurtain();
    await video.play();
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => {
      t.stop();
    });
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
  }

  isActive(): boolean {
    return this.stream?.getVideoTracks().some((t) => t.readyState === 'live') ?? false;
  }

  /**
   * Resume check after the page was hidden: false if the track died (the caller restarts the
   * camera); otherwise un-pauses the <video> (iOS pauses it in the background).
   */
  async ensurePlaying(): Promise<boolean> {
    const video = this.video;
    if (!this.isActive() || !video) return false;
    if (video.paused) await video.play().catch(() => undefined);
    return true;
  }

  setCurtain(enabled: boolean): void {
    this.curtain = enabled;
    this.applyCurtain();
  }

  isCurtainEnabled(): boolean {
    return this.curtain;
  }

  private applyCurtain(): void {
    this.stream?.getVideoTracks().forEach((t) => {
      t.enabled = !this.curtain;
    });
  }
}

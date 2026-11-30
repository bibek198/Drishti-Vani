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
    try {
      this.stream = await mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: DRISHTI_CONFIG.VISION.FRAME_WIDTH },
          height: { ideal: DRISHTI_CONFIG.VISION.FRAME_HEIGHT },
          frameRate: { ideal: 15, max: 30 },
        },
      });
    } catch (error) {
      throw mapMediaError(error);
    }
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

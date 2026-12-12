import { describe, expect, it } from 'vitest';
import { cameraConstraintLadder, CameraError, requestCameraStream } from './camera';

const stream = { id: 'stream' } as unknown as MediaStream;

function fakeDevices(failures: Array<string | null>) {
  const requested: MediaStreamConstraints[] = [];
  return {
    requested,
    getUserMedia: (c?: MediaStreamConstraints) => {
      requested.push(c ?? {});
      const failure = failures[requested.length - 1];
      return failure ? Promise.reject(new DOMException('fail', failure)) : Promise.resolve(stream);
    },
  };
}

describe('requestCameraStream', () => {
  it('asks for the rear camera at 1280×720 first', async () => {
    const devices = fakeDevices([null]);
    await expect(requestCameraStream(devices)).resolves.toBe(stream);
    expect(devices.requested).toHaveLength(1);
    expect(devices.requested[0]).toEqual(cameraConstraintLadder()[0]);
    const video = devices.requested[0]?.video as MediaTrackConstraints;
    expect(video.width).toEqual({ ideal: 1280 });
    expect(video.height).toEqual({ ideal: 720 });
    expect(video.facingMode).toEqual({ ideal: 'environment' });
  });

  it('falls back through looser constraints on OverconstrainedError / NotFoundError', async () => {
    const devices = fakeDevices(['OverconstrainedError', 'NotFoundError', null]);
    await expect(requestCameraStream(devices)).resolves.toBe(stream);
    expect(devices.requested).toHaveLength(3);
  });

  it('stops immediately on permission denial', async () => {
    const devices = fakeDevices(['NotAllowedError', null]);
    await expect(requestCameraStream(devices)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(devices.requested).toHaveLength(1);
  });

  it('reports NO_CAMERA when every step fails', async () => {
    const devices = fakeDevices([
      'NotFoundError',
      'NotFoundError',
      'NotFoundError',
      'NotFoundError',
    ]);
    const error: unknown = await requestCameraStream(devices).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CameraError);
    expect((error as CameraError).code).toBe('NO_CAMERA');
    expect(devices.requested).toHaveLength(cameraConstraintLadder().length);
  });
});

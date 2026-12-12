/**
 * Depth worker entry: Depth-Anything-V2-Small on onnxruntime-web, off the main thread so it
 * never delays detection. All logic lives in DepthWorkerCore (tested with a fake session).
 */
import { createOrtAdapters } from './ortSession';
import type { DepthRequest, DepthResponse } from './protocol';
import { DepthWorkerCore } from './workerCore';

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<DepthRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const ort = createOrtAdapters();

let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;

function readPixels(bitmap: ImageBitmap, width: number, height: number): Uint8ClampedArray {
  if (!canvas || canvas.width !== width || canvas.height !== height) {
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!context) throw new Error('OffscreenCanvas 2D is not available');
  context.drawImage(bitmap, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

const core = new DepthWorkerCore({
  loadSession: ort.loadSession,
  makeInput: ort.makeInput,
  readPixels,
  post: (message: DepthResponse, transfer?: Transferable[]) => {
    scope.postMessage(message, transfer ?? []);
  },
});

scope.onmessage = (event) => {
  void core.handle(event.data);
};

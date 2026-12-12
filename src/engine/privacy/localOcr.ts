/**
 * Local OCR for the pre-upload ID-document check (tesseract.js, English + Hindi). Text and
 * pixels never leave the device: tesseract.js downloads its worker, WASM core and language
 * data once (from the jsDelivr CDN by default; browsers cache them), and recognition runs in
 * a Web Worker on the phone.
 *
 * Verified API (tesseract.js 7.0.0):
 *   `createWorker(langs, oem?, options?) → Promise<Worker>`
 *   `worker.recognize(image) → Promise<{ data: { text } }>`, `worker.terminate()`.
 *   `image` may be a data URL string, an image, a canvas or a video element.
 *
 * Latency estimate on a mid-range phone: first use downloads ~6 MB (WASM core + eng + hin
 * traineddata) and initialises in ~1.5–3 s; afterwards one 640×480 frame takes ~0.8–2.5 s.
 * It only runs for reading / document questions (see shouldScreenForDocuments).
 *
 * Production: self-host the assets (`workerPath`, `corePath`, `langPath`) so the app does
 * not depend on a third-party CDN; set VITE_OCR_LANG_PATH etc. (see OCR_ASSET_OPTIONS).
 */

export const OCR_LANGUAGES = ['eng', 'hin'] as const;
export const OCR_TIMEOUT_MS = 8_000;

interface OcrWorker {
  recognize(image: string): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}

/** Optional self-hosted asset locations (unset = tesseract.js defaults). */
function assetOptions(): Record<string, string> {
  const env = import.meta.env as Record<string, string | undefined>;
  const out: Record<string, string> = {};
  if (env.VITE_OCR_WORKER_PATH) out.workerPath = env.VITE_OCR_WORKER_PATH;
  if (env.VITE_OCR_CORE_PATH) out.corePath = env.VITE_OCR_CORE_PATH;
  if (env.VITE_OCR_LANG_PATH) out.langPath = env.VITE_OCR_LANG_PATH;
  return out;
}

let workerPromise: Promise<OcrWorker> | null = null;

function getWorker(): Promise<OcrWorker> {
  workerPromise ??= import('tesseract.js')
    .then(async (mod) => {
      const tesseract = mod.default;
      const worker = await tesseract.createWorker([...OCR_LANGUAGES], undefined, assetOptions());
      return worker;
    })
    .catch((error: unknown) => {
      workerPromise = null; // retry on the next query
      throw error;
    });
  return workerPromise;
}

/** Drops the worker (after a timeout it may be stuck on a huge job). */
async function resetWorker(): Promise<void> {
  const pending = workerPromise;
  workerPromise = null;
  try {
    await (await pending)?.terminate();
  } catch {
    // already gone
  }
}

/**
 * Recognises text in a JPEG data URL on the device. Rejects on load failure, timeout or
 * abort; the caller treats any rejection as "could not check" and does not upload.
 */
export async function recognizeTextLocally(
  imageDataUrl: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? OCR_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      void resetWorker();
      reject(new Error('OCR timed out'));
    }, timeoutMs);
    onAbort = () => {
      reject(new Error('OCR aborted'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    if (options.signal?.aborted) throw new Error('OCR aborted');
    const run = getWorker().then((worker) => worker.recognize(imageDataUrl));
    const result = await Promise.race([run, guard]);
    return result.data.text;
  } finally {
    clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
  }
}

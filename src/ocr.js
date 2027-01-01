// Client-side OCR with tesseract.js, fully bundled (worker, core WASM, and
// English traineddata are served from ocr/ in this repo — no CDN, works
// offline after first load). The screenshot never leaves the browser.
import { createWorker } from "tesseract.js";

let workerPromise = null;

function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = createWorker("eng", 1, {
      workerPath: `${import.meta.env.BASE_URL}ocr/worker.min.js`,
      corePath: `${import.meta.env.BASE_URL}ocr/tesseract-core-simd-lstm.wasm.js`,
      langPath: `${import.meta.env.BASE_URL}ocr`,
      gzip: true,
      logger: (m) => { if (onProgress && m.status === "recognizing text") onProgress(m.progress); },
    });
  }
  return workerPromise;
}

/** ocrImage(source, onProgress) -> {text, confidence} */
export async function ocrImage(source, onProgress) {
  const worker = await getWorker(onProgress);
  const { data } = await worker.recognize(source);
  return { text: data.text, confidence: data.confidence };
}

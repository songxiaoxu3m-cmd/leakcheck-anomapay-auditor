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

/** ocrImage(source, onProgress) -> {text, confidence, words}
 *  words: [{text, confidence, bbox:{x0,y0,x1,y1}}] in image pixels, used to
 *  draw finding overlay boxes over the exact leaked pixels. */
export async function ocrImage(source, onProgress) {
  const worker = await getWorker(onProgress);
  // tesseract.js v6 returns only `text` by default; word bounding boxes live
  // in the `blocks` output (blocks > paragraphs > lines > words).
  const { data } = await worker.recognize(source, {}, { text: true, blocks: true });
  const words = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const w of line.words || []) {
          words.push({ text: w.text, confidence: w.confidence, bbox: w.bbox });
        }
      }
    }
  }
  return { text: data.text, confidence: data.confidence, words };
}

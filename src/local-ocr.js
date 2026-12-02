import Tesseract from '../node_modules/tesseract.js/dist/tesseract.esm.min.js';

const { createWorker } = Tesseract;
import { generateThumbnail } from './image-pipeline.js';

export async function recognizeLabel(photo, language, onProgress, options = {}) {
  const response = await fetch(options.source || photo.src);
  if (!response.ok) throw new Error('无法读取展签照片');
  const input = await generateThumbnail(await response.blob(), 1800, { preprocess: options.preprocess !== false });
  const inputUrl = URL.createObjectURL(input.thumbnail);
  let worker;
  try {
    worker = await createWorker(language.split('+'), 1, {
      workerPath: '/node_modules/tesseract.js/dist/worker.min.js',
      corePath: '/node_modules/tesseract.js-core',
      langPath: '/ocr-data',
      logger: (message) => onProgress?.(message),
    });
    const result = await worker.recognize(inputUrl);
    return {
      text: result.data.text.trim(),
      confidence: result.data.confidence,
      language,
      engine: 'tesseract.js',
    };
  } finally {
    URL.revokeObjectURL(inputUrl);
    if (worker) await worker.terminate();
  }
}

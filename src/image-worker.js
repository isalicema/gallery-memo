import { applyOcrPreprocess, applyTonalAdjustments } from './pixel-processing.js';

self.onmessage = async (event) => {
  const { id, blob, maxDimension = 640, preprocess = false, tonal = null } = event.data;
  try {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    if (preprocess) applyOcrPreprocess(context, width, height);
    if (tonal) applyTonalAdjustments(context, width, height, tonal);
    const thumbnail = await canvas.convertToBlob({ type: 'image/webp', quality: .84 });
    bitmap.close();
    self.postMessage({ id, thumbnail, width, height, source: 'worker' });
  } catch (error) {
    self.postMessage({ id, error: error.message || '图片解码失败' });
  }
};

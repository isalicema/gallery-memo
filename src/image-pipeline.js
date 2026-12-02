import { applyOcrPreprocess, applyTonalAdjustments } from './pixel-processing.js';

function mainThreadThumbnail(blob, maxDimension, preprocess, tonal) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = async () => {
      const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
      if (preprocess) applyOcrPreprocess(context, width, height);
      if (tonal) applyTonalAdjustments(context, width, height, tonal);
      canvas.toBlob((thumbnail) => {
        URL.revokeObjectURL(url);
        if (thumbnail) resolve({ thumbnail, width, height, source: 'main' });
        else reject(new Error('缩略图生成失败'));
      }, 'image/webp', .84);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解码'));
    };
    image.src = url;
  });
}

function workerThumbnail(blob, maxDimension, preprocess, tonal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./image-worker.js', import.meta.url), { type: 'module' });
    const id = crypto.randomUUID();
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error('缩略图处理超时'));
    }, 30000);
    worker.onmessage = (event) => {
      clearTimeout(timeout);
      worker.terminate();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data);
    };
    worker.onerror = (error) => {
      clearTimeout(timeout);
      worker.terminate();
      reject(new Error(error.message || 'Worker 图片处理失败'));
    };
    worker.postMessage({ id, blob, maxDimension, preprocess, tonal });
  });
}

export async function generateThumbnail(blob, maxDimension = 640, options = {}) {
  const { preprocess = false, tonal = null } = options;
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await workerThumbnail(blob, maxDimension, preprocess, tonal);
    } catch (error) {
      return mainThreadThumbnail(blob, maxDimension, preprocess, tonal);
    }
  }
  return mainThreadThumbnail(blob, maxDimension, preprocess, tonal);
}

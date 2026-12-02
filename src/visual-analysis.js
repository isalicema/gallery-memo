import { computeVisualFeatures } from './visual-features.js';

let worker;
const pending = new Map();

function mainThreadAnalysis(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, 96, 96);
      URL.revokeObjectURL(url);
      resolve(computeVisualFeatures(context, 96, 96));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解码，未生成视觉建议'));
    };
    image.src = url;
  });
}

function visualWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./visual-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (event) => {
    const request = pending.get(event.data.id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(event.data.id);
    if (event.data.error) request.reject(new Error(event.data.error));
    else request.resolve(event.data.features);
  };
  worker.onerror = (error) => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(new Error(error.message || '视觉 Worker 启动失败'));
    }
    pending.clear();
    worker.terminate();
    worker = null;
  };
  return worker;
}

export async function analyzePhoto(blob) {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return mainThreadAnalysis(blob);
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error('视觉分析超时'));
    }, 20000);
    pending.set(id, { resolve, reject, timeout });
    visualWorker().postMessage({ id, blob });
  });
}

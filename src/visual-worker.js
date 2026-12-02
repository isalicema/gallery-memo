import { computeVisualFeatures } from './visual-features.js';
import '../node_modules/@techstark/opencv-js/dist/opencv.js';

self.onmessage = async (event) => {
  const { id, blob } = event.data;
  try {
    const cv = await self.cv;
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const canvas = new OffscreenCanvas(320, 320);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, 320, 320);
    bitmap.close();
    const imageData = context.getImageData(0, 0, 320, 320);
    const rgba = cv.matFromImageData(imageData);
    const gray = new cv.Mat();
    const mask = new cv.Mat();
    const keypoints = new cv.KeyPointVector();
    const descriptors = new cv.Mat();
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    const orb = new cv.ORB(350);
    orb.detectAndCompute(gray, mask, keypoints, descriptors);
    const points = [];
    for (let index = 0; index < keypoints.size(); index += 1) {
      const point = keypoints.get(index);
      const position = point.pt || point;
      points.push({ x: position.x / 320, y: position.y / 320, size: point.size });
    }
    const features = {
      ...computeVisualFeatures(context, 320, 320),
      orb: { points, descriptors: [...descriptors.data], columns: descriptors.cols },
    };
    rgba.delete();
    gray.delete();
    mask.delete();
    keypoints.delete();
    descriptors.delete();
    orb.delete();
    self.postMessage({ id, features });
  } catch (error) {
    self.postMessage({ id, error: error.message || '视觉分析失败' });
  }
};

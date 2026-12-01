export function clonePoints(points) {
  return points.map((point) => ({ ...point }));
}

export function scalePoints(points, factor) {
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 });
  return points.map((point) => ({
    x: Math.max(0, Math.min(100, center.x + (point.x - center.x) * factor)),
    y: Math.max(0, Math.min(100, center.y + (point.y - center.y) * factor)),
  }));
}

function fullFrame() {
  return [{ x: 2, y: 2 }, { x: 98, y: 2 }, { x: 98, y: 98 }, { x: 2, y: 98 }];
}

function fitLine(points) {
  if (points.length < 3) return null;
  const meanX = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  let numerator = 0;
  let denominator = 0;
  points.forEach(([x, y]) => {
    numerator += (x - meanX) * (y - meanY);
    denominator += (x - meanX) ** 2;
  });
  if (Math.abs(denominator) < 1e-6) return null;
  const slope = numerator / denominator;
  return { slope, intercept: meanY - slope * meanX };
}

function intersect(vertical, horizontal) {
  const x = (vertical.slope * horizontal.intercept + vertical.intercept) / (1 - vertical.slope * horizontal.slope);
  return { x, y: horizontal.slope * x + horizontal.intercept };
}

function normalizePoints(points, width, height) {
  return points.map((point) => ({
    x: Math.max(0, Math.min(100, point.x / width * 100)),
    y: Math.max(0, Math.min(100, point.y / height * 100)),
  }));
}

function boundsPoints(bounds) {
  return [
    { x: bounds.left, y: bounds.top },
    { x: bounds.right, y: bounds.top },
    { x: bounds.right, y: bounds.bottom },
    { x: bounds.left, y: bounds.bottom },
  ];
}

function estimateQuad(members, width, height, bounds) {
  const leftRows = Array.from({ length: height }, () => []);
  const rightRows = Array.from({ length: height }, () => []);
  const topColumns = Array.from({ length: width }, () => []);
  const bottomColumns = Array.from({ length: width }, () => []);
  members.forEach((index) => {
    const x = index % width;
    const y = Math.floor(index / width);
    leftRows[y].push(x);
    rightRows[y].push(x);
    topColumns[x].push(y);
    bottomColumns[x].push(y);
  });
  const verticalSamples = (rows, start, end, pick) => rows.slice(start, end).map((values, offset) => values.length ? [start + offset, pick(values)] : null).filter(Boolean);
  const horizontalSamples = (columns, start, end, pick) => columns.slice(start, end).map((values, offset) => values.length ? [start + offset, pick(values)] : null).filter(Boolean);
  const insetY = Math.max(1, Math.round((bounds.bottom - bounds.top) * .15));
  const insetX = Math.max(1, Math.round((bounds.right - bounds.left) * .15));
  const left = fitLine(verticalSamples(leftRows, bounds.top + insetY, bounds.bottom - insetY, (values) => Math.min(...values)));
  const right = fitLine(verticalSamples(rightRows, bounds.top + insetY, bounds.bottom - insetY, (values) => Math.max(...values)));
  const top = fitLine(horizontalSamples(topColumns, bounds.left + insetX, bounds.right - insetX, (values) => Math.min(...values)));
  const bottom = fitLine(horizontalSamples(bottomColumns, bounds.left + insetX, bounds.right - insetX, (values) => Math.max(...values)));
  if (!left || !right || !top || !bottom) return boundsPoints(bounds);
  const corners = [intersect(left, top), intersect(right, top), intersect(right, bottom), intersect(left, bottom)];
  const valid = corners.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= -width * .1 && point.x <= width * 1.1 && point.y >= -height * .1 && point.y <= height * 1.1);
  return valid ? corners : boundsPoints(bounds);
}

export async function detectArtworkFrames(image) {
  const scale = Math.min(1, 180 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(32, Math.round(image.naturalWidth * scale));
  const height = Math.max(32, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  const border = [];
  const borderSize = Math.max(2, Math.round(Math.min(width, height) * .05));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < borderSize || y < borderSize || x >= width - borderSize || y >= height - borderSize) {
        const index = (y * width + x) * 4;
        border.push([data[index], data[index + 1], data[index + 2]]);
      }
    }
  }
  const background = [0, 1, 2].map((channel) => {
    const values = border.map((pixel) => pixel[channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
  const borderVariation = border.reduce((sum, pixel) => sum + Math.hypot(...pixel.map((value, channel) => value - background[channel])), 0) / border.length;
  const threshold = Math.max(38, borderVariation + 30);
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const distance = Math.hypot(data[offset] - background[0], data[offset + 1] - background[1], data[offset + 2] - background[2]);
    mask[index] = distance > threshold ? 1 : 0;
  }
  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let largest = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue;
    let stackSize = 0;
    stack[stackSize++] = start;
    visited[start] = 1;
    const members = [];
    while (stackSize) {
      const index = stack[--stackSize];
      members.push(index);
      const x = index % width;
      const y = Math.floor(index / width);
      const neighbors = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
      neighbors.forEach((neighbor) => {
        if (neighbor >= 0 && mask[neighbor] && !visited[neighbor]) {
          visited[neighbor] = 1;
          stack[stackSize++] = neighbor;
        }
      });
    }
    if (members.length > largest.length) largest = members;
  }
  const fallback = () => {
    const framePoints = fullFrame();
    return { framePoints, artPoints: clonePoints(framePoints), detection: 'fallback' };
  };
  if (largest.length < width * height * .07) return fallback();
  const bounds = { left: width, top: height, right: 0, bottom: 0 };
  largest.forEach((index) => {
    const x = index % width;
    const y = Math.floor(index / width);
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  });
  const boundsWidth = bounds.right - bounds.left;
  const boundsHeight = bounds.bottom - bounds.top;
  if (boundsWidth < width * .1 || boundsHeight < height * .1) return fallback();
  if (boundsWidth > width * .97 && boundsHeight > height * .97) return fallback();
  const quad = estimateQuad(largest, width, height, bounds);
  const framePoints = normalizePoints(quad, width, height);
  return { framePoints, artPoints: scalePoints(framePoints, .96), detection: 'auto' };
}

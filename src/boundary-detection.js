export function clonePoints(points) {
  return points.map((point) => ({ ...point }));
}

export function isOrderedQuad(points, aspectRatio = 1) {
  if (!Array.isArray(points) || points.length !== 4 || ![...points].every((point) => point && [point.x, point.y].every((value) => (
    Number.isFinite(value) && value >= 0 && value <= 100
  )))) return false;

  const edges = points.map((point, index) => {
    const next = points[(index + 1) % 4];
    return { x: next.x - point.x, y: next.y - point.y };
  });
  // Each turn must stay clockwise and nondegenerate in image coordinates.
  if (!edges.every((edge, index) => {
    const next = edges[(index + 1) % 4];
    return edge.x * next.y - edge.y * next.x > 1;
  })) return false;

  const rightX = (edges[0].x - edges[2].x) * aspectRatio;
  const rightY = edges[0].y - edges[2].y;
  const downX = (edges[1].x - edges[3].x) * aspectRatio;
  const downY = edges[1].y - edges[3].y;
  const rightLength = Math.hypot(rightX, rightY);
  const downLength = Math.hypot(downX, downY);
  // A cyclic shift can still be convex. Prefer the starting corner that best matches right and down.
  const upright = rightX / rightLength + downY / downLength;
  const sideways = downX / downLength - rightY / rightLength;
  return upright > Math.abs(sideways);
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

function largestRegion(distances, width, height, threshold) {
  const visited = new Uint8Array(distances.length);
  const stack = new Int32Array(distances.length);
  let largest = [];
  for (let start = 0; start < distances.length; start += 1) {
    if (distances[start] <= threshold || visited[start]) continue;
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
        if (neighbor >= 0 && distances[neighbor] > threshold && !visited[neighbor]) {
          visited[neighbor] = 1;
          stack[stackSize++] = neighbor;
        }
      });
    }
    if (members.length > largest.length) largest = members;
  }
  return largest;
}

function outlineFromRegion(region, width, height) {
  if (region.length < width * height * .07) return null;
  const bounds = { left: width, top: height, right: 0, bottom: 0 };
  region.forEach((index) => {
    const x = index % width;
    const y = Math.floor(index / width);
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  });
  const boundsWidth = bounds.right - bounds.left;
  const boundsHeight = bounds.bottom - bounds.top;
  if (boundsWidth < width * .1 || boundsHeight < height * .1) return null;
  if (boundsWidth > width * .97 && boundsHeight > height * .97) return null;
  return estimateQuad(region, width, height, bounds);
}

function median(values) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function edgeContrast({ data, width, height }, x, y, nx, ny, offset, radius) {
  const indexAt = (shift) => {
    const px = Math.round(x + nx * shift);
    const py = Math.round(y + ny * shift);
    return px < 0 || px >= width || py < 0 || py >= height ? -1 : (py * width + px) * 4;
  };
  const outside = indexAt(offset - radius);
  const inside = indexAt(offset + radius);
  if (outside < 0 || inside < 0) return 0;
  return Math.hypot(data[inside] - data[outside], data[inside + 1] - data[outside + 1], data[inside + 2] - data[outside + 2]);
}

function findEdge(image, start, end, minOffset, maxOffset, radius = 2) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const nx = -dy / length;
  const ny = dx / length;
  // The median of the middle of each side discounts corner shadows and small patches of texture.
  let best = { score: -Infinity };
  for (let offset = minOffset; offset <= maxOffset; offset += 1) {
    const strength = median(Array.from({ length: 13 }, (_, index) => {
      const t = (index + 3) / 18;
      return edgeContrast(image, start.x + dx * t, start.y + dy * t, nx, ny, offset, radius);
    }));
    const score = strength - .6 * Math.abs(offset);
    if (score > best.score) best = { score, strength, offset, x: start.x + nx * offset, y: start.y + ny * offset, dx, dy, length };
  }
  return best;
}

function intersectEdges(edges) {
  return edges.map((edge, index) => {
    const prev = edges[(index + 3) % 4];
    const denominator = prev.dx * edge.dy - prev.dy * edge.dx;
    const t = ((edge.x - prev.x) * edge.dy - (edge.y - prev.y) * edge.dx) / denominator;
    return { x: prev.x + t * prev.dx, y: prev.y + t * prev.dy };
  });
}

function supportedOutline(image, candidate) {
  if (!candidate) return null;
  const normalize = (points) => normalizePoints(points, image.width, image.height);
  const aspect = image.width / image.height;
  if (!isOrderedQuad(normalize(candidate), aspect)) return null;
  const edges = candidate.map((start, index) => findEdge(image, start, candidate[(index + 1) % 4], -4, 4));
  if (edges.some((edge) => edge.strength < 11)) return null;
  const outline = intersectEdges(edges);
  const points = normalize(outline);
  if (!isOrderedQuad(points, aspect)) return null;
  // Rank by the weakest side so a strong shadow on one edge cannot dominate the score.
  return { outline, points, score: Math.min(...edges.map((edge) => edge.score)), edges };
}

function findInnerOutline(image, outer) {
  const shortest = Math.min(...outer.edges.map((edge) => edge.length));
  const minInset = Math.max(3, Math.round(shortest * .015));
  const maxInset = Math.round(shortest * .18);
  if (maxInset < minInset) return null;
  const edges = outer.outline.map((start, index) => findEdge(image, start, outer.outline[(index + 1) % 4], minInset, maxInset, 1));
  if (edges.some((edge, index) => edge.strength < Math.max(14, outer.edges[index].strength * .18))) return null;
  const insets = edges.map((edge) => edge.offset);
  if (Math.max(...insets) > Math.min(...insets) * 3) return null;
  const points = normalizePoints(intersectEdges(edges), image.width, image.height);
  return isOrderedQuad(points, image.width / image.height) ? points : null;
}

export async function detectArtworkFrames(image) {
  const scale = Math.min(1, 280 / Math.max(image.naturalWidth, image.naturalHeight));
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
      if (x < borderSize || y < borderSize || x >= width - borderSize || y >= height - borderSize) border.push((y * width + x) * 4);
    }
  }
  const [red, green, blue] = [0, 1, 2].map((channel) => median(border.map((offset) => data[offset + channel])));
  const distances = new Float32Array(width * height);
  for (let index = 0; index < distances.length; index += 1) {
    const offset = index * 4;
    distances[index] = Math.hypot(data[offset] - red, data[offset + 1] - green, data[offset + 2] - blue);
  }
  const variation = median(border.map((offset) => distances[offset / 4]));
  const raster = { data, width, height };
  const [strong, soft] = [Math.max(38, variation + 30), Math.max(10, variation + 8)].map((threshold) => (
    supportedOutline(raster, outlineFromRegion(largestRegion(distances, width, height, threshold), width, height))
  ));
  // A pale frame can have weaker contrast than its artwork. Prefer it when the inner edges also match the stronger outline.
  const softInner = soft && findInnerOutline(raster, soft);
  const nested = strong && softInner && softInner.every((point, index) => (
    Math.hypot(point.x - strong.points[index].x, point.y - strong.points[index].y) < 3
  ));
  const outer = nested || (soft && (!strong || soft.score > strong.score)) ? soft : strong;
  if (!outer) {
    const framePoints = fullFrame();
    return { framePoints, artPoints: clonePoints(framePoints), detection: 'fallback' };
  }
  const inner = outer === soft ? softInner : findInnerOutline(raster, outer);
  return { framePoints: outer.points, artPoints: inner || clonePoints(outer.points), detection: 'auto', separateFrame: Boolean(inner) };
}

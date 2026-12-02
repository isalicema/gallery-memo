function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

export function computeVisualFeatures(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height);
  const count = width * height;
  const gray = new Float32Array(count);
  const histogram = new Float32Array(216);
  let saturationSum = 0;
  let neutralBright = 0;
  let dark = 0;
  for (let index = 0; index < count; index += 1) {
    const offset = index * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    gray[index] = r * .2126 + g * .7152 + b * .0722;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    saturationSum += (max - min) / 255;
    if (min > 155 && max - min < 45) neutralBright += 1;
    if (gray[index] < 90) dark += 1;
    const bin = Math.min(5, r * 6 >> 8) * 36 + Math.min(5, g * 6 >> 8) * 6 + Math.min(5, b * 6 >> 8);
    histogram[bin] += 1;
  }
  for (let index = 0; index < histogram.length; index += 1) histogram[index] /= count;

  const aHash = [];
  for (let blockY = 0; blockY < 8; blockY += 1) {
    for (let blockX = 0; blockX < 8; blockX += 1) {
      let sum = 0;
      let samples = 0;
      const startX = Math.floor(blockX * width / 8);
      const endX = Math.max(startX + 1, Math.floor((blockX + 1) * width / 8));
      const startY = Math.floor(blockY * height / 8);
      const endY = Math.max(startY + 1, Math.floor((blockY + 1) * height / 8));
      for (let y = startY; y < endY; y += 1) {
        for (let x = startX; x < endX; x += 1) {
          sum += gray[y * width + x];
          samples += 1;
        }
      }
      aHash.push(sum / samples);
    }
  }
  const average = aHash.reduce((sum, value) => sum + value, 0) / aHash.length;
  const aBits = aHash.map((value) => value >= average ? 1 : 0);
  const dBits = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const row = Math.min(height - 1, Math.round((y + .5) * height / 8));
      const left = Math.min(width - 1, Math.round((x + .5) * width / 9));
      const right = Math.min(width - 1, Math.round((x + 1.5) * width / 9));
      dBits.push(gray[row * width + right] >= gray[row * width + left] ? 1 : 0);
    }
  }

  let edges = 0;
  let centerEdges = 0;
  let centerSaturation = 0;
  let centerSamples = 0;
  let textRows = 0;
  for (let y = 1; y < height - 1; y += 1) {
    let transitions = 0;
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const gradient = Math.abs(gray[index - 1] - gray[index + 1]) + Math.abs(gray[index - width] - gray[index + width]);
      if (gradient > 65) {
        edges += 1;
        if (x > width * .12 && x < width * .88 && y > height * .12 && y < height * .88) centerEdges += 1;
      }
      if (Math.abs(gray[index] - gray[index - 1]) > 45) transitions += 1;
    }
    if (transitions >= 5 && transitions < width * .7) textRows += 1;
  }
  for (let y = Math.floor(height * .12); y < height * .88; y += 1) {
    for (let x = Math.floor(width * .12); x < width * .88; x += 1) {
      const offset = (y * width + x) * 4;
      centerSaturation += (Math.max(data[offset], data[offset + 1], data[offset + 2]) - Math.min(data[offset], data[offset + 1], data[offset + 2])) / 255;
      centerSamples += 1;
    }
  }
  const neutralRatio = neutralBright / count;
  const darkRatio = dark / count;
  const textRowRatio = textRows / height;
  const meanSaturation = saturationSum / count;
  const edgeRatio = edges / count;
  const labelScore = clamp(neutralRatio * .85 + textRowRatio * .75 + Math.min(.18, darkRatio * 1.4) - meanSaturation * .28);
  const labelCandidate = neutralRatio > .34 && darkRatio > .004 && edgeRatio < .065 && textRowRatio < .36;
  const subjectScore = clamp(.35 + centerEdges / Math.max(1, centerSamples) * 1.4 + centerSaturation / Math.max(1, centerSamples) * .35);
  return {
    histogram: [...histogram],
    aBits,
    dBits,
    labelScore,
    labelCandidate,
    subjectScore,
    edgeRatio,
    neutralRatio,
    textRowRatio,
  };
}

function hashSimilarity(left, right) {
  let same = 0;
  for (let index = 0; index < left.length; index += 1) if (left[index] === right[index]) same += 1;
  return same / left.length;
}

export function visualSimilarity(left, right) {
  let color = 0;
  for (let index = 0; index < left.histogram.length; index += 1) {
    color += Math.min(left.histogram[index], right.histogram[index]);
  }
  const average = hashSimilarity(left.aBits, right.aBits);
  const difference = hashSimilarity(left.dBits, right.dBits);
  return { score: color * .6 + average * .15 + difference * .25, color, average, difference };
}

const BYTE_BITS = Uint8Array.from({ length: 256 }, (_, value) => value.toString(2).split('0').join('').length);

function descriptorDistance(left, right, leftOffset, rightOffset, columns) {
  let distance = 0;
  for (let column = 0; column < columns; column += 1) {
    distance += BYTE_BITS[left[leftOffset + column] ^ right[rightOffset + column]];
  }
  return distance;
}

function matchedCoverage(matches, leftOrb, rightOrb) {
  if (matches.length < 2) return 0;
  const area = (points) => {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  };
  return Math.sqrt(area(matches.map((match) => leftOrb.points[match.leftIndex])) * area(matches.map((match) => rightOrb.points[match.rightIndex])));
}

function geometricMatches(matches, leftOrb, rightOrb) {
  let best = [];
  for (let first = 0; first < matches.length; first += 1) {
    for (let second = first + 1; second < matches.length; second += 1) {
      const leftA = leftOrb.points[matches[first].leftIndex];
      const leftB = leftOrb.points[matches[second].leftIndex];
      const rightA = rightOrb.points[matches[first].rightIndex];
      const rightB = rightOrb.points[matches[second].rightIndex];
      const leftX = leftB.x - leftA.x;
      const leftY = leftB.y - leftA.y;
      const rightX = rightB.x - rightA.x;
      const rightY = rightB.y - rightA.y;
      const leftLength = Math.hypot(leftX, leftY);
      const rightLength = Math.hypot(rightX, rightY);
      if (leftLength < .015 || rightLength < .015) continue;
      const scale = rightLength / leftLength;
      if (scale < .18 || scale > 5.5) continue;
      const divisor = leftLength * leftLength;
      const a = (rightX * leftX + rightY * leftY) / divisor;
      const b = (rightY * leftX - rightX * leftY) / divisor;
      const inliers = matches.filter((match) => {
        const left = leftOrb.points[match.leftIndex];
        const right = rightOrb.points[match.rightIndex];
        const x = left.x - leftA.x;
        const y = left.y - leftA.y;
        const predictedX = rightA.x + a * x - b * y;
        const predictedY = rightA.y + b * x + a * y;
        return Math.hypot(right.x - predictedX, right.y - predictedY) <= .04;
      });
      if (inliers.length > best.length) best = inliers;
    }
  }
  return best;
}

export function orbSimilarity(left, right) {
  if (!left?.orb?.points.length || !right?.orb?.points.length) return { score: 0, good: 0, coverage: 0 };
  const leftOrb = left.orb;
  const rightOrb = right.orb;
  const columns = leftOrb.columns;
  if (!columns || columns !== rightOrb.columns) return { score: 0, good: 0, coverage: 0 };
  const leftCount = Math.floor(leftOrb.descriptors.length / columns);
  const rightCount = Math.floor(rightOrb.descriptors.length / columns);
  const forward = [];
  for (let leftIndex = 0; leftIndex < leftCount; leftIndex += 1) {
    let best = 256;
    let second = 256;
    let bestIndex = -1;
    for (let rightIndex = 0; rightIndex < rightCount; rightIndex += 1) {
      const distance = descriptorDistance(leftOrb.descriptors, rightOrb.descriptors, leftIndex * columns, rightIndex * columns, columns);
      if (distance < best) {
        second = best;
        best = distance;
        bestIndex = rightIndex;
      } else if (distance < second) second = distance;
    }
    if (bestIndex >= 0 && best <= 55 && best < second * .78) forward.push({ leftIndex, rightIndex: bestIndex, distance: best });
  }
  const matches = [];
  for (const match of forward) {
    let best = 256;
    let bestIndex = -1;
    for (let leftIndex = 0; leftIndex < leftCount; leftIndex += 1) {
      const distance = descriptorDistance(leftOrb.descriptors, rightOrb.descriptors, leftIndex * columns, match.rightIndex * columns, columns);
      if (distance < best) {
        best = distance;
        bestIndex = leftIndex;
      }
    }
    if (bestIndex === match.leftIndex) matches.push(match);
  }
  const inlierMatches = geometricMatches(matches, leftOrb, rightOrb);
  const coverage = matchedCoverage(inlierMatches, leftOrb, rightOrb);
  return {
    score: clamp(inlierMatches.length / 40) * .8 + clamp(coverage / .25) * .2,
    good: matches.length,
    inliers: inlierMatches.length,
    inlierRatio: matches.length ? inlierMatches.length / matches.length : 0,
    coverage,
  };
}

function roleSuggestion(photo, role, confidence, reason) {
  return {
    role,
    confidence: Math.round(clamp(confidence) * 100),
    reason,
    previousRole: photo.role,
    status: 'pending',
  };
}

export function createVisualPlan(groups) {
  const roles = {};
  for (const group of groups) {
    const photos = group.photos.filter((photo) => photo.visualFeatures);
    const labels = photos.filter((photo) => photo.role !== 'label' && photo.visualFeatures.textValidated)
      .sort((a, b) => b.visualFeatures.textLength - a.visualFeatures.textLength);
    const label = photos.find((photo) => photo.role === 'label') || labels[0];
    if (label) {
      roles[label.id] = roleSuggestion(label, 'label', Math.max(.6, Math.min(.98, .55 + label.visualFeatures.textLength / 180)), '本地 OCR 确认存在展签文字，并结合明度与版面线索');
    }
    const subjects = photos.filter((photo) => photo !== label);
    const subject = subjects.sort((a, b) => b.visualFeatures.subjectScore - a.visualFeatures.subjectScore)[0];
    if (subject) {
      roles[subject.id] = roleSuggestion(subject, 'subject', .55 + subject.visualFeatures.subjectScore * .4, '主体占据画面中心且视觉信息最集中');
    }
    for (const photo of subjects) {
      if (photo === subject) continue;
      roles[photo.id] = roleSuggestion(photo, 'context', .55 + (1 - photo.visualFeatures.subjectScore) * .35, '与同组主体共享线索，但构图更偏现场环境');
    }
  }

  const candidates = [];
  for (let leftIndex = 0; leftIndex < groups.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < groups.length; rightIndex += 1) {
      const left = groups[leftIndex];
      const right = groups[rightIndex];
      let best = null;
      for (const leftPhoto of left.photos) {
        if (!leftPhoto.visualFeatures || leftPhoto.role === 'label' || roles[leftPhoto.id]?.role === 'label') continue;
        for (const rightPhoto of right.photos) {
          if (!rightPhoto.visualFeatures || rightPhoto.role === 'label' || roles[rightPhoto.id]?.role === 'label') continue;
          const localAvailable = !!(leftPhoto.visualFeatures.orb && rightPhoto.visualFeatures.orb);
          const local = orbSimilarity(leftPhoto.visualFeatures, rightPhoto.visualFeatures);
          const global = visualSimilarity(leftPhoto.visualFeatures, rightPhoto.visualFeatures);
          const similarity = { ...global, ...local, localAvailable, score: localAvailable ? local.score : global.score };
          if (!best || similarity.score > best.score) best = { ...similarity, leftPhoto, rightPhoto };
        }
      }
      const localMatch = best?.inliers >= 10 && best.inlierRatio >= .35 && best.coverage >= .14;
      const fallbackMatch = best && !best.localAvailable && best.score >= .82 && best.color >= .78 && best.difference >= .55;
      if (best && (localMatch || fallbackMatch)) {
        candidates.push({
          id: `${left.id}::${right.id}`,
          sourceId: left.id,
          targetId: right.id,
          confidence: best.inliers ? Math.min(99, Math.round(55 + best.inliers * 1.5)) : Math.round(best.score * 100),
          status: 'pending',
          reason: best.inliers
            ? `几何一致对应 ${best.inliers} 点 · 画面覆盖 ${Math.round(best.coverage * 100)}%`
            : `颜色 ${Math.round(best.color * 100)}% · 结构 ${Math.round(best.difference * 100)}%`,
        });
      }
    }
  }
  candidates.sort((a, b) => b.confidence - a.confidence);
  const used = new Set();
  const merges = candidates.filter((candidate) => {
    if (used.has(candidate.sourceId) || used.has(candidate.targetId)) return false;
    used.add(candidate.sourceId);
    used.add(candidate.targetId);
    return true;
  });
  return { roles, merges };
}

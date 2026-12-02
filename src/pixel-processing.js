export function applyOcrPreprocess(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  const histogram = new Uint32Array(256);
  const grayscale = new Uint8ClampedArray(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const value = Math.round(data[offset] * .2126 + data[offset + 1] * .7152 + data[offset + 2] * .0722);
    grayscale[index] = value;
    histogram[value] += 1;
  }
  const lowTarget = width * height * .02;
  const highTarget = width * height * .98;
  let cumulative = 0;
  let low = 0;
  let high = 255;
  for (let value = 0; value < 256; value += 1) {
    cumulative += histogram[value];
    if (cumulative >= lowTarget) { low = value; break; }
  }
  cumulative = 0;
  for (let value = 0; value < 256; value += 1) {
    cumulative += histogram[value];
    if (cumulative >= highTarget) { high = value; break; }
  }
  const range = Math.max(20, high - low);
  for (let index = 0; index < width * height; index += 1) {
    const value = Math.max(0, Math.min(255, Math.round((grayscale[index] - low) * 235 / range + 10)));
    const offset = index * 4;
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
  }
  context.putImageData(image, 0, 0);
}

export function applyTonalAdjustments(context, width, height, adjustments) {
  const brightness = (adjustments.brightness ?? 100) / 100;
  const exposure = 2 ** (adjustments.exposure ?? 0);
  const contrast = (adjustments.contrast ?? 100) / 100;
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  for (let index = 0; index < data.length; index += 4) {
    data[index] = Math.max(0, Math.min(255, (data[index] * brightness * exposure - 128) * contrast + 128));
    data[index + 1] = Math.max(0, Math.min(255, (data[index + 1] * brightness * exposure - 128) * contrast + 128));
    data[index + 2] = Math.max(0, Math.min(255, (data[index + 2] * brightness * exposure - 128) * contrast + 128));
  }
  context.putImageData(image, 0, 0);
}

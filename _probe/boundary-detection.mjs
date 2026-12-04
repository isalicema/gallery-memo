import assert from 'node:assert/strict';

export async function checkBoundaryDetection(page) {
  const result = await page.evaluate(async () => {
    const { detectArtworkFrames, isOrderedQuad } = await import('./src/boundary-detection.js');
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    const outer = [[.20, .17], [.80, .21], [.78, .84], [.22, .81]];
    const inner = [[.25, .24], [.75, .278], [.733, .77], [.266, .745]];
    const fill = (corners, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      corners.forEach(([x, y], index) => ctx[index === 0 ? 'moveTo' : 'lineTo'](x * canvas.width, y * canvas.height));
      ctx.closePath();
      ctx.fill();
    };
    const detect = async () => {
      const image = new Image();
      image.src = canvas.toDataURL();
      await image.decode();
      return detectArtworkFrames(image);
    };
    const error = (points, target) => Math.max(...points.map((point, index) => (
      Math.hypot(point.x - target[index][0] * 100, point.y - target[index][1] * 100)
    )));

    ctx.fillStyle = '#dedbd7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    fill(outer, '#cecac4');
    const lowContrast = await detect();

    ctx.fillStyle = '#dedbd7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    fill(outer, '#524436');
    fill(inner, '#9bafa9');
    const framed = await detect();

    ctx.fillStyle = '#dedbd7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    fill(outer, '#cecac4');
    fill(inner, '#524436');
    const paleFrame = await detect();

    const gradient = ctx.createLinearGradient(0, 0, canvas.width, 0);
    gradient.addColorStop(0, '#bdb9b4');
    gradient.addColorStop(1, '#e5e2dc');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const uncertain = await detect();

    const corners = outer.map(([x, y]) => ({ x: x * 100, y: y * 100 }));
    return {
      accepted: isOrderedQuad(corners),
      invalidOrdersAccepted: [[2, 3, 0, 1], [1, 2, 3, 0], [3, 0, 1, 2], [0, 2, 1, 3], [0, 3, 2, 1], [0, 1, 1, 3]]
        .filter((order) => isOrderedQuad(order.map((index) => corners[index]))),
      lowContrast: { detection: lowContrast.detection, error: error(lowContrast.framePoints, outer), art: lowContrast.artPoints, frame: lowContrast.framePoints },
      framed: { separateFrame: framed.separateFrame, outerError: error(framed.framePoints, outer), innerError: error(framed.artPoints, inner) },
      paleFrame: { separateFrame: paleFrame.separateFrame, outerError: error(paleFrame.framePoints, outer), innerError: error(paleFrame.artPoints, inner) },
      uncertain: { detection: uncertain.detection, art: uncertain.artPoints, frame: uncertain.framePoints },
    };
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.invalidOrdersAccepted, []);
  assert.equal(result.lowContrast.detection, 'auto', JSON.stringify(result.lowContrast));
  assert.ok(result.lowContrast.error < 2, JSON.stringify(result.lowContrast));
  assert.deepEqual(result.lowContrast.art, result.lowContrast.frame);
  assert.equal(result.framed.separateFrame, true, JSON.stringify(result.framed));
  assert.ok(result.framed.outerError < 2 && result.framed.innerError < 3, JSON.stringify(result.framed));
  assert.equal(result.paleFrame.separateFrame, true, JSON.stringify(result.paleFrame));
  assert.ok(result.paleFrame.outerError < 2 && result.paleFrame.innerError < 3, JSON.stringify(result.paleFrame));
  assert.equal(result.uncertain.detection, 'fallback');
  assert.deepEqual(result.uncertain.art, result.uncertain.frame);
}

const browserFiles = [
  'fflate/esm/browser.js',
  'exifr/dist/full.esm.mjs',
  'heic-to/dist/heic-to.js',
  '@techstark/opencv-js/dist/opencv.js',
  'tesseract.js/dist/tesseract.esm.min.js',
  'tesseract.js/dist/worker.min.js',
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((variant) => `tesseract.js-core/tesseract-core-${variant}.wasm.js`),
];

export const runtimeFiles = new Map([
  ...browserFiles.map((file) => [`vendor/${file}`, `node_modules/${file}`]),
  ...['chi_sim', 'eng', 'hye', 'rus'].map((language) => [
    `ocr-data/${language}.traineddata.gz`,
    `node_modules/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`,
  ]),
]);

export const runtimeLicenses = [
  'fflate/LICENSE', 'exifr/LICENSE', 'heic-to/LICENSE', '@techstark/opencv-js/LICENSE',
  'tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE',
];

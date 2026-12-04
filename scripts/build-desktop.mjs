import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeFiles, runtimeLicenses } from './runtime-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'dist');
const marker = '// Gallery Memo desktop build\n';
const assets = [
  'favicon-museum.svg', 'app-icons/museum-192.png', 'app-icons/museum-512.png',
  'cliff-walk.jpg', 'japanese-bridge.jpg', 'self-portrait.jpg', 'stacks-of-wheat.jpg', 'the-bedroom.jpg', 'water-lilies.jpg',
  'fonts/notoserifsc.woff2', 'fonts/plusjakartasans.woff2', 'fonts/spacegrotesk.woff2',
];
const fontLicenses = ['notoserifsc', 'plusjakartasans', 'spacegrotesk'];
const sources = await readdir(join(root, 'src'), { withFileTypes: true });
const appFiles = [
  'gallery-memo.js', 'gallery-memo.css', 'museum-theme.css',
  ...assets.map((asset) => `assets/${asset}`),
  ...sources.filter((file) => file.isFile() && file.name.endsWith('.js')).map((file) => `src/${file.name}`),
];
const registry = new Map([
  ...appFiles.map((file) => [file, file]),
  ...runtimeFiles,
  ['manifest.webmanifest', 'scripts/desktop.webmanifest'],
  ['register-desktop.js', 'scripts/register-desktop.js'],
]);
const licenseFiles = [
  ['LICENSE', 'LICENSE'],
  ['NOTICE', 'NOTICE'],
  ...fontLicenses.map((font) => [`assets/fonts/${font}-OFL.txt`, `assets/fonts/${font}-OFL.txt`]),
  ...runtimeLicenses.map((license) => [`vendor/${license}`, `node_modules/${license}`]),
];

const present = await lstat(destination).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (present) {
  const isBuild = present.isDirectory() && (await readFile(join(destination, 'pwa-sw.js'), 'utf8').catch(() => '')).startsWith(marker);
  if (!isBuild) throw new Error('dist/ 已存在且不是看展备忘录构建目录。');
}

const scratch = await mkdtemp(join(root, '.gallery-memo-build-'));
const output = join(scratch, 'site');
const previous = join(scratch, 'previous');
let keepScratch = false;
try {
  await mkdir(output);
  for (const [file, source] of [...registry, ...licenseFiles]) {
    const filePath = join(output, file);
    await mkdir(dirname(filePath), { recursive: true });
    await copyFile(join(root, source), filePath);
  }

  const html = await readFile(join(root, 'index.html'), 'utf8');
  const links = [
    '  <link rel="manifest" href="./manifest.webmanifest">',
    '  <link rel="apple-touch-icon" href="./assets/app-icons/museum-192.png">',
    '  <script type="module" src="./register-desktop.js"></script>',
  ];
  await writeFile(join(output, 'index.html'), html.replace('</head>', [...links, '</head>'].join('\n')));

  const files = ['index.html', ...registry.keys()].sort();
  const worker = await readFile(join(root, 'scripts/desktop-service-worker.js'), 'utf8');
  const hash = createHash('sha256').update(worker);
  let bytes = 0;
  for (const file of files) {
    const contents = await readFile(join(output, file));
    bytes += contents.length;
    hash.update(file).update(createHash('sha256').update(contents).digest());
  }
  const version = hash.digest('hex');
  await writeFile(join(output, 'pwa-sw.js'), `${marker}const build = ${JSON.stringify({ version, files })};\n${worker}`);

  if (present) await rename(destination, previous);
  try {
    await rename(output, destination);
  } catch (error) {
    if (present) {
      keepScratch = true;
      await rename(previous, destination);
      keepScratch = false;
    }
    throw error;
  }
  console.log(`dist/ · ${files.length} offline resources · ${(bytes / 1024 ** 2).toFixed(1)} MiB · ${version.slice(0, 12)}`);
} finally {
  if (!keepScratch) await rm(scratch, { recursive: true, force: true });
}

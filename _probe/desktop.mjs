import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));
const ORIGINAL = fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url));
const [desktop = 'http://127.0.0.1:4175/', development = 'http://127.0.0.1:4174/'] = process.argv.slice(2);
const sourceTitle = '桌面版备份迁移测试';
const scratch = await mkdtemp(join(tmpdir(), 'gallery-memo-desktop-'));
const backup = join(scratch, 'source-library.zip');
const originalHash = createHash('sha256').update(await readFile(ORIGINAL)).digest('hex');
const errors = [];
let context;
let commands;
let manifestId;

async function turnOffHttpCache(page) {
  const session = await context.newCDPSession(page);
  await session.send('Network.setCacheDisabled', { cacheDisabled: true });
  return session;
}

async function exportDevelopmentLibrary() {
  const page = await context.newPage();
  await turnOffHttpCache(page);
  await page.goto(development);
  await page.locator('.main-nav [data-action="organizer"]').click();
  await page.locator('.work-group').first().waitFor();
  await page.locator('#fileInput').setInputFiles(ORIGINAL);
  await page.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor();
  await page.locator('[data-role="subject"]').click();
  await page.locator('[data-ocr-field="title"]').fill(sourceTitle);
  await page.locator('#correctButton').click();
  await page.locator('#applyCorrection').click();
  await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
  await page.locator('#saveWorksButton').click();
  await page.locator('#confirmSaveWorksButton').click();
  await page.locator('[data-work-id="W-007"]').waitFor();
  await page.locator('#saveStatus').filter({ hasText: /^已保存到此浏览器$/ }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportButton').click()]);
  await download.saveAs(backup);
  await page.close();
}

async function launchInstalledApp() {
  const [page] = await Promise.all([
    context.waitForEvent('page'),
    commands.send('PWA.launch', { manifestId }),
  ]);
  await turnOffHttpCache(page);
  await page.locator('.artwork-card').first().waitFor();
  assert.equal(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches), true);
  return page;
}

try {
  context = await chromium.launchPersistentContext(join(scratch, 'chrome'), {
    channel: 'chrome', headless: true, acceptDownloads: true, viewport: { width: 1280, height: 900 },
  });
  context.on('page', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  });
  const setup = context.pages()[0];
  const cdp = await turnOffHttpCache(setup);
  await exportDevelopmentLibrary();
  await setup.goto(desktop);
  await setup.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 60000 });
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, []);
  const manifest = await setup.evaluate(async () => (await fetch('./manifest.webmanifest')).json());
  assert.equal(manifest.id ?? manifest.start_url, './');
  assert.equal(manifest.start_url, './');
  const { appId } = await cdp.send('Page.getAppId');
  commands = await context.browser()?.newBrowserCDPSession() || cdp;
  await commands.send('PWA.install', { manifestId: appId, installUrlOrBundleUrl: desktop });
  manifestId = appId;
  // DevTools installs open in a tab by default. Select Chrome's app-window preference for this test.
  await commands.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' });
  const onlineApp = await launchInstalledApp();
  assert.equal(await onlineApp.locator('.artwork-card').count(), 6);
  assert.equal(await onlineApp.locator('html').getAttribute('lang'), 'zh-CN');
  await onlineApp.locator('.sidebar .language-switch').click();
  assert.equal(await onlineApp.locator('html').getAttribute('lang'), 'en');
  await onlineApp.close();
  console.log('PASS Chrome 可安装，系统以独立应用窗口打开');

  await context.setOffline(true);
  const app = await launchInstalledApp();
  assert.equal(await app.evaluate(() => navigator.onLine), false);
  assert.equal(await app.locator('.artwork-card').count(), 6);
  assert.equal(await app.locator('html').getAttribute('lang'), 'en');
  assert.match(await app.locator('#libraryTitle').textContent(), /^Collection/);
  assert.deepEqual(await app.evaluate(async () => {
    const cacheNames = await caches.keys();
    const cache = await caches.open(cacheNames.find((name) => name.startsWith('gallery-memo-app:')));
    return Promise.all(['./src/locale.js', './src/locale-en.js'].map(async (file) => Boolean(await cache.match(new URL(file, location.href)))));
  }), [true, true]);
  await app.locator('#backupInput').setInputFiles(backup);
  await app.locator('#confirmBackup').click();
  await app.locator('#backupDialog').waitFor({ state: 'hidden' });
  await app.locator('[data-work-id="W-007"]').click();
  assert.equal(await app.locator('.detail-info h2').textContent(), sourceTitle);
  const restored = await app.evaluate(async () => {
    const { state } = await import('./gallery-memo.js');
    const work = state.works.find((item) => item.id === 'W-007');
    const original = work.evidence.find((photo) => photo.role === 'subject');
    const bytes = await (await fetch(original.originalSrc)).arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return { originalHash: [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, '0')).join(''), corrected: work.corrected };
  });
  assert.deepEqual(restored, { originalHash, corrected: true });
  await app.locator('.detail-topbar [data-detail-close]').click();
  assert.equal(await app.locator('html').getAttribute('lang'), 'en');
  await app.waitForFunction(() => document.querySelector('.artwork-card img')?.naturalWidth > 0);
  await app.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled)));
  });
  await app.screenshot({ path: join(SHOTS, 'installed-desktop-offline-library.png'), animations: 'disabled' });
  console.log('PASS 断网重开应用保留英语，恢复旧版 ZIP，原片哈希和校正状态一致');

  await app.locator('.main-nav [data-action="organizer"]').click();
  await app.locator('[data-photo-id="A–01-P3"]').click();
  await app.locator('#ocrLanguage').selectOption('eng');
  await app.getByRole('button', { name: 'Select label area' }).click();
  await app.getByRole('button', { name: /Read this area/ }).click();
  await app.locator('#ocrRawText').waitFor({ timeout: 120000 });
  assert.match(await app.locator('#ocrRawText').inputValue(), /Claude Monet|Water Lilies/i);
  await app.locator('#fileInput').setInputFiles(ORIGINAL);
  await app.locator('#batchSummary').filter({ hasText: '1 photo → 1 work' }).waitFor();
  const imported = await app.evaluate(async () => {
    const { state } = await import('./gallery-memo.js');
    return state.groups[0].photos[0].thumbnailSource;
  });
  assert.equal(imported, 'worker');
  assert.deepEqual(errors, []);
  console.log('PASS 断网时可执行本地展签 OCR、导入 JPEG 及 Worker 缩略图生成');
} finally {
  try {
    if (manifestId) await commands.send('PWA.uninstall', { manifestId });
  } finally {
    await context?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { attachBackupFixture, makeImportFixtures } from './fixtures.mjs';
import { checkBoundaryDetection } from './boundary-detection.mjs';
import { probePersistenceRecovery } from './persistence-recovery.mjs';
import { probeStorageMaintenance } from './storage-maintenance.mjs';
import { probeThemes } from './themes.mjs';
import { probeLanguages } from './languages.mjs';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:4174';
const importFixtures = makeImportFixtures(SHOTS);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const checks = [];

function watch(page) {
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.text()} @ ${message.location().url || 'unknown'}`);
  });
}

async function makePage(viewport, mobile = false) {
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  watch(page);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  return page;
}

function pass(name) {
  checks.push(name);
  console.log(`PASS ${name}`);
}

async function closePage(page) {
  await page.evaluate(() => {
    document.querySelectorAll('img[loading="lazy"]').forEach((image) => { image.loading = 'eager'; });
  });
  await page.waitForLoadState('networkidle');
  await page.close();
}

const page = await makePage({ width: 1440, height: 1000 });
await checkBoundaryDetection(page);
pass('自动找边可识别弱对比斜拍、区分宽画框与画芯，低把握时回退原片范围');
assert.equal(await page.locator('.artwork-card').count(), 6);
await page.screenshot({ path: join(SHOTS, 'desktop-01-library.png'), fullPage: true });
pass('作品库默认呈现 6 件作品');

await page.locator('#searchInput').fill('莫奈');
assert.equal(await page.locator('.artwork-card').count(), 4);
await page.locator('#searchInput').fill('');
await page.locator('[data-filter="gogh"]').click();
assert.equal(await page.locator('.artwork-card').count(), 2);
await page.locator('[data-filter="all"]').click();
await page.locator('[data-density="2"]').click();
assert.equal(await page.locator('#artworkGrid.density-2').count(), 1);
await page.waitForFunction(() => [...document.querySelectorAll('.artwork-card')].every((card) => card.style.getPropertyValue('--row-span')));
const masonryHeights = await page.locator('.artwork-image-wrap').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().height)));
assert.ok(new Set(masonryHeights).size > 1);
await page.waitForTimeout(700);
await page.screenshot({ path: join(SHOTS, 'desktop-08-masonry.png'), fullPage: true });
await page.locator('[data-density="3"]').click();
const uniformHeights = await page.locator('.artwork-image-wrap').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().height)));
assert.equal(new Set(uniformHeights).size, 1);
pass('搜索、筛选、两列原比例错落与三列统一高度可用');

const downloadPromise = page.waitForEvent('download');
await page.locator('#exportButton').click();
const download = await downloadPromise;
assert.match(download.suggestedFilename(), /^gallery-memo-.*\.zip$/);
const exportedEntries = unzipSync(await readFile(await download.path()));
const exportedManifest = JSON.parse(strFromU8(exportedEntries['gallery-memo-backup/manifest.json']));
assert.equal(exportedManifest.format, 'gallery-memo-backup');
assert.equal(exportedManifest.version, 1);
assert.equal(exportedManifest.workCount, 6);
assert.ok(exportedManifest.assetCount >= 6);
for (const asset of exportedManifest.assets) {
  assert.equal(asset.mimeType, 'image/jpeg');
  assert.ok(asset.path.endsWith('.jpg'));
  assert.ok(exportedEntries[`gallery-memo-backup/${asset.path}`]);
}
assert.equal(await page.locator('.artwork-card').count(), 6);
pass('完整备份 ZIP 包含版本化元数据与图片资产');

await page.locator('[data-work-id="W-003"]').click();
await page.locator('#detailDialog').waitFor({ state: 'visible' });
const artworkTopBefore = await page.locator('.detail-artboard > img').evaluate((element) => element.getBoundingClientRect().top);
const desktopDetailBox = await page.locator('.detail-visual').boundingBox();
await page.mouse.move(desktopDetailBox.x + desktopDetailBox.width / 2, desktopDetailBox.y + Math.min(300, desktopDetailBox.height / 2));
const desktopBackgroundScroll = await page.evaluate(() => window.scrollY);
await page.mouse.wheel(0, 500);
await page.waitForTimeout(250);
assert.ok(await page.locator('.detail-main').evaluate((element) => element.scrollTop > 0));
assert.equal(await page.evaluate(() => window.scrollY), desktopBackgroundScroll);
assert.ok(await page.locator('.detail-artboard > img').evaluate((element) => element.getBoundingClientRect().top) < artworkTopBefore);
await page.locator('.detail-main').evaluate((element) => { element.scrollTop = element.scrollHeight; });
await page.waitForTimeout(200);
const bottomMetrics = await page.evaluate(() => {
  const main = document.querySelector('.detail-main');
  const visual = document.querySelector('.detail-visual').getBoundingClientRect();
  const image = document.querySelector('.detail-artboard > img').getBoundingClientRect();
  return {
    horizontalOverflow: main.scrollWidth - main.clientWidth,
    imageBottom: image.bottom,
    visualBottom: visual.bottom,
    mainBottom: main.getBoundingClientRect().bottom,
  };
});
assert.ok(bottomMetrics.horizontalOverflow <= 1);
assert.ok(bottomMetrics.imageBottom <= bottomMetrics.visualBottom);
assert.equal(await page.locator('.detail-visual-number').isVisible(), false);
assert.ok(Math.abs(bottomMetrics.visualBottom - bottomMetrics.mainBottom) <= 2);
await page.screenshot({ path: join(SHOTS, 'desktop-09-portrait-scroll.png') });
await page.locator('[data-detail-close]').first().click();
await page.locator('[data-work-id="W-001"]').click();
await page.locator('#detailDialog').waitFor({ state: 'visible' });
await page.locator('[data-detail-tab="evidence"]').click();
assert.equal(await page.locator('.evidence-item').count(), 0);
assert.ok(await page.locator('.detail-evidence-empty').isVisible());
const actionLayout = await page.locator('.detail-actions button').evaluateAll((buttons) => buttons.map((button) => ({ top: button.getBoundingClientRect().top, border: getComputedStyle(button).borderTopWidth })));
if (actionLayout.length === 3) assert.ok(Math.abs(actionLayout[0].top - actionLayout[1].top) <= 1);
assert.ok(actionLayout.at(-1).top > actionLayout[0].top);
assert.equal(actionLayout.at(-1).border, '0px');
await page.screenshot({ path: join(SHOTS, 'desktop-02-evidence.png') });
await page.locator('[data-zen]').last().click();
assert.equal(await page.locator('.detail-shell.is-zen').count(), 1);
await page.locator('.zen-exit').click();
await page.locator('[data-detail-close]').first().click();
pass('桌面图片区滚动、作品详情、现场证据与欣赏模式可用');
await page.locator('[data-work-id="W-001"]').click();
await page.locator('.detail-topbar').click({ position: { x: 180, y: 20 } });
assert.equal(await page.locator('#detailDialog').isVisible(), true);
const dialogRect = await page.locator('#detailDialog').boundingBox();
await page.mouse.click(dialogRect.x - 12, dialogRect.y - 12);
await page.locator('#detailDialog').waitFor({ state: 'hidden' });
assert.equal(await page.locator('#libraryView').isVisible(), true);
await page.waitForFunction(() => !document.documentElement.classList.contains('modal-open'));
pass('点击毛玻璃返回作品库且弹层内部不误关闭');

await page.locator('.library-header [data-action="organizer"]').click();
await page.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
assert.equal(await page.locator('.work-group').count(), 4);
assert.equal(await page.locator('.evidence-photo').count(), 9);
await page.waitForTimeout(2700);
await page.screenshot({ path: join(SHOTS, 'desktop-03-organizer.png'), fullPage: true });
pass('演示批次按时间形成 4 组、9 张照片');
const contextPhoto = page.locator('[data-photo-id="A–03-P1"]');
await contextPhoto.scrollIntoViewIfNeeded();
await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
await contextPhoto.click({ button: 'right' });
await page.locator('#photoContextMenu').waitFor({ state: 'visible' });
assert.equal(await page.locator('[data-photo-action="share"]').isDisabled(), true);
await page.locator('[data-photo-action="correct"]').click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.locator('#closeCorrection').click();
await page.locator('[data-photo-id="A–01-P3"]').click({ button: 'right' });
assert.equal(await page.locator('[data-photo-action="share"]').isEnabled(), true);
await page.screenshot({ path: join(SHOTS, 'desktop-22-photo-context-menu.png') });
await page.locator('[data-photo-action="share"]').click();
await page.locator('#shareLabelDialog').waitFor({ state: 'visible' });
await page.locator('#cancelShareLabel').click();
pass('照片右键菜单可校正、共享展签并禁用不适用操作');

await page.locator('[data-photo-id="A–01-P3"]').click();
await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === 'A–01');
  Object.assign(group.metadata, { title: '', artist: '', artistEn: '', year: '', medium: '', originalTitle: '' });
  group.artistTouched = false;
  group.fieldSources = {};
});
await page.locator('#ocrLanguage').selectOption('eng');
assert.deepEqual(await page.locator('.ocr-block button').allTextContents(), ['框选展签区域']);
await page.getByRole('button', { name: '框选展签区域' }).click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await page.locator('#correctionTitle').textContent(), /框选展签/);
assert.match(await page.locator('#correctionDescription').textContent(), /框住展签文字/);
assert.equal(await page.locator('#ocrRawText').count(), 0);
const firstLabelRegion = await page.locator('#correctionPolygon').getAttribute('points');
await page.screenshot({ path: join(SHOTS, 'desktop-24-label-region.png') });
await page.getByRole('button', { name: /识别此区域/ }).click();
await page.locator('#ocrRawText').waitFor({ state: 'visible', timeout: 120000 });
const recognizedRawText = await page.locator('#ocrRawText').inputValue();
assert.match(recognizedRawText, /Water|Claude/i);
assert.equal(await page.locator('#ocrLanguage').inputValue(), 'eng');
assert.equal(await page.locator('[data-ocr-field="artist"]').inputValue(), 'Claude Monet');
assert.equal(await page.locator('[data-ocr-field="title"]').inputValue(), 'Water Lilies');
assert.equal(await page.locator('[data-ocr-field="year"]').inputValue(), '1906');
assert.equal(await page.locator('#organizer-label-originalTitle').isVisible(), false);
assert.equal(await page.locator('#organizer-label-originalTitle').inputValue(), '');
assert.equal(await page.locator('#organizer-label-artistEn').inputValue(), '');
await page.locator('[data-ocr-field="artist"]').fill('克劳德·莫奈');
await page.locator('[data-ocr-field="title"]').fill('睡莲 · 1906');
assert.equal(await page.locator('#organizer-label-originalTitle').inputValue(), '');
assert.equal(await page.locator('#organizer-label-artistEn').inputValue(), '');
assert.deepEqual(await page.locator('.ocr-block button').allTextContents(), ['调整区域并重新识别']);
await page.getByRole('button', { name: '调整区域并重新识别' }).click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await page.locator('#detectionStatus').textContent(), /恢复上次展签区域/);
assert.equal(await page.locator('#correctionPolygon').getAttribute('points'), firstLabelRegion);
await page.getByRole('button', { name: /识别此区域/ }).click();
await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
await page.getByRole('button', { name: '调整区域并重新识别' }).waitFor({ timeout: 120000 });
assert.equal(await page.locator('#ocrRawText').isEditable(), true);
assert.equal(await page.locator('[data-ocr-field="artist"]').inputValue(), '克劳德·莫奈');
assert.equal(await page.locator('[data-ocr-field="title"]').inputValue(), '睡莲 · 1906');
await page.locator('#ocrRawText').fill(`${recognizedRawText}\n人工核对`);
await page.screenshot({ path: join(SHOTS, 'desktop-23-real-ocr.png'), fullPage: true });
pass('首次先框选再确认 OCR，重新识别沿用保存选区并保留手改字段');

await page.locator('[data-photo-id="A–02-P2"]').click();
await page.locator('#splitPhotoButton').click();
assert.equal(await page.locator('.work-group').count(), 5);
await page.locator('[data-select-group="A–02"]').check();
await page.locator('[data-select-group="A–05"]').check();
await page.locator('#mergeButton').click();
assert.equal(await page.locator('.work-group').count(), 4);
pass('照片拆分为新作品、分组合并可逆');
await page.locator('[data-select-photo="A–02-P1"]').click();
await page.locator('[data-select-photo="A–02-P2"]').click({ modifiers: ['Shift'] });
assert.match(await page.locator('#photoSelectionSummary').textContent(), /已选择 2 张照片/);
await page.screenshot({ path: join(SHOTS, 'desktop-18-multi-select.png'), fullPage: true });
await page.locator('#splitSelectedPhotos').click();
assert.equal(await page.locator('.work-group').count(), 5);
assert.equal(await page.locator('[data-group="A–05"] .evidence-photo').count(), 2);
assert.equal(await page.locator('[data-group="A–02"] .evidence-photo').count(), 1);
await page.screenshot({ path: join(SHOTS, 'desktop-19-split-selection.png'), fullPage: true });
await page.locator('[data-select-group="A–02"]').check();
await page.locator('[data-select-group="A–05"]').check();
await page.locator('#mergeButton').click();
assert.equal(await page.locator('.work-group').count(), 4);
pass('Shift连选多张照片、一次拆出新作品并合并回原组');
await page.locator('[data-photo-id="A–01-P3"]').click();
await page.locator('#shareLabelButton').click();
await page.locator('#shareLabelDialog').waitFor({ state: 'visible' });
await page.locator('[data-share-target="A–03"]').check();
await page.locator('[data-share-target="A–04"]').check();
await page.locator('#confirmShareLabel').click();
await page.locator('#shareLabelDialog').waitFor({ state: 'hidden' });
const sharedLabelState = await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return ['A–03', 'A–04'].map((groupId) => {
    const group = state.groups.find((item) => item.id === groupId);
    const photo = group.photos.find((item) => item.sharedLabel);
    return { sourcePhotoId: photo.sourcePhotoId, src: photo.src, role: photo.role, artist: group.metadata.artist, title: group.metadata.title };
  });
});
assert.ok(sharedLabelState.every((item) => item.sourcePhotoId === 'A–01-P3' && item.role === 'label' && item.artist === '克劳德·莫奈'));
assert.equal(sharedLabelState[0].src, sharedLabelState[1].src);
assert.equal(await page.locator('[data-group="A–01"] .evidence-photo').count(), 3);
await page.screenshot({ path: join(SHOTS, 'desktop-21-shared-label.png'), fullPage: true });
pass('同一展签跟随多个作品、原图复用与作者字段同步');
await page.locator('[data-photo-id="A–03-P1"]').click();
const originalSharedSrc = await page.locator('[data-photo-id="A–03-P1"] img').getAttribute('src');
await page.locator('#addLinkedWorkButton').click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
const linkedState = await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const linkedGroup = state.groups.find((group) => group.id === 'A–05');
  return { sourcePhotoId: linkedGroup.photos[0].sourcePhotoId, linkedId: linkedGroup.photos[0].id, sharedSource: linkedGroup.photos[0].sharedSource };
});
assert.equal(linkedState.sourcePhotoId, 'A–03-P1');
assert.equal(linkedState.sharedSource, true);
assert.notEqual(linkedState.linkedId, 'A–03-P1');
await page.locator('#applyCorrection').click();
await page.locator('#correctionDialog').waitFor({ state: 'hidden', timeout: 30000 });
assert.equal(await page.locator('[data-group="A–05"] .corrected-flag').count(), 1);
assert.equal(await page.locator('[data-photo-id="A–03-P1"] img').getAttribute('src'), originalSharedSrc);
await page.screenshot({ path: join(SHOTS, 'desktop-20-linked-work.png'), fullPage: true });
await page.locator('[data-select-group="A–03"]').check();
await page.locator('[data-select-group="A–05"]').check();
await page.locator('#mergeButton').click();
assert.equal(await page.locator('.work-group').count(), 4);
pass('同一原图建立多件作品、独立校正且原图保持不变');

await page.locator('[data-open-group="A–01"]').click();
await page.locator('#correctButton').click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.locator('#correctionImage').evaluate((image) => image.decode());
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await page.locator('#detectionStatus').textContent(), /自动定位/);
const firstHandle = page.locator('[data-corner="0"]');
assert.deepEqual(await page.locator('.corner-handle').allTextContents(), ['01', '02', '03', '04']);
const before = await firstHandle.getAttribute('style');
const bounds = await firstHandle.boundingBox();
await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
await page.mouse.down();
assert.equal(await page.locator('#correctionLoupe').isVisible(), true);
const loupeBounds = await page.locator('#correctionLoupe').boundingBox();
assert.ok(loupeBounds.x >= 0 && loupeBounds.y >= 0 && loupeBounds.x + loupeBounds.width <= 1440 && loupeBounds.y + loupeBounds.height <= 1000);
assert.ok(await page.locator('#loupeCanvas').evaluate((canvas) => canvas.getContext('2d').getImageData(90, 90, 1, 1).data[3] > 0));
assert.match(await page.locator('#correctionLoupeCaption').textContent(), /01 左上角/);
const opposite = await page.locator('[data-corner="2"]').boundingBox();
await page.mouse.move(opposite.x + opposite.width / 2, opposite.y + opposite.height / 2);
assert.equal(await firstHandle.getAttribute('style'), before);
assert.match(await page.locator('#correctionHint').textContent(), /01 左上角.*避免画面翻转/);
await page.screenshot({ path: join(SHOTS, 'desktop-correction-order-warning.png') });
await page.mouse.move(bounds.x + bounds.width / 2 + 13, bounds.y + bounds.height / 2 + 9, { steps: 5 });
assert.match(await page.locator('#correctionHint').textContent(), /01 左上、02 右上/);
await page.waitForTimeout(200);
await page.screenshot({ path: join(SHOTS, 'desktop-13-correction-loupe.png') });
await page.mouse.up();
assert.equal(await page.locator('#correctionLoupe').isVisible(), false);
assert.notEqual(await firstHandle.getAttribute('style'), before);
await page.locator('#resetPoints').click();
const artPointsStyle = await firstHandle.getAttribute('style');
await page.locator('#includeFrame').check();
assert.notEqual(await firstHandle.getAttribute('style'), artPointsStyle);
await page.screenshot({ path: join(SHOTS, 'desktop-04-correction.png') });
await page.locator('#applyCorrection').click();
await page.locator('#correctionDialog').waitFor({ state: 'hidden', timeout: 30000 });
assert.equal(await page.locator('[data-group="A–01"] .corrected-flag').count(), 1);
assert.ok((await page.locator('.inspector-preview img').getAttribute('src')).startsWith('data:image/jpeg'));
assert.equal(await page.locator('[data-preview-mode="corrected"]').getAttribute('class'), 'is-active');
await page.locator('[data-preview-mode="original"]').click();
assert.equal(await page.locator('[data-preview-mode="original"]').getAttribute('class'), 'is-active');
await page.locator('[data-open-group="A–03"]').click();
await page.locator('[data-photo-id="A–01-P1"]').click();
assert.equal(await page.locator('[data-preview-mode="corrected"]').getAttribute('class'), 'is-active');
await page.screenshot({ path: join(SHOTS, 'desktop-10-correction-comparison.png') });
const savedHandleStyle = await firstHandle.getAttribute('style');
await page.locator('#correctButton').click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.equal(await page.locator('#includeFrame').isChecked(), true);
assert.match(await page.locator('#detectionStatus').textContent(), /恢复上次/);
assert.equal(await page.locator('[data-corner="0"]').getAttribute('style'), savedHandleStyle);
await page.screenshot({ path: join(SHOTS, 'desktop-12-correction-restored.png') });
await page.locator('#closeCorrection').click();
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.locator('.library-header [data-action="organizer"]').click();
await page.locator('.work-group').first().waitFor({ state: 'visible' });
await page.locator('#correctButton').click();
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.equal(await page.locator('#includeFrame').isChecked(), true);
assert.equal(await page.locator('[data-corner="0"]').getAttribute('style'), savedHandleStyle);
await page.locator('#closeCorrection').click();
const originalSavedPoints = await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const photo = state.groups.find((group) => group.id === state.activeGroupId).photos.find((item) => item.role === 'subject');
  const points = photo.savedPoints;
  photo.savedPoints = [...points.slice(2), ...points.slice(0, 2)];
  return points;
});
await page.locator('#correctButton').click();
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await page.locator('#detectionStatus').textContent(), /上次角点顺序异常/);
assert.equal(await page.locator('[data-corner="0"]').getAttribute('style'), savedHandleStyle);
await page.locator('#closeCorrection').click();
await page.evaluate(async (points) => {
  const { state } = await import('./gallery-memo.js');
  const photo = state.groups.find((group) => group.id === state.activeGroupId).photos.find((item) => item.role === 'subject');
  photo.savedPoints = points;
}, originalSavedPoints);
pass('角点编号与防翻转提示、四点微调、原样恢复有效角点和重新定位旧错序均可用');

const beforeTonalSrc = await page.locator('.inspector-preview img').getAttribute('src');
for (const [field, value] of [['brightness', 110], ['exposure', .1], ['contrast', 110]]) {
  await page.locator(`[data-tonal-field="${field}"]`).evaluate((input, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}
assert.notEqual(await page.locator('.inspector-preview img').evaluate((image) => image.style.filter), 'none');
await page.locator('#applyTonalButton').click();
await page.waitForFunction(async () => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  return state.tonalDirty === false && group.correctedSrc?.startsWith('data:image/webp');
});
await page.waitForFunction(() => document.querySelector('.inspector-preview img')?.getAttribute('src').startsWith('data:image/webp'));
const afterTonalSrc = await page.locator('.inspector-preview img').getAttribute('src');
assert.notEqual(afterTonalSrc, beforeTonalSrc);
const tonalState = await page.evaluate(async (originalSource) => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const asDataURL = async (source) => {
    const blob = await (await fetch(source)).blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };
  return {
    originalPreserved: await asDataURL(group.tonalBaseSrc) === await asDataURL(originalSource),
    adjustments: group.tonalAdjustments,
    dirty: state.tonalDirty,
  };
}, beforeTonalSrc);
assert.equal(tonalState.originalPreserved, true);
assert.deepEqual(tonalState.adjustments, { brightness: 110, exposure: .1, contrast: 110 });
assert.equal(tonalState.dirty, false);
await page.screenshot({ path: join(SHOTS, 'desktop-25-tonal-controls.png'), fullPage: true });
const readTonalHistory = () => page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const preview = document.querySelector('.inspector-preview img');
  return {
    draft: state.tonalDraft,
    applied: group.tonalAdjustments,
    dirty: state.tonalDirty,
    history: group.tonalHistory,
    index: group.tonalHistoryIndex,
    previewIsBase: preview?.src === group.tonalBaseSrc,
    previewIsAdjusted: preview?.src === group.correctedSrc,
  };
});
await page.locator('[data-tonal-field="brightness"]').evaluate((input) => {
  input.value = '120';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
assert.equal((await readTonalHistory()).draft.brightness, 120);
assert.equal(await page.locator('#undoTonalButton').isDisabled(), false);
await page.locator('#undoTonalButton').click();
let tonalHistoryState = await readTonalHistory();
assert.equal(tonalHistoryState.draft.brightness, 110);
assert.equal(tonalHistoryState.dirty, false);
assert.equal(tonalHistoryState.previewIsAdjusted, true);
assert.equal(await page.locator('#redoTonalButton').isDisabled(), false);
await page.locator('#redoTonalButton').click();
tonalHistoryState = await readTonalHistory();
assert.equal(tonalHistoryState.draft.brightness, 120);
assert.equal(tonalHistoryState.dirty, true);
assert.equal(tonalHistoryState.previewIsBase, true);
await page.locator('#undoTonalButton').click();
await page.locator('#resetTonalButton').click();
tonalHistoryState = await readTonalHistory();
assert.deepEqual(tonalHistoryState.draft, { brightness: 100, exposure: 0, contrast: 100 });
assert.equal(tonalHistoryState.dirty, true);
assert.equal(tonalHistoryState.previewIsBase, true);
await page.locator('#undoTonalButton').click();
assert.equal((await readTonalHistory()).draft.brightness, 110);
await page.locator('#redoTonalButton').click();
assert.deepEqual((await readTonalHistory()).draft, { brightness: 100, exposure: 0, contrast: 100 });
await page.locator('#undoTonalButton').click();
tonalHistoryState = await readTonalHistory();
assert.equal(tonalHistoryState.draft.brightness, 110);
assert.equal(tonalHistoryState.dirty, false);
assert.equal(tonalHistoryState.history.length, 3);
assert.equal(await page.locator('#redoTonalButton').isDisabled(), false);
await page.screenshot({ path: join(SHOTS, 'desktop-26-tonal-history.png'), fullPage: true });
pass('图像微调支持撤销、还原、重做与分支历史');
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.locator('.library-header [data-action="organizer"]').click();
await page.locator('.work-group').first().waitFor({ state: 'visible' });
const restoredTonal = await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  return {
    adjustments: group.tonalAdjustments,
    hasBase: !!group.tonalBaseSrc,
    hasAdjustedImage: !!group.correctedSrc && group.correctedSrc !== group.tonalBaseSrc,
    previewIsAdjusted: document.querySelector('.inspector-preview img')?.src === group.correctedSrc,
    historyLength: group.tonalHistory?.length,
    historyIndex: group.tonalHistoryIndex,
  };
});
assert.deepEqual(restoredTonal.adjustments, { brightness: 110, exposure: .1, contrast: 110 });
assert.equal(restoredTonal.hasBase, true);
assert.equal(restoredTonal.hasAdjustedImage, true);
assert.equal(restoredTonal.previewIsAdjusted, true);
assert.equal(restoredTonal.historyLength, 3);
assert.equal(restoredTonal.historyIndex, 1);
assert.equal(await page.locator('#redoTonalButton').isDisabled(), false);
await page.locator('#redoTonalButton').click();
assert.deepEqual((await readTonalHistory()).draft, { brightness: 100, exposure: 0, contrast: 100 });
await page.locator('#undoTonalButton').click();
assert.equal((await readTonalHistory()).draft.brightness, 110);
pass('亮度、曝光、对比度滑块生成真实调整图，刷新后保留参数、原底、处理图与操作历史');
const completeBackupDownload = page.waitForEvent('download');
await page.locator('.organizer-header [data-action="library"]').click();
await page.locator('#exportButton').click();
const completeBackup = await completeBackupDownload;
const completeBackupPath = join(SHOTS, 'gallery-memo-complete-test.zip');
await completeBackup.saveAs(completeBackupPath);
await page.locator('.library-header [data-action="organizer"]').click();
await page.locator('.work-group').first().waitFor({ state: 'visible' });
await page.evaluate(async () => {
  // Treat the three generated test captures as supplied originals for the evidence flow.
  const { state } = await import('./gallery-memo.js');
  for (const photo of state.groups.find((group) => group.id === 'A–01').photos) photo.originalSrc = photo.src;
});
assert.equal(await page.locator('.organizer-bottom-bar').evaluate((element) => getComputedStyle(element).position), 'static');
await page.locator('#saveWorksButton').click();
await page.locator('#saveReview').waitFor({ state: 'visible' });
await page.screenshot({ path: join(SHOTS, 'desktop-11-save-review.png') });
assert.equal(await page.locator('#libraryView').isVisible(), false);
await page.locator('#confirmSaveWorksButton').click();
await page.locator('#libraryView').waitFor({ state: 'visible' });
assert.equal(await page.locator('.artwork-card').count(), 10);
assert.ok(/^(data:image\/|blob:)/.test(await page.locator('[data-work-id="W-007"] img').getAttribute('src')));
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器' && document.querySelectorAll('.artwork-card').length === 10);
const persistedWorkTonal = await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const work = state.works.find((item) => item.id === 'W-007');
  return {
    adjustments: work.tonalAdjustments,
    hasBase: !!work.tonalBaseSrc,
    hasAdjustedImage: !!work.image && work.image !== work.tonalBaseSrc,
  };
});
assert.deepEqual(persistedWorkTonal.adjustments, { brightness: 110, exposure: .1, contrast: 110 });
assert.equal(persistedWorkTonal.hasBase, true);
assert.equal(persistedWorkTonal.hasAdjustedImage, true);
await page.locator('[data-work-id="W-007"]').click();
await page.locator('[data-detail-tab="evidence"]').click();
assert.equal(await page.locator('.evidence-item').count(), 3);
await page.screenshot({ path: join(SHOTS, 'desktop-05-corrected-work.png') });
const imageBeforeReedit = await page.locator('.detail-artboard > img').getAttribute('src');
await page.locator('[data-evidence-photo-id]').first().click();
await page.locator('#evidenceDialog').waitFor({ state: 'visible' });
const originalEvidenceSrc = await page.locator('#evidenceViewerImage').getAttribute('src');
await page.locator('#evidenceZoomButton').click();
assert.equal(await page.locator('#evidenceViewerStage').getAttribute('class'), 'evidence-viewer-stage is-original-size');
await page.screenshot({ path: join(SHOTS, 'desktop-14-evidence-viewer.png') });
await page.locator('#reeditEvidenceButton').click();
await page.locator('#correctionDialog').waitFor({ state: 'visible' });
await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await page.locator('#detectionStatus').textContent(), /恢复上次/);
assert.equal(await page.locator('#includeFrame').isChecked(), true);
await page.locator('#includeFrame').uncheck();
await page.locator('#applyCorrection').click();
await page.locator('#correctionDialog').waitFor({ state: 'hidden', timeout: 30000 });
await page.locator('#saveWorksButton').click();
await page.locator('#saveReview').waitFor({ state: 'visible' });
assert.match(await page.locator('#saveReviewText').textContent(), /不会重复创建/);
await page.locator('#confirmSaveWorksButton').click();
await page.locator('#libraryView').waitFor({ state: 'visible' });
assert.equal(await page.locator('.artwork-card').count(), 10);
await page.locator('[data-work-id="W-007"]').click();
assert.notEqual(await page.locator('.detail-artboard > img').getAttribute('src'), imageBeforeReedit);
await page.locator('[data-detail-tab="evidence"]').click();
await page.locator('[data-evidence-photo-id]').first().click();
assert.equal(await page.locator('#evidenceViewerImage').getAttribute('src'), originalEvidenceSrc);
await page.locator('[data-evidence-close]').click();
await page.locator('[data-detail-close]').first().click();
pass('现场原图放大、原作品重新校正、去框更新且原片不变');
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
await page.waitForTimeout(2800);
await page.screenshot({ path: join(SHOTS, 'desktop-06-library-after-save.png'), fullPage: true });
pass('校正作品入库后保留干净主体与三张现场证据');
const evidenceDownload = page.waitForEvent('download');
await page.locator('#exportButton').click();
const evidenceBackup = await evidenceDownload;
const evidenceBackupPath = join(SHOTS, 'gallery-memo-evidence-test.zip');
await evidenceBackup.saveAs(evidenceBackupPath);

await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelectorAll('.artwork-card').length === 10);
await page.locator('[data-work-id="W-007"]').click();
assert.equal(await page.locator('.detail-info h2').textContent(), '睡莲 · 1906');
assert.equal(await page.locator('.metadata-list dt').filter({ hasText: /^原始题名$/ }).count(), 0);
assert.equal(await page.locator('.detail-artist').textContent(), '克劳德·莫奈');
assert.match(await page.locator('.metadata-list').textContent(), /人工核对/);
await page.locator('[data-detail-tab="evidence"]').click();
assert.equal(await page.locator('.evidence-item').count(), 3);
assert.ok((await page.locator('.detail-visual img').getAttribute('src')).startsWith('blob:'));
await page.locator('[data-detail-close]').first().click();
pass('刷新后恢复作品、OCR修改、处理图与现场证据');

const readStoredArtworkImages = () => page.evaluate(async () => {
  const { readSnapshot } = await import('./src/database.js');
  const { imageAssetId, thumbnailAssetId, tonalBaseAssetId, evidence } = (await readSnapshot()).works.find((work) => work.id === 'W-007');
  return { imageAssetId, thumbnailAssetId, tonalBaseAssetId, evidence };
});
const imagesBeforeLabelEdit = await readStoredArtworkImages();
await page.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const work = state.works.find(({ id }) => id === 'W-007');
  work.originalTitle = '旧 OCR 自动复制的题名';
  work.fieldSources.originalTitle = 'ocr';
  work.artistEn = work.artist;
});
await page.locator('[data-work-id="W-007"]').click();
assert.doesNotMatch(await page.locator('.metadata-list').textContent(), /旧 OCR 自动复制的题名|作者外文名/);
await page.locator('[data-edit-label]').click();
assert.equal(await page.locator('#correctionDialog').isVisible(), false);
assert.equal(await page.locator('#organizerView').isVisible(), false);
assert.equal(await page.locator('#detail-label-originalTitle').isVisible(), false);
assert.equal(await page.locator('#detail-label-artistEn').isVisible(), false);
assert.equal(await page.locator('#detail-label-originalTitle').inputValue(), '');
assert.equal(await page.locator('#detail-label-artistEn').inputValue(), '');
await page.locator('#detail-label-title').fill('取消后不会保存的题名');
await page.locator('[data-cancel-label]').click();
assert.equal(await page.locator('.detail-info h2').textContent(), '睡莲 · 1906');

await page.locator('[data-edit-label]').click();
await page.locator('#detail-label-title').fill('池塘里的睡莲');
await page.locator('#detail-label-artist').fill('莫奈');
await page.locator('#detail-labelText').fill('实物展签已人工复核。');
await page.locator('#detailLabelForm').screenshot({ path: join(SHOTS, 'desktop-detail-label-editor.png') });
await page.getByRole('button', { name: '保存展签' }).click();
await page.locator('#detailLabelStatus').filter({ hasText: '已保存展签' }).waitFor();
assert.equal(await page.locator('.detail-info h2').textContent(), '池塘里的睡莲');
assert.equal(await page.locator('.detail-artist').textContent(), '莫奈');
assert.doesNotMatch(await page.locator('.metadata-list').textContent(), /原始题名|作者外文名/);
await page.locator('[data-edit-label]').click();
await page.locator('#detailLabelForm .label-supplement summary').click();
await page.locator('#detail-label-originalTitle').fill('Water Lilies');
await page.locator('#detail-label-artistEn').fill('Claude Monet');
await page.getByRole('button', { name: '保存展签' }).click();
await page.locator('#detailLabelStatus').filter({ hasText: '已保存展签' }).waitFor();
assert.equal(await page.locator('.detail-info h2').textContent(), '池塘里的睡莲');
assert.equal(await page.locator('.detail-artist').textContent(), '莫奈');
assert.match(await page.locator('.metadata-list').textContent(), /原始题名Water Lilies/);
assert.match(await page.locator('.metadata-list').textContent(), /作者外文名Claude Monet/);
assert.deepEqual(await readStoredArtworkImages(), imagesBeforeLabelEdit);
await page.locator('[data-detail-close]').first().click();
await page.locator('#searchInput').fill('池塘里的睡莲');
assert.equal(await page.locator('.artwork-card').count(), 1);
assert.equal(await page.locator('[data-work-id="W-007"] .artwork-artist').textContent(), '莫奈');
await page.locator('#searchInput').fill('Water Lilies');
assert.equal(await page.locator('[data-work-id="W-007"]').count(), 1);
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-work-id="W-007"]').click();
assert.equal(await page.locator('.detail-info h2').textContent(), '池塘里的睡莲');
assert.equal(await page.locator('.detail-artist').textContent(), '莫奈');
assert.match(await page.locator('.metadata-list').textContent(), /实物展签已人工复核。/);
await page.locator('[data-detail-close]').first().click();
pass('作品名和作者单独决定外部显示，可选别名保留检索；展签可保存、取消、刷新恢复且图片资产不变');

const uploadPage = await makePage({ width: 1280, height: 900 });
await uploadPage.locator('.library-header [data-action="organizer"]').click();
await uploadPage.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
await uploadPage.locator('#fileInput').setInputFiles([
  fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url)),
  fileURLToPath(new URL('../assets/water-lilies.jpg', import.meta.url)),
]);
await uploadPage.locator('#batchSummary').filter({ hasText: '2 张照片' }).waitFor();
assert.equal(await uploadPage.locator('.photo-role.unassigned').count(), 2);
await uploadPage.locator('.evidence-photo').first().click();
await uploadPage.locator('[data-role="subject"]').click();
await uploadPage.locator('.evidence-photo').nth(1).click();
await uploadPage.locator('[data-role="label"]').click();
assert.equal(await uploadPage.locator('.group-status').filter({ hasText: '证据完整' }).count(), 1);
pass('真实文件导入与手动角色指定可用');
await uploadPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await uploadPage.reload({ waitUntil: 'networkidle' });
await uploadPage.locator('.library-header [data-action="organizer"]').click();
await uploadPage.locator('.evidence-photo').first().waitFor({ state: 'visible' });
assert.equal(await uploadPage.locator('.evidence-photo').count(), 2);
assert.equal(await uploadPage.locator('.photo-role').filter({ hasText: '作品主体' }).count(), 1);
assert.equal(await uploadPage.locator('.photo-role').filter({ hasText: '展签' }).count(), 1);
assert.ok((await uploadPage.locator('.evidence-photo img').first().getAttribute('src')).startsWith('blob:'));
const oldOutline = [{ x: 18, y: 18 }, { x: 82, y: 18 }, { x: 82, y: 82 }, { x: 18, y: 82 }];
await uploadPage.evaluate(async (points) => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === state.activeGroupId);
  const photo = group.photos.find((item) => item.role === 'subject');
  photo.savedPoints = points;
  photo.autoFrames = { art: points, frame: points };
  photo.correctionFrames = { art: points, frame: points };
}, oldOutline);
await uploadPage.locator('#correctButton').click();
await uploadPage.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await uploadPage.locator('#detectionStatus').textContent(), /已恢复上次/);
const restoredOutline = oldOutline.map(({ x, y }) => `${x},${y}`).join(' ');
assert.equal(await uploadPage.locator('#correctionPolygon').getAttribute('points'), restoredOutline);
await uploadPage.locator('#resetPoints').click();
assert.notEqual(await uploadPage.locator('#correctionPolygon').getAttribute('points'), restoredOutline);
assert.doesNotMatch(await uploadPage.locator('#detectionStatus').textContent(), /已恢复上次/);
await uploadPage.locator('#closeCorrection').click();
pass('刷新后恢复本地文件Blob、分组与照片角色');
await closePage(uploadPage);

const fallbackPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await fallbackPage.addInitScript(() => {
  if (navigator.storage) Object.defineProperty(navigator.storage, 'getDirectory', { value: undefined, configurable: true });
});
const fallbackCdp = await fallbackPage.context().newCDPSession(fallbackPage);
await fallbackCdp.send('Network.setCacheDisabled', { cacheDisabled: true });
watch(fallbackPage);
await fallbackPage.goto(BASE, { waitUntil: 'networkidle' });
await fallbackPage.locator('.library-header [data-action="organizer"]').click();
await fallbackPage.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
await fallbackPage.locator('#fileInput').setInputFiles(fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url)));
await fallbackPage.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor({ timeout: 60000 });
await fallbackPage.locator('.evidence-photo').first().click();
await fallbackPage.locator('[data-role="subject"]').click();
await fallbackPage.locator('#containsLabel').check();
assert.equal(await fallbackPage.locator('.group-status').filter({ hasText: '证据完整' }).count(), 1);
assert.equal(await fallbackPage.locator('.photo-role').filter({ hasText: '作品主体＋展签' }).count(), 1);
assert.equal(await fallbackPage.getByRole('button', { name: '框选展签区域' }).isEnabled(), true);
pass('单张照片可同时作为主体与展签来源并提供OCR入口');
await fallbackPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await fallbackPage.reload({ waitUntil: 'networkidle' });
await fallbackPage.locator('.library-header [data-action="organizer"]').click();
await fallbackPage.locator('.evidence-photo').first().waitFor({ state: 'visible' });
assert.equal(await fallbackPage.locator('.evidence-photo').count(), 1);
assert.ok((await fallbackPage.locator('.evidence-photo img').getAttribute('src')).startsWith('blob:'));
assert.equal(await fallbackPage.locator('#containsLabel').isChecked(), true);
pass('OPFS不可用时通过IndexedDB保存并恢复图片及多用途角色');
await fallbackPage.locator('#fileInput').setInputFiles(importFixtures.blank);
await fallbackPage.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor({ timeout: 60000 });
await fallbackPage.locator('[data-role="subject"]').click();
await fallbackPage.locator('#containsLabel').check();
await fallbackPage.getByRole('button', { name: '框选展签区域' }).click();
await fallbackPage.locator('#correctionDialog').waitFor({ state: 'visible' });
await fallbackPage.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
await fallbackPage.locator('#applyCorrection').click();
await fallbackPage.locator('.ocr-error').waitFor({ state: 'visible', timeout: 120000 });
assert.match(await fallbackPage.locator('.ocr-error').textContent(), /没有识别到清晰文字/);
await fallbackPage.getByRole('button', { name: '核对区域并重试' }).click();
await fallbackPage.locator('#correctionDialog').waitFor({ state: 'visible' });
await fallbackPage.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
assert.match(await fallbackPage.locator('#detectionStatus').textContent(), /恢复上次展签区域/);
await fallbackPage.locator('#closeCorrection').click();
pass('真正无文字图片的OCR空结果不会伪造展签内容');
await closePage(fallbackPage);

const authorPage = await makePage({ width: 1280, height: 900 });
await authorPage.locator('.library-header [data-action="organizer"]').click();
await authorPage.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
const importStepChooserPromise = authorPage.waitForEvent('filechooser');
await authorPage.locator('#importStepButton').click();
const importStepChooser = await importStepChooserPromise;
await importStepChooser.setFiles(fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url)));
await authorPage.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor({ timeout: 60000 });
await authorPage.locator('[data-role="subject"]').click();
await authorPage.locator('[data-ocr-field="artist"]').fill('Igor Ulangin');
await authorPage.locator('#saveWorksButton').click();
await authorPage.locator('#confirmSaveWorksButton').click();
await authorPage.locator('#libraryView').waitFor({ state: 'visible' });
const authorCardText = await authorPage.locator('[data-work-id="W-007"]').textContent();
assert.match(authorCardText, /Igor Ulangin/);
assert.doesNotMatch(authorCardText, /Unknown artist/);
await authorPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await authorPage.reload({ waitUntil: 'networkidle' });
assert.match(await authorPage.locator('[data-work-id="W-007"]').textContent(), /Igor Ulangin/);
assert.doesNotMatch(await authorPage.locator('[data-work-id="W-007"]').textContent(), /Unknown artist/);
pass('手写作者入库、占位符清理与刷新恢复可用');
await closePage(authorPage);

const exifPage = await makePage({ width: 1440, height: 1000 });
await exifPage.locator('.library-header [data-action="organizer"]').click();
await exifPage.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
await exifPage.locator('#fileInput').setInputFiles([...importFixtures.exif, importFixtures.corrupt]);
await exifPage.locator('#batchSummary').filter({ hasText: '3 张照片 → 2 件作品' }).waitFor({ timeout: 60000 });
assert.equal(await exifPage.locator('.work-group').count(), 2);
assert.equal(await exifPage.locator('.evidence-photo').count(), 3);
const exifState = await exifPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return state.groups.map((group) => group.photos.map((photo) => ({
    time: photo.time,
    captureTimeSource: photo.captureTimeSource,
    captureTimeRaw: photo.captureTimeRaw,
    thumbnailSource: photo.thumbnailSource,
    width: photo.width,
    height: photo.height,
    orientation: photo.orientation,
  })));
});
assert.equal(JSON.stringify(exifState.flat().map((photo) => photo.time)), JSON.stringify(['14:32:08', '14:33:16', '14:50:00']));
assert.ok(exifState.flat().every((photo) => photo.captureTimeSource === 'exif' && photo.captureTimeRaw));
assert.ok(exifState.flat().every((photo) => photo.thumbnailSource === 'worker'));
assert.ok(exifState[0][0].height > exifState[0][0].width);
assert.equal(exifState[0][0].orientation, 6);
assert.match(await exifPage.locator('#toast').textContent(), /1 张失败/);
await exifPage.screenshot({ path: join(SHOTS, 'desktop-16-exif-groups.png'), fullPage: true });
await exifPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await exifPage.reload({ waitUntil: 'networkidle' });
await exifPage.locator('.library-header [data-action="organizer"]').click();
await exifPage.locator('.work-group').first().waitFor({ state: 'visible' });
assert.equal(await exifPage.locator('.work-group').count(), 2);
assert.equal((await exifPage.locator('.photo-time').allTextContents()).join('|'), '14:32:08|14:33:16|14:50:00');
pass('EXIF拍摄时间归组、旋转、Worker缩略图、损坏文件提示与刷新恢复可用');
await closePage(exifPage);

const heicPage = await makePage({ width: 1440, height: 1000 });
await heicPage.locator('.library-header [data-action="organizer"]').click();
await heicPage.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
await heicPage.locator('#fileInput').setInputFiles(importFixtures.heic);
await heicPage.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor({ timeout: 60000 });
await heicPage.locator('.evidence-photo img').evaluate((image) => image.decode());
const heicState = await heicPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const photo = state.groups[0].photos[0];
  return { formatConverted: photo.formatConverted, originalSrc: photo.originalSrc, src: photo.src, thumbnailSource: photo.thumbnailSource };
});
assert.equal(heicState.formatConverted, true);
assert.notEqual(heicState.originalSrc, heicState.src);
assert.equal(heicState.thumbnailSource, 'worker');
assert.ok(await heicPage.locator('.evidence-photo img').evaluate((image) => image.naturalWidth > 0));
await heicPage.screenshot({ path: join(SHOTS, 'desktop-17-heic-import.png'), fullPage: true });
await heicPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await heicPage.reload({ waitUntil: 'networkidle' });
await heicPage.locator('.library-header [data-action="organizer"]').click();
await heicPage.locator('.evidence-photo img').first().waitFor({ state: 'visible' });
await heicPage.locator('.evidence-photo img').evaluate((image) => image.decode());
assert.ok(await heicPage.locator('.evidence-photo img').evaluate((image) => image.naturalWidth > 0));
pass('HEIC本地JPEG预览、原片独立保留、Worker缩略图与刷新恢复可用');
await closePage(heicPage);

const longPage = await makePage({ width: 1440, height: 900 });
await longPage.evaluate(async () => {
  const { state, renderLibrary } = await import('./gallery-memo.js');
  const seeds = state.works.slice(0, 6);
  for (let index = 6; index < 120; index += 1) {
    const seed = seeds[index % seeds.length];
    state.works.push({ ...seed, id: `W-${String(index + 1).padStart(3, '0')}` });
  }
  renderLibrary();
});
assert.equal(await longPage.locator('.artwork-card').count(), 30);
for (let attempt = 0; attempt < 8; attempt += 1) {
  if (await longPage.locator('.artwork-card').count() === 100) break;
  await longPage.locator('#scrollSentinel').evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
  await longPage.waitForTimeout(350);
}
assert.equal(await longPage.locator('.artwork-card').count(), 100);
await longPage.locator('#collectionPagination').waitFor({ state: 'visible' });
await longPage.locator('#collectionPagination').scrollIntoViewIfNeeded();
await longPage.waitForTimeout(900);
await longPage.screenshot({ path: join(SHOTS, 'desktop-07-pagination.png') });
await longPage.locator('#nextPage').click();
assert.equal(await longPage.locator('.artwork-card').count(), 20);
assert.equal(await longPage.locator('[data-work-id="W-101"]').count(), 1);
await longPage.locator('#previousPage').click();
assert.equal(await longPage.locator('.artwork-card').count(), 30);
assert.equal(await longPage.locator('[data-work-id="W-001"]').count(), 1);
await longPage.locator('[data-density="2"]').click();
for (let attempt = 0; attempt < 4 && await longPage.locator('.artwork-card').count() < 54; attempt += 1) {
  await longPage.locator('#scrollSentinel').evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
  await longPage.mouse.wheel(0, 240);
  await longPage.waitForTimeout(400);
}
assert.ok(await longPage.locator('.artwork-card').count() >= 54);
await longPage.waitForFunction(() => [...document.querySelectorAll('.artwork-card')].filter((card) => card.getBoundingClientRect().top < innerHeight).every((card) => card.style.getPropertyValue('--row-span')));
pass('120 件作品滚动至 100 件后可翻页并返回，两列续载布局稳定');
await closePage(longPage);

const mobile = await makePage({ width: 390, height: 844 }, true);
assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await mobile.locator('[data-density="2"]').click();
await mobile.locator('.artwork-card img').evaluateAll((images) => images.forEach((image) => { image.loading = 'eager'; }));
await mobile.waitForFunction(() => [...document.querySelectorAll('.artwork-card')].every((card) => card.style.getPropertyValue('--row-span')));
assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await mobile.waitForTimeout(700);
await mobile.screenshot({ path: join(SHOTS, 'mobile-05-masonry.png'), fullPage: true });
await mobile.locator('[data-density="3"]').click();
await mobile.screenshot({ path: join(SHOTS, 'mobile-01-library.png'), fullPage: true });
await mobile.locator('[data-work-id="W-003"]').click();
await mobile.locator('#detailDialog').waitFor({ state: 'visible' });
const detailScrollSize = await mobile.locator('.detail-main').evaluate((element) => ({ scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }));
assert.ok(detailScrollSize.scrollHeight > detailScrollSize.clientHeight);
assert.equal(await mobile.locator('.detail-artboard > img').evaluate((image) => getComputedStyle(image).objectFit), 'contain');
const backgroundScroll = await mobile.evaluate(() => window.scrollY);
const mobileDetailBox = await mobile.locator('.detail-main').boundingBox();
await mobile.mouse.move(mobileDetailBox.x + mobileDetailBox.width / 2, mobileDetailBox.y + Math.min(300, mobileDetailBox.height / 2));
await mobile.mouse.wheel(0, 550);
await mobile.waitForTimeout(250);
assert.ok(await mobile.locator('.detail-main').evaluate((element) => element.scrollTop > 0));
assert.equal(await mobile.evaluate(() => window.scrollY), backgroundScroll);
await mobile.screenshot({ path: join(SHOTS, 'mobile-04-detail-scroll.png') });
await mobile.locator('[data-detail-tab="evidence"]').click();
assert.ok(await mobile.locator('.detail-evidence-empty').isVisible());
await mobile.locator('[data-detail-close]').first().click();
await mobile.locator('#backupInput').setInputFiles(evidenceBackupPath);
await mobile.locator('#confirmBackup').click();
await mobile.locator('#backupDialog').waitFor({ state: 'hidden' });
await mobile.locator('[data-work-id="W-007"]').click();
await mobile.locator('[data-detail-tab="evidence"]').click();
await mobile.locator('[data-evidence-photo-id]').first().click();
await mobile.locator('#evidenceDialog').waitFor({ state: 'visible' });
assert.equal(await mobile.locator('#evidenceViewerImage').isVisible(), true);
assert.match(await mobile.locator('#evidenceSourceNote').textContent(), /未经处理的真实输入照片/);
await mobile.screenshot({ path: join(SHOTS, 'mobile-07-evidence.png') });
await mobile.locator('[data-evidence-close]').click();
await mobile.locator('#detailDialog').waitFor({ state: 'visible' });
await mobile.locator('[data-detail-close]').first().click();
await mobile.locator('[data-work-id="W-003"]').click();
await mobile.locator('[data-detail-tab="work"]').click();
await mobile.locator('.detail-primary-action').click();
await mobile.waitForFunction(() => {
  const image = document.querySelector('.is-zen .detail-artboard img');
  const stage = document.querySelector('.is-zen .detail-main');
  return image?.naturalWidth > 0 && image.getBoundingClientRect().height > innerHeight / 2
    && stage.clientHeight === document.querySelector('#detailDialog').clientHeight;
});
await mobile.screenshot({ path: join(SHOTS, 'mobile-09-viewing.png') });
await mobile.locator('.zen-exit').click();
await mobile.locator('[data-detail-close]').first().click();
await mobile.waitForFunction(() => !document.documentElement.classList.contains('modal-open'));
assert.equal(await mobile.locator('html.modal-open').count(), 0);
pass('手机详情在前景滚动且背景保持锁定，全屏欣赏显示作品');
await mobile.locator('.library-header [data-action="organizer"]').click();
await mobile.locator('.work-group').first().waitFor({ state: 'visible', timeout: 30000 });
await mobile.locator('#demoResetButton').click();
await mobile.locator('#demoResetButton:enabled').waitFor();
await mobile.locator('[data-photo-id="A–01-P1"]').scrollIntoViewIfNeeded();
assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await mobile.screenshot({ path: join(SHOTS, 'mobile-02-organizer.png'), fullPage: true });
const touchPhotoBounds = await mobile.locator('[data-photo-id="A–01-P1"]').boundingBox();
const touchCdp = await mobile.context().newCDPSession(mobile);
await touchCdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchPhotoBounds.x + 30, y: touchPhotoBounds.y + 50 }] });
await mobile.waitForTimeout(700);
assert.equal(await mobile.locator('#photoContextMenu').isVisible(), true);
await mobile.screenshot({ path: join(SHOTS, 'mobile-08-photo-context-menu.png') });
await touchCdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await mobile.keyboard.press('Escape');
assert.equal(await mobile.locator('#photoContextMenu').isVisible(), false);
await mobile.locator('#correctButton').click();
await mobile.locator('#correctionDialog').waitFor({ state: 'visible' });
await mobile.locator('#correctionImage').evaluate((image) => image.decode());
await mobile.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
await mobile.screenshot({ path: join(SHOTS, 'mobile-03-correction.png'), fullPage: true });
const mobileHandleBounds = await mobile.locator('[data-corner="0"]').boundingBox();
await mobile.mouse.move(mobileHandleBounds.x + mobileHandleBounds.width / 2, mobileHandleBounds.y + mobileHandleBounds.height / 2);
await mobile.mouse.down();
assert.equal(await mobile.locator('#correctionLoupe').isVisible(), true);
await mobile.waitForFunction(() => Number(getComputedStyle(document.querySelector('#correctionLoupe')).opacity) > 0.99);
const mobileLoupeBounds = await mobile.locator('#correctionLoupe').boundingBox();
assert.ok(mobileLoupeBounds.x >= 0 && mobileLoupeBounds.y >= 0 && mobileLoupeBounds.x + mobileLoupeBounds.width <= 390);
await mobile.screenshot({ path: join(SHOTS, 'mobile-06-correction-loupe.png') });
await mobile.mouse.up();
assert.equal(await mobile.locator('#correctionLoupe').isVisible(), false);
assert.equal(await mobile.locator('.corner-handle').count(), 4);
pass('390px 作品库、整理台与校正页无横向溢出');
await closePage(mobile);

const completeBackupEntries = unzipSync(await readFile(completeBackupPath));
const completeManifest = JSON.parse(strFromU8(completeBackupEntries['gallery-memo-backup/manifest.json']));
const expectedGroup = JSON.parse(strFromU8(completeBackupEntries['gallery-memo-backup/groups.json'])).find((group) => group.id === 'A–01');
const expectedCorrectedAsset = completeManifest.assets.find((asset) => asset.id === expectedGroup.correctedAssetId);
const expectedOriginalAsset = completeManifest.assets.find((asset) => asset.id === expectedGroup.photos[0].assetId);
const expectedCorrectedHash = expectedCorrectedAsset.sha256;
const expectedOriginalHash = expectedOriginalAsset.sha256;
assert.ok(expectedCorrectedAsset.path.endsWith('.webp'));
assert.ok(expectedOriginalAsset.path.endsWith('.jpg'));
function backupVariant(mutate) {
  const entries = { ...completeBackupEntries };
  mutate(entries);
  return Buffer.from(zipSync(entries));
}
const invalidBackups = [
  {
    name: 'incompatible.zip',
    expected: /不兼容的备份版本/,
    buffer: backupVariant((entries) => {
      const manifest = { ...completeManifest, version: 99 };
      entries['gallery-memo-backup/manifest.json'] = strToU8(JSON.stringify(manifest));
    }),
  },
  {
    name: 'missing-asset.zip',
    expected: /备份缺少图片资产/,
    buffer: backupVariant((entries) => {
      delete entries[`gallery-memo-backup/${completeManifest.assets[0].path}`];
    }),
  },
  {
    name: 'corrupt-asset.zip',
    expected: /图片完整性校验失败/,
    buffer: backupVariant((entries) => {
      const path = `gallery-memo-backup/${completeManifest.assets[0].path}`;
      const bytes = entries[path].slice();
      bytes[0] ^= 255;
      entries[path] = bytes;
    }),
  },
];
const restorePage = await makePage({ width: 1440, height: 1000 });
const originalRestoredIds = await restorePage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return state.works.map((work) => work.id);
});
for (const invalid of invalidBackups) {
  await restorePage.locator('#backupInput').setInputFiles({ name: invalid.name, mimeType: 'application/zip', buffer: invalid.buffer });
  await restorePage.locator('#backupError').waitFor({ state: 'visible' });
  assert.match(await restorePage.locator('#backupError').textContent(), invalid.expected);
  const afterInvalidIds = await restorePage.evaluate(async () => {
    const { state } = await import('./gallery-memo.js');
    return state.works.map((work) => work.id);
  });
  assert.deepEqual(afterInvalidIds, originalRestoredIds);
  assert.equal(await restorePage.locator('.artwork-card').count(), 6);
  await restorePage.locator('#cancelBackup').click();
  await restorePage.locator('#backupDialog').waitFor({ state: 'hidden' });
}
await attachBackupFixture(restorePage, completeBackupPath);
const interruptedRestore = await restorePage.evaluate(async () => {
  const { readBackup, restoreBackup } = await import('./src/backup.js');
  const input = document.querySelector('#probeBackupFixture');
  const backup = await readBackup(input.files[0]);
  input.remove();
  const controller = new AbortController();
  let failure;
  try {
    await restoreBackup(backup, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.phase === 'restore') controller.abort();
      },
    });
  } catch (error) {
    failure = error;
  }
  const { state } = await import('./gallery-memo.js');
  return { name: failure?.name, workIds: state.works.map((work) => work.id) };
});
assert.equal(interruptedRestore.name, 'AbortError');
assert.deepEqual(interruptedRestore.workIds, originalRestoredIds);
pass('损坏、缺图、版本不兼容与恢复中断均不会破坏现有作品库');

const legacyBackup = backupVariant((entries) => {
  const legacyAssets = completeManifest.assets.map((asset) => ({ ...asset, path: `assets/${asset.id}` }));
  for (const asset of completeManifest.assets) {
    entries[`gallery-memo-backup/assets/${asset.id}`] = entries[`gallery-memo-backup/${asset.path}`];
    delete entries[`gallery-memo-backup/${asset.path}`];
  }
  entries['gallery-memo-backup/manifest.json'] = strToU8(JSON.stringify({ ...completeManifest, assets: legacyAssets }));
});
await restorePage.locator('#backupInput').setInputFiles({ name: 'legacy-without-extensions.zip', mimeType: 'application/zip', buffer: legacyBackup });
await restorePage.locator('#confirmBackup').waitFor({ state: 'visible' });
assert.equal(await restorePage.locator('#backupAssetCount').textContent(), `${completeManifest.assetCount} 张`);
await restorePage.locator('#cancelBackup').click();
await restorePage.locator('#backupDialog').waitFor({ state: 'hidden' });
assert.equal(await restorePage.locator('.artwork-card').count(), 6);
pass('新备份图片带正确扩展名，旧无扩展名备份仍可读取');

await restorePage.locator('#backupInput').setInputFiles(completeBackupPath);
await restorePage.locator('#confirmBackup').waitFor({ state: 'visible' });
assert.match(await restorePage.locator('#backupDescription').textContent(), /当前浏览器有 6 件作品/);
assert.equal(await restorePage.locator('#backupGroupCount').textContent(), '4 组');
await restorePage.screenshot({ path: join(SHOTS, 'desktop-27-backup-restore-confirm.png') });
await restorePage.locator('#cancelBackup').click();
assert.equal(await restorePage.locator('.artwork-card').count(), 6);
await restorePage.locator('#backupInput').setInputFiles(completeBackupPath);
await restorePage.locator('#confirmBackup').waitFor({ state: 'visible' });
await restorePage.evaluate(async () => {
  const { writeSnapshot } = await import('./src/database.js');
  await writeSnapshot({ works: [], groups: [], meta: null });
});
await restorePage.locator('#confirmBackup').click();
await restorePage.locator('#backupDialog').waitFor({ state: 'hidden', timeout: 30000 });
const restoredBackupState = await restorePage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const group = state.groups.find((item) => item.id === 'A–01');
  const hashSource = async (source) => {
    const bytes = await (await fetch(source)).arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
  };
  return {
    workIds: state.works.map((work) => work.id),
    groupCount: state.groups.length,
    activeGroupId: state.activeGroupId,
    title: group.metadata.title,
    labelText: group.labelText,
    roles: group.photos.map((photo) => photo.role),
    adjustments: group.tonalAdjustments,
    historyLength: group.tonalHistory?.length,
    correctedHash: await hashSource(group.correctedSrc),
    originalHash: await hashSource(group.photos[0].src),
  };
});
assert.deepEqual(restoredBackupState.workIds, originalRestoredIds);
assert.equal(restoredBackupState.groupCount, 4);
assert.equal(restoredBackupState.activeGroupId, 'A–01');
assert.equal(restoredBackupState.title, expectedGroup.metadata.title);
assert.equal(restoredBackupState.labelText, expectedGroup.labelText);
assert.deepEqual(restoredBackupState.roles, expectedGroup.photos.map((photo) => photo.role));
assert.deepEqual(restoredBackupState.adjustments, { brightness: 110, exposure: .1, contrast: 110 });
assert.equal(restoredBackupState.historyLength, 3);
assert.equal(restoredBackupState.correctedHash, expectedCorrectedHash);
assert.equal(restoredBackupState.originalHash, expectedOriginalHash);
await restorePage.reload({ waitUntil: 'networkidle' });
await restorePage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await restorePage.locator('.library-header [data-action="organizer"]').click();
await restorePage.locator('.work-group').first().waitFor({ state: 'visible' });
assert.equal(await restorePage.locator('.work-group').count(), 4);
assert.equal(await restorePage.locator('[data-preview-mode="corrected"]').getAttribute('class'), 'is-active');
assert.ok((await restorePage.locator('.inspector-preview img').getAttribute('src')).startsWith('blob:'));
await restorePage.screenshot({ path: join(SHOTS, 'desktop-28-backup-restored.png'), fullPage: true });
pass('清空后恢复保留作品ID、照片角色、展签、原图、处理图与微调历史');
await closePage(restorePage);

const visualPage = await makePage({ width: 1440, height: 1000 });
await visualPage.locator('.library-header [data-action="organizer"]').click();
await visualPage.locator('.work-group').first().waitFor({ state: 'visible' });
await visualPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  state.groups.forEach((group) => group.photos.forEach((photo) => { photo.role = 'unassigned'; }));
});
await visualPage.locator('#visualAnalysisButton').click();
await visualPage.waitForFunction(() => !document.querySelector('#visualAnalysisButton').disabled && !document.querySelector('#visualPanel').hidden);
const initialVisualRoles = await visualPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return Object.fromEntries(state.groups[0].photos.map((photo) => [photo.id, photo.visualSuggestion?.role]));
});
assert.deepEqual(initialVisualRoles, { 'A–01-P1': 'subject', 'A–01-P2': 'context', 'A–01-P3': 'label' });
assert.equal(await visualPage.locator('[data-accept-visual-merge]').count(), 0);
await visualPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  const source = state.groups.find((group) => group.id === 'A–01');
  const context = structuredClone(source.photos[1]);
  context.id = 'A–90-P1';
  context.role = 'unassigned';
  delete context.visualSuggestion;
  state.groups.push({
    id: 'A–90',
    photos: [context],
    metadata: { title: '', artist: '', year: '', originalTitle: '', medium: '' },
    ocrDone: false,
    corrected: false,
    correctedSrc: null,
  });
});
await visualPage.locator('#visualAnalysisButton').click();
await visualPage.locator('[data-accept-visual-merge]').first().waitFor({ state: 'visible', timeout: 5000 });
const mergeSuggestion = await visualPage.locator('[data-accept-visual-merge]').first().getAttribute('data-accept-visual-merge');
assert.equal(mergeSuggestion, 'A–01::A–90');
await visualPage.screenshot({ path: join(SHOTS, 'desktop-29-visual-suggestions.png'), fullPage: true });
await visualPage.locator('[data-accept-visual-merge="A–01::A–90"]').click();
assert.equal(await visualPage.locator('.work-group').count(), 4);
await visualPage.locator('#applyVisualRoles').click();
await visualPage.locator('[data-photo-id="A–01-P2"]').click();
await visualPage.locator('[data-role="extra"]').click();
await visualPage.locator('[data-photo-id="A–01-P3"]').click();
await visualPage.locator('[data-ignore-visual-role="A–01-P3"]').click();
const visualMetrics = await visualPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return state.visualStats;
});
assert.equal(visualMetrics.suggestedRoles, 10);
assert.equal(visualMetrics.acceptedRoles, 8);
assert.equal(visualMetrics.correctedRoles, 1);
assert.equal(visualMetrics.ignoredRoles, 1);
assert.equal(visualMetrics.suggestedMerges, 1);
assert.equal(visualMetrics.acceptedMerges, 1);
assert.match(await visualPage.locator('#visualStats').textContent(), /约少做 9 次手动操作/);
await visualPage.screenshot({ path: join(SHOTS, 'desktop-30-visual-metrics.png'), fullPage: true });
pass('本地视觉角色建议、跨组相似合并及人工修正统计可用');

await visualPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await visualPage.reload({ waitUntil: 'networkidle' });
await visualPage.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
await visualPage.locator('.library-header [data-action="organizer"]').click();
await visualPage.locator('#visualPanel').waitFor({ state: 'visible' });
const restoredVisualStats = await visualPage.evaluate(async () => {
  const { state } = await import('./gallery-memo.js');
  return state.visualStats;
});
assert.deepEqual(restoredVisualStats, visualMetrics);
await visualPage.setViewportSize({ width: 390, height: 844 });
assert.ok(await visualPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await visualPage.screenshot({ path: join(SHOTS, 'mobile-09-visual-suggestions.png'), fullPage: true });
pass('视觉建议与统计刷新后恢复，390px 无横向溢出');
await closePage(visualPage);

await probePersistenceRecovery({ browser, base: BASE, watch, pass });
await probeStorageMaintenance({ browser, base: BASE, watch, pass });
await probeThemes({ browser, base: BASE, watch, pass });
await probeLanguages({ browser, base: BASE, watch, pass });

assert.deepEqual(errors, []);
pass('全流程无浏览器脚本错误');
console.log(JSON.stringify({ checks: checks.length, errors, shots: SHOTS }, null, 2));
await browser.close();

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));
const ORIGINAL = fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url));

async function checkMuseumLabelEntry(page, viewport) {
  await page.locator('[data-photo-id="A–01-P3"]').click();
  const block = page.locator('.ocr-block');
  assert.deepEqual(await block.locator('button').allTextContents(), ['框选展签区域']);
  assert.equal(await block.getByRole('button', { name: '框选展签区域' }).evaluate((button) => getComputedStyle(button).fontSize), '13px');
  await block.screenshot({ path: join(SHOTS, `theme-museum-${viewport}-label-entry.png`) });
  await block.getByRole('button', { name: '框选展签区域' }).click();
  await page.locator('#correctionDialog[data-mode="label"]').waitFor();
  await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
  assert.equal(await page.locator('.artwork-correction-heading').isVisible(), false);
  assert.equal(await page.locator('.nav-item[data-action="organizer"]').evaluate((node) => getComputedStyle(node, '::before').content), '""');
  assert.ok(await page.locator('#correctionDialog').evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await page.screenshot({ path: join(SHOTS, `theme-museum-${viewport}-label-region.png`) });
  await page.locator('#closeCorrection').click();
  assert.equal(await block.locator('#ocrRawText').count(), 0);
}

async function checkLabelFooter(page, screenshotName) {
  const bounds = await page.locator('.detail-info').evaluate((info) => {
    const box = (selector) => info.querySelector(selector).getBoundingClientRect();
    const badge = box('.source-badge');
    const edit = box('[data-edit-label]');
    const correction = box('[data-reedit-work]');
    return {
      metadataBottom: box('.metadata-list').bottom,
      editTop: edit.top,
      editBottom: edit.bottom,
      correctionTop: correction.top,
      centersDifference: Math.abs(badge.top + badge.height / 2 - edit.top - edit.height / 2),
      rightEdgesDifference: Math.abs(edit.right - correction.right),
      horizontalGap: edit.left - badge.right,
    };
  });
  assert.ok(bounds.editTop >= bounds.metadataBottom && bounds.editBottom <= bounds.correctionTop, JSON.stringify(bounds));
  assert.ok(bounds.centersDifference <= 1 && bounds.rightEdgesDifference <= 1 && bounds.horizontalGap >= 0, JSON.stringify(bounds));
  await page.locator('[data-reedit-work]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, screenshotName) });
}

async function darkroomScrollState(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('#correctionDialog');
    const children = ['.correction-body', '.correction-canvas-area', '.correction-panel']
      .map((selector) => dialog.querySelector(selector));
    return {
      scrollTop: dialog.scrollTop,
      pageTop: scrollY,
      nestedScrolls: children.map((element) => element.scrollTop),
      topEdges: children.map((element) => element.getBoundingClientRect().top),
    };
  });
}

async function expectWholeDarkroomScroll(page, gesture) {
  const dialog = page.locator('#correctionDialog');
  await dialog.evaluate(async (element) => {
    element.scrollTop = 0;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const before = await darkroomScrollState(page);
  await dialog.evaluate((element) => {
    element.dataset.probeScrollEnded = 'false';
    element.addEventListener('scrollend', () => { element.dataset.probeScrollEnded = 'true'; }, { once: true });
  });
  await gesture();
  await page.waitForFunction(() => {
    const element = document.querySelector('#correctionDialog');
    return element.scrollTop > 25 && element.dataset.probeScrollEnded === 'true';
  });
  const after = await darkroomScrollState(page);
  assert.deepEqual(after.nestedScrolls, [0, 0, 0]);
  assert.equal(after.pageTop, before.pageTop);
  for (const [index, top] of after.topEdges.entries()) {
    assert.ok(Math.abs(before.topEdges[index] - top - after.scrollTop + before.scrollTop) < 1, JSON.stringify({ before, after }));
  }
}

async function touchDrag(cdp, x, y, delta) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const step of [0.2, 0.4, 0.6, 0.8, 1]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + delta * step }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

export async function probeThemes({ browser, base, watch, pass }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const outsideRequests = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin) outsideRequests.push(url.href);
    });
    watch(page);
    await page.goto(base, { waitUntil: 'networkidle' });
    const picker = page.getByRole('switch', { name: '美术馆主题' });
    assert.equal(await picker.getAttribute('aria-checked'), 'false');
    assert.equal(await page.locator('.sidebar').evaluate((element) => getComputedStyle(element).position), 'fixed');
    await page.screenshot({ path: join(SHOTS, 'theme-retro-library.png') });
    await picker.screenshot({ path: join(SHOTS, 'theme-switch-retro.png') });

    await picker.press('Space');
    assert.equal(await picker.getAttribute('aria-checked'), 'true');
    await page.waitForFunction(() => {
      const frame = document.querySelector('.artwork-image-wrap');
      return getComputedStyle(document.body).backgroundColor === 'rgb(248, 247, 243)'
        && getComputedStyle(frame).backgroundColor === 'rgb(242, 240, 234)';
    });
    const colors = await page.evaluate(async () => {
      for (const [font, characters] of [
        ['500 24px "Noto Serif SC"', '作品库'],
        ['500 13px "Plus Jakarta Sans"', 'Gallery'],
        ['500 12px "Space Grotesk"', 'ARCHIVE'],
      ]) {
        const faces = await document.fonts.load(font, characters);
        if (!faces.some((face) => face.status === 'loaded')) throw new Error(`未加载本地字体 ${font}`);
      }
      const art = document.querySelector('.artwork-image-wrap');
      const navigation = document.querySelector('.sidebar');
      return {
        paper: getComputedStyle(document.body).backgroundColor,
        mat: getComputedStyle(art).backgroundColor,
        imageFilter: getComputedStyle(art.querySelector('img')).filter,
        barHeight: navigation.getBoundingClientRect().height,
        barPosition: getComputedStyle(navigation).position,
      };
    });
    assert.deepEqual(colors, {
      paper: 'rgb(248, 247, 243)',
      mat: 'rgb(242, 240, 234)',
      imageFilter: 'none',
      barHeight: 64,
      barPosition: 'sticky',
    });
    assert.deepEqual(outsideRequests, []);
    assert.match(await page.locator('.nav-item.is-active').textContent(), /作品库/);
    assert.equal(await page.locator('#museumPhotoCount').textContent(), '0');
    assert.equal(await page.locator('.collection-number').isVisible(), false);
    assert.ok(await page.locator('#libraryTitle').getByText('每一件都是作品本身。').isVisible());
    await picker.screenshot({ path: join(SHOTS, 'theme-switch-museum.png') });
    await page.screenshot({ path: join(SHOTS, 'theme-museum-library.png') });
    await page.locator('[data-filter="monet"]').click();
    assert.equal(await page.locator('.artwork-card').count(), 4);
    await page.locator('[data-filter="all"]').click();
    await page.locator('[data-density="2"]').click();
    await page.waitForFunction(() => document.querySelector('.artwork-card').style.getPropertyValue('--row-span'));
    await page.locator('[data-density="3"]').click();

    await page.locator('[data-work-id="W-001"]').click();
    await page.locator('.detail-info h2').waitFor();
    await page.screenshot({ path: join(SHOTS, 'theme-museum-detail.png') });
    await page.locator('[data-detail-tab="evidence"]').click();
    assert.ok(await page.locator('.detail-evidence-empty').isVisible());
    assert.equal(await page.locator('.evidence-item').count(), 0);
    await page.locator('[data-detail-tab="work"]').click();
    await page.locator('.detail-primary-action').click();
    await page.waitForFunction(() => {
      const image = document.querySelector('.is-zen .detail-artboard img');
      const stage = document.querySelector('.is-zen .detail-main');
      const dialog = document.querySelector('.detail-dialog');
      return dialog.clientWidth === innerWidth && image?.naturalWidth > 0 && image.getBoundingClientRect().height > 700
        && getComputedStyle(stage).backgroundColor === 'rgb(16, 25, 22)';
    });
    await page.screenshot({ path: join(SHOTS, 'theme-museum-viewing.png') });
    await page.locator('.zen-exit').click();
    await page.locator('.detail-topbar [data-detail-close]').click();
    await page.locator('.main-nav [data-action="organizer"]').click();
    await page.locator('.work-group').first().waitFor();
    assert.equal(await page.locator('#organizerView .header-description').textContent(), '先确认拍摄对象，再校正透视。你只需修正系统提出的建议，检查照片。');
    assert.ok(await page.locator('.ocr-block').isVisible());
    await page.screenshot({ path: join(SHOTS, 'theme-museum-organizer.png') });
    await checkMuseumLabelEntry(page, 'desktop');
    pass('复古为默认，美术馆纸本顶栏、原色画作、详情与全屏欣赏可用，三款字体在本地加载');

    await page.locator('.main-nav [data-action="darkroom"]').click();
    await page.locator('#correctionDialog').waitFor();
    await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
    assert.equal(await page.locator('#correctionPolygon').evaluate((shape) => getComputedStyle(shape).stroke), 'rgb(244, 220, 54)');
    assert.equal(await page.locator('.correction-canvas-area').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(16, 25, 22)');
    await page.screenshot({ path: join(SHOTS, 'theme-museum-darkroom.png') });
    await page.setViewportSize({ width: 1160, height: 540 });
    await page.waitForFunction(() => {
      const dialog = document.querySelector('#correctionDialog');
      return dialog.scrollHeight - dialog.clientHeight > 55;
    });
    for (const selector of ['.correction-stage', '.correction-panel']) {
      await expectWholeDarkroomScroll(page, async () => {
        const box = await page.locator(selector).boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + 65);
        await page.mouse.wheel(0, 145);
      });
    }
    await page.locator('#applyCorrection').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, 'theme-museum-darkroom-whole-scroll.png') });
    await page.locator('.main-nav [data-action="library"]').click();
    await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
    await page.locator('#libraryView').waitFor({ state: 'visible' });
    assert.ok(await page.locator('#searchInput').isEnabled());
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.locator('.main-nav [data-action="darkroom"]').click();
    await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
    await page.locator('.main-nav [data-action="organizer"]').click();
    await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
    await page.locator('#organizerView').waitFor({ state: 'visible' });
    pass('暗房顶部「作品库」与「整理照片」都能退出暗房并打开对应页面');
    await page.locator('#fileInput').setInputFiles(ORIGINAL);
    await page.locator('#batchSummary').filter({ hasText: '1 张照片 → 1 件作品' }).waitFor();
    await page.locator('.main-nav [data-action="darkroom"]').click();
    await page.locator('#toast').filter({ hasText: '请先在当前分组中指定一张作品主体' }).waitFor();
    assert.equal(await page.locator('#correctionDialog').isVisible(), false);
    await page.locator('[data-role="subject"]').click();
    await page.locator('[data-ocr-field="artist"]').fill('塞尚');
    await page.locator('.main-nav [data-action="darkroom"]').click();
    await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
    await page.locator('#applyCorrection').click();
    await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
    assert.ok(await page.locator('.tonal-controls').isVisible());
    await page.locator('#saveWorksButton').click();
    await page.locator('#confirmSaveWorksButton').click();
    await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
    assert.equal(await page.locator('#museumPhotoCount').textContent(), '1');
    assert.equal(await page.locator('#museumCollectionTitle').textContent(), '个人收藏');
    const importedWork = page.locator('[data-work-id="W-007"]');
    await importedWork.waitFor();
    assert.deepEqual(await page.locator('#authorFilters button').allTextContents(), ['全部', '莫奈', '梵高', '塞尚']);
    const original = await importedWork.locator('img').getAttribute('src');

    await picker.press('Enter');
    assert.equal(await picker.getAttribute('aria-checked'), 'false');
    assert.equal(await importedWork.locator('img').getAttribute('src'), original);
    assert.equal(await page.locator('.main-nav [data-action="darkroom"]').isVisible(), false);
    await picker.click();
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await picker.getAttribute('aria-checked'), 'true');
    await importedWork.waitFor();
    assert.equal(await page.locator('#museumPhotoCount').textContent(), '1');
    await importedWork.click();
    await checkLabelFooter(page, 'theme-museum-desktop-label-footer.png');
    await page.locator('[data-detail-tab="evidence"]').click();
    assert.equal(await page.locator('.evidence-item').count(), 1);
    await page.locator('.detail-topbar [data-detail-close]').click();
    pass('暗房使用真实校正流程，导入、校正和入库跨主题共享，主题选择刷新后保留');

    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await picker.isVisible(), true);
    assert.equal(await page.locator('.artwork-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(SHOTS, 'theme-museum-mobile-library.png') });
    await importedWork.click();
    await checkLabelFooter(page, 'theme-museum-mobile-label-footer.png');
    await page.locator('[data-edit-label]').click();
    assert.ok(await page.locator('#detail-label-title').isVisible());
    assert.ok(await page.locator('#detail-label-artist').isVisible());
    assert.equal(await page.locator('#detail-label-originalTitle').isVisible(), false);
    assert.equal(await page.locator('#detail-label-artistEn').isVisible(), false);
    assert.ok(await page.locator('.detail-main').evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
    await page.screenshot({ path: join(SHOTS, 'theme-museum-mobile-label-editor.png') });
    await page.locator('[data-cancel-label]').click();
    await page.locator('.detail-topbar [data-detail-close]').click();
    await page.locator('.main-nav [data-action="organizer"]').click();
    await page.locator('.work-group').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.screenshot({ path: join(SHOTS, 'theme-museum-mobile-organizer.png') });
    await checkMuseumLabelEntry(page, 'mobile');
    await page.locator('#correctButton').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 155));
    assert.ok(await page.evaluate(() => scrollY > 0));
    await page.locator('#correctButton').click();
    await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
    assert.ok(await page.locator('#correctionDialog').evaluate((node) => node.scrollWidth <= node.clientWidth));
    assert.equal((await page.locator('.sidebar').boundingBox()).y, 0);
    await page.screenshot({ path: join(SHOTS, 'theme-museum-mobile-darkroom.png') });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await expectWholeDarkroomScroll(page, async () => {
      const box = await page.locator('.correction-stage').boundingBox();
      await touchDrag(cdp, box.x + box.width / 2, box.y + box.height * .75, -130);
    });
    await page.locator('#correctionDialog').evaluate((element) => { element.scrollTop = 0; });
    await page.waitForFunction(() => document.querySelector('#correctionDialog').scrollTop === 0);
    const handle = page.locator('[data-corner="0"]');
    const handleBox = await handle.boundingBox();
    const points = await page.locator('#correctionPolygon').getAttribute('points');
    const opposite = await page.locator('[data-corner="2"]').boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: opposite.x + opposite.width / 2, y: opposite.y + opposite.height / 2 }] });
    assert.equal(await page.locator('#correctionPolygon').getAttribute('points'), points);
    await page.locator('#correctionHint.is-order-blocked').waitFor();
    await page.screenshot({ path: join(SHOTS, 'theme-museum-mobile-corner-warning.png') });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touchDrag(cdp, handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2, 26);
    assert.notEqual(await page.locator('#correctionPolygon').getAttribute('points'), points);
    assert.equal(await page.locator('#correctionHint.is-order-blocked').count(), 0);
    assert.equal((await darkroomScrollState(page)).scrollTop, 0);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.locator('#applyCorrection').click();
    await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
    await page.locator('#correctButton').click();
    await page.locator('#applyCorrection').scrollIntoViewIfNeeded();
    await page.locator('.main-nav [data-action="library"]').click();
    await page.locator('#correctionDialog').waitFor({ state: 'hidden' });
    await page.locator('#libraryView').waitFor({ state: 'visible' });
    await page.locator('.main-nav [data-action="organizer"]').click();
    pass('暗房桌面滚轮及手机滑动共用整页滚动，拖角点只移动选区，滚动后顶部导航仍可用');
    await picker.click();
    assert.ok(await page.locator('#organizerView').isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.setViewportSize({ width: 320, height: 760 });
    await picker.scrollIntoViewIfNeeded();
    const switchBounds = await picker.boundingBox();
    assert.ok(switchBounds.x >= 0 && switchBounds.x + switchBounds.width <= 320);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    for (const checked of [true, false]) {
      const box = await picker.boundingBox();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.getByRole('switch', { name: '美术馆主题', checked }).waitFor();
    }
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.locator('.main-nav [data-action="library"]').click();
    for (const selector of ['.brand strong', '#libraryTitle']) {
      const lines = await page.locator(selector).evaluate((element) => {
        const textRanges = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
        return textRanges.flatMap((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()];
        }).length;
      });
      assert.equal(lines, 1, selector);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    pass('主题开关支持点击、触摸与键盘，320px 可操作并保留当前视图，复古标题保持整行');

    await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
    await page.evaluate(async () => {
      const { writeSnapshot } = await import('./src/database.js');
      const authors = [
        ['草间弥生', 'Yayoi Kusama', 4], ['YAYOI KUSAMA', '', 1],
        ['莫兰迪', 'Giorgio Morandi', 4], ['An Artist With A Long Name', '', 3],
        ['雷诺阿', '', 2], ['Unknown artist', '', 6],
      ];
      const works = authors.flatMap(([artist, artistEn, count]) => Array.from({ length: count }, (_, index) => ({
        id: `rank-${artist}-${index}`, title: `${artist} ${index}`, artist, artistEn,
        image: './assets/the-bedroom.jpg', filter: 'monet',
      })));
      await writeSnapshot({ works, groups: [], meta: { filter: 'gogh' } });
    });
    await page.reload({ waitUntil: 'networkidle' });
    await picker.click();
    const filters = page.locator('#authorFilters button');
    assert.deepEqual(await filters.allTextContents(), ['全部', '草间弥生', '莫兰迪', 'An Artist With A Long Name']);
    assert.equal(await filters.first().getAttribute('aria-pressed'), 'true');
    await filters.filter({ hasText: /^草间弥生$/ }).click();
    assert.equal(await page.locator('.artwork-card').count(), 5);
    await page.locator('#searchInput').fill('YAYOI KUSAMA 0');
    assert.equal(await page.locator('.artwork-card').count(), 1);
    assert.deepEqual(await filters.allTextContents(), ['全部', '草间弥生', '莫兰迪', 'An Artist With A Long Name']);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.screenshot({ path: join(SHOTS, 'theme-museum-author-filters.png') });
    pass('作者筛选按全库累计取前三，合并已知中英文名，排除待确认作者，并与搜索叠加');
  } finally {
    await context.close();
  }
}

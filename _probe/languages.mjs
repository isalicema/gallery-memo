import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));
const evidence = join(SHOTS, 'languages');

async function checkLayout(page, selectors) {
  const layout = await page.evaluate((selectors) => {
    const problems = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width + 1) problems.push('page overflow');
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (!element.getClientRects().length) continue;
        const box = element.getBoundingClientRect();
        if (box.left < -1 || box.right > width + 1 || element.scrollWidth > element.clientWidth + 1) {
          problems.push(`${selector} (${element.textContent.trim()}): ${box.left}, ${box.right}, ${element.scrollWidth}/${element.clientWidth}`);
        }
        const visibleControls = [...element.children].filter((child) => child.matches('button, nav, .sidebar-tools, .brand, .dialog-tools') && child.getClientRects().length);
        for (const [index, first] of visibleControls.entries()) {
          const a = first.getBoundingClientRect();
          for (const second of visibleControls.slice(index + 1)) {
            const b = second.getBoundingClientRect();
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
              problems.push(`${selector}: overlapping controls ${first.textContent.trim()} / ${second.textContent.trim()}`);
            }
          }
        }
      }
    }
    return problems;
  }, selectors);
  assert.deepEqual(layout, []);
}

async function shot(page, width, language, view) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(evidence, `${width}-${language}-${view}.png`), animations: 'disabled' });
}

export async function probeLanguages({ browser, base, watch, pass }) {
  await mkdir(evidence, { recursive: true });
  for (const width of [320, 390, 768, 1440]) {
    const mobile = width <= 390;
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 844 : 960 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await page.addInitScript(() => localStorage.setItem('gallery-memo-theme', 'retro'));
      watch(page);
      await page.goto(base);
      const top = page.locator('.sidebar .language-switch');
      const html = page.locator('html');
      const search = page.locator('#searchInput');
      assert.equal(await html.getAttribute('lang'), 'zh-CN');
      assert.equal(await html.getAttribute('data-theme'), 'museum');
      assert.equal(await page.locator('#themeToggle').count(), 0);
      await shot(page, width, 'zh', 'collection');
      await search.fill('Water Lilies');
      const cards = page.locator('.artwork-card');
      assert.equal(await cards.count(), 2);
      const heldCard = await cards.first().elementHandle();
      await top.press('Space');
      assert.equal(await top.getAttribute('aria-checked'), 'true');
      assert.equal(await html.getAttribute('lang'), 'en');
      assert.equal(await html.getAttribute('data-theme'), 'museum');
      assert.equal(await search.inputValue(), 'Water Lilies');
      assert.equal(await search.getAttribute('aria-label'), 'Search art or artists');
      assert.ok(await heldCard.evaluate((card) => card.isConnected));
      assert.equal(await cards.count(), 2);
      assert.match(await cards.first().textContent(), /Water Lilies/);
      await search.fill('');
      await search.blur();
      await checkLayout(page, ['.sidebar', '.main-nav', '#libraryTitle', '.collection-strip', '.collection-actions', '.library-toolbar']);
      await shot(page, width, 'en', 'collection');

      await page.locator('[data-work-id="W-002"]').click();
      assert.equal(await page.locator('#detailWorkTitle').textContent(), 'Water Lilies');
      assert.equal(await page.locator('.detail-artist').textContent(), 'Claude Monet');
      await page.getByRole('button', { name: 'Edit label', exact: true }).click();
      const title = page.locator('#detail-label-title');
      assert.equal(await title.inputValue(), '睡莲');
      await title.fill('自写作品 “draft” <em>');
      await title.evaluate((element) => element.setSelectionRange(0, 4));
      await page.locator('.detail-label-editor details summary').click();
      const raw = page.locator('#detail-labelText');
      await raw.fill('展签原文 \nArtist text');
      const editor = page.locator('#detailDialog .language-switch');
      await editor.click();
      assert.equal(await title.getAttribute('placeholder'), '待确认');
      assert.deepEqual(await title.evaluate((element) => [element.value, element.selectionStart, element.selectionEnd]), ['自写作品 “draft” <em>', 0, 4]);
      assert.equal(await raw.inputValue(), '展签原文 \nArtist text');
      assert.equal(await page.locator('.detail-label-editor details').getAttribute('open'), '');
      await shot(page, width, 'zh', 'edit-label');
      await editor.press('Enter');
      await checkLayout(page, ['.detail-topbar', '.detail-main', '.detail-label-actions']);
      await shot(page, width, 'en', 'edit-label');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await page.locator('#detailWorkTitle').textContent(), 'Water Lilies');
      await page.getByRole('button', { name: 'Close artwork details' }).click();

      await page.locator('.main-nav [data-action="organizer"]').click();
      await page.locator('.work-group').first().waitFor();
      await checkLayout(page, ['.stepper', '.organizer-toolbar', '.toolbar-actions', '.panel-caption', '.group-open', '.inspector']);
      await shot(page, width, 'en', 'organizer');
      await top.click();
      await shot(page, width, 'zh', 'organizer');
      await page.locator('[data-select-photo="A–01-P1"]').check();
      await page.locator('#correctButton').click();
      await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
      await page.locator('#includeFrame').check();
      await page.locator('#correctionDialog').evaluate((dialog) => { dialog.scrollTop = 0; });
      const points = await page.locator('#correctionPolygon').getAttribute('points');
      await shot(page, width, 'zh', 'darkroom');
      await top.click();
      assert.equal(await page.locator('#correctionPolygon').getAttribute('points'), points);
      assert.equal(await page.locator('#includeFrame').isChecked(), true);
      assert.equal(await page.locator('[data-corner="0"]').getAttribute('aria-label'), '01 Top left');
      assert.equal(await page.locator('#correctionPanelTitle').textContent(), 'Perspective correction');
      const cornerOrder = page.locator('.corner-order-item');
      assert.deepEqual((await cornerOrder.allTextContents()).map((entry) => entry.replace(/\s*→\s*$/u, '')),
        ['01 Top left', '02 Top right', '03 Bottom right', '04 Bottom left']);
      assert.ok(await cornerOrder.evaluateAll((corners) => corners.every((corner) => {
        const [number, position, arrow] = corner.children;
        const a = number.getBoundingClientRect();
        const b = position.getBoundingClientRect();
        return b.left - a.right >= 3 && (!arrow || Math.abs(arrow.getBoundingClientRect().top - b.top) <= 2);
      })));
      await checkLayout(page, ['#correctionDialog', '.correction-header', '.correction-panel', '.correction-order', '#applyCorrection']);
      await shot(page, width, 'en', 'darkroom');
      await page.locator('.correction-panel').evaluate((panel) => panel.scrollIntoView({ block: 'end' }));
      await shot(page, width, 'en', 'darkroom-settings');
      await page.locator('#closeCorrection').click();
      assert.ok(await page.locator('[data-select-photo="A–01-P1"]').isChecked());

      await page.locator('[data-photo-id="A–01-P3"]').click();
      await page.locator('#ocrLanguage').selectOption('eng');
      await page.getByRole('button', { name: 'Select label area' }).click();
      await page.waitForFunction(() => !document.querySelector('#applyCorrection').disabled);
      const labelPoints = await page.locator('#correctionPolygon').getAttribute('points');
      await top.click();
      assert.equal(await page.locator('#correctionPolygon').getAttribute('points'), labelPoints);
      await top.click();
      assert.match(await page.locator('#applyCorrection').textContent(), /Read this area/);
      await page.locator('#closeCorrection').click();
      assert.equal(await page.locator('#ocrLanguage').inputValue(), 'eng');

      await page.locator('.main-nav [data-action="library"]').click();
      await page.getByRole('button', { name: 'Local storage', exact: true }).click();
      await checkLayout(page, ['#storageDialog', '.backup-header', '.storage-stats', '.storage-footer']);
      await shot(page, width, 'en', 'storage');
      await page.getByRole('button', { name: 'Close local storage' }).click();

      const backup = page.waitForEvent('download');
      await page.locator('#exportButton').click();
      const validBackup = await backup;
      await page.locator('#backupDialog').waitFor({ state: 'hidden' });
      await page.locator('#backupInput').setInputFiles(await validBackup.path());
      await page.locator('#confirmBackup').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#backupTitle').textContent(), 'Restore this backup?');
      await checkLayout(page, ['#backupDialog', '.backup-header', '.backup-stats', '.backup-footer']);
      await shot(page, width, 'en', 'restore-confirmation');
      await page.locator('#backupDialog .language-switch').click();
      assert.equal(await page.locator('#backupTitle').textContent(), '确认恢复这份备份？');
      await shot(page, width, 'zh', 'restore-confirmation');
      await page.locator('#backupDialog .language-switch').click();
      await page.locator('#cancelBackup').click();
      await page.locator('#backupInput').setInputFiles({
        name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from('invalid backup'),
      });
      await page.locator('#backupError').waitFor({ state: 'visible' });
      assert.match(await page.locator('#backupError').textContent(), /^Could not read the ZIP/);
      await shot(page, width, 'en', 'restore-error');
      await page.getByRole('button', { name: 'Close backup dialog' }).click();
      await page.reload();
      await top.waitFor();
      assert.equal(await html.getAttribute('lang'), 'en');
      assert.equal(await page.locator('.artwork-card').count(), 6);
    } finally {
      await context.close();
    }
  }
  pass('中英切换保留搜索、表单选区、照片选择、暗房角点、OCR 语言和备份确认；四种宽度均通过英文布局检查');
}

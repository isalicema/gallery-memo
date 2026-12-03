import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));
const PROTECTED = [
  'shared-original', 'shared-label', 'display-a', 'display-b',
  'draft-original', 'draft-corrected', 'historical-output', 'meta-output', 'draft-live',
];
const ORPHANS = ['old-opfs', 'old-idb', 'old-both', 'new-reference'];

async function newPage(context, watch) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  watch(page);
  return page;
}

async function waitSaved(page) {
  await page.waitForFunction(() => document.querySelector('#saveStatus').textContent === '已保存到此浏览器');
}

async function waitResult(page, text) {
  await page.locator('#storageResult').filter({ hasText: text }).waitFor();
}

async function readDigests(page, ids) {
  return page.evaluate(async (assetIds) => {
    const { AssetStore } = await import('/src/asset-store.js');
    const store = new AssetStore();
    return Object.fromEntries(await Promise.all(assetIds.map(async (id) => {
      const blob = await store.read(id);
      const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      return [id, Array.from(new Uint8Array(hash))];
    })));
  }, ids);
}

async function assetInventory(page) {
  return page.evaluate(async () => {
    const { listFallbackAssets, listPendingAssets } = await import('/src/database.js');
    const { AssetStore } = await import('/src/asset-store.js');
    const directory = await new AssetStore().directory();
    const opfs = [];
    for await (const [id, handle] of directory.entries()) {
      if (handle.kind === 'file') opfs.push(id);
    }
    return { opfs: opfs.sort(), indexedDB: await listFallbackAssets(), pending: await listPendingAssets() };
  });
}

async function seedV2(page) {
  await page.evaluate(async () => {
    const source = await (await fetch('/assets/the-bedroom.jpg')).blob();
    const label = await (await fetch('/assets/water-lilies.jpg')).blob();
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('gallery-memo', 2);
      request.onupgradeneeded = () => {
        for (const name of ['works', 'groups', 'assets', 'pendingAssets']) {
          request.result.createObjectStore(name, { keyPath: 'id' });
        }
        request.result.createObjectStore('meta', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const root = await navigator.storage.getDirectory();
    const library = await root.getDirectoryHandle('gallery-memo', { create: true });
    const directory = await library.getDirectoryHandle('assets', { create: true });
    await directory.getDirectoryHandle('kept-directory', { create: true });
    for (const id of ['shared-original', 'display-a', 'draft-corrected', 'historical-output', 'old-opfs', 'old-both']) {
      const handle = await directory.getFileHandle(id, { create: true });
      const stream = await handle.createWritable();
      await stream.write(source);
      await stream.close();
    }

    const transaction = database.transaction(['works', 'groups', 'assets', 'meta'], 'readwrite');
    const works = transaction.objectStore('works');
    for (const suffix of ['a', 'b']) {
      works.put({
        id: `work-${suffix}`,
        title: `作品 ${suffix}`,
        sourceCount: 2,
        imageAssetId: `display-${suffix}`,
        evidence: [
          { id: `art-${suffix}`, role: 'subject', originalAssetId: 'shared-original', assetId: `display-${suffix}` },
          { id: `label-${suffix}`, role: 'label', assetId: 'shared-label' },
        ],
      });
    }
    transaction.objectStore('groups').put({
      id: 'draft',
      metadata: {},
      photos: [
        { id: 'draft-picture', role: 'subject', originalAssetId: 'draft-original', assetId: 'draft-corrected' },
        { id: 'draft-label', role: 'label', assetId: 'shared-label' },
        { id: 'live-only', role: 'extra', assetId: 'draft-live' },
      ],
      correctedAssetId: 'draft-corrected',
      tonalHistory: [{ outputAssetId: 'historical-output' }],
    });
    const fallback = transaction.objectStore('assets');
    for (const id of ['display-b', 'draft-original', 'draft-live', 'meta-output', 'old-idb', 'old-both', 'new-reference']) {
      fallback.put({ id, blob: source });
    }
    fallback.put({ id: 'shared-label', blob: label });
    transaction.objectStore('meta').put({ key: 'app', value: { activeGroupId: 'draft' } });
    transaction.objectStore('meta').put({ key: 'processing-history', value: { outputAssetId: 'meta-output' } });
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  });
}

export async function probeStorageMaintenance({ browser, base, watch, pass }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await context.addInitScript(() => {
      const MB = 1024 ** 2;
      let estimates = 0;
      Object.defineProperty(navigator.storage, 'estimate', {
        configurable: true,
        value: async () => ({ quota: 100 * MB, usage: (estimates++ ? 40 : 95) * MB }),
      });
    });
    const page = await newPage(context, watch);
    const seedUrl = new URL('/__probe-storage-seed', base).href;
    await page.route(seedUrl, (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Storage probe fixture</title><link rel="icon" href="data:,">',
    }), { times: 1 });
    await page.goto(seedUrl, { waitUntil: 'networkidle' });
    await seedV2(page);
    await page.goto(base, { waitUntil: 'networkidle' });
    await waitSaved(page);
    const upgrade = await page.evaluate(async () => {
      const { openDatabase, readSnapshot, writeSnapshot } = await import('./src/database.js');
      const { state } = await import('./gallery-memo.js');
      const database = await openDatabase();
      const snapshot = await readSnapshot();
      snapshot.groups[0].photos.pop();
      await writeSnapshot(snapshot);
      return { version: database.version, liveReference: state.groups[0].photos.at(-1).assetId };
    });
    assert.deepEqual(upgrade, { version: 3, liveReference: 'draft-live' });
    assert.equal(await page.locator('.artwork-card').count(), 2);
    const originalDigests = await readDigests(page, PROTECTED);
    const before = await assetInventory(page);

    await page.locator('#storageButton').click();
    await page.locator('#storageQuotaNote').filter({ hasText: '接近配额' }).waitFor();
    assert.equal(await page.locator('#storageUsed').textContent(), '95.0 MB');
    assert.equal(await page.locator('#storageQuota').textContent(), '100.0 MB');
    assert.equal(await page.locator('#storageAvailable').textContent(), '5.0 MB');
    await page.locator('#scanStorage').click();
    await waitResult(page, '可回收 4 张未引用图片');
    assert.deepEqual(await assetInventory(page), before);
    await page.screenshot({ path: join(SHOTS, 'desktop-32-storage-scan.png') });
    pass('存储配额显示用量与余量，接近上限时提示；扫描只预览回收项目');

    const other = await newPage(context, watch);
    await other.goto(base, { waitUntil: 'networkidle' });
    await waitSaved(other);
    await page.locator('#reclaimStorage').click();
    await waitResult(page, '请只保留当前看展备忘录标签页');
    assert.deepEqual(await assetInventory(page), before);
    await other.close();
    await page.evaluate(async () => {
      const { markPendingAssets, openDatabase, putFallbackAsset } = await import('./src/database.js');
      const { AssetStore } = await import('./src/asset-store.js');
      const database = await openDatabase();
      const transaction = database.transaction('meta', 'readwrite');
      transaction.objectStore('meta').put({ key: 'new-history', value: { originalAssetId: 'new-reference' } });
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
      });
      const store = new AssetStore();
      const original = await store.read('shared-original');
      await putFallbackAsset('after-scan', original);
      await markPendingAssets(['pending-image']);
      await store.write('pending-image', original);
    });
    const pendingDigest = await readDigests(page, ['pending-image']);

    await page.locator('#reclaimStorage').click();
    await waitResult(page, '已回收 3 张图片');
    assert.match(await page.locator('#storageResult').textContent(), /1 张已被引用或已处理/);
    await page.locator('#storageQuotaNote').filter({ hasNotText: '接近配额' }).waitFor();
    assert.equal(await page.locator('#storageUsed').textContent(), '40.0 MB');
    assert.equal(await page.locator('#storageAvailable').textContent(), '60.0 MB');
    const after = await assetInventory(page);
    for (const id of ORPHANS.slice(0, 3)) {
      assert.ok(!after.opfs.includes(id) && !after.indexedDB.includes(id), id);
    }
    assert.ok(after.indexedDB.includes('after-scan'));
    assert.ok(after.indexedDB.includes('new-reference'));
    assert.deepEqual(after.pending, ['pending-image']);
    assert.deepEqual(await readDigests(page, PROTECTED), originalDigests);
    assert.deepEqual(await readDigests(page, ['pending-image']), pendingDigest);
    pass('OPFS 和 IndexedDB 历史图片可回收，仅处理确认范围并复核引用与活动标签页');

    await page.setViewportSize({ width: 390, height: 844 });
    const dialog = page.locator('#storageDialog');
    assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    await page.screenshot({ path: join(SHOTS, 'mobile-10-storage-reclaimed.png') });
    await page.locator('#scanStorage').click();
    await waitResult(page, '可回收 1 张未引用图片');
    await page.locator('#closeStorage').click();
    await page.reload({ waitUntil: 'networkidle' });
    await waitSaved(page);
    const afterReload = await page.evaluate(async () => {
      const { state } = await import('./gallery-memo.js');
      const { createBackup, readBackup } = await import('./src/backup.js');
      const { blob } = await createBackup(state);
      const { snapshot, assets } = await readBackup(blob);
      return {
        works: snapshot.works.map((work) => work.evidence.map((photo) => photo.originalAssetId || photo.assetId)),
        originals: snapshot.groups.map((group) => group.photos[0].originalAssetId),
        sharedIdsInBackup: ['shared-original', 'shared-label'].filter((id) => assets.has(id)),
      };
    });
    assert.deepEqual(afterReload, {
      works: [['shared-original', 'shared-label'], ['shared-original', 'shared-label']],
      originals: ['draft-original'],
      sharedIdsInBackup: ['shared-original', 'shared-label'],
    });
    pass('两件作品共用的原片、展签、草稿原片和处理历史数据保持完整，重开后仍可导出共享证据');

    const cached = await page.evaluate(async () => {
      const { state } = await import('./gallery-memo.js');
      const { saveAppState } = await import('./src/persistence.js');
      const { readSnapshot } = await import('./src/database.js');
      const blob = await (await fetch('/assets/the-bedroom.jpg')).blob();
      const source = URL.createObjectURL(blob);
      await saveAppState({ ...state, works: [...state.works, { id: 'cache-test', image: source }] });
      const imageId = (await readSnapshot()).works.find((work) => work.id === 'cache-test').imageAssetId;
      await saveAppState(state);
      return { source, imageId, size: blob.size };
    });
    await page.locator('#storageButton').click();
    await page.locator('#scanStorage').click();
    await waitResult(page, '可回收 3 张未引用图片');
    await page.locator('#reclaimStorage').click();
    await waitResult(page, '已回收 3 张图片');
    const restoredSource = await page.evaluate(async (source) => {
      const { state } = await import('./gallery-memo.js');
      const { saveAppState } = await import('./src/persistence.js');
      const { readSnapshot } = await import('./src/database.js');
      const { AssetStore } = await import('./src/asset-store.js');
      await saveAppState({ ...state, works: [...state.works, { id: 'cache-test', image: source }] });
      const id = (await readSnapshot()).works.find((work) => work.id === 'cache-test').imageAssetId;
      return { id, size: (await new AssetStore().read(id)).size };
    }, cached.source);
    assert.notEqual(restoredSource.id, cached.imageId);
    assert.equal(restoredSource.size, cached.size);
    pass('同一标签页再次保存已回收的图片来源时，会重新写入完整图片');
  } finally {
    await context.close();
  }

  const limited = await browser.newContext();
  try {
    await limited.addInitScript(() => {
      Object.defineProperty(navigator.storage, 'estimate', { value: async () => { throw new Error('unavailable'); } });
      Object.defineProperty(navigator, 'locks', { value: undefined });
    });
    const page = await newPage(limited, watch);
    await page.goto(base, { waitUntil: 'networkidle' });
    await waitSaved(page);
    await page.locator('#storageButton').click();
    await page.locator('#storageQuotaNote').filter({ hasText: '暂未提供配额估算' }).waitFor();
    assert.equal(await page.locator('#storageAvailable').textContent(), '—');
    await page.locator('#scanStorage').click();
    await waitResult(page, '当前浏览器无法协调图片回收');
    assert.equal(await page.locator('#reclaimStorage').isVisible(), false);
    pass('浏览器缺少配额估算或跨页协调时，存储面板如实显示可用范围');
  } finally {
    await limited.close();
  }
}

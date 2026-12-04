import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachBackupFixture } from './fixtures.mjs';

const FIXTURE = fileURLToPath(new URL('../assets/the-bedroom.jpg', import.meta.url));
const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));

async function readStorage(page) {
  return page.evaluate(async () => {
    const { listPendingAssets, openDatabase, readSnapshot } = await import('./src/database.js');
    const { AssetStore } = await import('./src/asset-store.js');
    const database = await openDatabase();
    const request = database.transaction('assets').objectStore('assets').getAllKeys();
    const fallback = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const directory = await new AssetStore().directory();
    const files = [];
    for await (const name of directory.keys()) files.push(name);
    return {
      version: database.version,
      snapshot: await readSnapshot(),
      pending: await listPendingAssets(),
      fallback,
      files: files.sort(),
    };
  });
}

async function pauseAfterFirstImage(page) {
  await page.evaluate(() => {
    const close = FileSystemWritableFileStream.prototype.close;
    FileSystemWritableFileStream.prototype.close = async function () {
      await close.call(this);
      window.recoveryProbePaused = true;
      await new Promise(() => {});
    };
  });
}

async function openPage(context, url, watch) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  watch(page);
  await page.goto(url, { waitUntil: 'networkidle' });
  return page;
}

export async function probePersistenceRecovery({ browser, base, watch, pass }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const seedUrl = new URL('/__probe-v1', base).href;
    await context.route(seedUrl, (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Schema v1 probe</title><link rel="icon" href="data:,">',
    }), { times: 1 });
    const reader = await openPage(context, seedUrl, watch);
    const originalSize = await reader.evaluate(async () => {
      const original = await (await fetch('/assets/the-bedroom.jpg')).blob();
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open('gallery-memo', 1);
        request.onupgradeneeded = () => {
          for (const name of ['works', 'groups', 'assets']) request.result.createObjectStore(name, { keyPath: 'id' });
          request.result.createObjectStore('meta', { keyPath: 'key' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = database.transaction(['works', 'groups', 'meta', 'assets'], 'readwrite');
      transaction.objectStore('works').put({ id: 'v1-work', title: '既有作品', imageAssetId: 'v1-image' });
      transaction.objectStore('groups').put({
        id: 'v1-group',
        metadata: {},
        photos: [{ id: 'v1-photo', role: 'subject', assetId: 'v1-image' }],
      });
      transaction.objectStore('meta').put({ key: 'app', value: { activeGroupId: 'v1-group' } });
      transaction.objectStore('assets').put({ id: 'v1-image', blob: original });
      transaction.objectStore('assets').put({ id: 'untracked-v1-image', blob: original });
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
      });
      database.close();
      return original.size;
    });
    await reader.goto(base, { waitUntil: 'networkidle' });
    await reader.locator('[data-work-id="v1-work"] img').waitFor();
    const original = await readStorage(reader);
    assert.equal(original.version, 3);
    assert.deepEqual(original.pending, []);
    assert.deepEqual(original.fallback, ['untracked-v1-image', 'v1-image']);
    assert.equal(original.snapshot.groups[0].photos[0].assetId, 'v1-image');
    assert.equal(await reader.evaluate(async () => {
      const source = document.querySelector('[data-work-id="v1-work"] img').src;
      return (await (await fetch(source)).blob()).size;
    }), originalSize);
    pass('IndexedDB v1 原地升级保留作品、照片关系与旧图片');

    const writer = await openPage(context, base, watch);
    await pauseAfterFirstImage(writer);
    await writer.locator('.library-header [data-action="organizer"]').click();
    await writer.locator('#fileInput').setInputFiles(FIXTURE);
    await writer.waitForFunction(() => window.recoveryProbePaused);
    await writer.locator('#saveStatus').filter({ hasText: '正在保存' }).waitFor();
    await writer.locator('[data-role="subject"]').click();
    await writer.locator('#saveWorksButton').click();
    await writer.locator('#confirmSaveWorksButton').click();
    assert.match(await writer.locator('#toast').textContent(), /正在保存到本地/);

    // Another tab can load the committed snapshot while the writer still owns its staged images.
    await reader.reload({ waitUntil: 'networkidle' });
    const inFlight = await readStorage(reader);
    assert.ok(inFlight.pending.length > 0);
    assert.equal(inFlight.files.length, 1);
    assert.ok(inFlight.pending.includes(inFlight.files[0]));
    assert.deepEqual(inFlight.snapshot, original.snapshot);
    await writer.close();
    await reader.reload({ waitUntil: 'networkidle' });
    const recovered = await readStorage(reader);
    assert.deepEqual(recovered, original);
    assert.match(await reader.locator('#toast').textContent(), /上次保存中断/);
    await reader.screenshot({ path: join(SHOTS, 'desktop-31-save-recovery.png') });
    pass('普通保存中途关闭标签页会回滚，另一标签页跳过仍在写入的图片');

    const exported = await reader.evaluate(async () => {
      const { createBackup, readBackup } = await import('./src/backup.js');
      const source = URL.createObjectURL(await (await fetch('/assets/the-bedroom.jpg')).blob());
      try {
        const { blob } = await createBackup({ works: [{ id: 'draft', image: source }], groups: [] });
        const backup = await readBackup(blob);
        return { id: backup.snapshot.works[0].id, assets: backup.assets.size };
      } finally {
        URL.revokeObjectURL(source);
      }
    });
    assert.deepEqual(exported, { id: 'draft', assets: 1 });
    assert.deepEqual(await readStorage(reader), original);
    pass('备份可导出未保存草稿，原库和图片存储保持原样');

    const retry = await reader.evaluate(async () => {
      const { saveAppState } = await import('./src/persistence.js');
      const { listPendingAssets, openDatabase, readSnapshot } = await import('./src/database.js');
      const photo = await (await fetch('/assets/the-bedroom.jpg')).blob();
      const source = URL.createObjectURL(photo);
      const workingState = {
        works: [{ id: 'new-work', image: source }],
        groups: [{ id: 'new-group', photos: [{ id: 'new-photo', src: source }] }],
      };
      const savedPut = IDBObjectStore.prototype.put;
      const savedWritable = FileSystemFileHandle.prototype.createWritable;
      // Fail after the OPFS file is created, then fail synchronously after metadata writes are queued.
      FileSystemFileHandle.prototype.createWritable = async () => { throw new Error('probe: OPFS write denied'); };
      IDBObjectStore.prototype.put = function (value) {
        if (this.name === 'groups') throw new Error('probe: metadata write interrupted');
        return savedPut.call(this, value);
      };
      let failure;
      try {
        await saveAppState(workingState);
      } catch (error) {
        failure = error.message;
      } finally {
        IDBObjectStore.prototype.put = savedPut;
      }
      const afterFailure = await readSnapshot();
      const pendingAfterFailure = await listPendingAssets();
      try {
        await saveAppState(workingState);
      } finally {
        FileSystemFileHandle.prototype.createWritable = savedWritable;
        URL.revokeObjectURL(source);
      }
      const saved = await readSnapshot();
      const assetId = saved.works[0].imageAssetId;
      const database = await openDatabase();
      const request = database.transaction('assets').objectStore('assets').get(assetId);
      const fallback = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return { failure, afterFailure, pendingAfterFailure, saved, fallbackSize: fallback.blob.size };
    });
    assert.equal(retry.failure, 'probe: metadata write interrupted');
    assert.deepEqual(retry.afterFailure, original.snapshot);
    assert.deepEqual(retry.pendingAfterFailure, []);
    assert.equal(retry.saved.works[0].imageAssetId, retry.saved.groups[0].photos[0].assetId);
    assert.equal(retry.fallbackSize, originalSize);
    await reader.reload({ waitUntil: 'networkidle' });
    await reader.waitForFunction(() => document.querySelector('[data-work-id="new-work"] img')?.naturalWidth > 0);
    assert.equal(await reader.locator('[data-work-id="new-work"] .artwork-title').textContent(), '未命名作品');
    const committed = await readStorage(reader);
    assert.deepEqual(committed.pending, []);
    assert.equal(committed.fallback.length, 3);
    assert.deepEqual(committed.files, []);
    pass('元数据提交失败会回滚，重试可复用同一来源并从 IndexedDB 读回图片');

    const restorer = await openPage(context, base, watch);
    await pauseAfterFirstImage(restorer);
    await attachBackupFixture(restorer, join(SHOTS, 'gallery-memo-complete-test.zip'));
    await restorer.evaluate(() => {
      void (async () => {
        const { readBackup, restoreBackup } = await import('./src/backup.js');
        const input = document.querySelector('#probeBackupFixture');
        const backup = await readBackup(input.files[0]);
        input.remove();
        await restoreBackup(backup);
      })();
    });
    await restorer.waitForFunction(() => window.recoveryProbePaused);
    const restoreInFlight = await readStorage(reader);
    assert.ok(restoreInFlight.pending.length > 0);
    assert.equal(restoreInFlight.files.length, committed.files.length + 1);
    assert.deepEqual(restoreInFlight.snapshot, committed.snapshot);
    await restorer.close();
    await reader.reload({ waitUntil: 'networkidle' });
    assert.deepEqual(await readStorage(reader), committed);
    pass('完整备份恢复中途关闭标签页会保留原库并清理本次临时图片');
  } finally {
    await context.close();
  }
}

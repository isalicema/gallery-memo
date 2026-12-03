import { referencedAssetIds } from './asset-references.js';
import { AssetStore } from './asset-store.js';
import { readLibraryRecords } from './database.js';
import { forgetAssetSources, snapshotAppState, WRITE_LOCK } from './persistence.js';

const OPEN_LIBRARY = 'gallery-memo:open-library';
const TAB_GATE = 'gallery-memo:library-tab-gate';
const assetStore = new AssetStore();

export async function registerLibraryTab() {
  if (!navigator.locks) return;
  // Hold a shared lock as long as this tab can still use its in-memory library.
  await navigator.locks.request(TAB_GATE, () => new Promise((resolve, reject) => {
    navigator.locks.request(OPEN_LIBRARY, { mode: 'shared' }, () => {
      resolve();
      return new Promise(() => {});
    }).catch(reject);
  }));
}

export async function estimateStorage() {
  try {
    const { usage, quota } = await navigator.storage?.estimate?.() ?? {};
    if (Number.isFinite(usage) && usage >= 0 && Number.isFinite(quota) && quota > 0) {
      return { usage, quota, available: Math.max(0, quota - usage), low: usage / quota >= 0.9 };
    }
  } catch {
    // Some browser modes do not provide an estimate.
  }
  return null;
}

async function unusedAssets(state, approvedIds) {
  const [works, groups, meta, pending] = await readLibraryRecords();
  const retainedIds = referencedAssetIds([works, groups, meta, snapshotAppState(state)]);
  for (const { id } of pending) retainedIds.add(id);
  return assetStore.listUnused(retainedIds, approvedIds);
}

function withIdleStorage(check) {
  if (!navigator.locks) throw new Error('当前浏览器无法协调图片回收，仍可查看配额。');
  return navigator.locks.request(WRITE_LOCK, { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error('作品库正在写入，请等保存结束后再试。');
    return check();
  });
}

export function scanUnusedAssets(state) {
  return withIdleStorage(async () => {
    const unused = await unusedAssets(state);
    return { ids: [...unused.keys()], bytes: [...unused.values()].reduce((total, size) => total + size, 0) };
  });
}

export async function reclaimUnusedAssets(state, approvedIds) {
  if (!navigator.locks) throw new Error('当前浏览器无法协调图片回收，仍可查看配额。');
  // Prevent another tab from starting to load the library between this check and deletion.
  return navigator.locks.request(TAB_GATE, async () => {
    const { held } = await navigator.locks.query();
    if (held.filter((lock) => lock.name === OPEN_LIBRARY).length !== 1) {
      throw new Error('请只保留当前看展备忘录标签页，再回收图片。');
    }
    return withIdleStorage(async () => {
      const approved = new Set(approvedIds);
      const unused = await unusedAssets(state, approved);
      const result = { removed: 0, bytes: 0, skipped: approved.size - unused.size, failed: 0 };
      forgetAssetSources(new Set(unused.keys()));
      for (const [id, bytes] of unused) {
        try {
          await assetStore.delete(id);
          result.removed += 1;
          result.bytes += bytes;
        } catch {
          result.failed += 1;
        }
      }
      return result;
    });
  });
}

import { CopyError, message } from './locale.js';
import { forgetPendingAssets, listPendingAssets, markPendingAssets, readSnapshot, writeSnapshot } from './database.js';
import { AssetStore } from './asset-store.js';

const assetStore = new AssetStore();
export const WRITE_LOCK = 'gallery-memo:write-library';
const PHOTO_SOURCES = [
  ['originalSrc', 'originalAssetId'],
  ['src', 'assetId'],
  ['thumbnailSrc', 'thumbnailAssetId'],
];
const WORK_SOURCES = [
  ['image', 'imageAssetId'],
  ['thumbnail', 'thumbnailAssetId'],
  ['tonalBaseSrc', 'tonalBaseAssetId'],
];
const GROUP_SOURCES = [
  ['correctedSrc', 'correctedAssetId'],
  ['tonalBaseSrc', 'tonalBaseAssetId'],
];
const sourceAssets = new Map();
let writeQueue = Promise.resolve();

function visitSources(snapshot, visit) {
  function visitEntity(entity, fields) {
    for (const [sourceKey, assetKey] of fields) visit(entity, sourceKey, assetKey);
  }
  for (const work of snapshot.works) {
    visitEntity(work, WORK_SOURCES);
    for (const photo of work.evidence || []) visitEntity(photo, PHOTO_SOURCES);
  }
  for (const group of snapshot.groups) {
    visitEntity(group, GROUP_SOURCES);
    for (const photo of group.photos) visitEntity(photo, PHOTO_SOURCES);
  }
}

function rememberSources(sources) {
  for (const [source, id] of sources) sourceAssets.set(source, id);
}

export function forgetAssetSources(ids) {
  for (const [source, id] of sourceAssets) {
    if (ids.has(id)) sourceAssets.delete(source);
  }
}

async function hydrateSnapshot(snapshot, sources) {
  const bindings = [];
  const reads = new Map();
  visitSources(snapshot, (entity, sourceKey, assetKey) => {
    const id = entity[assetKey];
    if (!id) return;
    if (!reads.has(id)) reads.set(id, assetStore.read(id));
    bindings.push({ entity, sourceKey, id });
  });
  const urls = new Map();
  const blobs = await Promise.all(reads.values());
  let index = 0;
  for (const id of reads.keys()) {
    const url = URL.createObjectURL(blobs[index++]);
    urls.set(id, url);
    sources.set(url, id);
  }
  for (const { entity, sourceKey, id } of bindings) entity[sourceKey] = urls.get(id);
  return snapshot;
}

async function discardPendingAssets(ids) {
  const removed = [];
  for (const id of ids) {
    try {
      await assetStore.delete(id);
      removed.push(id);
    } catch (error) {
      // Keep the record so a later launch can retry a deletion.
      console.warn('暂未清理本次未提交的图片', error);
    }
  }
  await forgetPendingAssets(removed);
}

async function recoverPendingWrites() {
  // A tab without Web Locks cannot distinguish an abandoned write from another tab's live write.
  if (!navigator.locks) return false;
  return navigator.locks.request(WRITE_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    const ids = await listPendingAssets();
    await discardPendingAssets(ids).catch((error) => console.warn('暂未清理本次未提交的图片', error));
    return ids.length > 0;
  });
}

export async function loadAppState({ onInterruptedWrite } = {}) {
  const interrupted = await recoverPendingWrites();
  const snapshot = await readSnapshot();
  if (!snapshot.works.length && !snapshot.groups.length && !snapshot.meta) {
    if (interrupted) onInterruptedWrite?.();
    return null;
  }
  const sources = new Map();
  const state = await hydrateSnapshot(snapshot, sources);
  rememberSources(sources);
  if (interrupted) onInterruptedWrite?.();
  return state;
}

function copyAppState(state) {
  return structuredClone({
    works: state.works,
    groups: state.groups,
    meta: {
      activeGroupId: state.activeGroupId,
      activePhotoId: state.activePhotoId,
      editingWorkId: state.editingWorkId,
      filter: state.filter,
      density: state.density,
      page: state.page,
      visibleCount: state.visibleCount,
      visualMerges: state.visualMerges,
      visualStats: state.visualStats,
      visualAnalyzedAt: state.visualAnalyzedAt,
      savedAt: new Date().toISOString(),
    },
  });
}

export function snapshotAppState(state) {
  const snapshot = copyAppState(state);
  visitSources(snapshot, (entity, sourceKey, assetKey) => {
    const knownId = sourceAssets.get(entity[sourceKey]);
    if (knownId) entity[assetKey] = knownId;
  });
  return snapshot;
}

function prepareSave(snapshot) {
  const assets = new Map();
  const sources = new Map();
  visitSources(snapshot, (entity, sourceKey, assetKey) => {
    const source = entity[sourceKey];
    if (typeof source !== 'string' || (!source.startsWith('blob:') && !source.startsWith('data:'))) return;
    let id = sourceAssets.get(source) || sources.get(source) || entity[assetKey];
    if (!id) {
      id = crypto.randomUUID();
      assets.set(id, async () => {
        const response = await fetch(source);
        if (!response.ok) throw new CopyError(message("无法读取图片：{0}", response.status));
        return response.blob();
      });
    }
    sources.set(source, id);
    entity[assetKey] = id;
    delete entity[sourceKey];
  });
  return { snapshot, assets, sources };
}

async function commitSnapshot({ snapshot, assets, sources = new Map(), hydrate = false }, { signal, onProgress } = {}) {
  const ids = [...assets.keys()];
  // The journal must survive before touching either asset backend.
  await markPendingAssets(ids);
  try {
    let index = 0;
    for (const [id, readBlob] of assets) {
      signal?.throwIfAborted();
      const blob = await readBlob();
      await assetStore.write(id, blob);
      const saved = await assetStore.read(id);
      if (!blob.size || saved.size !== blob.size) throw new CopyError('图片写入不完整');
      onProgress?.(++index, ids.length);
    }
    signal?.throwIfAborted();
    const restored = hydrate ? await hydrateSnapshot(structuredClone(snapshot), sources) : undefined;
    signal?.throwIfAborted();
    await writeSnapshot(snapshot, ids);
    rememberSources(sources);
    return restored;
  } catch (error) {
    if (hydrate) {
      for (const source of sources.keys()) URL.revokeObjectURL(source);
    }
    await discardPendingAssets(ids).catch((failure) => console.warn('暂未清理本次未提交的图片', failure));
    throw error;
  }
}

function enqueueWrite(prepare, options) {
  const write = () => {
    options?.signal?.throwIfAborted();
    return commitSnapshot(prepare(), options);
  };
  writeQueue = writeQueue.catch(() => {}).then(() => {
    // Serialize staging, commit and recovery across tabs when the browser supports it.
    return navigator.locks ? navigator.locks.request(WRITE_LOCK, write) : write();
  });
  return writeQueue;
}

export function saveAppState(state) {
  const snapshot = copyAppState(state);
  return enqueueWrite(() => prepareSave(snapshot));
}

export function replaceAppState(snapshot, assets, options) {
  return enqueueWrite(() => ({ snapshot, assets, hydrate: true }), options);
}

import { readSnapshot, writeSnapshot } from './database.js';
import { AssetStore } from './asset-store.js';

const assetStore = new AssetStore();
const sourceAssets = new Map();
let writeQueue = Promise.resolve();

function isLocalSource(source) {
  return typeof source === 'string' && (source.startsWith('data:') || source.startsWith('blob:'));
}

async function persistSource(entity, sourceKey, assetKey) {
  const source = entity[sourceKey];
  if (!isLocalSource(source)) return;
  if (sourceAssets.has(source)) {
    entity[assetKey] = sourceAssets.get(source);
    return;
  }
  if (entity[assetKey]) {
    sourceAssets.set(source, entity[assetKey]);
    return;
  }
  const assetId = crypto.randomUUID();
  const response = await fetch(source);
  if (!response.ok) throw new Error(`无法读取图片：${response.status}`);
  const blob = await response.blob();
  await assetStore.write(assetId, blob);
  entity[assetKey] = assetId;
  sourceAssets.set(source, assetId);
}

function withoutLocalSource(entity, sourceKey) {
  const clone = { ...entity };
  if (isLocalSource(clone[sourceKey])) delete clone[sourceKey];
  return clone;
}

async function serializePhoto(photo) {
  await persistSource(photo, 'originalSrc', 'originalAssetId');
  await persistSource(photo, 'src', 'assetId');
  await persistSource(photo, 'thumbnailSrc', 'thumbnailAssetId');
  return withoutLocalSource(withoutLocalSource(withoutLocalSource(photo, 'originalSrc'), 'src'), 'thumbnailSrc');
}

async function serializeWork(work) {
  await persistSource(work, 'image', 'imageAssetId');
  await persistSource(work, 'thumbnail', 'thumbnailAssetId');
  await persistSource(work, 'tonalBaseSrc', 'tonalBaseAssetId');
  const clone = withoutLocalSource(withoutLocalSource(withoutLocalSource(work, 'image'), 'thumbnail'), 'tonalBaseSrc');
  clone.evidence = work.evidence ? await Promise.all(work.evidence.map(serializePhoto)) : [];
  return clone;
}

async function serializeGroup(group) {
  await persistSource(group, 'correctedSrc', 'correctedAssetId');
  await persistSource(group, 'tonalBaseSrc', 'tonalBaseAssetId');
  const clone = withoutLocalSource(withoutLocalSource(group, 'correctedSrc'), 'tonalBaseSrc');
  clone.photos = await Promise.all(group.photos.map(serializePhoto));
  return clone;
}

async function hydrateSource(entity, sourceKey, assetKey) {
  const assetId = entity[assetKey];
  if (!assetId) return entity;
  const blob = await assetStore.read(assetId);
  const source = URL.createObjectURL(blob);
  entity[sourceKey] = source;
  sourceAssets.set(source, assetId);
  return entity;
}

async function hydratePhoto(photo) {
  await hydrateSource(photo, 'originalSrc', 'originalAssetId');
  await hydrateSource(photo, 'src', 'assetId');
  await hydrateSource(photo, 'thumbnailSrc', 'thumbnailAssetId');
  return photo;
}

async function hydrateWork(work) {
  await hydrateSource(work, 'image', 'imageAssetId');
  if (work.thumbnailAssetId) await hydrateSource(work, 'thumbnail', 'thumbnailAssetId');
  if (work.tonalBaseAssetId) await hydrateSource(work, 'tonalBaseSrc', 'tonalBaseAssetId');
  work.evidence = await Promise.all((work.evidence || []).map(hydratePhoto));
  return work;
}

async function hydrateGroup(group) {
  if (group.correctedAssetId) await hydrateSource(group, 'correctedSrc', 'correctedAssetId');
  if (group.tonalBaseAssetId) await hydrateSource(group, 'tonalBaseSrc', 'tonalBaseAssetId');
  group.photos = await Promise.all(group.photos.map(hydratePhoto));
  return group;
}

export async function hydrateAppState(snapshot) {
  return {
    works: await Promise.all(snapshot.works.map(hydrateWork)),
    groups: await Promise.all(snapshot.groups.map(hydrateGroup)),
    meta: snapshot.meta,
  };
}

export async function loadAppState() {
  const snapshot = await readSnapshot();
  if (!snapshot.works.length && !snapshot.groups.length && !snapshot.meta) return null;
  return hydrateAppState(snapshot);
}

export async function serializeAppState(state) {
  const works = await Promise.all(state.works.map(serializeWork));
  const groups = await Promise.all(state.groups.map(serializeGroup));
  return {
    works,
    groups,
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
  };
}

function saveNow(state) {
  return serializeAppState(state).then(writeSnapshot);
}

export function saveAppState(state) {
  writeQueue = writeQueue.catch(() => {}).then(() => saveNow(state));
  return writeQueue;
}

export function replaceAppState(snapshot) {
  writeQueue = writeQueue.catch(() => {}).then(() => writeSnapshot(snapshot));
  return writeQueue;
}

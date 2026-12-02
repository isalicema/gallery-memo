import { strFromU8, strToU8, unzipSync, zipSync } from '../node_modules/fflate/esm/browser.js';
import { AssetStore } from './asset-store.js';
import { hydrateAppState, replaceAppState, serializeAppState } from './persistence.js';

const FORMAT = 'gallery-memo-backup';
const VERSION = 1;
const ROOT = 'gallery-memo-backup/';
const APP_VERSION = '0.1.0';
const SOURCE_FIELDS = {
  image: 'imageAssetId',
  thumbnail: 'thumbnailAssetId',
  tonalBaseSrc: 'tonalBaseAssetId',
  correctedSrc: 'correctedAssetId',
  originalSrc: 'originalAssetId',
  src: 'assetId',
  thumbnailSrc: 'thumbnailAssetId',
};
const assetStore = new AssetStore();
const MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/tiff': 'tiff',
};

function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

function assetExtension(mimeType, bytes) {
  const fromMime = MIME_EXTENSIONS[String(mimeType || '').toLowerCase()];
  if (fromMime) return fromMime;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (ascii(bytes, 0, 4) === '\x89PNG') return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'gif';
  if (ascii(bytes, 0, 4) === 'II*\0' || ascii(bytes, 0, 4) === 'MM\0*') return 'tiff';
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (['avif', 'avis'].includes(brand)) return 'avif';
    if (['heic', 'heix', 'hevc', 'heim', 'heis'].includes(brand)) return 'heic';
    if (['heif', 'hevi', 'hevm', 'hevs', 'mif1', 'msf1'].includes(brand)) return 'heif';
  }
  return 'bin';
}

function abortError() {
  return new DOMException('操作已取消', 'AbortError');
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError();
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function isAssetKey(key) {
  return key === 'assetId' || key.endsWith('AssetId');
}

async function collectAssets(value, assets, sources, signal, onProgress) {
  checkAbort(signal);
  if (Array.isArray(value)) {
    for (const item of value) await collectAssets(item, assets, sources, signal, onProgress);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [sourceKey, assetKey] of Object.entries(SOURCE_FIELDS)) {
    const source = value[sourceKey];
    if (typeof source !== 'string' || !source) continue;
    if (!value[assetKey] && sources.has(source)) value[assetKey] = sources.get(source);
    if (!value[assetKey]) {
      const response = await fetch(source);
      if (!response.ok) throw new Error(`无法读取备份图片：${response.status}`);
      const blob = await response.blob();
      const id = crypto.randomUUID();
      value[assetKey] = id;
      sources.set(source, id);
      assets.set(id, { id, blob });
    }
    delete value[sourceKey];
  }
  for (const [key, id] of Object.entries(value)) {
    if (!isAssetKey(key) || typeof id !== 'string' || assets.has(id)) continue;
    const blob = await assetStore.read(id);
    assets.set(id, { id, blob });
    onProgress?.({ phase: 'collect', current: assets.size, total: 0 });
  }
  for (const item of Object.values(value)) {
    if (item && typeof item === 'object') await collectAssets(item, assets, sources, signal, onProgress);
  }
}

export async function createBackup(state, { signal, onProgress } = {}) {
  const snapshot = await serializeAppState(state);
  const assets = new Map();
  const sources = new Map();
  await collectAssets(snapshot, assets, sources, signal, onProgress);
  const assetRecords = [];
  let totalBytes = 0;
  let index = 0;
  for (const asset of assets.values()) {
    checkAbort(signal);
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    asset.hash = await sha256(bytes);
    asset.mimeType = asset.blob.type || 'application/octet-stream';
    asset.path = `assets/${asset.id}.${assetExtension(asset.mimeType, bytes)}`;
    assetRecords.push({
      id: asset.id,
      path: asset.path,
      mimeType: asset.mimeType,
      byteSize: asset.blob.size,
      sha256: asset.hash,
    });
    totalBytes += asset.blob.size;
    index += 1;
    onProgress?.({ phase: 'verify', current: index, total: assets.size });
  }
  const manifest = {
    format: FORMAT,
    version: VERSION,
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    workCount: snapshot.works.length,
    groupCount: snapshot.groups.length,
    assetCount: assetRecords.length,
    totalBytes,
    assets: assetRecords,
  };
  const files = {
    [`${ROOT}manifest.json`]: strToU8(JSON.stringify(manifest, null, 2)),
    [`${ROOT}works.json`]: strToU8(JSON.stringify(snapshot.works, null, 2)),
    [`${ROOT}groups.json`]: strToU8(JSON.stringify(snapshot.groups, null, 2)),
    [`${ROOT}meta.json`]: strToU8(JSON.stringify(snapshot.meta, null, 2)),
  };
  index = 0;
  for (const asset of assets.values()) {
    checkAbort(signal);
    files[`${ROOT}${asset.path}`] = [new Uint8Array(await asset.blob.arrayBuffer()), { level: 0 }];
    index += 1;
    onProgress?.({ phase: 'pack', current: index, total: assets.size });
  }
  checkAbort(signal);
  return {
    blob: new Blob([zipSync(files)], { type: 'application/zip' }),
    manifest,
  };
}

function parseJson(entries, path) {
  const bytes = entries[`${ROOT}${path}`];
  if (!bytes) throw new Error(`备份缺少 ${path}`);
  try {
    return JSON.parse(strFromU8(bytes));
  } catch (error) {
    throw new Error(`${path} 无法解析`);
  }
}

function validatePaths(entries) {
  for (const path of Object.keys(entries)) {
    const segments = path.replaceAll('\\', '/').split('/');
    if (!path.startsWith(ROOT) || path.startsWith('/') || segments.includes('..')) {
      throw new Error('备份包含不安全的文件路径');
    }
  }
}

function validateRecords(records, label) {
  if (!Array.isArray(records)) throw new Error(`${label} 数据格式错误`);
  const ids = new Set();
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id || ids.has(record.id)) {
      throw new Error(`${label} 存在缺失或重复 ID`);
    }
    ids.add(record.id);
  }
}

function referencedAssetIds(snapshot) {
  const ids = new Set();
  function visit(value) {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (isAssetKey(key) && typeof item === 'string') ids.add(item);
      else if (item && typeof item === 'object') visit(item);
    }
  }
  visit(snapshot);
  return ids;
}

export async function readBackup(file, { signal, onProgress } = {}) {
  checkAbort(signal);
  let entries;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    throw new Error('无法读取 ZIP，备份文件可能已损坏');
  }
  validatePaths(entries);
  const manifest = parseJson(entries, 'manifest.json');
  if (manifest.format !== FORMAT) throw new Error('这不是看展备忘录的完整备份');
  if (manifest.version !== VERSION) throw new Error(`不兼容的备份版本：${manifest.version}`);
  const snapshot = {
    works: parseJson(entries, 'works.json'),
    groups: parseJson(entries, 'groups.json'),
    meta: parseJson(entries, 'meta.json'),
  };
  validateRecords(snapshot.works, '作品');
  validateRecords(snapshot.groups, '分组');
  if (!Array.isArray(manifest.assets)) throw new Error('资产清单格式错误');
  const ids = new Set();
  const assets = new Map();
  let totalBytes = 0;
  for (const record of manifest.assets) {
    checkAbort(signal);
    if (!record || typeof record.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(record.id) || ids.has(record.id)) {
      throw new Error('资产清单存在无效或重复 ID');
    }
    const bytes = entries[`${ROOT}${record.path}`];
    if (!bytes) throw new Error(`备份缺少图片资产：${record.id}`);
    const legacyPath = `assets/${record.id}`;
    const portablePath = `assets/${record.id}.${assetExtension(record.mimeType, bytes)}`;
    if (record.path !== legacyPath && record.path !== portablePath) throw new Error('资产路径或扩展名不符合备份规范');
    if (bytes.byteLength !== record.byteSize) throw new Error(`图片大小校验失败：${record.id}`);
    const hash = await sha256(bytes);
    if (hash !== record.sha256) throw new Error(`图片完整性校验失败：${record.id}`);
    ids.add(record.id);
    assets.set(record.id, { bytes, mimeType: record.mimeType });
    totalBytes += bytes.byteLength;
    onProgress?.({ phase: 'verify', current: assets.size, total: manifest.assets.length });
  }
  if (manifest.workCount !== snapshot.works.length || manifest.groupCount !== snapshot.groups.length
    || manifest.assetCount !== assets.size || manifest.totalBytes !== totalBytes) {
    throw new Error('备份清单数量或总字节数不一致');
  }
  for (const id of referencedAssetIds(snapshot)) {
    if (!assets.has(id)) throw new Error(`作品引用了缺失图片：${id}`);
  }
  return { manifest, snapshot, assets };
}

function remapAssets(value, idMap) {
  if (Array.isArray(value)) return value.map((item) => remapAssets(item, idMap));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (isAssetKey(key) && typeof item === 'string') {
      const id = idMap.get(item);
      if (!id) throw new Error(`无法映射图片资产：${item}`);
      return [key, id];
    }
    return [key, remapAssets(item, idMap)];
  }));
}

function revokeHydratedSources(value) {
  if (Array.isArray(value)) {
    value.forEach(revokeHydratedSources);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const item of Object.values(value)) {
    if (typeof item === 'string' && item.startsWith('blob:')) URL.revokeObjectURL(item);
    else if (item && typeof item === 'object') revokeHydratedSources(item);
  }
}

export async function restoreBackup(backup, { signal, onProgress } = {}) {
  const idMap = new Map();
  const stagedIds = [];
  let hydrated;
  try {
    let index = 0;
    for (const [originalId, asset] of backup.assets) {
      checkAbort(signal);
      const id = crypto.randomUUID();
      await assetStore.write(id, new Blob([asset.bytes], { type: asset.mimeType }));
      stagedIds.push(id);
      idMap.set(originalId, id);
      index += 1;
      onProgress?.({ phase: 'restore', current: index, total: backup.assets.size });
    }
    checkAbort(signal);
    const snapshot = remapAssets(backup.snapshot, idMap);
    hydrated = await hydrateAppState(snapshot);
    checkAbort(signal);
    await replaceAppState(snapshot);
    return hydrated;
  } catch (error) {
    if (hydrated) revokeHydratedSources(hydrated);
    await Promise.allSettled(stagedIds.map((id) => assetStore.delete(id)));
    throw error;
  }
}

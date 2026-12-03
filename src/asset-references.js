export function isAssetKey(key) {
  return key === 'assetId' || key.endsWith('AssetId');
}

export function referencedAssetIds(records) {
  const ids = new Set();
  const seen = new WeakSet();
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    for (const [key, item] of Object.entries(value)) {
      if (isAssetKey(key) && typeof item === 'string') ids.add(item);
      else visit(item);
    }
  }
  visit(records);
  return ids;
}

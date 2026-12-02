import { deleteFallbackAsset, getFallbackAsset, putFallbackAsset } from './database.js';

export class AssetStore {
  constructor() {
    this.directoryPromise = null;
  }

  async directory() {
    if (!navigator.storage?.getDirectory) throw new Error('OPFS unavailable');
    if (!this.directoryPromise) {
      this.directoryPromise = navigator.storage.getDirectory()
        .then((root) => root.getDirectoryHandle('gallery-memo', { create: true }))
        .then((directory) => directory.getDirectoryHandle('assets', { create: true }));
    }
    return this.directoryPromise;
  }

  async write(id, blob) {
    try {
      const directory = await this.directory();
      const handle = await directory.getFileHandle(id, { create: true });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'opfs';
    } catch (error) {
      await putFallbackAsset(id, blob);
      return 'indexeddb';
    }
  }

  async read(id) {
    try {
      const directory = await this.directory();
      const handle = await directory.getFileHandle(id);
      return await handle.getFile();
    } catch (error) {
      const record = await getFallbackAsset(id);
      if (!record?.blob) throw new Error(`图片资产缺失：${id}`);
      return record.blob;
    }
  }

  async delete(id) {
    try {
      const directory = await this.directory();
      await directory.removeEntry(id);
    } catch (error) {
      if (error.name !== 'NotFoundError' && error.message !== 'OPFS unavailable') throw error;
    }
    await deleteFallbackAsset(id);
  }
}

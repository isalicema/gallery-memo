import { CopyError, message } from './locale.js';
import { deleteFallbackAsset, getFallbackAsset, listFallbackAssets, putFallbackAsset } from './database.js';

export class AssetStore {
  constructor() {
    this.directoryPromise = null;
  }

  async directory() {
    if (!navigator.storage?.getDirectory) throw new Error('OPFS unavailable');
    if (!this.directoryPromise) {
      this.directoryPromise = navigator.storage.getDirectory()
        .then((root) => root.getDirectoryHandle('gallery-memo', { create: true }))
        .then((directory) => directory.getDirectoryHandle('assets', { create: true }))
        .catch((error) => {
          this.directoryPromise = null;
          throw error;
        });
    }
    return this.directoryPromise;
  }

  async write(id, blob) {
    let directory;
    let handle;
    let writable;
    try {
      directory = await this.directory();
      handle = await directory.getFileHandle(id, { create: true });
      writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'opfs';
    } catch (error) {
      await writable?.abort().catch(() => {});
      if (handle) await directory.removeEntry(id).catch(() => {});
      await putFallbackAsset(id, blob);
      return 'indexeddb';
    }
  }

  async read(id) {
    try {
      const directory = await this.directory();
      const handle = await directory.getFileHandle(id);
      const file = await handle.getFile();
      // OPFS may have created an empty entry before the write fell back to IndexedDB.
      if (file.size) return file;
    } catch {}
    const record = await getFallbackAsset(id);
    if (!record?.blob) throw new CopyError(message("图片资产缺失：{0}", id));
    return record.blob;
  }

  async listUnused(retainedIds, approvedIds) {
    const unused = new Map();
    const isUnused = (id) => !retainedIds.has(id) && (!approvedIds || approvedIds.has(id));
    if (navigator.storage?.getDirectory) {
      const directory = await this.directory();
      for await (const [id, handle] of directory.entries()) {
        if (handle.kind !== 'file' || !isUnused(id)) continue;
        unused.set(id, (await handle.getFile()).size);
      }
    }
    for (const id of await listFallbackAssets()) {
      if (typeof id !== 'string' || !isUnused(id)) continue;
      const record = await getFallbackAsset(id);
      if (record?.blob instanceof Blob) unused.set(id, (unused.get(id) ?? 0) + record.blob.size);
    }
    return unused;
  }

  async delete(id) {
    const results = await Promise.allSettled([this.removeFile(id), deleteFallbackAsset(id)]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async removeFile(id) {
    if (!navigator.storage?.getDirectory) return;
    try {
      const directory = await this.directory();
      await directory.removeEntry(id);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
  }
}

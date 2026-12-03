const DB_NAME = 'gallery-memo';
// v3 prevents pages that predate library read locks from saving after a sweep.
const DB_VERSION = 3;
const PENDING_ASSETS = 'pendingAssets';
const DURABLE_WRITE = { durability: 'strict' };
const LIBRARY_STORES = ['works', 'groups', 'meta'];
let databasePromise;

export function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('works')) database.createObjectStore('works', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('groups')) database.createObjectStore('groups', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'key' });
      if (!database.objectStoreNames.contains('assets')) database.createObjectStore('assets', { keyPath: 'id' });
      if (!database.objectStoreNames.contains(PENDING_ASSETS)) database.createObjectStore(PENDING_ASSETS, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('请关闭其他看展备忘录页面，再重新打开此页'));
    };
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('本地数据库事务已中止'));
  });
}

async function readLibraryRows(storeNames) {
  const database = await openDatabase();
  const transaction = database.transaction(storeNames, 'readonly');
  return Promise.all(storeNames.map((name) => requestResult(transaction.objectStore(name).getAll())));
}

export async function readSnapshot() {
  const [works, groups, metaRows] = await readLibraryRows(LIBRARY_STORES);
  return {
    works,
    groups,
    meta: metaRows.find((row) => row.key === 'app')?.value || null,
  };
}

export function readLibraryRecords() {
  return readLibraryRows([...LIBRARY_STORES, PENDING_ASSETS]);
}

export async function writeSnapshot({ works, groups, meta }, stagedIds = []) {
  const database = await openDatabase();
  const transaction = database.transaction(['works', 'groups', 'meta', PENDING_ASSETS], 'readwrite', DURABLE_WRITE);
  const done = transactionDone(transaction);
  try {
    const workStore = transaction.objectStore('works');
    const groupStore = transaction.objectStore('groups');
    workStore.clear();
    groupStore.clear();
    works.forEach((work) => workStore.put(work));
    groups.forEach((group) => groupStore.put(group));
    transaction.objectStore('meta').put({ key: 'app', value: meta });
    const pending = transaction.objectStore(PENDING_ASSETS);
    for (const id of stagedIds) pending.delete(id);
  } catch (error) {
    transaction.abort();
    await done.catch(() => {});
    throw error;
  }
  await done;
}

export async function markPendingAssets(ids) {
  if (!ids.length) return;
  const database = await openDatabase();
  const transaction = database.transaction(PENDING_ASSETS, 'readwrite', DURABLE_WRITE);
  const store = transaction.objectStore(PENDING_ASSETS);
  for (const id of ids) store.add({ id });
  await transactionDone(transaction);
}

export async function listPendingAssets() {
  const database = await openDatabase();
  const transaction = database.transaction(PENDING_ASSETS, 'readonly');
  return requestResult(transaction.objectStore(PENDING_ASSETS).getAllKeys());
}

export async function forgetPendingAssets(ids) {
  if (!ids.length) return;
  const database = await openDatabase();
  const transaction = database.transaction(PENDING_ASSETS, 'readwrite', DURABLE_WRITE);
  const store = transaction.objectStore(PENDING_ASSETS);
  for (const id of ids) store.delete(id);
  await transactionDone(transaction);
}

export async function putFallbackAsset(id, blob) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readwrite', DURABLE_WRITE);
  transaction.objectStore('assets').put({ id, blob });
  await transactionDone(transaction);
}

export async function getFallbackAsset(id) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readonly');
  return requestResult(transaction.objectStore('assets').get(id));
}

export async function listFallbackAssets() {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readonly');
  return requestResult(transaction.objectStore('assets').getAllKeys());
}

export async function deleteFallbackAsset(id) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readwrite', DURABLE_WRITE);
  transaction.objectStore('assets').delete(id);
  await transactionDone(transaction);
}

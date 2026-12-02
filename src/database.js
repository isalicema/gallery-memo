const DB_NAME = 'gallery-memo';
const DB_VERSION = 1;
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
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('本地数据库被其他页面阻塞'));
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
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('本地数据库事务已中止'));
  });
}

export async function readSnapshot() {
  const database = await openDatabase();
  const transaction = database.transaction(['works', 'groups', 'meta'], 'readonly');
  const [works, groups, metaRows] = await Promise.all([
    requestResult(transaction.objectStore('works').getAll()),
    requestResult(transaction.objectStore('groups').getAll()),
    requestResult(transaction.objectStore('meta').getAll()),
  ]);
  return {
    works,
    groups,
    meta: metaRows.find((row) => row.key === 'app')?.value || null,
  };
}

export async function writeSnapshot({ works, groups, meta }) {
  const database = await openDatabase();
  const transaction = database.transaction(['works', 'groups', 'meta'], 'readwrite');
  const workStore = transaction.objectStore('works');
  const groupStore = transaction.objectStore('groups');
  workStore.clear();
  groupStore.clear();
  works.forEach((work) => workStore.put(work));
  groups.forEach((group) => groupStore.put(group));
  transaction.objectStore('meta').put({ key: 'app', value: meta });
  await transactionDone(transaction);
}

export async function putFallbackAsset(id, blob) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readwrite');
  transaction.objectStore('assets').put({ id, blob });
  await transactionDone(transaction);
}

export async function getFallbackAsset(id) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readonly');
  return requestResult(transaction.objectStore('assets').get(id));
}

export async function deleteFallbackAsset(id) {
  const database = await openDatabase();
  const transaction = database.transaction('assets', 'readwrite');
  transaction.objectStore('assets').delete(id);
  await transactionDone(transaction);
}

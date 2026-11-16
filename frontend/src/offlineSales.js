import { apiRequest } from './api.js';

const DATABASE = 'posimara-offline';
const VERSION = 1;
const QUEUE_CHANGED = 'posimara:offline-queue-changed';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const sales = database.createObjectStore('sales', { keyPath: 'clientId' });
      sales.createIndex('accountId', 'accountId');
      const bootstrap = database.createObjectStore('bootstrap', { keyPath: 'accountId' });
      bootstrap.createIndex('accountId', 'accountId', { unique: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open the offline sales store.'));
    request.onblocked = () => reject(new Error('The offline sales store is blocked by another open tab.'));
  });
}

function complete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Offline storage transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('Offline storage transaction was aborted.'));
  });
}

export async function saveOfflineBootstrap(accountId, snapshot) {
  if (!accountId) return;
  const database = await openDatabase();
  const transaction = database.transaction('bootstrap', 'readwrite');
  const store = transaction.objectStore('bootstrap');
  const existingRequest = store.get(accountId);
  existingRequest.onsuccess = () => store.put({
    ...(existingRequest.result || {}),
    ...snapshot,
    accountId,
    cachedAt: new Date().toISOString(),
  });
  await complete(transaction);
  database.close();
}

export async function loadOfflineBootstrap(accountId) {
  if (!accountId) return null;
  const database = await openDatabase();
  const transaction = database.transaction('bootstrap', 'readonly');
  const result = await new Promise((resolve, reject) => {
    const request = transaction.objectStore('bootstrap').get(accountId);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Unable to read cached POS data.'));
  });
  await complete(transaction);
  database.close();
  return result;
}

export async function queueOfflineSale(accountId, branchId, cart) {
  if (!accountId || !branchId || !Array.isArray(cart) || !cart.length) {
    throw new Error('The offline sale is missing its account, branch, or basket.');
  }
  const clientId = `offline-${crypto.randomUUID()}`;
  const items = cart.map((item) => ({
    productId: item.id,
    quantity: item.quantity,
    ...((item.open_market || item.openMarket) ? { unitPrice: Number(item.selling_price) } : {}),
  }));
  const record = {
    clientId,
    accountId,
    branchId,
    items,
    displayItems: cart.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: Number(item.selling_price),
    })),
    estimatedTotal: cart.reduce((sum, item) => sum + Number(item.selling_price) * item.quantity, 0),
    status: 'pending',
    error: '',
    createdAt: new Date().toISOString(),
  };
  const database = await openDatabase();
  const transaction = database.transaction('sales', 'readwrite');
  transaction.objectStore('sales').add(record);
  await complete(transaction);
  database.close();
  window.dispatchEvent(new Event(QUEUE_CHANGED));
  return record;
}

export async function getOfflineSales(accountId) {
  if (!accountId) return [];
  const database = await openDatabase();
  const transaction = database.transaction('sales', 'readonly');
  const records = await new Promise((resolve, reject) => {
    const request = transaction.objectStore('sales').index('accountId').getAll(accountId);
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('Unable to read the offline sales queue.'));
  });
  await complete(transaction);
  database.close();
  return records.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

async function updateOfflineSale(clientId, updates) {
  const database = await openDatabase();
  const transaction = database.transaction('sales', 'readwrite');
  const store = transaction.objectStore('sales');
  const read = store.get(clientId);
  read.onsuccess = () => {
    if (read.result) store.put({ ...read.result, ...updates });
  };
  await complete(transaction);
  database.close();
  window.dispatchEvent(new Event(QUEUE_CHANGED));
}

export async function syncOfflineSales(accountId) {
  if (!navigator.onLine) return;
  const pending = (await getOfflineSales(accountId)).filter((sale) => sale.status === 'pending');
  for (const sale of pending) {
    try {
      const result = await apiRequest('/offline/sync', {
        method: 'POST',
        body: JSON.stringify({
          clientId: sale.clientId,
          orders: [{
            branchId: sale.branchId,
            paymentMethod: 'cash',
            items: sale.items,
          }],
        }),
      });
      await updateOfflineSale(sale.clientId, {
        status: 'synced',
        error: '',
        syncedAt: new Date().toISOString(),
        result: result.orders?.[0] || null,
      });
    } catch (cause) {
      const stillOffline = !navigator.onLine || cause instanceof TypeError;
      await updateOfflineSale(sale.clientId, {
        status: stillOffline ? 'pending' : 'failed',
        error: stillOffline ? '' : cause.message || 'The server rejected this offline sale.',
      });
      if (stillOffline) break;
    }
  }
}

export async function retryFailedOfflineSales(accountId) {
  const failed = (await getOfflineSales(accountId)).filter((sale) => sale.status === 'failed');
  for (const sale of failed) {
    await updateOfflineSale(sale.clientId, { status: 'pending', error: '' });
  }
  await syncOfflineSales(accountId);
}

export function offlineQueueChangedEvent() {
  return QUEUE_CHANGED;
}

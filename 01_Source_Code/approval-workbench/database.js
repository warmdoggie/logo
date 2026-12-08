import { updatePreviousWorkflow } from './workflow.js';

const workflowStore = 'workflowRecords';

function isBuiltInExample(record) {
  const first = record.versions?.[0]?.files?.[0];
  const match = /^\.\/samples\/(10[2-6])-1\.pdf$/.exec(first?.url ?? '');
  if (!match) return false;
  const number = match[1];
  return (record.order === 'DEMO-' + number && first.key === 'new-sample-' + number) ||
    (record.id === Number(number) && record.project?.startsWith('DEMO-' + number + ' · ') && first.key === 'sample-1');
}

function migrateRecords(store, normalize) {
  const current = store.get('current');
  current.onsuccess = () => {
    const records = current.result ?? [];
    const examples = records.filter(isBuiltInExample);
    if (examples.length) store.put(examples, 'retiredExamples');
    store.put(records.filter(record => !isBuiltInExample(record)).map(normalize), 'current');
  };
}

export function openApprovalDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('design-file-approval-workbench', 4);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('attachments')) db.createObjectStore('attachments');
      const transaction = request.transaction;
      if (db.objectStoreNames.contains('records')) {
        migrateRecords(transaction.objectStore('records'), record => record);
      }
      if (db.objectStoreNames.contains(workflowStore)) {
        migrateRecords(transaction.objectStore(workflowStore), updatePreviousWorkflow);
      } else {
        db.createObjectStore(workflowStore).put([], 'current');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('请关闭旧版工作台标签页后刷新。'));
  });
}

export function readApprovalStore(db, name, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(name).objectStore(name).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function readActiveRecords(db) {
  return readApprovalStore(db, workflowStore, 'current');
}

export async function readLegacyRecords(db) {
  if (!db.objectStoreNames.contains('records')) return [];
  const records = await readApprovalStore(db, 'records', 'current');
  return (records ?? []).map(record => ({ ...record, legacy: true }));
}

export function saveApprovalRecords(db, files, advance) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([workflowStore, 'attachments'], 'readwrite');
    const records = transaction.objectStore(workflowStore);
    const attachments = transaction.objectStore('attachments');
    const read = records.get('current');
    let next;
    let failure;
    read.onsuccess = () => {
      try {
        next = advance(read.result);
        for (const {key, file} of files) attachments.put(file, key);
        if (next !== read.result) records.put(next, 'current');
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onabort = () => reject(failure ?? transaction.error ?? Error('无法保存本次审批。'));
  });
}

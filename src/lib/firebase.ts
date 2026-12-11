import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getDocsFromCache,
  doc,
  getDoc,
  getDocFromServer,
  collection,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  runTransaction,
  query,
  orderBy,
  limit,
  where,
} from 'firebase/firestore';
import { InventoryItem, MartUser, ScanAuditLog, OpnameSession, FinanceRecord } from '../types/inventory.ts';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App
export const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// CRITICAL: Must specify firestoreDatabaseId for custom provisioned Firestore instance.
// Enable persistent IndexedDB cache in browser so reloads & multiple tabs avoid redundant Firestore reads.
export const db = (() => {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
})();

export const FIRESTORE_QUOTA_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

export function isFirestoreQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('quota exceeded') ||
    lower.includes('resource-exhausted') ||
    lower.includes('free daily read units')
  );
}

// Initialize Firebase Auth
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Helper to sanitize payload and strip undefined values recursively so Firestore never throws 'Unsupported field value: undefined'
export function sanitizeForFirestore<T>(data: T): T {
  if (data === undefined) return null as any;
  if (data === null || typeof data !== 'object') return data;
  if (data instanceof Date) return data.toISOString() as any;
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeForFirestore(item)) as any;
  }
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(data as Record<string, any>)) {
    if (value !== undefined) {
      clean[key] = sanitizeForFirestore(value);
    }
  }
  return clean as T;
}

// Startup connection test
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('Firebase Firestore connection verified successfully.');
    return true;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      console.warn('Firebase Firestore daily quota exceeded.');
      return false;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Document might not exist which is fine for connection test
    return true;
  }
}

// Fetch all items from Firestore
export async function fetchItemsFromFirestore(): Promise<InventoryItem[]> {
  const path = 'items';
  try {
    const snapshot = await getDocs(collection(db, path));
    const items: InventoryItem[] = [];
    snapshot.forEach((docSnap) => {
      items.push(docSnap.data() as InventoryItem);
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// Fetch recent logs from Firestore (on-demand when audit drawer is opened)
export async function fetchLogsFromFirestore(maxLogs = 50): Promise<ScanAuditLog[]> {
  const path = 'logs';
  try {
    const q = query(collection(db, path), orderBy('timestamp', 'desc'), limit(maxLogs));
    const snapshot = await getDocs(q);
    const logs: ScanAuditLog[] = [];
    snapshot.forEach((docSnap) => {
      logs.push(docSnap.data() as ScanAuditLog);
    });
    return logs;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// Build sanitized InventoryItem payload for Firestore
function buildSanitizedItemPayload(item: InventoryItem): Record<string, any> {
  const validIsiPerDus =
    item.isiPerDus !== undefined && item.isiPerDus !== null && Number(item.isiPerDus) > 0
      ? Math.max(1, Math.round(Number(item.isiPerDus)))
      : undefined;
  const validIsiPerPack =
    item.isiPerPack !== undefined && item.isiPerPack !== null && Number(item.isiPerPack) > 0
      ? Math.max(1, Math.round(Number(item.isiPerPack)))
      : undefined;

  const cleanUserCounts: Record<string, number> = {};
  if (item.userCounts && typeof item.userCounts === 'object') {
    for (const [k, v] of Object.entries(item.userCounts)) {
      const cleanKey = (k || '').trim().toUpperCase();
      const numVal = Math.max(0, Math.round(Number(v) || 0));
      if (cleanKey && numVal > 0) {
        cleanUserCounts[cleanKey] = numVal;
      }
    }
  }

  return sanitizeForFirestore({
    ...item,
    sku: (item.sku || '').trim().toUpperCase(),
    namaBarang: (item.namaBarang || '').trim(),
    barcode: (item.barcode || '').trim(),
    kategori: (item.kategori || 'Umum').trim(),
    satuan: (item.satuan || 'pcs').trim(),
    isiPerDus: validIsiPerDus,
    isiPerPack: validIsiPerPack,
    quantity: Math.max(0, Number(item.quantity) || 0),
    quantitySystem: Math.max(0, Number(item.quantitySystem) || 0),
    stokAwal: Math.max(0, Number(item.stokAwal !== undefined ? item.stokAwal : item.quantitySystem) || 0),
    stokMinimum: Math.max(0, Number(item.stokMinimum) || 5),
    hargaModal: Math.max(0, Number(item.hargaModal) || 0),
    hargaJual: Math.max(0, Number(item.hargaJual) || 0),
    status: item.status || 'AKTIF',
    keterangan: item.keterangan || '',
    lastUpdatedBy: item.lastUpdatedBy || 'Petugas',
    ...(Object.keys(cleanUserCounts).length > 0 ? { userCounts: cleanUserCounts } : { userCounts: {} }),
    updatedAt: item.updatedAt || new Date().toISOString(),
  });
}

// Save or update an item in Firestore (Sanitized & Automatic Cloud Persistence)
export async function saveItemToFirestore(item: InventoryItem): Promise<void> {
  const path = `items/${item.id}`;
  try {
    const sanitized = buildSanitizedItemPayload(item);
    await setDoc(doc(db, 'items', item.id), sanitized);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface QuantityTransactionParams {
  itemId: string;
  activeUser: string;
  mode: 'add' | 'set';
  inputValue: number;
  expectedBaseQty?: number;
  notes?: string;
  isiPerDus?: number;
  isiPerPack?: number;
  metadataUpdates?: Partial<InventoryItem>;
  fallbackItem?: InventoryItem;
  clientUpdatedAt?: string;
}

export interface QuantityTransactionResult {
  previousQty: number;
  newQty: number;
  delta: number;
  updatedItem: InventoryItem;
  wasMergedAdditive: boolean;
}

// Atomic Firestore transaction for stock updates:
// - In 'add' mode, always adds inputValue to live server quantity.
// - In 'set' mode, if a DIFFERENT user already updated server quantity (or updated concurrently),
//   automatically adds/applies delta so multi-user inputs never overwrite each other.
export async function saveQuantityUpdateToFirestore(
  params: QuantityTransactionParams
): Promise<QuantityTransactionResult> {
  const path = `items/${params.itemId}`;
  const itemRef = doc(db, 'items', params.itemId);
  const cleanUser = (params.activeUser || 'Petugas').trim().toUpperCase();

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      const baseData: InventoryItem | undefined = snap.exists()
        ? (snap.data() as InventoryItem)
        : params.fallbackItem;

      if (!baseData) {
        throw new Error(`Item ${params.itemId} tidak ditemukan di Cloud.`);
      }

      const serverQty = Math.max(0, Math.round(Number(baseData.quantity) || 0));
      const serverLastUser = (baseData.lastUpdatedBy || '').trim().toUpperCase();

      const prevUserCounts: Record<string, number> = {};
      if (baseData.userCounts && typeof baseData.userCounts === 'object') {
        for (const [k, v] of Object.entries(baseData.userCounts)) {
          const nk = (k || '').trim().toUpperCase();
          const nv = Math.max(0, Math.round(Number(v) || 0));
          if (nk && nv > 0) prevUserCounts[nk] = nv;
        }
      }
      if (serverQty > 0 && Object.keys(prevUserCounts).length === 0 && serverLastUser) {
        prevUserCounts[serverLastUser] = serverQty;
      }

      let nextQty = serverQty;
      let nextUserCounts: Record<string, number> = { ...prevUserCounts };
      let wasMergedAdditive = false;

      if (params.mode === 'add') {
        const deltaInput = Math.round(Number(params.inputValue) || 0);
        nextQty = Math.max(0, serverQty + deltaInput);
        const appliedDelta = nextQty - serverQty;
        if (nextQty === 0) {
          nextUserCounts = {};
        } else {
          const nextUserVal = Math.max(0, (nextUserCounts[cleanUser] || 0) + appliedDelta);
          if (nextUserVal > 0) {
            nextUserCounts[cleanUser] = nextUserVal;
          } else {
            delete nextUserCounts[cleanUser];
          }
        }
        wasMergedAdditive = true;
      } else {
        const targetVal = Math.max(0, Math.round(Number(params.inputValue) || 0));
        const baseQty = Math.max(0, Math.round(Number(params.expectedBaseQty ?? serverQty) || 0));
        const isDifferentServerUser =
          serverQty > 0 && Boolean(serverLastUser) && serverLastUser !== cleanUser;

        if (isDifferentServerUser && baseQty === 0) {
          // Different user started from 0 (or concurrently before sync): add instead of replacing!
          nextQty = serverQty + targetVal;
          const nextUserVal = Math.max(0, (nextUserCounts[cleanUser] || 0) + targetVal);
          if (nextUserVal > 0) {
            nextUserCounts[cleanUser] = nextUserVal;
          }
          wasMergedAdditive = true;
        } else if (isDifferentServerUser && serverQty !== baseQty) {
          // Another user saved concurrently while active user was adjusting from baseQty
          const diff = targetVal - baseQty;
          nextQty = Math.max(0, serverQty + diff);
          const appliedDelta = nextQty - serverQty;
          const nextUserVal = Math.max(0, (nextUserCounts[cleanUser] || 0) + appliedDelta);
          if (nextUserVal > 0) {
            nextUserCounts[cleanUser] = nextUserVal;
          } else {
            delete nextUserCounts[cleanUser];
          }
          wasMergedAdditive = true;
        } else {
          nextQty = targetVal;
          const appliedDelta = nextQty - serverQty;
          if (nextQty === 0) {
            nextUserCounts = {};
          } else if (
            Object.keys(prevUserCounts).length === 0 ||
            (Object.keys(prevUserCounts).length === 1 && prevUserCounts[cleanUser] !== undefined)
          ) {
            nextUserCounts = { [cleanUser]: nextQty };
          } else {
            const nextUserVal = Math.max(0, (nextUserCounts[cleanUser] || 0) + appliedDelta);
            if (nextUserVal > 0) {
              nextUserCounts[cleanUser] = nextUserVal;
            } else {
              delete nextUserCounts[cleanUser];
            }
          }
        }
      }

      const resolvedIsiPerDus =
        params.isiPerDus !== undefined && Number(params.isiPerDus) > 0
          ? Math.max(1, Math.round(Number(params.isiPerDus)))
          : baseData.isiPerDus;

      const resolvedIsiPerPack =
        params.isiPerPack !== undefined && Number(params.isiPerPack) > 0
          ? Math.max(1, Math.round(Number(params.isiPerPack)))
          : baseData.isiPerPack;

      const now = params.clientUpdatedAt || new Date().toISOString();
      const meta = params.metadataUpdates || {};
      const updatedItem: InventoryItem = {
        ...baseData,
        ...meta,
        ...(resolvedIsiPerDus !== undefined ? { isiPerDus: resolvedIsiPerDus } : {}),
        ...(resolvedIsiPerPack !== undefined ? { isiPerPack: resolvedIsiPerPack } : {}),
        quantity: nextQty,
        lastUpdatedBy: cleanUser,
        userCounts: nextUserCounts,
        updatedAt: now,
        keterangan:
          params.notes !== undefined && params.notes !== ''
            ? params.notes
            : meta.keterangan !== undefined
            ? meta.keterangan
            : baseData.keterangan || '',
      };

      const sanitized = buildSanitizedItemPayload(updatedItem);
      tx.set(itemRef, sanitized);

      return {
        previousQty: serverQty,
        newQty: nextQty,
        delta: nextQty - serverQty,
        updatedItem: sanitized as InventoryItem,
        wasMergedAdditive,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CatalogMeta {
  resetAt?: string;
  deletedItems?: { id: string; deletedAt: string }[];
}

const ITEMS_CACHE_STORAGE_KEY = 'mart_items_backup_v1';
const ITEMS_SYNC_META_KEY = 'mart_items_sync_meta_v1';

async function recordCatalogDeletion(itemId: string): Promise<void> {
  try {
    const metaRef = doc(db, 'settings', 'catalog_meta');
    const snap = await getDoc(metaRef);
    const existing = snap.exists() ? (snap.data() as CatalogMeta) : {};
    const prevDeleted = Array.isArray(existing.deletedItems) ? existing.deletedItems : [];
    const now = new Date().toISOString();
    const updatedDeleted = [
      ...prevDeleted.filter((d) => d && d.id !== itemId),
      { id: itemId, deletedAt: now },
    ].slice(-50);
    await setDoc(
      metaRef,
      sanitizeForFirestore({
        ...existing,
        deletedItems: updatedDeleted,
      })
    );
  } catch (err) {
    console.warn('Could not update catalog_meta deletion marker:', err);
  }
}

async function recordCatalogReset(): Promise<void> {
  try {
    const metaRef = doc(db, 'settings', 'catalog_meta');
    await setDoc(
      metaRef,
      sanitizeForFirestore({
        resetAt: new Date().toISOString(),
        deletedItems: [],
      })
    );
  } catch (err) {
    console.warn('Could not update catalog_meta reset marker:', err);
  }
}

// Delete item from Firestore
export async function deleteItemFromFirestore(itemId: string): Promise<void> {
  const path = `items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'items', itemId));
    await recordCatalogDeletion(itemId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Save a scan audit log to Firestore
export async function saveLogToFirestore(logItem: ScanAuditLog): Promise<void> {
  const path = `logs/${logItem.id}`;
  try {
    await setDoc(doc(db, 'logs', logItem.id), sanitizeForFirestore(logItem));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Batch save items to Firestore (e.g. initial seed or XLSX import)
export async function batchSaveItemsToFirestore(items: InventoryItem[]): Promise<void> {
  const path = 'items';
  try {
    // Firestore batch limit is 500 writes
    const CHUNK_SIZE = 400;
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const chunk = items.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((item) => {
        const itemRef = doc(db, 'items', item.id);
        const validIsiPerDus =
          item.isiPerDus !== undefined && item.isiPerDus !== null && Number(item.isiPerDus) > 0
            ? Math.max(1, Math.round(Number(item.isiPerDus)))
            : undefined;
        const validIsiPerPack =
          item.isiPerPack !== undefined && item.isiPerPack !== null && Number(item.isiPerPack) > 0
            ? Math.max(1, Math.round(Number(item.isiPerPack)))
            : undefined;
        const sanitized = sanitizeForFirestore({
          ...item,
          sku: (item.sku || '').trim().toUpperCase(),
          namaBarang: (item.namaBarang || '').trim(),
          barcode: (item.barcode || '').trim(),
          kategori: (item.kategori || 'Umum').trim(),
          satuan: (item.satuan || 'pcs').trim(),
          isiPerDus: validIsiPerDus,
          isiPerPack: validIsiPerPack,
          quantity: Math.max(0, Number(item.quantity) || 0),
          quantitySystem: Math.max(0, Number(item.quantitySystem) || 0),
          stokAwal: Math.max(0, Number(item.stokAwal !== undefined ? item.stokAwal : item.quantitySystem) || 0),
          stokMinimum: Math.max(0, Number(item.stokMinimum) || 5),
          hargaModal: Math.max(0, Number(item.hargaModal) || 0),
          hargaJual: Math.max(0, Number(item.hargaJual) || 0),
          status: item.status || 'AKTIF',
          keterangan: item.keterangan || '',
          lastUpdatedBy: item.lastUpdatedBy || 'Petugas',
          updatedAt: item.updatedAt || new Date().toISOString(),
        });
        batch.set(itemRef, sanitized);
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
// Clear all inventory items from Firestore (wipe demo items or full reset)
export async function clearAllItemsFromFirestore(): Promise<void> {
  const path = 'items';
  try {
    const snap = await getDocs(collection(db, path));
    if (!snap.empty) {
      const docs = snap.docs;
      const CHUNK_SIZE = 400;
      for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
        const chunk = docs.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((d) => {
          batch.delete(d.ref);
        });
        await batch.commit();
      }
    }
    await recordCatalogReset();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function saveItemsLocalCache(items: InventoryItem[], lastFullSyncAt: string): void {
  if (typeof window === 'undefined') return;
  try {
    let maxUpdatedAt = '';
    for (const item of items) {
      if (item.updatedAt && item.updatedAt > maxUpdatedAt) {
        maxUpdatedAt = item.updatedAt;
      }
    }
    localStorage.setItem(ITEMS_CACHE_STORAGE_KEY, JSON.stringify(items));
    localStorage.setItem(
      ITEMS_SYNC_META_KEY,
      JSON.stringify({
        hasFullBaseline: true,
        lastFullSyncAt,
        maxUpdatedAt,
      })
    );
  } catch {
    // If localStorage is full, drop sync meta so next cold load safely does full sync instead of partial delta
    try {
      localStorage.removeItem(ITEMS_SYNC_META_KEY);
    } catch {
      // ignore
    }
  }
}

function loadItemsLocalBaseline(): {
  items: InventoryItem[];
  lastFullSyncAt: string;
  maxUpdatedAt: string;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const metaRaw = localStorage.getItem(ITEMS_SYNC_META_KEY);
    const itemsRaw = localStorage.getItem(ITEMS_CACHE_STORAGE_KEY);
    if (!metaRaw || !itemsRaw) return null;
    const meta = JSON.parse(metaRaw);
    const parsedItems = JSON.parse(itemsRaw);
    if (!meta?.hasFullBaseline || !Array.isArray(parsedItems)) return null;
    let maxUpdatedAt = typeof meta.maxUpdatedAt === 'string' ? meta.maxUpdatedAt : '';
    for (const item of parsedItems) {
      if (item?.updatedAt && item.updatedAt > maxUpdatedAt) {
        maxUpdatedAt = item.updatedAt;
      }
    }
    return {
      items: parsedItems,
      lastFullSyncAt: typeof meta.lastFullSyncAt === 'string' ? meta.lastFullSyncAt : '',
      maxUpdatedAt,
    };
  } catch {
    return null;
  }
}

// Quota-efficient delta sync subscription for inventory items:
// 1. Hydrates instantly from localStorage baseline (0 server reads on reload).
// 2. Checks settings/catalog_meta (1 doc) for deletes or full resets.
// 3. Only runs a full collection getDocs when no valid baseline exists or after a reset/replace.
// 4. Listens with onSnapshot ONLY to items changed after maxUpdatedAt (where('updatedAt', '>', cursor)),
//    preventing 30-minute idle reconnects from re-reading all catalog documents.
export function subscribeToFirestoreItems(
  onUpdate: (items: InventoryItem[], isFromCache?: boolean) => void,
  onError?: (err: Error) => void
) {
  const path = 'items';
  let disposed = false;
  let unsubscribeDelta: (() => void) | null = null;
  let unsubscribeMeta: (() => void) | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  const itemsMap = new Map<string, InventoryItem>();
  let currentFullSyncAt = '';
  let currentMaxUpdatedAt = '';
  let isBootstrappingFull = false;

  const schedulePersistCache = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      if (disposed) return;
      saveItemsLocalCache(Array.from(itemsMap.values()), currentFullSyncAt || new Date().toISOString());
    }, 350);
  };

  const emitMap = (isFromCache = false) => {
    if (disposed) return;
    onUpdate(Array.from(itemsMap.values()), isFromCache);
  };

  const attachDeltaListener = (cursor: string) => {
    if (disposed) return;
    if (unsubscribeDelta) {
      unsubscribeDelta();
      unsubscribeDelta = null;
    }

    const deltaQuery = cursor
      ? query(collection(db, path), where('updatedAt', '>', cursor))
      : collection(db, path);

    let sentInitialServerAck = false;

    unsubscribeDelta = onSnapshot(
      deltaQuery,
      (snapshot) => {
        if (disposed) return;
        let changed = false;
        snapshot.docChanges().forEach((change) => {
          const data = change.doc.data() as InventoryItem;
          if (change.type === 'removed') {
            if (itemsMap.delete(change.doc.id)) changed = true;
          } else {
            itemsMap.set(data.id || change.doc.id, data);
            if (data.updatedAt && data.updatedAt > currentMaxUpdatedAt) {
              currentMaxUpdatedAt = data.updatedAt;
            }
            changed = true;
          }
        });

        const shouldAckServer = !snapshot.metadata.fromCache && !sentInitialServerAck;
        if (shouldAckServer) {
          sentInitialServerAck = true;
        }

        if (changed || shouldAckServer) {
          emitMap(snapshot.metadata.fromCache);
          if (changed && !snapshot.metadata.fromCache) {
            schedulePersistCache();
          }
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, path);
        } catch (err) {
          if (onError && err instanceof Error) {
            onError(err);
          }
        }
      }
    );
  };

  const runFullSync = async () => {
    if (disposed || isBootstrappingFull) return;
    isBootstrappingFull = true;
    try {
      const snap = await getDocs(collection(db, path));
      if (disposed) return;
      itemsMap.clear();
      let maxUpdated = '';
      snap.forEach((docSnap) => {
        const item = docSnap.data() as InventoryItem;
        itemsMap.set(item.id || docSnap.id, item);
        if (item.updatedAt && item.updatedAt > maxUpdated) {
          maxUpdated = item.updatedAt;
        }
      });
      currentFullSyncAt = new Date().toISOString();
      currentMaxUpdatedAt = maxUpdated;
      saveItemsLocalCache(Array.from(itemsMap.values()), currentFullSyncAt);
      emitMap(snap.metadata.fromCache);
      attachDeltaListener(maxUpdated);
    } catch (error) {
      // Fallback to local IndexedDB cache if server quota exceeded
      try {
        const cachedSnap = await getDocsFromCache(collection(db, path));
        if (!cachedSnap.empty && !disposed) {
          itemsMap.clear();
          cachedSnap.forEach((docSnap) => {
            const item = docSnap.data() as InventoryItem;
            itemsMap.set(item.id || docSnap.id, item);
          });
          emitMap(true);
        }
      } catch {
        // ignore
      }
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (err) {
        if (onError && err instanceof Error) {
          onError(err);
        }
      }
    } finally {
      isBootstrappingFull = false;
    }
  };

  const init = async () => {
    const baseline = loadItemsLocalBaseline();
    if (baseline && baseline.items.length > 0 && baseline.maxUpdatedAt) {
      baseline.items.forEach((item) => {
        if (item?.id) itemsMap.set(item.id, item);
      });
      currentFullSyncAt = baseline.lastFullSyncAt;
      currentMaxUpdatedAt = baseline.maxUpdatedAt;
      emitMap(true);

      // Subscribe to lightweight 1-doc catalog_meta to handle remote deletes & resets
      unsubscribeMeta = onSnapshot(
        doc(db, 'settings', 'catalog_meta'),
        (metaSnap) => {
          if (disposed) return;
          if (metaSnap.exists()) {
            const meta = metaSnap.data() as CatalogMeta;
            if (meta.resetAt && (!currentFullSyncAt || meta.resetAt > currentFullSyncAt)) {
              void runFullSync();
              return;
            }
            if (Array.isArray(meta.deletedItems) && meta.deletedItems.length > 0) {
              let deletedAny = false;
              meta.deletedItems.forEach((entry) => {
                if (entry?.id && (!currentFullSyncAt || entry.deletedAt > currentFullSyncAt)) {
                  if (itemsMap.delete(entry.id)) {
                    deletedAny = true;
                  }
                }
              });
              if (deletedAny) {
                currentFullSyncAt = new Date().toISOString();
                emitMap(metaSnap.metadata.fromCache);
                schedulePersistCache();
              }
            }
          }
          if (!unsubscribeDelta) {
            attachDeltaListener(currentMaxUpdatedAt);
          }
        },
        () => {
          if (!unsubscribeDelta && !disposed) {
            attachDeltaListener(currentMaxUpdatedAt);
          }
        }
      );
    } else {
      await runFullSync();
      if (!disposed) {
        unsubscribeMeta = onSnapshot(
          doc(db, 'settings', 'catalog_meta'),
          (metaSnap) => {
            if (disposed || !metaSnap.exists()) return;
            const meta = metaSnap.data() as CatalogMeta;
            if (meta.resetAt && (!currentFullSyncAt || meta.resetAt > currentFullSyncAt)) {
              void runFullSync();
              return;
            }
            if (Array.isArray(meta.deletedItems)) {
              let deletedAny = false;
              meta.deletedItems.forEach((entry) => {
                if (entry?.id && (!currentFullSyncAt || entry.deletedAt > currentFullSyncAt)) {
                  if (itemsMap.delete(entry.id)) deletedAny = true;
                }
              });
              if (deletedAny) {
                currentFullSyncAt = new Date().toISOString();
                emitMap(metaSnap.metadata.fromCache);
                schedulePersistCache();
              }
            }
          },
          () => {}
        );
      }
    }
  };

  void init();

  return () => {
    disposed = true;
    if (persistTimer) clearTimeout(persistTimer);
    if (unsubscribeDelta) unsubscribeDelta();
    if (unsubscribeMeta) unsubscribeMeta();
  };
}

// Subscribe to real-time logs in Firestore
export function subscribeToFirestoreLogs(
  onUpdate: (logs: ScanAuditLog[]) => void,
  onError?: (err: Error) => void
) {
  const path = 'logs';
  const q = query(collection(db, path), orderBy('timestamp', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const logs: ScanAuditLog[] = [];
      snapshot.forEach((docSnap) => {
        logs.push(docSnap.data() as ScanAuditLog);
      });
      onUpdate(logs);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (err) {
        if (onError && err instanceof Error) {
          onError(err);
        }
      }
    }
  );
}

// Merge Cloud Firestore users with required default team accounts (deduplicated by uppercase name)
export function mergeUsersWithDefaults(cloudUsers: MartUser[], defaultUsers: MartUser[]): MartUser[] {
  const cloudByName = new Map<string, MartUser>();
  cloudUsers.forEach((u) => {
    const key = (u?.name || '').trim().toUpperCase();
    if (key && !cloudByName.has(key)) {
      cloudByName.set(key, {
        ...u,
        name: key,
      });
    }
  });

  const merged: MartUser[] = [];
  const seenNames = new Set<string>();

  // 1. Always preserve the 5 core team accounts in canonical order, enriching from Cloud if present
  defaultUsers.forEach((def) => {
    const key = def.name.trim().toUpperCase();
    const cloudMatch = cloudByName.get(key);
    merged.push(
      cloudMatch
        ? {
            ...def,
            ...cloudMatch,
            name: key,
            role: cloudMatch.role || def.role,
            color: cloudMatch.color || def.color,
          }
        : def
    );
    seenNames.add(key);
  });

  // 2. Append any additional staff accounts registered in Cloud Firestore
  cloudUsers.forEach((u) => {
    const key = (u?.name || '').trim().toUpperCase();
    if (key && !seenNames.has(key)) {
      seenNames.add(key);
      merged.push({
        ...u,
        name: key,
        role: u.role || 'Petugas Opname',
      });
    }
  });

  return merged;
}

// Fetch users once from Firestore (replaces permanent onSnapshot listener)
export async function fetchUsersFromFirestore(): Promise<MartUser[]> {
  const path = 'users';
  try {
    const snapshot = await getDocs(collection(db, path));
    const users: MartUser[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as MartUser;
      if (data && data.name) {
        users.push({
          ...data,
          id: data.id || docSnap.id,
        });
      }
    });
    return users;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// Subscribe to users in Firestore
export function subscribeToFirestoreUsers(
  onUpdate: (users: MartUser[]) => void,
  onError?: (err: Error) => void
) {
  const path = 'users';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const users: MartUser[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as MartUser;
        if (data && data.name) {
          users.push({
            ...data,
            id: data.id || docSnap.id,
          });
        }
      });
      onUpdate(users);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (err) {
        if (onError && err instanceof Error) {
          onError(err);
        }
      }
    }
  );
}

// Save a user to Firestore
export async function saveUserToFirestore(user: MartUser): Promise<void> {
  const path = `users/${user.id}`;
  try {
    await setDoc(doc(db, 'users', user.id), sanitizeForFirestore(user));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Replace all items in Firestore (for XLSX Replace mode)
export async function replaceAllItemsInFirestore(newItems: InventoryItem[]): Promise<void> {
  const path = 'items';
  try {
    const snapshot = await getDocs(collection(db, path));
    const deleteBatches: any[] = [];
    let currentBatch = writeBatch(db);
    let count = 0;

    snapshot.forEach((docSnap) => {
      currentBatch.delete(docSnap.ref);
      count++;
      if (count >= 400) {
        deleteBatches.push(currentBatch);
        currentBatch = writeBatch(db);
        count = 0;
      }
    });
    if (count > 0) {
      deleteBatches.push(currentBatch);
    }

    for (const b of deleteBatches) {
      await b.commit();
    }

    await batchSaveItemsToFirestore(newItems);
    await recordCatalogReset();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Opname Session listener & saver
export const DEFAULT_OPNAME_SESSION: OpnameSession = {
  id: 'current_session',
  opnameDate: new Date().toISOString().split('T')[0],
  title: 'Stok Opname Mart Santri',
  picIyan: 'IYAN',
  picHendri: 'HENDRI',
  notes: 'Sesi audit fisik stok barang mart, kas, hutang mitra, saldo santri, dan piutang marhalah.',
  status: 'ongoing',
  updatedAt: new Date().toISOString(),
  updatedBy: 'Sistem',
};

export async function fetchOpnameSessionFromFirestore(): Promise<OpnameSession> {
  const path = 'settings';
  const docRef = doc(db, path, 'current_session');
  try {
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      return docSnap.data() as OpnameSession;
    }
    return DEFAULT_OPNAME_SESSION;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeToOpnameSession(
  callback: (session: OpnameSession) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'settings';
  const docRef = doc(db, path, 'current_session');
  return onSnapshot(
    docRef,
    (docSnap) => {
      if (docSnap.exists()) {
        callback(docSnap.data() as OpnameSession);
      } else {
        callback(DEFAULT_OPNAME_SESSION);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (err) {
        if (onError && err instanceof Error) {
          onError(err);
        }
      }
    }
  );
}

export async function saveOpnameSessionToFirestore(session: OpnameSession): Promise<void> {
  const path = 'settings';
  try {
    const docRef = doc(db, path, 'current_session');
    await setDoc(docRef, sanitizeForFirestore({
      ...session,
      updatedAt: new Date().toISOString(),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Finance Record listener & saver (Kas, Hutang Mitra, Saldo Santri, Piutang Marhalah)
export const DEFAULT_FINANCE_RECORD: FinanceRecord = {
  id: 'current',
  kas: {
    uangTunai: 0,
    saldoBank: 0,
    modalAwal: 0,
    catatanKas: '',
  },
  piutangList: [],
  hutangMitraList: [],
  saldoSantriList: [],
  pengeluaranOperasionalList: [],
  lastUpdatedBy: 'Sistem',
  updatedAt: new Date().toISOString(),
};

export async function fetchFinanceRecordFromFirestore(): Promise<FinanceRecord> {
  const path = 'finance';
  const docRef = doc(db, path, 'current');
  try {
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data() as FinanceRecord;
      return {
        ...DEFAULT_FINANCE_RECORD,
        ...data,
        kas: {
          ...DEFAULT_FINANCE_RECORD.kas,
          ...(data.kas || {}),
        },
        piutangList: Array.isArray(data.piutangList) ? data.piutangList : [],
        hutangMitraList: Array.isArray(data.hutangMitraList) ? data.hutangMitraList : [],
        saldoSantriList: Array.isArray(data.saldoSantriList) ? data.saldoSantriList : [],
        pengeluaranOperasionalList: Array.isArray(data.pengeluaranOperasionalList)
          ? data.pengeluaranOperasionalList
          : [],
      };
    }
    return DEFAULT_FINANCE_RECORD;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeToFinanceRecord(
  callback: (finance: FinanceRecord) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'finance';
  const docRef = doc(db, path, 'current');
  return onSnapshot(
    docRef,
    (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data() as FinanceRecord;
        // Ensure robust arrays and kas structure
        callback({
          ...DEFAULT_FINANCE_RECORD,
          ...data,
          kas: {
            ...DEFAULT_FINANCE_RECORD.kas,
            ...(data.kas || {}),
          },
          piutangList: Array.isArray(data.piutangList) ? data.piutangList : [],
          hutangMitraList: Array.isArray(data.hutangMitraList) ? data.hutangMitraList : [],
          saldoSantriList: Array.isArray(data.saldoSantriList) ? data.saldoSantriList : [],
          pengeluaranOperasionalList: Array.isArray(data.pengeluaranOperasionalList) ? data.pengeluaranOperasionalList : [],
        });
      } else {
        callback(DEFAULT_FINANCE_RECORD);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (err) {
        if (onError && err instanceof Error) {
          onError(err);
        }
      }
    }
  );
}

export async function saveFinanceRecordToFirestore(finance: FinanceRecord): Promise<void> {
  const path = 'finance';
  try {
    const docRef = doc(db, path, 'current');
    await setDoc(docRef, sanitizeForFirestore({
      ...finance,
      updatedAt: new Date().toISOString(),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}


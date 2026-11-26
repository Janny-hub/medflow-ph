import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  setLogLevel,
  disableNetwork,
  enableNetwork,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  Firestore
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// Silence internal @firebase/firestore 10-second WebChannel timeout console errors
setLogLevel('silent');

const app = initializeApp(firebaseConfig);

let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      experimentalAutoDetectLongPolling: true
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = firestoreInstance;
export const auth = getAuth(app);
export { firebaseConfig };

let firestoreSdkOnline = false;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  void errInfo;
}

const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(
  firebaseConfig.firestoreDatabaseId || '(default)'
)}/documents`;

function withTimeout<T>(promise: Promise<T>, ms = 3500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Firestore SDK timeout')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 3500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  return { stringValue: String(val) };
}

function fromFirestoreFields<T>(fields: Record<string, Record<string, unknown>> | undefined): T {
  const out: Record<string, unknown> = {};
  if (!fields) return out as T;
  for (const [key, valObj] of Object.entries(fields)) {
    if ('stringValue' in valObj) out[key] = valObj.stringValue;
    else if ('integerValue' in valObj) out[key] = Number(valObj.integerValue);
    else if ('doubleValue' in valObj) out[key] = Number(valObj.doubleValue);
    else if ('booleanValue' in valObj) out[key] = Boolean(valObj.booleanValue);
    else if ('nullValue' in valObj) out[key] = undefined;
  }
  return out as T;
}

export async function probeFirestoreConnectivity(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    firestoreSdkOnline = false;
    await disableNetwork(db).catch(() => {});
    return false;
  }
  try {
    const probeUrl = `${FIRESTORE_REST_BASE}/clinicians?pageSize=1&key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetchWithTimeout(probeUrl, { method: 'GET', cache: 'no-store' }, 3000);
    if (res.ok || res.status === 404 || res.status === 403) {
      if (!firestoreSdkOnline) {
        firestoreSdkOnline = true;
        await enableNetwork(db).catch(() => {});
      }
      return true;
    }
    firestoreSdkOnline = false;
    await disableNetwork(db).catch(() => {});
    return false;
  } catch {
    firestoreSdkOnline = false;
    await disableNetwork(db).catch(() => {});
    return false;
  }
}

export interface ClinicianAccount {
  id: string;
  username: string;
  email: string;
  phone: string;
  passwordHash: string;
  name: string;
  role: 'Doctor' | 'Medical Clerk' | 'Medical Intern';
  specialty: string;
  facility: string;
  address: string;
  school: string;
  supervisingDoctor: string;
  prc: string;
  ptr: string;
  s2: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'banned';
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  subscriptionMonths?: number;
  subscriptionAmountPhp?: number;
  gcashReference?: string;
  gcashReceiptDataUrl?: string;
  createdAt: string;
}

export interface PendingWorkspaceSyncItem {
  clinicianId: string;
  patientsJson: string;
  bakunxtJson?: string;
  optplusJson?: string;
  updatedAt: string;
}

export interface RemoteWorkspaceSnapshot {
  patients: unknown[];
  bakunxtPatients?: unknown[];
  optplusRecords?: unknown[];
  updatedAt: string;
}

const LEGACY_PENDING_CLINICIANS_SYNC_KEY = 'medflow_ph_pending_clinicians_sync';
const PENDING_CLINICIANS_SYNC_KEY = 'medflow_ph_pending_clinicians_sync_v2';
const PENDING_WORKSPACES_SYNC_KEY = 'medflow_ph_pending_workspaces_sync';
const PENDING_CLINICIAN_DELETIONS_KEY = 'medflow_ph_pending_clinician_deletions';
const DELETED_CLINICIANS_TOMBSTONES_KEY = 'medflow_ph_deleted_clinicians_tombstones_v1';
const BANNED_CLINICIANS_LEDGER_KEY = 'medflow_ph_banned_clinicians_ledger_v1';
const SUBSCRIPTION_EXPIRY_LEDGER_KEY = 'medflow_ph_subscription_expiry_ledger_v1';
const REVOKED_LEDGER_DOC_ID = '__revoked_ledger__';

if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem(LEGACY_PENDING_CLINICIANS_SYNC_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface RevokedLedgerMap {
  ids: Record<string, string>;
  emails: Record<string, string>;
  usernames: Record<string, string>;
}

export interface SubscriptionOverrideEntry {
  startDate?: string;
  endDate: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'banned';
  updatedAt: string;
}

interface GlobalRevokedPayload {
  deleted: RevokedLedgerMap;
  banned: RevokedLedgerMap;
  subscriptions?: Record<string, SubscriptionOverrideEntry>;
}

function readRevokedLedger(storageKey: string): RevokedLedgerMap {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ids: parsed?.ids && typeof parsed.ids === 'object' ? parsed.ids : {},
        emails: parsed?.emails && typeof parsed.emails === 'object' ? parsed.emails : {},
        usernames: parsed?.usernames && typeof parsed.usernames === 'object' ? parsed.usernames : {}
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { ids: {}, emails: {}, usernames: {} };
}

function writeRevokedLedger(storageKey: string, ledger: RevokedLedgerMap): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ledger));
  } catch {
    // Ignore storage errors
  }
}

function readSubscriptionOverridesLedger(): Record<string, SubscriptionOverrideEntry> {
  try {
    const raw = localStorage.getItem(SUBSCRIPTION_EXPIRY_LEDGER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

function writeSubscriptionOverridesLedger(map: Record<string, SubscriptionOverrideEntry>): void {
  try {
    localStorage.setItem(SUBSCRIPTION_EXPIRY_LEDGER_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function setClinicianSubscriptionOverrideLocally(
  clinicianId: string,
  endDate: string,
  startDate?: string,
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'banned'
): void {
  if (!clinicianId || !endDate) return;
  const map = readSubscriptionOverridesLedger();
  map[clinicianId] = {
    startDate,
    endDate,
    approvalStatus,
    updatedAt: new Date().toISOString()
  };
  writeSubscriptionOverridesLedger(map);
  void syncRevokedLedgerToFirestore();
}

export function getClinicianSubscriptionOverrideLocally(
  clinicianId?: string
): SubscriptionOverrideEntry | null {
  if (!clinicianId) return null;
  const map = readSubscriptionOverridesLedger();
  return map[clinicianId] || null;
}

function purgeDeletedFromPendingQueues(clinicianId?: string, email?: string, username?: string): void {
  try {
    const rawClinicians = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
    if (rawClinicians) {
      const map: Record<string, ClinicianAccount> = JSON.parse(rawClinicians);
      let changed = false;
      for (const [k, acc] of Object.entries(map)) {
        if (
          (clinicianId && k === clinicianId) ||
          isClinicianDeletedLocally(acc?.id || k, acc?.email, acc?.username) ||
          (email && acc?.email?.trim().toLowerCase() === email.trim().toLowerCase()) ||
          (username && acc?.username?.trim().toLowerCase() === username.trim().toLowerCase())
        ) {
          delete map[k];
          changed = true;
        }
      }
      if (changed) {
        if (Object.keys(map).length === 0) {
          localStorage.removeItem(PENDING_CLINICIANS_SYNC_KEY);
        } else {
          localStorage.setItem(PENDING_CLINICIANS_SYNC_KEY, JSON.stringify(map));
        }
      }
    }
  } catch {
    // Ignore
  }
  try {
    const rawWorkspaces = localStorage.getItem(PENDING_WORKSPACES_SYNC_KEY);
    if (rawWorkspaces && clinicianId) {
      const map: Record<string, PendingWorkspaceSyncItem> = JSON.parse(rawWorkspaces);
      if (map[clinicianId]) {
        delete map[clinicianId];
        localStorage.setItem(PENDING_WORKSPACES_SYNC_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // Ignore
  }
}

export async function pullRevokedLedgerFromFirestore(): Promise<void> {
  if (!isBrowserOnline()) return;
  try {
    const url = `${FIRESTORE_REST_BASE}/workspaces/${REVOKED_LEDGER_DOC_ID}?key=${encodeURIComponent(
      firebaseConfig.apiKey
    )}`;
    const res = await fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 3000);
    if (!res.ok) return;
    const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const data = fromFirestoreFields<{ clinicianId?: string; patientsJson?: string }>(json.fields);
    if (!data?.patientsJson) return;
    const remotePayload = JSON.parse(data.patientsJson) as Partial<GlobalRevokedPayload>;

    if (remotePayload.deleted) {
      const localDel = readRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY);
      Object.assign(localDel.ids, remotePayload.deleted.ids || {});
      Object.assign(localDel.emails, remotePayload.deleted.emails || {});
      Object.assign(localDel.usernames, remotePayload.deleted.usernames || {});
      writeRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY, localDel);
    }
    if (remotePayload.banned) {
      const localBan = readRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY);
      Object.assign(localBan.ids, remotePayload.banned.ids || {});
      Object.assign(localBan.emails, remotePayload.banned.emails || {});
      Object.assign(localBan.usernames, remotePayload.banned.usernames || {});
      writeRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY, localBan);
    }
    if (remotePayload.subscriptions && typeof remotePayload.subscriptions === 'object') {
      const localSubs = readSubscriptionOverridesLedger();
      for (const [cid, remoteEntry] of Object.entries(remotePayload.subscriptions)) {
        if (!remoteEntry || !remoteEntry.endDate) continue;
        const existing = localSubs[cid];
        if (!existing || !existing.updatedAt || (remoteEntry.updatedAt && remoteEntry.updatedAt >= existing.updatedAt)) {
          localSubs[cid] = remoteEntry;
        }
      }
      writeSubscriptionOverridesLedger(localSubs);
    }
    purgeDeletedFromPendingQueues();
  } catch {
    // Ignore network errors while offline
  }
}

export async function syncRevokedLedgerToFirestore(overwriteRemote = false): Promise<void> {
  if (!isBrowserOnline()) return;
  try {
    if (!overwriteRemote) {
      await pullRevokedLedgerFromFirestore();
    }
    const payload: GlobalRevokedPayload = {
      deleted: readRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY),
      banned: readRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY),
      subscriptions: readSubscriptionOverridesLedger()
    };
    await restUpsertDoc('workspaces', REVOKED_LEDGER_DOC_ID, {
      clinicianId: REVOKED_LEDGER_DOC_ID,
      patientsJson: JSON.stringify(payload),
      updatedAt: new Date().toISOString()
    });
  } catch {
    // Ignore network errors
  }
}

export function markClinicianDeletedLocally(clinicianId: string, email?: string, username?: string): void {
  if (!clinicianId) return;
  const nowIso = new Date().toISOString();
  const ledger = readRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY);
  ledger.ids[clinicianId] = nowIso;
  if (email && email.trim()) ledger.emails[email.trim().toLowerCase()] = nowIso;
  if (username && username.trim()) ledger.usernames[username.trim().toLowerCase()] = nowIso;
  writeRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY, ledger);

  const subMap = readSubscriptionOverridesLedger();
  if (subMap[clinicianId]) {
    delete subMap[clinicianId];
    writeSubscriptionOverridesLedger(subMap);
  }

  purgeDeletedFromPendingQueues(clinicianId, email, username);

  // Enqueue deletion for Firestore when online
  try {
    const rawDel = localStorage.getItem(PENDING_CLINICIAN_DELETIONS_KEY);
    const delMap: Record<string, string> = rawDel ? JSON.parse(rawDel) : {};
    delMap[clinicianId] = nowIso;
    localStorage.setItem(PENDING_CLINICIAN_DELETIONS_KEY, JSON.stringify(delMap));
  } catch {
    // Ignore
  }
  void syncRevokedLedgerToFirestore();
}

export function unmarkClinicianDeletedLocally(clinicianId?: string, email?: string, username?: string): void {
  const ledger = readRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY);
  if (clinicianId) delete ledger.ids[clinicianId];
  if (email && email.trim()) delete ledger.emails[email.trim().toLowerCase()];
  if (username && username.trim()) delete ledger.usernames[username.trim().toLowerCase()];
  writeRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY, ledger);
  void syncRevokedLedgerToFirestore(true);
}

export function isClinicianDeletedLocally(clinicianId?: string, email?: string, username?: string): boolean {
  const ledger = readRevokedLedger(DELETED_CLINICIANS_TOMBSTONES_KEY);
  if (clinicianId && ledger.ids[clinicianId]) return true;
  if (email && email.trim() && ledger.emails[email.trim().toLowerCase()]) return true;
  if (username && username.trim() && ledger.usernames[username.trim().toLowerCase()]) return true;
  try {
    const rawDel = localStorage.getItem(PENDING_CLINICIAN_DELETIONS_KEY);
    if (rawDel && clinicianId) {
      const delMap: Record<string, string> = JSON.parse(rawDel);
      if (delMap[clinicianId]) return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function markClinicianBannedLocally(clinicianId: string, email?: string, username?: string): void {
  if (!clinicianId) return;
  const nowIso = new Date().toISOString();
  const ledger = readRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY);
  ledger.ids[clinicianId] = nowIso;
  if (email && email.trim()) ledger.emails[email.trim().toLowerCase()] = nowIso;
  if (username && username.trim()) ledger.usernames[username.trim().toLowerCase()] = nowIso;
  writeRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY, ledger);
  void syncRevokedLedgerToFirestore();
}

export function unmarkClinicianBannedLocally(clinicianId?: string, email?: string, username?: string): void {
  const ledger = readRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY);
  if (clinicianId) delete ledger.ids[clinicianId];
  if (email && email.trim()) delete ledger.emails[email.trim().toLowerCase()];
  if (username && username.trim()) delete ledger.usernames[username.trim().toLowerCase()];
  writeRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY, ledger);
  void syncRevokedLedgerToFirestore(true);
}

export function isClinicianBannedLocally(clinicianId?: string, email?: string, username?: string): boolean {
  const ledger = readRevokedLedger(BANNED_CLINICIANS_LEDGER_KEY);
  if (clinicianId && ledger.ids[clinicianId]) return true;
  if (email && email.trim() && ledger.emails[email.trim().toLowerCase()]) return true;
  if (username && username.trim() && ledger.usernames[username.trim().toLowerCase()]) return true;
  return false;
}

export function getPendingClinicianSyncMap(): Record<string, ClinicianAccount> {
  try {
    const raw = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // Ignore
  }
  return {};
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function hasPendingSyncItems(): boolean {
  try {
    const rawDeletions = localStorage.getItem(PENDING_CLINICIAN_DELETIONS_KEY);
    if (rawDeletions) {
      const map = JSON.parse(rawDeletions) as Record<string, unknown>;
      if (Object.keys(map).length > 0) return true;
    }
    const rawClinicians = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
    if (rawClinicians) {
      const map = JSON.parse(rawClinicians) as Record<string, unknown>;
      if (Object.keys(map).length > 0) return true;
    }
    const rawWorkspaces = localStorage.getItem(PENDING_WORKSPACES_SYNC_KEY);
    if (rawWorkspaces) {
      const map = JSON.parse(rawWorkspaces) as Record<string, unknown>;
      if (Object.keys(map).length > 0) return true;
    }
  } catch {
    // Ignore parse errors
  }
  return false;
}

function queuePendingClinicianSync(account: ClinicianAccount): void {
  if (isClinicianDeletedLocally(account.id, account.email, account.username)) return;
  try {
    const raw = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
    const map: Record<string, ClinicianAccount> = raw ? JSON.parse(raw) : {};
    map[account.id] = account;
    localStorage.setItem(PENDING_CLINICIANS_SYNC_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function removeSyncedClinicianFromQueue(clinicianId: string, _syncedCreatedAt?: string): void {
  try {
    const raw = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
    if (!raw) return;
    const map: Record<string, ClinicianAccount> = JSON.parse(raw);
    if (map[clinicianId]) {
      delete map[clinicianId];
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(PENDING_CLINICIANS_SYNC_KEY);
      } else {
        localStorage.setItem(PENDING_CLINICIANS_SYNC_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function removeSyncedClinicianDeletionFromQueue(clinicianId: string): void {
  try {
    const raw = localStorage.getItem(PENDING_CLINICIAN_DELETIONS_KEY);
    if (!raw) return;
    const map: Record<string, string> = JSON.parse(raw);
    if (map[clinicianId]) {
      delete map[clinicianId];
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(PENDING_CLINICIAN_DELETIONS_KEY);
      } else {
        localStorage.setItem(PENDING_CLINICIAN_DELETIONS_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function queuePendingWorkspaceSync(
  clinicianId: string,
  patients: unknown[],
  bakunxtPatients: unknown[] | undefined,
  optplusRecords: unknown[] | undefined,
  updatedAt: string
): PendingWorkspaceSyncItem {
  const item: PendingWorkspaceSyncItem = {
    clinicianId,
    patientsJson: JSON.stringify(patients ?? []),
    updatedAt
  };
  if (Array.isArray(bakunxtPatients)) {
    item.bakunxtJson = JSON.stringify(bakunxtPatients);
  }
  if (Array.isArray(optplusRecords)) {
    item.optplusJson = JSON.stringify(optplusRecords);
  }
  if (isClinicianDeletedLocally(clinicianId)) {
    return item;
  }
  try {
    const raw = localStorage.getItem(PENDING_WORKSPACES_SYNC_KEY);
    const map: Record<string, PendingWorkspaceSyncItem> = raw ? JSON.parse(raw) : {};
    map[clinicianId] = item;
    localStorage.setItem(PENDING_WORKSPACES_SYNC_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
  return item;
}

function removeSyncedWorkspaceFromQueue(clinicianId: string, syncedUpdatedAt: string): void {
  try {
    const raw = localStorage.getItem(PENDING_WORKSPACES_SYNC_KEY);
    if (!raw) return;
    const map: Record<string, PendingWorkspaceSyncItem> = JSON.parse(raw);
    if (map[clinicianId] && map[clinicianId].updatedAt === syncedUpdatedAt) {
      delete map[clinicianId];
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(PENDING_WORKSPACES_SYNC_KEY);
      } else {
        localStorage.setItem(PENDING_WORKSPACES_SYNC_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

async function restUpsertDoc(collectionName: string, docId: string, data: Record<string, unknown>): Promise<void> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  const url = `${FIRESTORE_REST_BASE}/${collectionName}/${encodeURIComponent(docId)}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    },
    3500
  );
  if (!res.ok) {
    throw new Error(`Firestore REST PATCH failed (${res.status})`);
  }
}

async function restDeleteDoc(collectionName: string, docId: string): Promise<void> {
  const url = `${FIRESTORE_REST_BASE}/${collectionName}/${encodeURIComponent(docId)}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const res = await fetchWithTimeout(url, { method: 'DELETE' }, 3500);
  if (!res.ok && res.status !== 404) {
    throw new Error(`Firestore REST DELETE failed (${res.status})`);
  }
}

let isFlushingSyncQueue = false;
let pendingFlushRequested = false;
let workspaceSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleBackgroundSyncFlush(delayMs = 450): void {
  if (workspaceSyncDebounceTimer !== null) {
    clearTimeout(workspaceSyncDebounceTimer);
  }
  workspaceSyncDebounceTimer = setTimeout(() => {
    workspaceSyncDebounceTimer = null;
    void flushOfflineSyncQueue();
  }, delayMs);
}

export async function flushOfflineSyncQueue(): Promise<void> {
  if (!isBrowserOnline()) return;

  if (isFlushingSyncQueue) {
    pendingFlushRequested = true;
    return;
  }

  if (!hasPendingSyncItems() && firestoreSdkOnline) {
    return;
  }

  isFlushingSyncQueue = true;
  try {
    if (!firestoreSdkOnline) {
      const reachable = await probeFirestoreConnectivity();
      if (!reachable) return;
    }

    // 0. Pull global revocation ledger first so accounts deleted on another tab/origin are never resurrected
    await pullRevokedLedgerFromFirestore();

    // 1. Flush any pending clinician deletions first so deleted accounts are purged from Firestore
    try {
      const rawDeletions = localStorage.getItem(PENDING_CLINICIAN_DELETIONS_KEY);
      if (rawDeletions) {
        const delMap: Record<string, string> = JSON.parse(rawDeletions);
        const delIds = Object.keys(delMap);
        for (const delId of delIds) {
          if (!isBrowserOnline()) break;
          try {
            await restDeleteDoc('clinicians', delId);
            removeSyncedClinicianDeletionFromQueue(delId);
          } catch (err) {
            if (firestoreSdkOnline) {
              await withTimeout(deleteDoc(doc(db, 'clinicians', delId)), 3500);
              removeSyncedClinicianDeletionFromQueue(delId);
            } else {
              throw err;
            }
          }
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'clinicians');
    }

    // 2. Flush pending clinician account updates (including offline bans & approvals)
    try {
      const rawClinicians = localStorage.getItem(PENDING_CLINICIANS_SYNC_KEY);
      if (rawClinicians) {
        const map: Record<string, ClinicianAccount> = JSON.parse(rawClinicians);
        const entries = Object.values(map);
        for (const acc of entries) {
          if (!isBrowserOnline()) break;
          if (isClinicianDeletedLocally(acc.id, acc.email, acc.username)) {
            removeSyncedClinicianFromQueue(acc.id, acc.createdAt);
            continue;
          }
          if (isClinicianBannedLocally(acc.id, acc.email, acc.username)) {
            acc.approvalStatus = 'banned';
          }
          try {
            await restUpsertDoc('clinicians', acc.id, acc as unknown as Record<string, unknown>);
            removeSyncedClinicianFromQueue(acc.id, acc.createdAt);
          } catch (err) {
            if (firestoreSdkOnline) {
              await withTimeout(setDoc(doc(db, 'clinicians', acc.id), acc, { merge: true }), 3500);
              removeSyncedClinicianFromQueue(acc.id, acc.createdAt);
            } else {
              throw err;
            }
          }
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'clinicians');
    }

    // 3. Flush pending workspace updates
    try {
      const rawWorkspaces = localStorage.getItem(PENDING_WORKSPACES_SYNC_KEY);
      if (rawWorkspaces) {
        const map: Record<string, PendingWorkspaceSyncItem> = JSON.parse(rawWorkspaces);
        const entries = Object.values(map);
        for (const item of entries) {
          if (!isBrowserOnline()) break;
          if (isClinicianDeletedLocally(item.clinicianId)) {
            removeSyncedWorkspaceFromQueue(item.clinicianId, item.updatedAt);
            continue;
          }
          const payload: Record<string, unknown> = {
            clinicianId: item.clinicianId,
            patientsJson: item.patientsJson,
            updatedAt: item.updatedAt
          };
          if (typeof item.bakunxtJson === 'string') {
            payload.bakunxtJson = item.bakunxtJson;
          }
          if (typeof item.optplusJson === 'string') {
            payload.optplusJson = item.optplusJson;
          }
          try {
            await restUpsertDoc('workspaces', item.clinicianId, payload);
            removeSyncedWorkspaceFromQueue(item.clinicianId, item.updatedAt);
          } catch (err) {
            if (firestoreSdkOnline) {
              await withTimeout(setDoc(doc(db, 'workspaces', item.clinicianId), payload, { merge: true }), 3500);
              removeSyncedWorkspaceFromQueue(item.clinicianId, item.updatedAt);
            } else {
              throw err;
            }
          }
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'workspaces');
    }
  } finally {
    isFlushingSyncQueue = false;
    if (pendingFlushRequested && isBrowserOnline()) {
      pendingFlushRequested = false;
      scheduleBackgroundSyncFlush(250);
    } else {
      pendingFlushRequested = false;
    }
  }
}

async function testConnection(): Promise<void> {
  await disableNetwork(db).catch(() => {});
  const connected = await probeFirestoreConnectivity();
  if (connected) {
    await pullRevokedLedgerFromFirestore();
    void flushOfflineSyncQueue();
  }
}
void testConnection();

let backgroundSyncStarted = false;

export function startBackgroundSyncService(): void {
  if (backgroundSyncStarted || typeof window === 'undefined') return;
  backgroundSyncStarted = true;

  window.addEventListener('online', () => {
    void flushOfflineSyncQueue();
  });

  window.addEventListener('offline', () => {
    firestoreSdkOnline = false;
    void disableNetwork(db).catch(() => {});
  });

  window.addEventListener('focus', () => {
    if (isBrowserOnline() && (hasPendingSyncItems() || !firestoreSdkOnline)) {
      void flushOfflineSyncQueue();
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isBrowserOnline() && (hasPendingSyncItems() || !firestoreSdkOnline)) {
        void flushOfflineSyncQueue();
      }
    });
  }

  setInterval(() => {
    if (isBrowserOnline() && (hasPendingSyncItems() || !firestoreSdkOnline)) {
      void flushOfflineSyncQueue();
    }
  }, 15000);
}

startBackgroundSyncService();

export async function syncClinicianToFirestore(account: ClinicianAccount): Promise<void> {
  if (isClinicianDeletedLocally(account.id, account.email, account.username)) {
    return;
  }
  queuePendingClinicianSync(account);
  if (!isBrowserOnline()) {
    return;
  }
  try {
    await restUpsertDoc('clinicians', account.id, account as unknown as Record<string, unknown>);
    removeSyncedClinicianFromQueue(account.id, account.createdAt);
    firestoreSdkOnline = true;
  } catch {
    if (!firestoreSdkOnline) {
      scheduleBackgroundSyncFlush(1500);
      return;
    }
    try {
      await withTimeout(setDoc(doc(db, 'clinicians', account.id), account, { merge: true }), 3500);
      removeSyncedClinicianFromQueue(account.id, account.createdAt);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `clinicians/${account.id}`);
      scheduleBackgroundSyncFlush(2000);
    }
  }
}

export async function deleteClinicianFromFirestore(
  clinicianId: string,
  email?: string,
  username?: string
): Promise<void> {
  markClinicianDeletedLocally(clinicianId, email, username);
  if (!isBrowserOnline()) return;
  try {
    await restDeleteDoc('clinicians', clinicianId);
    await syncRevokedLedgerToFirestore();
    removeSyncedClinicianDeletionFromQueue(clinicianId);
  } catch (error) {
    if (firestoreSdkOnline) {
      try {
        await withTimeout(deleteDoc(doc(db, 'clinicians', clinicianId)), 3500);
        await syncRevokedLedgerToFirestore();
        removeSyncedClinicianDeletionFromQueue(clinicianId);
        return;
      } catch (sdkErr) {
        handleFirestoreError(sdkErr, OperationType.DELETE, `clinicians/${clinicianId}`);
      }
    } else {
      handleFirestoreError(error, OperationType.DELETE, `clinicians/${clinicianId}`);
    }
    scheduleBackgroundSyncFlush(1500);
  }
}

export async function verifyClinicianOnFirestore(
  clinicianId: string,
  email?: string,
  username?: string
): Promise<'active' | 'deleted' | 'banned' | 'offline'> {
  if (isClinicianDeletedLocally(clinicianId, email, username)) return 'deleted';
  if (isClinicianBannedLocally(clinicianId, email, username)) return 'banned';
  if (!isBrowserOnline()) return 'offline';
  try {
    await pullRevokedLedgerFromFirestore();
    if (isClinicianDeletedLocally(clinicianId, email, username)) return 'deleted';
    if (isClinicianBannedLocally(clinicianId, email, username)) return 'banned';

    const url = `${FIRESTORE_REST_BASE}/clinicians/${encodeURIComponent(clinicianId)}?key=${encodeURIComponent(
      firebaseConfig.apiKey
    )}`;
    const res = await fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 3000);
    if (res.status === 404) {
      const pendingMap = getPendingClinicianSyncMap();
      if (!pendingMap[clinicianId]) {
        markClinicianDeletedLocally(clinicianId, email, username);
        return 'deleted';
      }
      return 'active';
    }
    if (res.ok) {
      const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
      const parsed = fromFirestoreFields<ClinicianAccount>(json.fields);
      if (parsed?.approvalStatus === 'banned') {
        markClinicianBannedLocally(clinicianId, parsed.email || email, parsed.username || username);
        return 'banned';
      }
      if (parsed?.subscriptionEndDate) {
        const subOverride = getClinicianSubscriptionOverrideLocally(clinicianId);
        if (!subOverride) {
          const map = readSubscriptionOverridesLedger();
          map[clinicianId] = {
            startDate: parsed.subscriptionStartDate,
            endDate: parsed.subscriptionEndDate,
            approvalStatus: parsed.approvalStatus,
            updatedAt: new Date().toISOString()
          };
          writeSubscriptionOverridesLedger(map);
        }
      }
      return 'active';
    }
    return 'offline';
  } catch {
    return 'offline';
  }
}

export async function fetchAllCliniciansFromFirestore(): Promise<ClinicianAccount[] | null> {
  if (!isBrowserOnline()) {
    return null;
  }
  try {
    await pullRevokedLedgerFromFirestore();
    await flushOfflineSyncQueue();
    const pendingSyncMap = getPendingClinicianSyncMap();
    const url = `${FIRESTORE_REST_BASE}/clinicians?pageSize=200&key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 3500);
    if (res.ok) {
      firestoreSdkOnline = true;
      const json = (await res.json()) as {
        documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
      };
      const list: ClinicianAccount[] = [];
      for (const docItem of json.documents || []) {
        const parsed = fromFirestoreFields<ClinicianAccount>(docItem.fields);
        if (parsed && parsed.id) {
          if (isClinicianDeletedLocally(parsed.id, parsed.email, parsed.username)) {
            void deleteClinicianFromFirestore(parsed.id, parsed.email, parsed.username);
            continue;
          }
          const localPending = pendingSyncMap[parsed.id];
          const finalAcc: ClinicianAccount = localPending ? { ...parsed, ...localPending } : parsed;
          const subOverride = getClinicianSubscriptionOverrideLocally(finalAcc.id);
          if (subOverride && subOverride.endDate) {
            finalAcc.subscriptionEndDate = subOverride.endDate;
            if (subOverride.startDate) finalAcc.subscriptionStartDate = subOverride.startDate;
            if (subOverride.approvalStatus) finalAcc.approvalStatus = subOverride.approvalStatus;
          }
          if (finalAcc.approvalStatus === 'banned' || isClinicianBannedLocally(finalAcc.id, finalAcc.email, finalAcc.username)) {
            finalAcc.approvalStatus = 'banned';
            markClinicianBannedLocally(finalAcc.id, finalAcc.email, finalAcc.username);
          }
          list.push(finalAcc);
        }
      }
      return list;
    }
    if (!firestoreSdkOnline) {
      return null;
    }
    const snap = await withTimeout(getDocs(collection(db, 'clinicians')), 3500);
    const list: ClinicianAccount[] = [];
    snap.forEach((d) => {
      const parsed = d.data() as ClinicianAccount;
      if (parsed && parsed.id && !isClinicianDeletedLocally(parsed.id, parsed.email, parsed.username)) {
        const localPending = pendingSyncMap[parsed.id];
        const finalAcc: ClinicianAccount = localPending ? { ...parsed, ...localPending } : parsed;
        const subOverride = getClinicianSubscriptionOverrideLocally(finalAcc.id);
        if (subOverride && subOverride.endDate) {
          finalAcc.subscriptionEndDate = subOverride.endDate;
          if (subOverride.startDate) finalAcc.subscriptionStartDate = subOverride.startDate;
          if (subOverride.approvalStatus) finalAcc.approvalStatus = subOverride.approvalStatus;
        }
        if (finalAcc.approvalStatus === 'banned' || isClinicianBannedLocally(finalAcc.id, finalAcc.email, finalAcc.username)) {
          finalAcc.approvalStatus = 'banned';
          markClinicianBannedLocally(finalAcc.id, finalAcc.email, finalAcc.username);
        }
        list.push(finalAcc);
      }
    });
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'clinicians');
    return null;
  }
}

export async function syncWorkspaceToFirestore(
  clinicianId: string,
  patients: unknown[],
  bakunxtPatients?: unknown[],
  optplusRecords?: unknown[]
): Promise<void> {
  if (!clinicianId) return;
  const updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(`medflow_ph_workspace_ts_${clinicianId}`, updatedAt);
  } catch {
    // Ignore storage errors
  }

  // Always enqueue the latest snapshot immediately in localStorage so no record update is ever lost offline
  queuePendingWorkspaceSync(clinicianId, patients, bakunxtPatients, optplusRecords, updatedAt);

  if (!isBrowserOnline()) {
    return;
  }

  // Schedule a debounced background flush so rapid form edits coalesce into a clean Firestore write
  scheduleBackgroundSyncFlush(450);
}

function parseRemoteWorkspaceFields(data: {
  clinicianId?: string;
  patientsJson?: string;
  bakunxtJson?: string;
  optplusJson?: string;
  updatedAt?: string;
}): RemoteWorkspaceSnapshot | null {
  if (!data || typeof data.patientsJson !== 'string') return null;
  let patients: unknown[] = [];
  let bakunxtPatients: unknown[] | undefined;
  let optplusRecords: unknown[] | undefined;

  try {
    const parsedPatients = JSON.parse(data.patientsJson);
    if (Array.isArray(parsedPatients)) patients = parsedPatients;
  } catch {
    patients = [];
  }

  if (typeof data.bakunxtJson === 'string' && data.bakunxtJson.trim()) {
    try {
      const parsedBaku = JSON.parse(data.bakunxtJson);
      if (Array.isArray(parsedBaku)) bakunxtPatients = parsedBaku;
    } catch {
      // Ignore malformed JSON
    }
  }

  if (typeof data.optplusJson === 'string' && data.optplusJson.trim()) {
    try {
      const parsedOpt = JSON.parse(data.optplusJson);
      if (Array.isArray(parsedOpt)) optplusRecords = parsedOpt;
    } catch {
      // Ignore malformed JSON
    }
  }

  return {
    patients,
    bakunxtPatients,
    optplusRecords,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : ''
  };
}

export async function fetchWorkspaceFromFirestore(
  clinicianId: string
): Promise<RemoteWorkspaceSnapshot | null> {
  if (!isBrowserOnline()) {
    return null;
  }
  try {
    await flushOfflineSyncQueue();
    const url = `${FIRESTORE_REST_BASE}/workspaces/${encodeURIComponent(clinicianId)}?key=${encodeURIComponent(
      firebaseConfig.apiKey
    )}`;
    const res = await fetchWithTimeout(url, { method: 'GET' }, 3500);
    if (res.ok) {
      firestoreSdkOnline = true;
      const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
      const data = fromFirestoreFields<{
        clinicianId?: string;
        patientsJson?: string;
        bakunxtJson?: string;
        optplusJson?: string;
        updatedAt?: string;
      }>(json.fields);
      return parseRemoteWorkspaceFields(data);
    } else if (res.status === 404) {
      return null;
    }

    if (!firestoreSdkOnline) {
      return null;
    }

    const snap = await withTimeout(getDoc(doc(db, 'workspaces', clinicianId)), 3500);
    if (snap.exists()) {
      const data = snap.data() as {
        clinicianId?: string;
        patientsJson?: string;
        bakunxtJson?: string;
        optplusJson?: string;
        updatedAt?: string;
      };
      return parseRemoteWorkspaceFields(data);
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `workspaces/${clinicianId}`);
    return null;
  }
}

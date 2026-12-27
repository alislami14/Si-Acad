/**
 * SI-Acad Reminder Storage & IndexedDB Sync
 * Menyimpan pengaturan pengingat per-tugas, preferensi lanjutan, riwayat trigger per-channel (OS vs In-App),
 * dan menyinkronkan data ke IndexedDB agar Service Worker (sw.js) bisa memicu notifikasi di latar belakang.
 */

import type { Task, Schedule, Course, NotificationPreference } from '../types/database';
import { getLocalDateKey } from './reminderEvaluator';

export interface TaskReminderConfig {
  reminder_days_before: number | null; // null = ikuti global, 0 = mati, 1..7 = H-N
  reminder_daily_countdown: boolean;
  reminder_one_hour_before: boolean;
}

export interface ExtendedNotifPrefs {
  task_daily_countdown: boolean;
  task_one_hour_before: boolean;
  task_first_reminder_minutes?: number;
}

export type NotifChannel = 'os' | 'inapp';

const TASK_CONFIG_KEY = 'siacad_task_reminder_configs';
const EXT_PREFS_KEY = 'siacad_extended_notif_prefs';

function getChannelStorageKey(userId: string, channel: NotifChannel): string {
  return channel === 'os'
    ? `siacad_notified_reminder_keys_${userId}`
    : `siacad_inapp_notified_keys_${userId}`;
}

// ==========================================
// PER-CHANNEL NOTIFIED KEY DEDUP (LOCAL DATE)
// ==========================================

export function getNotifiedKeysForChannel(userId: string, channel: NotifChannel): Set<string> {
  try {
    const storageKey = getChannelStorageKey(userId, channel);
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    const today = getLocalDateKey();

    const filtered: Record<string, string> = {};
    const set = new Set<string>();
    Object.entries(parsed).forEach(([key, dateStr]) => {
      if (dateStr === today) {
        filtered[key] = dateStr as string;
        set.add(key);
      }
    });
    localStorage.setItem(storageKey, JSON.stringify(filtered));
    return set;
  } catch {
    return new Set();
  }
}

export function markNotifiedKeyForChannel(key: string, userId: string, channel: NotifChannel): void {
  try {
    const storageKey = getChannelStorageKey(userId, channel);
    const raw = localStorage.getItem(storageKey);
    const today = getLocalDateKey();
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[key] = today;
    localStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch (e) {
    console.warn('Gagal menyimpan status pengingat:', e);
  }
}

/**
 * Hapus seluruh kunci dedup untuk satu tugas tertentu ketika deadline atau
 * konfigurasi pengingatnya diubah / tugas dihapus, sehingga pengingat baru langsung aktif.
 */
export async function clearTaskNotifiedKeys(taskId: string, userId?: string): Promise<void> {
  if (!taskId || !userId) return;
  const marker = `-${taskId}-`;

  (['os', 'inapp'] as NotifChannel[]).forEach((channel) => {
    try {
      const storageKey = getChannelStorageKey(userId, channel);
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string>;
      const next: Record<string, string> = {};
      Object.entries(parsed).forEach(([k, v]) => {
        if (!k.includes(marker)) next[k] = v;
      });
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore
    }
  });

  await syncNotifiedKeysToServiceWorker(userId);
}

// ==========================================
// PER-TASK REMINDER CONFIGS (localStorage)
// ==========================================

export function getAllTaskReminderConfigs(): Record<string, TaskReminderConfig> {
  try {
    const raw = localStorage.getItem(TASK_CONFIG_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getTaskReminderConfig(taskId: string): TaskReminderConfig | null {
  const all = getAllTaskReminderConfigs();
  return all[taskId] || null;
}

export function saveTaskReminderConfig(taskId: string, config: TaskReminderConfig): void {
  try {
    const all = getAllTaskReminderConfigs();
    all[taskId] = config;
    localStorage.setItem(TASK_CONFIG_KEY, JSON.stringify(all));
  } catch (e) {
    console.warn('Gagal menyimpan konfigurasi pengingat tugas:', e);
  }
}

export function deleteTaskReminderConfig(taskId: string): void {
  try {
    const all = getAllTaskReminderConfigs();
    if (all[taskId]) {
      delete all[taskId];
      localStorage.setItem(TASK_CONFIG_KEY, JSON.stringify(all));
    }
  } catch {
    // ignore
  }
}

export function enrichTaskWithReminderConfig(task: Task): Task {
  const cfg = getTaskReminderConfig(task.id);
  if (!cfg) return task;
  return {
    ...task,
    reminder_days_before: cfg.reminder_days_before,
    reminder_daily_countdown: cfg.reminder_daily_countdown,
    reminder_one_hour_before: cfg.reminder_one_hour_before,
  };
}

// ==========================================
// EXTENDED GLOBAL PREFERENCES (localStorage)
// ==========================================

export function getExtendedNotifPrefs(userId?: string): ExtendedNotifPrefs {
  const key = userId ? `${EXT_PREFS_KEY}_${userId}` : EXT_PREFS_KEY;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      return {
        task_daily_countdown: true,
        task_one_hour_before: true,
        ...JSON.parse(raw),
      };
    }
  } catch {
    // ignore
  }
  return {
    task_daily_countdown: true,
    task_one_hour_before: true,
  };
}

export function saveExtendedNotifPrefs(
  updates: Partial<ExtendedNotifPrefs>,
  userId?: string
): ExtendedNotifPrefs {
  const key = userId ? `${EXT_PREFS_KEY}_${userId}` : EXT_PREFS_KEY;
  const current = getExtendedNotifPrefs(userId);
  const next = { ...current, ...updates };
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

// ==========================================
// INDEXEDDB SYNC FOR SERVICE WORKER (sw.js)
// ==========================================

const IDB_NAME = 'siacad-reminder-db';
const IDB_VERSION = 1;
const IDB_STORE = 'state';

function openReminderIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function syncNotifiedKeysToServiceWorker(userId: string): Promise<void> {
  if (!userId) return;
  try {
    const db = await openReminderIdb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const osRaw = localStorage.getItem(getChannelStorageKey(userId, 'os'));
    const parsed = osRaw ? JSON.parse(osRaw) : {};
    store.put(parsed, `notifiedKeys_${userId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Silent fallback
  }
}

export async function syncStateToServiceWorker(payload: {
  userId: string;
  tasks: Task[];
  schedules: Schedule[];
  courses: Course[];
  preferences: NotificationPreference | null;
}): Promise<void> {
  if (!payload.userId) return;
  try {
    const db = await openReminderIdb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);

    const userTasks = payload.tasks
      .filter((t) => !t.user_id || t.user_id === payload.userId)
      .map(enrichTaskWithReminderConfig);
    const userSchedules = payload.schedules.filter(
      (s) => !s.user_id || s.user_id === payload.userId
    );
    const userCourses = payload.courses.filter(
      (c) => !c.user_id || c.user_id === payload.userId
    );

    store.put(payload.userId, 'activeUserId');
    store.put(userTasks, 'tasks');
    store.put(userSchedules, 'schedules');
    store.put(userCourses, 'courses');
    store.put(payload.preferences, 'preferences');

    try {
      const notifiedRaw = localStorage.getItem(getChannelStorageKey(payload.userId, 'os'));
      store.put(notifiedRaw ? JSON.parse(notifiedRaw) : {}, `notifiedKeys_${payload.userId}`);
    } catch {
      // ignore
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'REMINDER_STATE_SYNCED',
      });
    }
  } catch {
    // Silent fallback if IDB unavailable
  }
}

/**
 * Bersihkan seluruh state pengingat di IndexedDB & Service Worker saat user logout
 * agar notifikasi akun sebelumnya tidak pernah muncul setelah keluar atau berganti akun.
 */
export async function clearServiceWorkerReminderState(): Promise<void> {
  try {
    const db = await openReminderIdb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
    try {
      navigator.serviceWorker.controller.postMessage({
        type: 'CLEAR_REMINDERS',
      });
    } catch {
      // ignore
    }
  }
}

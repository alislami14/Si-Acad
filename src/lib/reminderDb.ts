/**
 * SI-Acad Reminder Storage & IndexedDB Sync
 * Menyimpan pengaturan pengingat per-tugas, preferensi lanjutan,
 * dan menyinkronkan data ke IndexedDB agar Service Worker (sw.js) bisa memicu notifikasi di latar belakang.
 */

import { Task, Schedule, Course, NotificationPreference } from '../types/database';

export interface TaskReminderConfig {
  reminder_days_before: number | null; // null = ikuti global, 0 = mati, 1..7 = H-N
  reminder_daily_countdown: boolean;   // true = notif harian setiap hari di jam pengumpulan
  reminder_one_hour_before: boolean;   // true = notif 1 jam sebelum tenggat di hari H
}

export interface ExtendedNotifPrefs {
  task_daily_countdown: boolean;
  task_one_hour_before: boolean;
  task_first_reminder_minutes?: number;
}

const TASK_CONFIG_KEY = 'siacad_task_reminder_configs';
const EXT_PREFS_KEY = 'siacad_extended_notif_prefs';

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

    // Isolasi ketat: hanya simpan data milik userId yang sedang aktif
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

    // Sync notified keys milik user ini saja
    try {
      const notifiedRaw = localStorage.getItem(`siacad_notified_reminder_keys_${payload.userId}`);
      if (notifiedRaw) {
        store.put(JSON.parse(notifiedRaw), `notifiedKeys_${payload.userId}`);
      }
    } catch {
      // ignore
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    // Notify active Service Worker if controlling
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

/**
 * SI-Acad Reminder & Notification Engine
 * Memantau jadwal kuliah harian dan batas waktu deadline tugas dengan pengiriman ganda:
 * 1. Notifikasi sistem perangkat (Service Worker / OS) jika izin diberikan
 * 2. Notifikasi in-app (toast mengambang + pusat notifikasi + lonceng) selalu aktif
 */

import { sendSystemNotification } from './push';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { LocalStore } from './storage';
import type { Schedule, Task, Course, NotificationPreference } from '../types/database';
import {
  getExtendedNotifPrefs,
  enrichTaskWithReminderConfig,
  syncStateToServiceWorker,
  syncNotifiedKeysToServiceWorker,
  getNotifiedKeysForChannel,
  markNotifiedKeyForChannel,
} from './reminderDb';
import { evaluateReminders, type EvaluatedReminder } from './reminderEvaluator';

// Simpan pesan pengingat ke notification_logs (Supabase sesuai skema asli + cache lokal)
export async function recordNotificationLog(
  userId: string,
  isDemo: boolean,
  reminder: EvaluatedReminder,
  deliveryStatus: 'delivered' | 'failed' = 'delivered'
): Promise<void> {
  const payload = {
    title: reminder.title,
    body: reminder.body,
    notification_type: reminder.type,
    action_url: reminder.actionUrl,
  };

  // Simpan selalu ke cache lokal per user sebagai fallback jika offline / RLS menolak
  LocalStore.addNotification(payload, isDemo ? 'usr-demo-faisal' : userId);

  if (!isDemo && isSupabaseConfigured && userId) {
    try {
      const { error } = await supabase.from('notification_logs').insert([
        {
          user_id: userId,
          notification_type: payload.notification_type,
          title: payload.title,
          body: payload.body,
          status: deliveryStatus,
          action_url: payload.action_url,
          sent_at: new Date().toISOString(),
          read_at: null,
        },
      ]);
      if (error) {
        console.warn('Gagal insert notification_logs Supabase (tersimpan di lokal):', error.message);
      }
    } catch (e) {
      console.warn('Gagal catat log notifikasi di Supabase:', e);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
  }
}

/**
 * Periksa dan kirim pengingat yang memenuhi syarat saat ini (OS + In-App terpisah)
 */
export async function checkAndTriggerReminders(params: {
  userId?: string;
  isDemo?: boolean;
}): Promise<number> {
  if (typeof window === 'undefined') return 0;
  const { userId, isDemo = false } = params;
  if (!userId && !isDemo) return 0;

  const effectiveUserId = isDemo ? 'usr-demo-faisal' : (userId as string);
  const extPrefs = getExtendedNotifPrefs(effectiveUserId);

  let prefs: NotificationPreference | null = null;
  if (isDemo) {
    prefs = LocalStore.getPreferences('usr-demo-faisal');
  } else if (isSupabaseConfigured && userId) {
    try {
      const { data } = await supabase
        .from('notification_preferences')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (data) prefs = data;
    } catch {
      // fallback default
    }
  }

  const mergedPrefs: NotificationPreference | null = prefs
    ? { ...prefs, ...extPrefs }
    : ({
        id: 'pref-runtime',
        user_id: effectiveUserId,
        class_reminder_enabled: true,
        class_first_reminder_minutes: 120,
        class_second_reminder_minutes: 15,
        task_reminder_enabled: true,
        task_first_reminder_minutes: extPrefs.task_first_reminder_minutes ?? 4320,
        task_second_reminder_minutes: 60,
        task_deadline_reminder: true,
        task_daily_countdown: extPrefs.task_daily_countdown,
        task_one_hour_before: extPrefs.task_one_hour_before,
        group_reminder_enabled: true,
        group_day_before: true,
        group_day_of: true,
        sound_enabled: true,
        timezone: 'Asia/Jakarta',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as NotificationPreference);

  let schedules: Schedule[] = [];
  let courses: Course[] = [];
  let tasks: Task[] = [];

  if (isDemo) {
    schedules = LocalStore.getSchedules('usr-demo-faisal');
    courses = LocalStore.getCourses('usr-demo-faisal');
    tasks = LocalStore.getTasks('usr-demo-faisal').map(enrichTaskWithReminderConfig);
  } else if (isSupabaseConfigured && userId) {
    try {
      const [sRes, cRes, tRes] = await Promise.all([
        supabase.from('schedules').select('*').eq('user_id', userId),
        supabase.from('courses').select('*').eq('user_id', userId),
        supabase.from('tasks').select('*').eq('user_id', userId),
      ]);
      if (sRes.data) schedules = sRes.data;
      if (cRes.data) courses = cRes.data;
      if (tRes.data) tasks = tRes.data.map(enrichTaskWithReminderConfig);
    } catch {
      // ignore fetch errors
    }
  }

  // Isolasi ketat per akun
  schedules = schedules.filter((s) => !s.user_id || s.user_id === effectiveUserId);
  courses = courses.filter((c) => !c.user_id || c.user_id === effectiveUserId);
  tasks = tasks.filter((t) => !t.user_id || t.user_id === effectiveUserId);

  const now = new Date();
  const soundEnabled = mergedPrefs ? mergedPrefs.sound_enabled !== false : true;
  const canSendOsNotif = 'Notification' in window && Notification.permission === 'granted';

  // 1. Evaluasi channel IN-APP (selalu jalan meskipun izin OS belum/tidak diberikan)
  const inAppKeys = getNotifiedKeysForChannel(effectiveUserId, 'inapp');
  const inAppDue = evaluateReminders({
    now,
    tasks,
    schedules,
    courses,
    preferences: mergedPrefs,
    notifiedKeys: inAppKeys,
  });

  // 2. Evaluasi channel OS (perangkat HP/laptop) jika izin granted
  const osKeys = getNotifiedKeysForChannel(effectiveUserId, 'os');
  const osDue = canSendOsNotif
    ? evaluateReminders({
        now,
        tasks,
        schedules,
        courses,
        preferences: mergedPrefs,
        notifiedKeys: osKeys,
      })
    : [];

  let sentCount = 0;
  let osFiredAny = false;

  // Kirim OS Notification terlebih dahulu agar suara chime tidak dobel
  const osAttemptedMap = new Map<string, boolean>();
  for (const reminder of osDue) {
    const success = await sendSystemNotification(reminder.title, {
      body: reminder.body,
      actionUrl: reminder.actionUrl,
      tag: reminder.tag,
      playSound: soundEnabled,
      requireInteraction: reminder.requireInteraction,
    });
    osAttemptedMap.set(reminder.id, success);
    if (success) {
      markNotifiedKeyForChannel(reminder.id, effectiveUserId, 'os');
      osFiredAny = true;
      sentCount++;
    }
  }

  // Catat log & tampilkan toast in-app untuk semua pengingat baru yang belum muncul in-app
  for (const reminder of inAppDue) {
    markNotifiedKeyForChannel(reminder.id, effectiveUserId, 'inapp');
    const osDelivered = osAttemptedMap.get(reminder.id);
    await recordNotificationLog(
      effectiveUserId,
      isDemo,
      reminder,
      osDelivered === false ? 'failed' : 'delivered'
    );
    window.dispatchEvent(new CustomEvent('siacad:reminder-triggered', { detail: reminder }));
    if (!osDelivered) {
      sentCount++;
    }
  }

  // Sinkronkan state & notifiedKeys TERBARU ke IndexedDB SETELAH pengiriman agar SW tidak menembak ganda
  await syncStateToServiceWorker({
    userId: effectiveUserId,
    tasks,
    schedules,
    courses,
    preferences: mergedPrefs,
  });
  if (osFiredAny) {
    await syncNotifiedKeysToServiceWorker(effectiveUserId);
  }

  return sentCount;
}

/**
 * Uji Coba Langsung Notifikasi HP (Manual Test)
 */
export async function triggerTestNotification(params: {
  userId?: string;
  isDemo?: boolean;
}): Promise<{ success: boolean; message: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      success: false,
      message: 'Browser Anda tidak mendukung Web Notification API.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return {
      success: false,
      message: 'Izin notifikasi belum diizinkan oleh browser Anda.',
    };
  }

  const testReminder: EvaluatedReminder = {
    id: `test-${Date.now()}`,
    title: 'Notifikasi SI-Acad Berhasil Aktif!',
    body: 'Perangkat Anda kini siap menerima pengingat jadwal kuliah dan deadline tugas otomatis.',
    type: 'system',
    actionUrl: '/notifications',
    tag: 'siacad-test-notification',
    urgency: 'normal',
  };

  const sent = await sendSystemNotification(testReminder.title, {
    body: testReminder.body,
    actionUrl: testReminder.actionUrl,
    tag: testReminder.tag,
    playSound: true,
  });

  if (sent) {
    await recordNotificationLog(
      params.userId || 'usr-demo-faisal',
      params.isDemo || false,
      testReminder,
      'delivered'
    );
    window.dispatchEvent(new CustomEvent('siacad:reminder-triggered', { detail: testReminder }));
    return {
      success: true,
      message: 'Notifikasi uji coba berhasil dikirim ke perangkat Anda!',
    };
  }

  return {
    success: false,
    message: 'Gagal mengirim notifikasi uji coba ke perangkat.',
  };
}

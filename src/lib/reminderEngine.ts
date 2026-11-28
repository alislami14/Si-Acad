/**
 * SI-Acad Reminder & Notification Engine
 * Otomatis memantau jadwal kuliah harian dan batas waktu deadline tugas,
 * lalu menembakkan notifikasi sistem (suara + getar + bilah status HP).
 */

import { sendSystemNotification, playNotificationSound } from './push';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { LocalStore } from './storage';
import { Schedule, Task, Course, NotificationPreference } from '../types/database';
import {
  getExtendedNotifPrefs,
  enrichTaskWithReminderConfig,
  syncStateToServiceWorker,
} from './reminderDb';

interface ReminderItem {
  id: string;
  title: string;
  body: string;
  type: 'class_reminder' | 'task_reminder' | 'group_reminder' | 'system';
  actionUrl: string;
  tag: string;
  requireInteraction?: boolean;
}

// Ambil riwayat trigger hari ini khusus milik userId agar antar akun tidak pernah bentrok
function getNotifiedKeys(userId: string): Set<string> {
  try {
    const storageKey = `siacad_notified_reminder_keys_${userId}`;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    const today = new Date().toISOString().split('T')[0];

    // Bersihkan riwayat hari-hari lampau agar memori hemat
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

function markReminderAsNotified(key: string, userId: string): void {
  try {
    const storageKey = `siacad_notified_reminder_keys_${userId}`;
    const raw = localStorage.getItem(storageKey);
    const today = new Date().toISOString().split('T')[0];
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[key] = today;
    localStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch (e) {
    console.warn('Gagal menyimpan status pengingat:', e);
  }
}

// Simpan pesan pengingat ke tabel notification_logs (Supabase atau LocalStore)
async function recordNotificationLog(
  userId: string,
  isDemo: boolean,
  reminder: ReminderItem
): Promise<void> {
  const payload = {
    title: reminder.title,
    body: reminder.body,
    notification_type: reminder.type,
    action_url: reminder.actionUrl,
  };

  if (isDemo) {
    LocalStore.addNotification(payload, 'usr-demo-faisal');
    return;
  }

  if (isSupabaseConfigured && userId) {
    try {
      await supabase.from('notification_logs').insert([
        {
          user_id: userId,
          title: payload.title,
          body: payload.body,
          type: payload.notification_type,
          data: { action_url: payload.action_url },
          read_at: null,
        },
      ]);
    } catch (e) {
      console.warn('Gagal catat log notifikasi di Supabase:', e);
    }
  }
}

/**
 * Periksa dan kirim pengingat yang memenuhi syarat saat ini
 */
export async function checkAndTriggerReminders(params: {
  userId?: string;
  isDemo?: boolean;
}): Promise<number> {
  if (typeof window === 'undefined') return 0;
  const { userId, isDemo = false } = params;
  if (!userId && !isDemo) return 0;

  // 1. Cek preferensi pengguna (gabungkan dengan pengaturan lanjutan lokal)
  const targetUid = isDemo ? 'usr-demo-faisal' : userId;
  const extPrefs = getExtendedNotifPrefs(targetUid);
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
      // fallback
    }
  }

  const mergedPrefs: NotificationPreference | null = prefs
    ? { ...prefs, ...extPrefs }
    : null;

  // Pengaturan default jika belum tersimpan
  const classReminderEnabled = mergedPrefs ? mergedPrefs.class_reminder_enabled : true;
  const taskReminderEnabled = mergedPrefs ? mergedPrefs.task_reminder_enabled : true;
  const soundEnabled = mergedPrefs ? mergedPrefs.sound_enabled : true;
  const globalFirstMinutes =
    extPrefs.task_first_reminder_minutes ?? mergedPrefs?.task_first_reminder_minutes ?? 4320;
  const globalDaysBefore = Math.max(1, Math.round(globalFirstMinutes / 1440));
  const globalDailyCountdown = extPrefs.task_daily_countdown ?? true;
  const globalOneHourBefore = extPrefs.task_one_hour_before ?? true;

  // Muat data schedules, courses, dan tasks sekaligus untuk evaluasi & sinkronisasi ke SW
  const effectiveUserId = targetUid || 'usr-demo-faisal';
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
      // ignore
    }
  }

  // Isolasi ketat per akun: pastikan hanya milik effectiveUserId
  schedules = schedules.filter((s) => !s.user_id || s.user_id === effectiveUserId);
  courses = courses.filter((c) => !c.user_id || c.user_id === effectiveUserId);
  tasks = tasks.filter((t) => !t.user_id || t.user_id === effectiveUserId);

  // Sinkronkan state terbaru ke IndexedDB agar Service Worker bisa mengecek di latar belakang
  await syncStateToServiceWorker({
    userId: effectiveUserId,
    tasks,
    schedules,
    courses,
    preferences: mergedPrefs,
  });

  const now = new Date();
  const currentDay = now.getDay(); // 0 = Minggu, 1 = Senin, ..., 5 = Jumat, 6 = Sabtu
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const notifiedKeys = getNotifiedKeys(effectiveUserId);

  const pendingReminders: ReminderItem[] = [];

  // 2. CEK JADWAL KULIAH HARI INI
  if (classReminderEnabled) {
    const courseMap = new Map(courses.map((c) => [c.id, c]));
    const todaySchedules = schedules.filter((s) => s.day_of_week === currentDay && !s.is_cancelled);

    for (const sch of todaySchedules) {
      const course = sch.course_id ? courseMap.get(sch.course_id) : undefined;
      const courseName = course?.name || 'Mata Kuliah';
      const room = sch.room || course?.room || 'Ruang Kuliah';
      const lecturer = course?.lecturer || 'Dosen Pengampu';

      const timeParts = sch.start_time.split(':');
      if (timeParts.length >= 2) {
        const classDate = new Date(now);
        classDate.setHours(parseInt(timeParts[0], 10), parseInt(timeParts[1], 10), 0, 0);

        const diffMinutes = Math.round((classDate.getTime() - now.getTime()) / (1000 * 60));

        // A. Pengingat 15 Menit Sebelum Masuk (Mendesak / Siaga)
        if (diffMinutes > 0 && diffMinutes <= 15) {
          const key = `class-imminent-${sch.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pendingReminders.push({
              id: key,
              title: `🔔 Kuliah Segera Dimulai: ${courseName}`,
              body: `Kelas dimulai ${diffMinutes} menit lagi (pukul ${sch.start_time.slice(0, 5)} WIB) di ${room}. Siapkan materi kuliah Anda!`,
              type: 'class_reminder',
              actionUrl: '/schedule',
              tag: `class-imminent-${sch.id}`,
              requireInteraction: true,
            });
          }
        }
        // B. Pengingat Pagi / 1-2 Jam Sebelum Masuk
        else if (diffMinutes > 15 && diffMinutes <= 120) {
          const key = `class-early-${sch.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pendingReminders.push({
              id: key,
              title: `📚 Jadwal Kuliah Hari Ini: ${courseName}`,
              body: `Kelas ${courseName} bersama ${lecturer} akan berlangsung pukul ${sch.start_time.slice(0, 5)} WIB di ${room}.`,
              type: 'class_reminder',
              actionUrl: '/schedule',
              tag: `class-early-${sch.id}`,
            });
          }
        }
      }
    }
  }

  // 3. CEK BATAS DEADLINE TUGAS (HITUNG MUNDUR HARIAN DI JAM PENGUMPULAN + 1 JAM SEBELUM TENGGAT)
  if (taskReminderEnabled) {
    const pendingTasks = tasks.filter((t) => t.status !== 'done' && t.deadline);
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    for (const task of pendingTasks) {
      if (!task.deadline) continue;
      const deadlineDate = new Date(task.deadline);
      if (isNaN(deadlineDate.getTime())) continue;

      const daysBefore =
        task.reminder_days_before !== undefined && task.reminder_days_before !== null
          ? task.reminder_days_before
          : globalDaysBefore;

      // Jika pengingat untuk tugas ini dinonaktifkan secara khusus (0)
      if (daysBefore === 0) continue;

      const dailyCountdown =
        task.reminder_daily_countdown !== undefined
          ? task.reminder_daily_countdown
          : globalDailyCountdown;
      const oneHourBefore =
        task.reminder_one_hour_before !== undefined
          ? task.reminder_one_hour_before
          : globalOneHourBefore;

      const deadlineHour = deadlineDate.getHours();
      const deadlineMinute = deadlineDate.getMinutes();
      const hhmm = `${String(deadlineHour).padStart(2, '0')}:${String(deadlineMinute).padStart(2, '0')}`;

      const deadlineDayStart = new Date(
        deadlineDate.getFullYear(),
        deadlineDate.getMonth(),
        deadlineDate.getDate()
      );
      const daysRemaining = Math.round(
        (deadlineDayStart.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)
      );

      // A. HARI HITUNG MUNDUR (H-N sampai H-1) pada jam pengumpulan tugas
      if (daysRemaining >= 1 && daysRemaining <= daysBefore) {
        const shouldRemindToday = dailyCountdown || daysRemaining === daysBefore;
        if (shouldRemindToday) {
          const triggerToday = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            deadlineHour,
            deadlineMinute,
            0,
            0
          );

          if (now.getTime() >= triggerToday.getTime()) {
            const key = `task-countdown-${task.id}-${todayStr}-H${daysRemaining}`;
            if (!notifiedKeys.has(key)) {
              pendingReminders.push({
                id: key,
                title:
                  daysRemaining === 1
                    ? `⏳ H-1 Deadline: ${task.title}`
                    : `⏳ H-${daysRemaining} Deadline: ${task.title}`,
                body:
                  daysRemaining === 1
                    ? `Besok batas akhir pengumpulan tugas pukul ${hhmm} WIB. Pastikan tugasmu sudah siap!`
                    : `Hitung mundur ${daysRemaining} hari lagi menuju batas pengumpulan tugas pukul ${hhmm} WIB.`,
                type: 'task_reminder',
                actionUrl: '/tasks',
                tag: `task-countdown-${task.id}-${daysRemaining}`,
              });
            }
          }
        }
      }
      // B. HARI-H (HARI TENGGAT PENGUMPULAN)
      else if (daysRemaining === 0) {
        const minutesRemaining = Math.round((deadlineDate.getTime() - now.getTime()) / (1000 * 60));

        // 1. Peringatan Terakhir 1 Jam Sebelum Tenggat (Hari H)
        if (oneHourBefore && minutesRemaining > 0 && minutesRemaining <= 60) {
          const key = `task-1h-final-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pendingReminders.push({
              id: key,
              title: `🚨 1 Jam Menuju Tenggat: ${task.title}`,
              body: `Sisa ${minutesRemaining} menit lagi! Batas pengumpulan hari ini pukul ${hhmm} WIB. Segera kumpulkan tugas Anda!`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-1h-final-${task.id}`,
              requireInteraction: true,
            });
          }
        }
        // 2. Pengingat Hari-H (sebelum masuk jendela 1 jam terakhir)
        else if (minutesRemaining > 60 && now.getHours() >= 7) {
          const key = `task-harih-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pendingReminders.push({
              id: key,
              title: `⏰ Hari-H Deadline: ${task.title}`,
              body: `Hari ini adalah batas akhir pengumpulan tugas pukul ${hhmm} WIB. Jangan sampai terlewat!`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-harih-${task.id}`,
            });
          }
        }
      }
    }
  }

  // 4. KIRIM SEMUA NOTIFIKASI YANG MEMENUHI SYARAT
  let sentCount = 0;
  for (const reminder of pendingReminders) {
    const success = await sendSystemNotification(reminder.title, {
      body: reminder.body,
      actionUrl: reminder.actionUrl,
      tag: reminder.tag,
      playSound: soundEnabled,
      requireInteraction: reminder.requireInteraction,
    });

    if (success) {
      markReminderAsNotified(reminder.id, effectiveUserId);
      await recordNotificationLog(effectiveUserId, isDemo, reminder);
      sentCount++;
    }
  }

  return sentCount;
}

/**
 * Uji Coba Langsung Notifikasi HP (Manual Test)
 * Meminta izin jika belum, lalu langsung menembakkan notifikasi suara + getar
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

  const testReminder: ReminderItem = {
    id: `test-${Date.now()}`,
    title: '🔔 Notifikasi SI-Acad Berhasil Aktif!',
    body: 'Bagus! Perangkat Anda kini siap menerima pengingat jadwal kuliah otomatis dan batas waktu deadline tugas.',
    type: 'system',
    actionUrl: '/notifications',
    tag: 'siacad-test-notification',
  };

  playNotificationSound();

  const sent = await sendSystemNotification(testReminder.title, {
    body: testReminder.body,
    actionUrl: testReminder.actionUrl,
    tag: testReminder.tag,
    playSound: true,
  });

  if (sent) {
    await recordNotificationLog(params.userId || 'usr-demo-faisal', params.isDemo || false, testReminder);
    return {
      success: true,
      message: 'Notifikasi uji coba berhasil dikirim ke layar HP Anda!',
    };
  }

  return {
    success: false,
    message: 'Gagal mengirim notifikasi uji coba ke perangkat.',
  };
}

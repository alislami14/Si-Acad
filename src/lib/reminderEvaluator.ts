/**
 * SI-Acad Pure Reminder Evaluator
 * Mengevaluasi pengingat jadwal kuliah dan deadline tugas secara deterministik
 * menggunakan waktu lokal perangkat (menghindari bug UTC vs WIB & perangkap 23:59).
 */

import type { Schedule, Task, Course, NotificationPreference } from '../types/database';

export interface EvaluatedReminder {
  id: string;
  title: string;
  body: string;
  type: 'class_reminder' | 'task_reminder' | 'group_reminder' | 'system';
  actionUrl: string;
  tag: string;
  requireInteraction?: boolean;
  urgency?: 'normal' | 'warning' | 'urgent';
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCountdownTriggerHour(deadlineHour: number): { hour: number; minute: number } {
  // Jika deadline larut malam (>= 21:00, misal default 23:59), picu H-N mulai jam 08:00 pagi
  // Jika deadline pagi (< 08:00), picu pada jam deadline atau mulai 06:00 agar tidak terlewat
  if (deadlineHour >= 21) return { hour: 8, minute: 0 };
  if (deadlineHour < 8) return { hour: Math.max(0, deadlineHour), minute: 0 };
  return { hour: 8, minute: 0 };
}

export function evaluateReminders(params: {
  now: Date;
  tasks: Task[];
  schedules: Schedule[];
  courses: Course[];
  preferences: Partial<NotificationPreference> | null;
  notifiedKeys: Set<string>;
}): EvaluatedReminder[] {
  const { now, tasks, schedules, courses, preferences, notifiedKeys } = params;
  const todayStr = getLocalDateKey(now);
  const currentDay = now.getDay();
  const pending: EvaluatedReminder[] = [];

  const classReminderEnabled = preferences?.class_reminder_enabled !== false;
  const taskReminderEnabled = preferences?.task_reminder_enabled !== false;

  // 1. EVALUASI JADWAL KULIAH HARI INI (mematuhi preferensi menit pengguna)
  if (classReminderEnabled && Array.isArray(schedules)) {
    const firstMin = Math.max(1, Number(preferences?.class_first_reminder_minutes ?? 120));
    const secondMin = Math.max(1, Number(preferences?.class_second_reminder_minutes ?? 15));
    const imminentCap = Math.min(firstMin, secondMin);
    const earlyCap = Math.max(firstMin, secondMin);

    const courseMap = new Map(courses.map((c) => [c.id, c]));
    const todaySchedules = schedules.filter((s) => s.day_of_week === currentDay && !s.is_cancelled);

    for (const sch of todaySchedules) {
      const course = sch.course_id ? courseMap.get(sch.course_id) : undefined;
      const courseName = course?.name || 'Mata Kuliah';
      const room = sch.room || course?.room || 'Ruang Kuliah';
      const lecturer = course?.lecturer || 'Dosen Pengampu';

      const timeParts = (sch.start_time || '').split(':');
      if (timeParts.length < 2) continue;

      const classDate = new Date(now);
      classDate.setHours(parseInt(timeParts[0], 10), parseInt(timeParts[1], 10), 0, 0);
      const diffMinutes = Math.round((classDate.getTime() - now.getTime()) / 60000);
      const timeLabel = sch.start_time.slice(0, 5);

      if (diffMinutes > 0 && diffMinutes <= imminentCap) {
        const key = `class-imminent-${sch.id}-${todayStr}`;
        if (!notifiedKeys.has(key)) {
          pending.push({
            id: key,
            title: `Kuliah Segera Dimulai: ${courseName}`,
            body: `Kelas dimulai ${diffMinutes} menit lagi (pukul ${timeLabel}) di ${room}. Siapkan materi kuliah Anda!`,
            type: 'class_reminder',
            actionUrl: '/schedule',
            tag: `class-imminent-${sch.id}`,
            requireInteraction: true,
            urgency: 'urgent',
          });
        }
      } else if (earlyCap > imminentCap && diffMinutes > imminentCap && diffMinutes <= earlyCap) {
        const key = `class-early-${sch.id}-${todayStr}`;
        if (!notifiedKeys.has(key)) {
          pending.push({
            id: key,
            title: `Jadwal Kuliah Hari Ini: ${courseName}`,
            body: `Kelas ${courseName} bersama ${lecturer} berlangsung pukul ${timeLabel} di ${room} (${diffMinutes} menit lagi).`,
            type: 'class_reminder',
            actionUrl: '/schedule',
            tag: `class-early-${sch.id}`,
            urgency: 'normal',
          });
        }
      }
    }
  }

  // 2. EVALUASI DEADLINE TUGAS (bebas perangkap 23:59 + lengkap Hari-H / 1 jam / tenggat / lewat)
  if (taskReminderEnabled && Array.isArray(tasks)) {
    const globalFirstMin = Number(preferences?.task_first_reminder_minutes ?? 4320);
    const globalDaysBefore = Math.max(1, Math.round(globalFirstMin / 1440));
    const globalDailyCountdown = preferences?.task_daily_countdown !== false;
    const globalOneHourBefore = preferences?.task_one_hour_before !== false;
    const globalSecondMin = Math.max(0, Number(preferences?.task_second_reminder_minutes ?? 60));
    const globalDeadlineReminder = preferences?.task_deadline_reminder !== false;

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    for (const task of tasks) {
      if (task.status === 'done' || !task.deadline) continue;
      const deadlineDate = new Date(task.deadline);
      if (isNaN(deadlineDate.getTime())) continue;

      const daysBefore =
        task.reminder_days_before !== undefined && task.reminder_days_before !== null
          ? Number(task.reminder_days_before)
          : globalDaysBefore;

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
        (deadlineDayStart.getTime() - todayStart.getTime()) / 86400000
      );
      const minutesRemaining = Math.round((deadlineDate.getTime() - now.getTime()) / 60000);

      // A. HARI HITUNG MUNDUR (H-N s/d H-1)
      if (daysRemaining >= 1 && daysRemaining <= daysBefore) {
        const shouldRemindToday = dailyCountdown || daysRemaining === daysBefore;
        if (shouldRemindToday) {
          const { hour: triggerHour, minute: triggerMinute } = getCountdownTriggerHour(deadlineHour);
          const triggerToday = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            triggerHour,
            triggerMinute,
            0,
            0
          );

          if (now.getTime() >= triggerToday.getTime()) {
            const key = `task-countdown-${task.id}-${todayStr}-H${daysRemaining}`;
            if (!notifiedKeys.has(key)) {
              pending.push({
                id: key,
                title:
                  daysRemaining === 1
                    ? `H-1 Deadline: ${task.title}`
                    : `H-${daysRemaining} Deadline: ${task.title}`,
                body:
                  daysRemaining === 1
                    ? `Besok batas akhir pengumpulan tugas pukul ${hhmm}. Pastikan tugasmu sudah siap!`
                    : `Sisa ${daysRemaining} hari lagi menuju batas pengumpulan tugas pukul ${hhmm}.`,
                type: 'task_reminder',
                actionUrl: '/tasks',
                tag: `task-countdown-${task.id}-${daysRemaining}`,
                urgency: daysRemaining === 1 ? 'warning' : 'normal',
              });
            }
          }
        }
      }
      // B. HARI-H TENGGAT
      else if (daysRemaining === 0) {
        // 1. Tepat mencapai tenggat atau baru lewat <= 3 jam
        if (globalDeadlineReminder && minutesRemaining <= 0 && minutesRemaining >= -180) {
          const key = `task-deadline-now-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            const minsLate = Math.abs(minutesRemaining);
            pending.push({
              id: key,
              title: `Tenggat Berakhir: ${task.title}`,
              body:
                minsLate <= 5
                  ? `Waktu pengumpulan tugas tepat berakhir pukul ${hhmm}. Segera kumpulkan sekarang!`
                  : `Tenggat pukul ${hhmm} telah lewat ${minsLate} menit dan tugas belum ditandai selesai.`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-deadline-now-${task.id}`,
              requireInteraction: true,
              urgency: 'urgent',
            });
          }
        }
        // 2. Peringatan akhir 1 jam sebelum tenggat
        else if (oneHourBefore && minutesRemaining > 0 && minutesRemaining <= 60) {
          const key = `task-1h-final-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pending.push({
              id: key,
              title: `1 Jam Menuju Tenggat: ${task.title}`,
              body: `Sisa ${minutesRemaining} menit lagi! Batas pengumpulan hari ini pukul ${hhmm}. Segera kumpulkan tugas Anda!`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-1h-final-${task.id}`,
              requireInteraction: true,
              urgency: 'urgent',
            });
          }
        }
        // 3. Peringatan darurat sesuai preferensi (misal 2 jam / 3 jam sebelum deadline)
        else if (globalSecondMin > 60 && minutesRemaining > 60 && minutesRemaining <= globalSecondMin) {
          const key = `task-soon-${globalSecondMin}m-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            const hrsLeft = Math.ceil(minutesRemaining / 60);
            pending.push({
              id: key,
              title: `${hrsLeft} Jam Menuju Tenggat: ${task.title}`,
              body: `Sisa sekitar ${minutesRemaining} menit menuju batas pengumpulan pukul ${hhmm}.`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-soon-${task.id}`,
              requireInteraction: true,
              urgency: 'warning',
            });
          }
        }
        // 4. Pengingat umum Hari-H (pagi atau <= 6 jam sebelum tenggat)
        else if (
          minutesRemaining > Math.max(60, globalSecondMin) &&
          (now.getHours() >= 6 || minutesRemaining <= 360)
        ) {
          const key = `task-harih-${task.id}-${todayStr}`;
          if (!notifiedKeys.has(key)) {
            pending.push({
              id: key,
              title: `Hari-H Deadline: ${task.title}`,
              body: `Hari ini batas akhir pengumpulan tugas pukul ${hhmm}. Jangan sampai terlewat!`,
              type: 'task_reminder',
              actionUrl: '/tasks',
              tag: `task-harih-${task.id}`,
              urgency: 'warning',
            });
          }
        }
      }
      // C. TUGAS LEWAT DEADLINE (1 s/d 3 hari, belum selesai)
      else if (daysRemaining < 0 && daysRemaining >= -3 && globalDeadlineReminder && now.getHours() >= 8) {
        const key = `task-overdue-${task.id}-${todayStr}`;
        if (!notifiedKeys.has(key)) {
          const daysLate = Math.abs(daysRemaining);
          pending.push({
            id: key,
            title: `Tugas Terlewat Deadline: ${task.title}`,
            body: `Tugas ini melewati batas waktu ${daysLate} hari lalu (${hhmm}) dan masih belum ditandai selesai.`,
            type: 'task_reminder',
            actionUrl: '/tasks',
            tag: `task-overdue-${task.id}`,
            urgency: 'urgent',
          });
        }
      }
    }
  }

  return pending;
}

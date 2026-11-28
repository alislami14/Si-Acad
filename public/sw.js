// SI-Acad Service Worker for Web Push, Background Sync & Mobile PWA Notifications
const CACHE_NAME = 'si-acad-cache-v3';
const IDB_NAME = 'siacad-reminder-db';
const IDB_VERSION = 1;
const IDB_STORE = 'state';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    self.clients.claim().then(() => runBackgroundReminderCheck())
  );
});

// Helper IndexedDB di dalam Service Worker
function openIdb() {
  return new Promise((resolve, reject) => {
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

async function idbGet(db, key) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(db, key, val) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// Evaluasi pengingat mandiri di dalam Service Worker (dengan isolasi ketat per akun)
async function runBackgroundReminderCheck() {
  try {
    const db = await openIdb();
    const activeUserId = await idbGet(db, 'activeUserId');
    // Jika tidak ada akun yang sedang login, JANGAN pernah tampilkan notifikasi apapun
    if (!activeUserId) {
      db.close();
      return;
    }

    const [tasks, schedules, courses, prefs, rawNotified] = await Promise.all([
      idbGet(db, 'tasks'),
      idbGet(db, 'schedules'),
      idbGet(db, 'courses'),
      idbGet(db, 'preferences'),
      idbGet(db, `notifiedKeys_${activeUserId}`),
    ]);

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const notifiedMap = {};
    if (rawNotified && typeof rawNotified === 'object') {
      Object.entries(rawNotified).forEach(([k, v]) => {
        if (v === todayStr) notifiedMap[k] = v;
      });
    }

    const toShow = [];
    const classReminderEnabled = prefs ? prefs.class_reminder_enabled !== false : true;
    const taskReminderEnabled = prefs ? prefs.task_reminder_enabled !== false : true;

    // 1. Cek Jadwal Kuliah Hari Ini (hanya milik activeUserId)
    if (classReminderEnabled && Array.isArray(schedules)) {
      const currentDay = now.getDay();
      const courseMap = new Map(
        (courses || [])
          .filter((c) => !c.user_id || c.user_id === activeUserId)
          .map((c) => [c.id, c])
      );

      for (const sch of schedules) {
        if (sch.user_id && sch.user_id !== activeUserId) continue;
        if (sch.day_of_week !== currentDay || sch.is_cancelled) continue;
        const course = sch.course_id ? courseMap.get(sch.course_id) : null;
        const courseName = course?.name || 'Mata Kuliah';
        const room = sch.room || course?.room || 'Ruang Kuliah';
        const parts = (sch.start_time || '').split(':');
        if (parts.length < 2) continue;

        const classDate = new Date(now);
        classDate.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), 0, 0);
        const diffMin = Math.round((classDate.getTime() - now.getTime()) / 60000);

        if (diffMin > 0 && diffMin <= 15) {
          const key = `class-imminent-${sch.id}-${todayStr}`;
          if (!notifiedMap[key]) {
            toShow.push({
              key,
              title: `🔔 Kuliah Segera Dimulai: ${courseName}`,
              body: `Kelas dimulai ${diffMin} menit lagi (pukul ${sch.start_time.slice(0, 5)} WIB) di ${room}.`,
              url: '/schedule',
              tag: `class-imminent-${sch.id}`,
              requireInteraction: true,
            });
          }
        } else if (diffMin > 15 && diffMin <= 120) {
          const key = `class-early-${sch.id}-${todayStr}`;
          if (!notifiedMap[key]) {
            toShow.push({
              key,
              title: `📚 Jadwal Kuliah Hari Ini: ${courseName}`,
              body: `Kelas ${courseName} berlangsung pukul ${sch.start_time.slice(0, 5)} WIB di ${room}.`,
              url: '/schedule',
              tag: `class-early-${sch.id}`,
            });
          }
        }
      }
    }

    // 2. Cek Tugas & Hitung Mundur Harian + 1 Jam Sebelum Tenggat
    if (taskReminderEnabled && Array.isArray(tasks)) {
      const globalFirstMin = prefs?.task_first_reminder_minutes ?? 4320;
      const globalDaysBefore = Math.max(1, Math.round(globalFirstMin / 1440));
      const globalDaily = prefs?.task_daily_countdown !== false;
      const globalOneHour = prefs?.task_one_hour_before !== false;
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

      for (const task of tasks) {
        if (task.user_id && task.user_id !== activeUserId) continue;
        if (task.status === 'done' || !task.deadline) continue;
        const deadlineDate = new Date(task.deadline);
        if (isNaN(deadlineDate.getTime())) continue;

        const daysBefore =
          task.reminder_days_before !== undefined && task.reminder_days_before !== null
            ? task.reminder_days_before
            : globalDaysBefore;
        if (daysBefore === 0) continue;

        const dailyCountdown =
          task.reminder_daily_countdown !== undefined ? task.reminder_daily_countdown : globalDaily;
        const oneHourBefore =
          task.reminder_one_hour_before !== undefined ? task.reminder_one_hour_before : globalOneHour;

        const dHour = deadlineDate.getHours();
        const dMin = deadlineDate.getMinutes();
        const hhmm = `${String(dHour).padStart(2, '0')}:${String(dMin).padStart(2, '0')}`;
        const deadlineDayStart = new Date(
          deadlineDate.getFullYear(),
          deadlineDate.getMonth(),
          deadlineDate.getDate()
        );
        const daysRemaining = Math.round((deadlineDayStart.getTime() - todayStart.getTime()) / 86400000);

        if (daysRemaining >= 1 && daysRemaining <= daysBefore) {
          if (dailyCountdown || daysRemaining === daysBefore) {
            const triggerToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), dHour, dMin, 0, 0);
            if (now.getTime() >= triggerToday.getTime()) {
              const key = `task-countdown-${task.id}-${todayStr}-H${daysRemaining}`;
              if (!notifiedMap[key]) {
                toShow.push({
                  key,
                  title:
                    daysRemaining === 1
                      ? `⏳ H-1 Deadline: ${task.title}`
                      : `⏳ H-${daysRemaining} Deadline: ${task.title}`,
                  body:
                    daysRemaining === 1
                      ? `Besok batas akhir pengumpulan tugas pukul ${hhmm} WIB. Pastikan tugasmu sudah siap!`
                      : `Hitung mundur ${daysRemaining} hari lagi menuju batas pengumpulan tugas pukul ${hhmm} WIB.`,
                  url: '/tasks',
                  tag: `task-countdown-${task.id}-${daysRemaining}`,
                });
              }
            }
          }
        } else if (daysRemaining === 0) {
          const minRemaining = Math.round((deadlineDate.getTime() - now.getTime()) / 60000);
          if (oneHourBefore && minRemaining > 0 && minRemaining <= 60) {
            const key = `task-1h-final-${task.id}-${todayStr}`;
            if (!notifiedMap[key]) {
              toShow.push({
                key,
                title: `🚨 1 Jam Menuju Tenggat: ${task.title}`,
                body: `Sisa ${minRemaining} menit lagi! Batas pengumpulan hari ini pukul ${hhmm} WIB. Segera kumpulkan tugas Anda!`,
                url: '/tasks',
                tag: `task-1h-final-${task.id}`,
                requireInteraction: true,
              });
            }
          } else if (minRemaining > 60 && now.getHours() >= 7) {
            const key = `task-harih-${task.id}-${todayStr}`;
            if (!notifiedMap[key]) {
              toShow.push({
                key,
                title: `⏰ Hari-H Deadline: ${task.title}`,
                body: `Hari ini adalah batas akhir pengumpulan tugas pukul ${hhmm} WIB. Jangan sampai terlewat!`,
                url: '/tasks',
                tag: `task-harih-${task.id}`,
              });
            }
          }
        }
      }
    }

    for (const item of toShow) {
      await self.registration.showNotification(item.title, {
        body: item.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        vibrate: [250, 100, 250, 100, 250],
        tag: item.tag,
        renotify: true,
        requireInteraction: Boolean(item.requireInteraction),
        data: { url: item.url },
      });
      notifiedMap[item.key] = todayStr;
    }

    if (toShow.length > 0) {
      await idbPut(db, `notifiedKeys_${activeUserId}`, notifiedMap);
    }
    db.close();
  } catch {
    // ignore background error
  }
}

async function clearIdbState() {
  try {
    const db = await openIdb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).clear();
    await new Promise((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}

// Listener untuk pesan dari aplikasi (Mobile PWA Notification Trigger)
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'CLEAR_REMINDERS') {
    event.waitUntil(clearIdbState());
  } else if (event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options } = event.data;
    const notificationOptions = {
      body: options?.body || 'Kamu memiliki pengingat akademik baru dari SI-Acad.',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      vibrate: [250, 100, 250, 100, 250],
      tag: options?.tag || `siacad-reminder-${Date.now()}`,
      renotify: true,
      data: {
        url: options?.action_url || options?.url || '/',
        id: options?.id,
        type: options?.notification_type,
      },
      ...options,
    };

    event.waitUntil(self.registration.showNotification(title, notificationOptions));
  } else if (event.data.type === 'CHECK_NOW') {
    event.waitUntil(runBackgroundReminderCheck());
  }
});

// Periodic Background Sync (Android Chrome / Edge PWA terinstal)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'siacad-reminder-sync') {
    event.waitUntil(runBackgroundReminderCheck());
  }
});

// One-off Background Sync fallback
self.addEventListener('sync', (event) => {
  if (event.tag === 'siacad-reminder-check') {
    event.waitUntil(runBackgroundReminderCheck());
  }
});

// Push notification received dari server Web Push (hanya tampilkan jika cocok dengan akun aktif)
self.addEventListener('push', (event) => {
  if (!event.data) return;

  const handlePush = async () => {
    try {
      const data = event.data.json();
      const targetUserId = data.user_id || data.target_user_id;

      // Verifikasi isolasi akun di perangkat
      const db = await openIdb();
      const activeUserId = await idbGet(db, 'activeUserId');
      db.close();

      // Jika sudah logout atau payload ditujukan untuk akun lain, JANGAN tampilkan
      if (!activeUserId) return;
      if (targetUserId && targetUserId !== activeUserId) return;

      const title = data.title || 'SI-Acad Notifikasi';
      const options = {
        body: data.body || 'Kamu memiliki pengingat akademik baru.',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: {
          url: data.action_url || data.url || '/',
          id: data.id,
          type: data.notification_type,
        },
        vibrate: [250, 100, 250, 100, 250],
        tag: data.tag || 'si-acad-notification',
        renotify: true,
      };

      await self.registration.showNotification(title, options);
    } catch {
      const db = await openIdb();
      const activeUserId = await idbGet(db, 'activeUserId');
      db.close();
      if (!activeUserId) return;

      const text = event.data.text();
      await self.registration.showNotification('SI-Acad Notifikasi', {
        body: text,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: { url: '/' },
        vibrate: [250, 100, 250],
      });
    }
  };

  event.waitUntil(handlePush());
});

// Notification click event
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

/**
 * SI-Acad useReminderScheduler Hook
 * Memastikan pemeriksaan pengingat berjalan berkala di latar depan, saat resume/online,
 * saat preferensi berubah, serta menerima broadcast dari Service Worker PWA.
 */

import { useEffect, useRef } from 'react';
import { checkAndTriggerReminders, recordNotificationLog } from '../lib/reminderEngine';
import { markNotifiedKeyForChannel } from '../lib/reminderDb';
import { getReadyServiceWorker } from '../lib/push';
import { useAuth } from '../contexts/AuthContext';

async function registerBackgroundReminderSync() {
  const reg = await getReadyServiceWorker(2500);
  if (!reg) return;

  try {
    const periodicSync = (
      reg as unknown as {
        periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
      }
    ).periodicSync;
    if (periodicSync) {
      try {
        await periodicSync.register('siacad-reminder-sync', {
          minInterval: 15 * 60 * 1000,
        });
      } catch {
        // Permission mungkin belum diberikan OS
      }
    }

    const syncMgr = (reg as unknown as { sync?: { register: (tag: string) => Promise<void> } }).sync;
    if (syncMgr) {
      try {
        await syncMgr.register('siacad-reminder-check');
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export function useReminderScheduler() {
  const { user, isDemo } = useAuth();
  const isRunningRef = useRef(false);
  const lastRunStartedRef = useRef(0);

  useEffect(() => {
    if (!user && !isDemo) return;
    const effectiveUserId = isDemo ? 'usr-demo-faisal' : (user?.id as string);

    const runCheck = async () => {
      // Safety unlock jika run sebelumnya menggantung > 15 detik
      if (isRunningRef.current && Date.now() - lastRunStartedRef.current < 15000) return;
      isRunningRef.current = true;
      lastRunStartedRef.current = Date.now();
      try {
        await checkAndTriggerReminders({
          userId: user?.id,
          isDemo,
        });
      } catch (err) {
        console.warn('Gagal menjalankan pemeriksaan pengingat:', err);
      } finally {
        isRunningRef.current = false;
      }
    };

    const initialTimer = setTimeout(() => {
      runCheck();
      registerBackgroundReminderSync();
    }, 1500);

    const intervalTimer = setInterval(() => {
      runCheck();
    }, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      } else {
        registerBackgroundReminderSync();
      }
    };

    const handleFocus = () => runCheck();
    const handleOnline = () => runCheck();
    const handlePrefsUpdated = () => runCheck();

    const handleSwMessage = (event: MessageEvent) => {
      if (!event.data || event.data.type !== 'SW_NOTIFICATION_SHOWN') return;
      const { key, title, body, url, notification_type } = event.data;
      if (key) {
        markNotifiedKeyForChannel(key, effectiveUserId, 'os');
      }
      if (title) {
        recordNotificationLog(
          effectiveUserId,
          isDemo,
          {
            id: key || `sw-${Date.now()}`,
            title,
            body: body || '',
            type: notification_type || 'task_reminder',
            actionUrl: url || '/tasks',
            tag: key || 'siacad-sw',
          },
          'delivered'
        ).catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('siacad:prefs-updated', handlePrefsUpdated);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('siacad:prefs-updated', handlePrefsUpdated);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [user, isDemo]);
}

export default useReminderScheduler;

/**
 * SI-Acad useReminderScheduler Hook
 * Memastikan pemeriksaan pengingat berjalan berkala di latar depan, saat resume,
 * serta mendaftarkan Periodic Sync / Background Sync di Service Worker PWA.
 */

import { useEffect, useRef } from 'react';
import { checkAndTriggerReminders } from '../lib/reminderEngine';
import { useAuth } from '../contexts/AuthContext';

async function registerBackgroundReminderSync() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    // 1. Periodic Background Sync (jika didukung browser Android Chrome PWA)
    const periodicSync = (reg as unknown as { periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> } }).periodicSync;
    if (periodicSync) {
      try {
        await periodicSync.register('siacad-reminder-sync', {
          minInterval: 15 * 60 * 1000, // 15 menit
        });
      } catch {
        // Permission periodic-background-sync mungkin belum diberikan oleh OS
      }
    }

    // 2. Background Sync fallback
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

  useEffect(() => {
    if (!user && !isDemo) return;

    const runCheck = async () => {
      if (isRunningRef.current) return;
      isRunningRef.current = true;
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

    // 1. Jalankan langsung setelah mount & daftarkan background sync
    const initialTimer = setTimeout(() => {
      runCheck();
      registerBackgroundReminderSync();
    }, 2000);

    // 2. Jalankan berkala setiap 30 detik di foreground agar jam pengumpulan & 1 jam sebelum tenggat akurat
    const intervalTimer = setInterval(() => {
      runCheck();
    }, 30000);

    // 3. Jalankan saat pengguna membuka kembali tab / aplikasi PWA dari latar belakang
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      } else {
        registerBackgroundReminderSync();
      }
    };

    const handleFocus = () => {
      runCheck();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user, isDemo]);
}

export default useReminderScheduler;

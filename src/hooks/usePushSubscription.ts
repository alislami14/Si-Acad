import { useState, useEffect, useCallback } from 'react';
import { PushSubscription as DBSubscription } from '../types/database';
import { getDeviceName, sendSystemNotification } from '../lib/push';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { useAuth } from '../contexts/AuthContext';
import { LocalStore } from '../lib/storage';

export const usePushSubscription = () => {
  const { user, isDemo } = useAuth();
  const [isSupported, setIsSupported] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [devices, setDevices] = useState<DBSubscription[]>([]);
  const [loading, setLoading] = useState(false);

  const targetUid = isDemo ? 'usr-demo-faisal' : user?.id;

  const registerCurrentDeviceLocallyAndRemote = useCallback(async () => {
    if (!targetUid) return;
    const deviceName = getDeviceName();
    LocalStore.addDevice(deviceName, targetUid);

    if (!isDemo && user && isSupabaseConfigured) {
      try {
        await supabase.from('push_subscriptions').upsert(
          {
            user_id: user.id,
            device_name: deviceName,
            endpoint: `local-browser-${user.id.slice(0, 8)}-${navigator.userAgent.slice(0, 24)}`,
            p256dh: 'local-sw-p256dh',
            auth: 'local-sw-auth',
            last_used_at: new Date().toISOString(),
          },
          { onConflict: 'user_id, endpoint' }
        );
      } catch {
        // Fallback already saved in LocalStore
      }
    }
  }, [targetUid, isDemo, user]);

  const fetchDevices = useCallback(async () => {
    if (!targetUid) {
      setDevices([]);
      return;
    }

    const localDevices = LocalStore.getDevices(targetUid);

    if (isDemo || !user || !isSupabaseConfigured) {
      setDevices(localDevices);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (!error && data && data.length > 0) {
        // Merge remote + local unique by device_name
        const merged = [...data];
        for (const ld of localDevices) {
          if (!merged.some((rd) => rd.device_name === ld.device_name)) {
            merged.push(ld);
          }
        }
        setDevices(merged);
      } else {
        setDevices(localDevices);
      }
    } catch {
      setDevices(localDevices);
    }
  }, [targetUid, isDemo, user]);

  useEffect(() => {
    const supported = typeof window !== 'undefined' && 'Notification' in window;
    setIsSupported(supported);

    if (supported) {
      const perm = Notification.permission;
      setPermission(perm);
      setIsSubscribed(perm === 'granted');

      // Jika izin sudah diberikan oleh browser (HP/Komputer), pastikan perangkat ini langsung terdaftar
      if (perm === 'granted' && targetUid) {
        registerCurrentDeviceLocallyAndRemote().then(() => {
          fetchDevices();
        });
      }
    }
  }, [targetUid, registerCurrentDeviceLocallyAndRemote, fetchDevices]);

  useEffect(() => {
    fetchDevices();
  }, [fetchDevices]);

  // Request permission & subscribe
  const requestPermissionAndSubscribe = async (): Promise<{ success: boolean; error?: string }> => {
    if (!isSupported) {
      return { success: false, error: 'Browser Anda tidak mendukung Web Notification API.' };
    }

    setLoading(true);

    try {
      const result = await Notification.requestPermission();
      setPermission(result);

      if (result === 'granted') {
        setIsSubscribed(true);
        const deviceName = getDeviceName();

        await registerCurrentDeviceLocallyAndRemote();

        if (!isDemo && user && isSupabaseConfigured) {
          try {
            await supabase.from('notification_logs').insert([
              {
                user_id: user.id,
                title: 'Notifikasi Perangkat Diaktifkan',
                body: `Perangkat "${deviceName}" berhasil didaftarkan untuk menerima pengingat akademik.`,
                type: 'device_registered',
              },
            ]);
          } catch {
            // ignore
          }
        }

        await fetchDevices();

        // Test in-app and browser notification (Mobile & Desktop safe)
        try {
          await sendSystemNotification('SI-Acad Notifikasi Aktif!', {
            body: `Perangkat "${deviceName}" sekarang siap menerima pengingat jadwal kuliah dan deadline tugas.`,
            actionUrl: '/notifications',
            playSound: true,
          });
        } catch {
          // ignore
        }

        return { success: true };
      } else {
        return {
          success: false,
          error:
            result === 'denied'
              ? 'Izin notifikasi ditolak oleh browser. Silakan izinkan di setelan situs browser Anda.'
              : 'Izin notifikasi tidak diberikan.',
        };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal meminta izin notifikasi.';
      return { success: false, error: msg };
    } finally {
      setLoading(false);
    }
  };

  const unsubscribeCurrentDevice = async () => {
    setLoading(true);
    try {
      setIsSubscribed(false);
    } finally {
      setLoading(false);
    }
  };

  const removeDevice = async (deviceId: string) => {
    if (targetUid) {
      LocalStore.removeDevice(deviceId, targetUid);
    }
    if (!isDemo && user && isSupabaseConfigured) {
      try {
        await supabase.from('push_subscriptions').delete().eq('id', deviceId).eq('user_id', user.id);
      } catch (e) {
        console.warn('Notice remove device Supabase:', e);
      }
    }
    fetchDevices();
  };

  return {
    isSupported,
    permission,
    isSubscribed,
    devices,
    loading,
    requestPermissionAndSubscribe,
    unsubscribeCurrentDevice,
    removeDevice,
    refreshDevices: fetchDevices,
  };
};

export default usePushSubscription;

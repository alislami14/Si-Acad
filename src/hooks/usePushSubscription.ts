import { useState, useEffect, useCallback } from 'react';
import type { PushSubscription as DBSubscription } from '../types/database';
import {
  getDeviceName,
  sendSystemNotification,
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from '../lib/push';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { useAuth } from '../contexts/AuthContext';
import { LocalStore } from '../lib/storage';

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();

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

    // Hanya kirim subscription asli ke Supabase bila VAPID public key tersedia
    if (!isDemo && user && isSupabaseConfigured && VAPID_PUBLIC_KEY) {
      try {
        await subscribeToWebPush(user.id, VAPID_PUBLIC_KEY);
      } catch (e) {
        console.warn('Web Push subscription notice:', e);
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
        const validRemote = data.filter((d) => !String(d.endpoint || '').startsWith('local-browser-'));
        const merged = [...validRemote];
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
                notification_type: 'system',
                title: 'Notifikasi Perangkat Diaktifkan',
                body: `Perangkat "${deviceName}" siap menerima pengingat jadwal kuliah dan deadline tugas.`,
                status: 'delivered',
                action_url: '/notifications',
                sent_at: new Date().toISOString(),
                read_at: null,
              },
            ]);
          } catch {
            // ignore
          }
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
        }

        await fetchDevices();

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
      }

      return {
        success: false,
        error:
          result === 'denied'
            ? 'Izin notifikasi ditolak oleh browser. Silakan izinkan di setelan situs browser Anda.'
            : 'Izin notifikasi tidak diberikan.',
      };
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
      if (!isDemo && user && isSupabaseConfigured) {
        await unsubscribeFromWebPush(user.id);
      }
      setIsSubscribed(false);
      await fetchDevices();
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
    hasVapidKey: Boolean(VAPID_PUBLIC_KEY),
    requestPermissionAndSubscribe,
    unsubscribeCurrentDevice,
    removeDevice,
    refreshDevices: fetchDevices,
  };
};

export default usePushSubscription;

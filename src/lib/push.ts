/**
 * SI-Acad Web Push & Mobile Notification Utilities
 * Handles Service Worker registration, mobile push notifications, sound, and vibration
 */

import { supabase } from '../config/supabase';

// Convert base64 VAPID public key to Uint8Array for PushManager
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Detect device/browser name
export function getDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Perangkat Pengguna';
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'Android Device';
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS Device';
  if (/windows/i.test(ua)) return 'Windows PC';
  if (/macintosh/i.test(ua)) return 'Mac OS';
  if (/linux/i.test(ua)) return 'Linux Device';
  return 'Web Browser';
}

// Bunyi Chime Notifikasi Harmonis menggunakan Web Audio API (100% Offline & Tanpa File Eksternal)
export function playNotificationSound(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now); // E5
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.12); // A5

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1046.5, now + 0.1); // C6

    gainNode.gain.setValueAtTime(0.25, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc1.start(now);
    osc1.stop(now + 0.2);
    osc2.start(now + 0.1);
    osc2.stop(now + 0.55);
  } catch (e) {
    console.warn('Audio chime notice:', e);
  }
}

// Register Service Worker
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    console.warn('Service Worker tidak didukung di browser ini.');
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
    });
    return registration;
  } catch (error) {
    console.error('Gagal mendaftarkan Service Worker:', error);
    return null;
  }
}

export interface SystemNotificationOptions extends NotificationOptions {
  actionUrl?: string;
  playSound?: boolean;
  vibrate?: number[];
  badge?: string;
  renotify?: boolean;
}

/**
 * Universal Mobile & Desktop System Notification Sender
 * Uses ServiceWorkerRegistration.showNotification() (100% required for Mobile Chrome/Android & iOS PWA)
 * Falls back to window.Notification on desktop
 */
export async function sendSystemNotification(
  title: string,
  options?: SystemNotificationOptions
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!('Notification' in window)) return false;

  // Cek izin notifikasi
  if (Notification.permission !== 'granted') {
    return false;
  }

  // Bunyikan audio chime
  if (options?.playSound !== false) {
    playNotificationSound();
  }

  const defaultIcon = '/icons/icon-192.png';
  const notificationOptions: NotificationOptions & Record<string, unknown> = {
    body: options?.body || 'Pengingat dari SI-Acad.',
    icon: defaultIcon,
    badge: defaultIcon,
    vibrate: options?.vibrate || [200, 100, 200, 100, 200],
    renotify: true,
    tag: options?.tag || `siacad-notif-${Date.now()}`,
    data: {
      url: options?.actionUrl || '/',
      ...(options?.data || {}),
    },
    ...options,
  };

  // 1. Jalur Utama: Service Worker (Wajib untuk Android & iOS PWA agar notifikasi muncul di bilah status HP)
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(title, notificationOptions as NotificationOptions);
        return true;
      }
    } catch (swErr) {
      console.warn('SW showNotification gagal, mencoba postMessage:', swErr);
      try {
        if (navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({
            type: 'SHOW_NOTIFICATION',
            title,
            options: notificationOptions,
          });
          return true;
        }
      } catch (pmErr) {
        console.warn('postMessage SW gagal:', pmErr);
      }
    }
  }

  // 2. Jalur Alternatif: Desktop Window Notification
  try {
    new Notification(title, notificationOptions);
    return true;
  } catch (winErr) {
    console.warn('Window Notification fallback failed:', winErr);
    return false;
  }
}

// Subscribe to Web Push
export async function subscribeToWebPush(
  userId: string,
  vapidPublicKey: string
): Promise<{ success: boolean; subscription?: PushSubscription; error?: string }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { success: false, error: 'Browser Anda tidak mendukung Web Push Notification.' };
  }

  try {
    const registration = await registerServiceWorker();
    if (!registration) {
      return { success: false, error: 'Gagal mengaktifkan Service Worker.' };
    }

    await navigator.serviceWorker.ready;

    const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    });

    const subscriptionJson = subscription.toJSON();
    const endpoint = subscription.endpoint;
    const p256dh = subscriptionJson.keys?.p256dh || '';
    const auth = subscriptionJson.keys?.auth || '';

    // Save to Supabase push_subscriptions table
    const { error: dbError } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        endpoint,
        p256dh,
        auth,
        device_name: getDeviceName(),
        last_used_at: new Date().toISOString(),
      },
      { onConflict: 'user_id, endpoint' }
    );

    if (dbError) {
      console.error('Gagal menyimpan subscription ke database:', dbError);
    }

    return { success: true, subscription };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal berlangganan push notification.';
    return { success: false, error: message };
  }
}

// Unsubscribe from Web Push
export async function unsubscribeFromWebPush(userId: string): Promise<boolean> {
  try {
    if (!('serviceWorker' in navigator)) return false;

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();

      await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId)
        .eq('endpoint', endpoint);
    }

    return true;
  } catch (error) {
    console.error('Gagal unsubscribe push notification:', error);
    return false;
  }
}

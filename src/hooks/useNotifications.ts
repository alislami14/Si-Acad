import { useState, useEffect, useCallback } from 'react';
import type { NotificationPreference, NotificationLog } from '../types/database';
import { useAuth } from '../contexts/AuthContext';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { LocalStore } from '../lib/storage';
import { getExtendedNotifPrefs, saveExtendedNotifPrefs } from '../lib/reminderDb';

const DEFAULT_PREFS: NotificationPreference = {
  id: 'pref-default',
  user_id: '',
  class_reminder_enabled: true,
  class_first_reminder_minutes: 120,
  class_second_reminder_minutes: 15,
  task_reminder_enabled: true,
  task_first_reminder_minutes: 4320,
  task_second_reminder_minutes: 60,
  task_deadline_reminder: true,
  task_daily_countdown: true,
  task_one_hour_before: true,
  group_reminder_enabled: true,
  group_day_before: true,
  group_day_of: true,
  sound_enabled: true,
  timezone: 'Asia/Jakarta',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function mergeLogs(remote: NotificationLog[], local: NotificationLog[]): NotificationLog[] {
  const seen = new Set<string>();
  const combined: NotificationLog[] = [];

  for (const item of [...remote, ...local]) {
    const key = `${item.title}::${(item.sent_at || '').slice(0, 16)}`;
    if (seen.has(item.id) || seen.has(key)) continue;
    seen.add(item.id);
    seen.add(key);
    combined.push(item);
  }

  return combined.sort((a, b) => {
    const ta = a.sent_at ? new Date(a.sent_at).getTime() : 0;
    const tb = b.sent_at ? new Date(b.sent_at).getTime() : 0;
    return tb - ta;
  });
}

let realtimeChannelSeq = 0;
const activeRealtimeChannels = new Map<
  string,
  { count: number; channel: ReturnType<typeof supabase.channel> }
>();

function acquireNotifLogsRealtime(userId: string) {
  const existing = activeRealtimeChannels.get(userId);
  if (existing) {
    existing.count += 1;
    return;
  }
  try {
    const channelName = `notif-logs-${userId}-${++realtimeChannelSeq}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notification_logs', filter: `user_id=eq.${userId}` },
        () => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
          }
        }
      )
      .subscribe();
    activeRealtimeChannels.set(userId, { count: 1, channel });
  } catch (err) {
    console.warn('Gagal berlangganan realtime notifikasi:', err);
  }
}

function releaseNotifLogsRealtime(userId: string) {
  const existing = activeRealtimeChannels.get(userId);
  if (!existing) return;
  existing.count -= 1;
  if (existing.count <= 0) {
    activeRealtimeChannels.delete(userId);
    try {
      supabase.removeChannel(existing.channel);
    } catch {
      // ignore cleanup error
    }
  }
}

export const useNotifications = () => {
  const { user, isDemo } = useAuth();
  const [preferences, setPreferences] = useState<NotificationPreference | null>(null);
  const [logs, setLogs] = useState<NotificationLog[]>([]);
  const [loading, setLoading] = useState(true);

  const targetUid = isDemo ? 'usr-demo-faisal' : user?.id;

  const fetchPreferences = useCallback(async () => {
    const ext = getExtendedNotifPrefs(targetUid);

    if (isDemo) {
      const p = LocalStore.getPreferences('usr-demo-faisal');
      setPreferences({ ...p, ...ext });
      return;
    }

    if (!user || !isSupabaseConfigured) {
      setPreferences({ ...DEFAULT_PREFS, ...ext });
      return;
    }

    try {
      const { data, error } = await supabase
        .from('notification_preferences')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      if (!error && data) {
        setPreferences({ ...data, ...ext });
      } else {
        const newPref = {
          user_id: user.id,
          class_reminder_enabled: DEFAULT_PREFS.class_reminder_enabled,
          class_first_reminder_minutes: DEFAULT_PREFS.class_first_reminder_minutes,
          class_second_reminder_minutes: DEFAULT_PREFS.class_second_reminder_minutes,
          task_reminder_enabled: DEFAULT_PREFS.task_reminder_enabled,
          task_first_reminder_minutes: DEFAULT_PREFS.task_first_reminder_minutes,
          task_second_reminder_minutes: DEFAULT_PREFS.task_second_reminder_minutes,
          task_deadline_reminder: DEFAULT_PREFS.task_deadline_reminder,
          group_reminder_enabled: DEFAULT_PREFS.group_reminder_enabled,
          group_day_before: DEFAULT_PREFS.group_day_before,
          group_day_of: DEFAULT_PREFS.group_day_of,
          sound_enabled: DEFAULT_PREFS.sound_enabled,
          timezone: DEFAULT_PREFS.timezone,
        };
        const { data: upserted } = await supabase
          .from('notification_preferences')
          .upsert(newPref, { onConflict: 'user_id' })
          .select()
          .maybeSingle();
        setPreferences({ ...(upserted || { ...DEFAULT_PREFS, ...newPref }), ...ext });
      }
    } catch (err) {
      console.warn('Gagal memuat preferensi notifikasi dari Supabase:', err);
      setPreferences({ ...DEFAULT_PREFS, ...ext });
    }
  }, [user, isDemo, targetUid]);

  const fetchLogs = useCallback(async () => {
    if (isDemo) {
      setLoading(true);
      setLogs(LocalStore.getNotifications('usr-demo-faisal'));
      setLoading(false);
      return;
    }

    if (!user || !isSupabaseConfigured) {
      setLogs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const localLogs = LocalStore.getNotifications(user.id);
    try {
      const { data, error } = await supabase
        .from('notification_logs')
        .select('*')
        .eq('user_id', user.id)
        .order('sent_at', { ascending: false })
        .limit(100);

      if (!error && Array.isArray(data)) {
        setLogs(mergeLogs(data as NotificationLog[], localLogs));
      } else {
        if (error) {
          console.warn('Gagal memuat log notifikasi Supabase (fallback lokal):', error.message);
        }
        setLogs(localLogs);
      }
    } catch (err) {
      console.warn('Gagal memuat log notifikasi dari Supabase:', err);
      setLogs(localLogs);
    } finally {
      setLoading(false);
    }
  }, [user, isDemo]);

  useEffect(() => {
    fetchPreferences();
    fetchLogs();

    const handleUpdated = () => {
      fetchLogs();
    };
    window.addEventListener('siacad:notifications-updated', handleUpdated);

    const realtimeUserId = user && isSupabaseConfigured && !isDemo ? user.id : null;
    if (realtimeUserId) {
      acquireNotifLogsRealtime(realtimeUserId);
    }

    return () => {
      window.removeEventListener('siacad:notifications-updated', handleUpdated);
      if (realtimeUserId) {
        releaseNotifLogsRealtime(realtimeUserId);
      }
    };
  }, [fetchPreferences, fetchLogs, user, isDemo]);

  const updatePreferences = async (updates: Partial<NotificationPreference>) => {
    const { task_daily_countdown, task_one_hour_before, ...dbUpdates } = updates;

    if (
      task_daily_countdown !== undefined ||
      task_one_hour_before !== undefined ||
      updates.task_first_reminder_minutes !== undefined
    ) {
      saveExtendedNotifPrefs(
        {
          ...(task_daily_countdown !== undefined ? { task_daily_countdown } : {}),
          ...(task_one_hour_before !== undefined ? { task_one_hour_before } : {}),
          ...(updates.task_first_reminder_minutes !== undefined
            ? { task_first_reminder_minutes: updates.task_first_reminder_minutes }
            : {}),
        },
        targetUid
      );
    }

    const ext = getExtendedNotifPrefs(targetUid);
    const notifyPrefsChanged = () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('siacad:prefs-updated'));
      }
    };

    if (isDemo) {
      const updated = LocalStore.updatePreferences(dbUpdates, 'usr-demo-faisal');
      const merged = { ...updated, ...ext };
      setPreferences(merged);
      notifyPrefsChanged();
      return { data: merged, error: null };
    }

    if (!user || !isSupabaseConfigured) {
      notifyPrefsChanged();
      return { data: null, error: null };
    }

    if (Object.keys(dbUpdates).length === 0) {
      setPreferences((prev) => (prev ? { ...prev, ...ext } : prev));
      notifyPrefsChanged();
      return { data: preferences ? { ...preferences, ...ext } : null, error: null };
    }

    try {
      const { data, error } = await supabase
        .from('notification_preferences')
        .upsert(
          {
            user_id: user.id,
            ...dbUpdates,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        )
        .select()
        .single();

      if (!error && data) {
        const merged = { ...data, ...ext };
        setPreferences(merged);
        notifyPrefsChanged();
        return { data: merged, error: null };
      }
      return { data: null, error };
    } catch (err) {
      console.error('Gagal update preferensi di Supabase:', err);
      return { data: null, error: err };
    }
  };

  const markAsRead = async (logId: string) => {
    if (targetUid) {
      LocalStore.markNotificationRead(logId, targetUid);
    }
    if (isDemo) {
      fetchLogs();
      return;
    }

    if (user && isSupabaseConfigured && !logId.startsWith('notif-')) {
      try {
        await supabase
          .from('notification_logs')
          .update({ read_at: new Date().toISOString() })
          .eq('id', logId)
          .eq('user_id', user.id);
      } catch (err) {
        console.warn('Gagal tandai dibaca di Supabase:', err);
      }
    }
    window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
  };

  const markAllAsRead = async () => {
    if (targetUid) {
      LocalStore.markAllNotificationsRead(targetUid);
    }
    if (isDemo) {
      fetchLogs();
      return;
    }

    if (user && isSupabaseConfigured) {
      try {
        await supabase
          .from('notification_logs')
          .update({ read_at: new Date().toISOString() })
          .eq('user_id', user.id)
          .is('read_at', null);
      } catch (err) {
        console.warn('Gagal tandai semua dibaca di Supabase:', err);
      }
    }
    window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
  };

  const deleteLog = async (logId: string) => {
    if (targetUid) {
      LocalStore.deleteNotification(logId, targetUid);
    }
    if (isDemo) {
      fetchLogs();
      return;
    }

    if (user && isSupabaseConfigured && !logId.startsWith('notif-')) {
      try {
        await supabase
          .from('notification_logs')
          .delete()
          .eq('id', logId)
          .eq('user_id', user.id);
      } catch (err) {
        console.warn('Gagal hapus log di Supabase:', err);
      }
    }
    window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
  };

  const clearAllLogs = async () => {
    if (targetUid) {
      LocalStore.clearAllNotifications(targetUid);
    }
    if (isDemo) {
      fetchLogs();
      return;
    }

    if (user && isSupabaseConfigured) {
      try {
        await supabase.from('notification_logs').delete().eq('user_id', user.id);
      } catch (err) {
        console.warn('Gagal bersihkan log di Supabase:', err);
      }
    }
    window.dispatchEvent(new CustomEvent('siacad:notifications-updated'));
  };

  return {
    preferences,
    logs,
    loading,
    updatePreferences,
    markAsRead,
    markAllAsRead,
    deleteLog,
    clearAllLogs,
    refresh: fetchLogs,
  };
};

export default useNotifications;

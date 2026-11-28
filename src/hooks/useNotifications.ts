import { useState, useEffect, useCallback } from 'react';
import { NotificationPreference, NotificationLog } from '../types/database';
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
  task_first_reminder_minutes: 1440,
  task_second_reminder_minutes: 120,
  task_deadline_reminder: true,
  group_reminder_enabled: true,
  group_day_before: true,
  group_day_of: true,
  sound_enabled: true,
  timezone: 'Asia/Jakarta',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

export const useNotifications = () => {
  const { user, isDemo } = useAuth();
  const [preferences, setPreferences] = useState<NotificationPreference | null>(null);
  const [logs, setLogs] = useState<NotificationLog[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchPreferences = useCallback(async () => {
    const ext = getExtendedNotifPrefs(isDemo ? 'usr-demo-faisal' : user?.id);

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
        const newPref = { ...DEFAULT_PREFS, user_id: user.id };
        await supabase.from('notification_preferences').upsert(newPref);
        setPreferences({ ...newPref, ...ext });
      }
    } catch (err) {
      console.warn('Gagal memuat preferensi notifikasi dari Supabase:', err);
      setPreferences({ ...DEFAULT_PREFS, ...ext });
    }
  }, [user, isDemo]);

  const fetchLogs = useCallback(async () => {
    if (isDemo) {
      setLoading(true);
      const l = LocalStore.getNotifications('usr-demo-faisal');
      setLogs(l);
      setLoading(false);
      return;
    }

    if (!user || !isSupabaseConfigured) {
      setLogs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('notification_logs')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (!error && data) {
        setLogs(data);
      } else {
        setLogs([]);
      }
    } catch (err) {
      console.warn('Gagal memuat log notifikasi dari Supabase:', err);
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [user, isDemo]);

  useEffect(() => {
    fetchPreferences();
    fetchLogs();
  }, [fetchPreferences, fetchLogs]);

  const updatePreferences = async (updates: Partial<NotificationPreference>) => {
    const { task_daily_countdown, task_one_hour_before, ...dbUpdates } = updates;
    const targetUid = isDemo ? 'usr-demo-faisal' : user?.id;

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

    if (isDemo) {
      const updated = LocalStore.updatePreferences(dbUpdates, 'usr-demo-faisal');
      const merged = { ...updated, ...ext };
      setPreferences(merged);
      return { data: merged, error: null };
    }

    if (!user || !isSupabaseConfigured) return { data: null, error: null };

    if (Object.keys(dbUpdates).length === 0) {
      setPreferences((prev) => (prev ? { ...prev, ...ext } : prev));
      return { data: preferences ? { ...preferences, ...ext } : null, error: null };
    }

    try {
      const { data, error } = await supabase
        .from('notification_preferences')
        .update({
          ...dbUpdates,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', user.id)
        .select()
        .single();

      if (!error && data) {
        const merged = { ...data, ...ext };
        setPreferences(merged);
        return { data: merged, error: null };
      }
      return { data: null, error };
    } catch (err) {
      console.error('Gagal update preferensi di Supabase:', err);
      return { data: null, error: err };
    }
  };

  const markAsRead = async (logId: string) => {
    if (isDemo) {
      LocalStore.markNotificationRead(logId, 'usr-demo-faisal');
      fetchLogs();
      return;
    }

    if (!user || !isSupabaseConfigured) return;
    try {
      await supabase
        .from('notification_logs')
        .update({ read_at: new Date().toISOString() })
        .eq('id', logId)
        .eq('user_id', user.id);
      fetchLogs();
    } catch (err) {
      console.warn('Gagal tandai dibaca di Supabase:', err);
    }
  };

  const markAllAsRead = async () => {
    if (isDemo) {
      LocalStore.markAllNotificationsRead('usr-demo-faisal');
      fetchLogs();
      return;
    }

    if (!user || !isSupabaseConfigured) return;
    try {
      await supabase
        .from('notification_logs')
        .update({ read_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .is('read_at', null);
      fetchLogs();
    } catch (err) {
      console.warn('Gagal tandai semua dibaca di Supabase:', err);
    }
  };

  const deleteLog = async (logId: string) => {
    if (isDemo) {
      LocalStore.deleteNotification(logId, 'usr-demo-faisal');
      fetchLogs();
      return;
    }

    if (!user || !isSupabaseConfigured) return;
    try {
      await supabase
        .from('notification_logs')
        .delete()
        .eq('id', logId)
        .eq('user_id', user.id);
      fetchLogs();
    } catch (err) {
      console.warn('Gagal hapus log di Supabase:', err);
    }
  };

  const clearAllLogs = async () => {
    if (isDemo) {
      LocalStore.clearAllNotifications('usr-demo-faisal');
      fetchLogs();
      return;
    }

    if (!user || !isSupabaseConfigured) return;
    try {
      await supabase
        .from('notification_logs')
        .delete()
        .eq('user_id', user.id);
      fetchLogs();
    } catch (err) {
      console.warn('Gagal bersihkan log di Supabase:', err);
    }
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

import { useState, useEffect, useCallback } from 'react';
import { Task, Course } from '../types/database';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { useAuth } from '../contexts/AuthContext';
import { LocalStore } from '../lib/storage';
import {
  enrichTaskWithReminderConfig,
  saveTaskReminderConfig,
  deleteTaskReminderConfig,
  clearTaskNotifiedKeys,
} from '../lib/reminderDb';
import { checkAndTriggerReminders } from '../lib/reminderEngine';

export interface TaskFiltersState {
  courseId: string;
  status: string;
  priority: string;
  search: string;
  timeframe: 'all' | 'today' | 'week' | 'upcoming' | 'overdue' | 'done';
}

export const useTasks = () => {
  const { user, isDemo } = useAuth();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);

  // Ambil daftar mata kuliah langsung dari Supabase atau LocalStore
  const fetchCourses = useCallback(async () => {
    if (isDemo) {
      const demoCourses = LocalStore.getCourses('usr-demo-faisal');
      setCourses(demoCourses);
      return;
    }

    if (!user || !isSupabaseConfigured) {
      setCourses([]);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('courses')
        .select('*')
        .eq('user_id', user.id)
        .order('name');

      if (!error && data) {
        setCourses(data);
      }
    } catch (err) {
      console.error('Error fetching courses from Supabase:', err);
    }
  }, [user, isDemo]);

  // Ambil daftar tugas langsung dari Supabase atau LocalStore
  const fetchTasks = useCallback(async () => {
    if (isDemo) {
      setLoading(true);
      const demoTasks = LocalStore.getTasks('usr-demo-faisal');
      const demoCourses = LocalStore.getCourses('usr-demo-faisal');
      const courseMap = new Map(demoCourses.map((c) => [c.id, c]));
      const enriched = demoTasks.map((t) =>
        enrichTaskWithReminderConfig({
          ...t,
          course: t.course_id ? courseMap.get(t.course_id) : undefined,
        })
      );
      setTasks(enriched);
      setLoading(false);
      return;
    }

    if (!user || !isSupabaseConfigured) {
      setTasks([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('tasks')
        .select('*, course:courses(*)')
        .eq('user_id', user.id)
        .order('deadline', { ascending: true });

      if (!error && data) {
        setTasks(data.map(enrichTaskWithReminderConfig));
      } else if (error) {
        console.error('Error fetching tasks from Supabase:', error);
      }
    } catch (err) {
      console.error('Exception fetching tasks from Supabase:', err);
    } finally {
      setLoading(false);
    }
  }, [user, isDemo]);

  useEffect(() => {
    fetchTasks();
    fetchCourses();

    // Supabase Real-Time Listener (Hanya untuk pengguna non-demo dengan Supabase aktif)
    if (user && isSupabaseConfigured && !isDemo) {
      const channel = supabase
        .channel(`tasks-realtime-${user.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${user.id}` },
          () => {
            fetchTasks();
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [fetchTasks, fetchCourses, user, isDemo]);

  // Tambah tugas baru
  const createTask = async (taskData: Omit<Task, 'id' | 'user_id' | 'created_at' | 'updated_at'>) => {
    const {
      reminder_days_before,
      reminder_daily_countdown,
      reminder_one_hour_before,
      ...dbPayload
    } = taskData;

    const hasCustomReminder =
      reminder_days_before !== undefined ||
      reminder_daily_countdown !== undefined ||
      reminder_one_hour_before !== undefined;

    if (isDemo) {
      const created = LocalStore.saveTask(dbPayload, 'usr-demo-faisal');
      if (hasCustomReminder) {
        saveTaskReminderConfig(created.id, {
          reminder_days_before: reminder_days_before ?? null,
          reminder_daily_countdown: reminder_daily_countdown ?? true,
          reminder_one_hour_before: reminder_one_hour_before ?? true,
        });
      }
      await fetchTasks();
      checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
      return { data: enrichTaskWithReminderConfig(created), error: null };
    }

    if (!user || !isSupabaseConfigured) {
      return { data: null, error: new Error('User belum login ke Supabase.') };
    }

    try {
      const { data, error } = await supabase
        .from('tasks')
        .insert([
          {
            ...dbPayload,
            user_id: user.id,
          },
        ])
        .select('*, course:courses(*)')
        .single();

      if (!error && data) {
        if (hasCustomReminder) {
          saveTaskReminderConfig(data.id, {
            reminder_days_before: reminder_days_before ?? null,
            reminder_daily_countdown: reminder_daily_countdown ?? true,
            reminder_one_hour_before: reminder_one_hour_before ?? true,
          });
        }
        await fetchTasks();
        checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
        return { data: enrichTaskWithReminderConfig(data), error: null };
      }
      return { data: null, error };
    } catch (err) {
      console.error('Gagal insert task ke Supabase:', err);
      return { data: null, error: err instanceof Error ? err : new Error('Gagal simpan tugas') };
    }
  };

  // Update tugas
  const updateTask = async (id: string, updates: Partial<Task>) => {
    const {
      reminder_days_before,
      reminder_daily_countdown,
      reminder_one_hour_before,
      ...dbUpdates
    } = updates;

    const hasCustomReminder =
      reminder_days_before !== undefined ||
      reminder_daily_countdown !== undefined ||
      reminder_one_hour_before !== undefined;

    if (hasCustomReminder) {
      saveTaskReminderConfig(id, {
        reminder_days_before: reminder_days_before ?? null,
        reminder_daily_countdown: reminder_daily_countdown ?? true,
        reminder_one_hour_before: reminder_one_hour_before ?? true,
      });
    }

    const effectiveUid = isDemo ? 'usr-demo-faisal' : user?.id;
    if (
      updates.deadline !== undefined ||
      updates.status !== undefined ||
      hasCustomReminder
    ) {
      await clearTaskNotifiedKeys(id, effectiveUid);
    }

    if (isDemo) {
      const updated = LocalStore.saveTask({ ...dbUpdates, id }, 'usr-demo-faisal');
      await fetchTasks();
      checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
      return { data: enrichTaskWithReminderConfig(updated), error: null };
    }

    if (!user || !isSupabaseConfigured) {
      return { data: null, error: new Error('User belum login ke Supabase.') };
    }

    try {
      const { data, error } = await supabase
        .from('tasks')
        .update(dbUpdates)
        .eq('id', id)
        .eq('user_id', user.id)
        .select('*, course:courses(*)')
        .single();

      if (!error && data) {
        await fetchTasks();
        checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
        return { data: enrichTaskWithReminderConfig(data), error: null };
      }
      return { data: null, error };
    } catch (err) {
      console.error('Gagal update task di Supabase:', err);
      return { data: null, error: err instanceof Error ? err : new Error('Gagal update tugas') };
    }
  };

  // Hapus tugas
  const deleteTask = async (id: string) => {
    const effectiveUid = isDemo ? 'usr-demo-faisal' : user?.id;
    deleteTaskReminderConfig(id);
    await clearTaskNotifiedKeys(id, effectiveUid);
    if (isDemo) {
      LocalStore.deleteTask(id, 'usr-demo-faisal');
      await fetchTasks();
      checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
      return { error: null };
    }

    if (!user || !isSupabaseConfigured) {
      return { error: new Error('User belum login ke Supabase.') };
    }

    try {
      const { error } = await supabase
        .from('tasks')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id);

      if (!error) {
        await fetchTasks();
        checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
        return { error: null };
      }
      return { error };
    } catch (err) {
      console.error('Gagal delete task di Supabase:', err);
      return { error: err instanceof Error ? err : new Error('Gagal hapus tugas') };
    }
  };

  const toggleTaskStatus = async (task: Task) => {
    if (isDemo) {
      LocalStore.toggleTask(task.id, 'usr-demo-faisal');
      await fetchTasks();
      checkAndTriggerReminders({ userId: user?.id, isDemo }).catch(() => {});
      return { data: null, error: null };
    }
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    return updateTask(task.id, { status: nextStatus });
  };

  return {
    tasks,
    courses,
    loading,
    createTask,
    updateTask,
    deleteTask,
    toggleTaskStatus,
    refreshTasks: fetchTasks,
  };
};

export default useTasks;

-- ====================================================================
-- SI-ACAD: Perbaikan Pipeline Notifikasi & Pengingat Deadline Tugas
-- File: 006_fix_notifications_pipeline.sql
-- Aman dijalankan berulang (idempotent) di Supabase SQL Editor.
-- ====================================================================

-- 1. Bersihkan placeholder endpoint lama yang bukan Web Push asli
DELETE FROM public.push_subscriptions
WHERE endpoint LIKE 'local-browser-%';

-- 2. Pastikan RLS lengkap untuk tabel notifikasi pengguna
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Notification prefs isolated" ON public.notification_preferences;
DROP POLICY IF EXISTS "Notification prefs policy" ON public.notification_preferences;
CREATE POLICY "Notification prefs isolated" ON public.notification_preferences
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Push subscriptions isolated" ON public.push_subscriptions;
DROP POLICY IF EXISTS "Push subscriptions policy" ON public.push_subscriptions;
CREATE POLICY "Push subscriptions isolated" ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Notification logs isolated" ON public.notification_logs;
DROP POLICY IF EXISTS "Notification logs policy" ON public.notification_logs;
CREATE POLICY "Notification logs isolated" ON public.notification_logs
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Notification jobs view own" ON public.notification_jobs;
CREATE POLICY "Notification jobs view own" ON public.notification_jobs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- 3. Upgrade trigger create_task_notification_jobs agar menghormati preferensi pengguna
--    dan menghindari perangkap jam 23:59 untuk pengingat H-N.
CREATE OR REPLACE FUNCTION public.create_task_notification_jobs()
RETURNS TRIGGER AS $$
DECLARE
  v_prefs public.notification_preferences%ROWTYPE;
  v_tz TEXT;
  v_days_before INTEGER;
  v_second_min INTEGER;
  v_deadline_local TIMESTAMP;
  v_day_i INTEGER;
  v_trigger_local TIMESTAMP;
  v_trigger_utc TIMESTAMPTZ;
BEGIN
  -- Batalkan job lama untuk tugas ini
  UPDATE public.notification_jobs
  SET status = 'cancelled'
  WHERE source_type = 'task' AND source_id = NEW.id AND status = 'pending';

  IF NEW.deadline IS NULL OR NEW.status = 'done' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_prefs FROM public.notification_preferences WHERE user_id = NEW.user_id;

  IF v_prefs.id IS NOT NULL AND NOT COALESCE(v_prefs.task_reminder_enabled, true) THEN
    RETURN NEW;
  END IF;

  v_tz := COALESCE(v_prefs.timezone, 'Asia/Jakarta');
  v_days_before := GREATEST(1, ROUND(COALESCE(v_prefs.task_first_reminder_minutes, 4320) / 1440.0)::INTEGER);
  v_second_min := GREATEST(0, COALESCE(v_prefs.task_second_reminder_minutes, 60));
  v_deadline_local := NEW.deadline AT TIME ZONE v_tz;

  -- Pengingat H-N sampai H-1 pada pukul 08:00 lokal (jika deadline >= 08:00)
  FOR v_day_i IN 1..v_days_before LOOP
    IF EXTRACT(HOUR FROM v_deadline_local) < 8 THEN
      v_trigger_local := date_trunc('day', v_deadline_local) - (v_day_i || ' days')::INTERVAL
        + (EXTRACT(HOUR FROM v_deadline_local) || ' hours')::INTERVAL;
    ELSE
      v_trigger_local := date_trunc('day', v_deadline_local) - (v_day_i || ' days')::INTERVAL
        + INTERVAL '8 hours';
    END IF;

    v_trigger_utc := v_trigger_local AT TIME ZONE v_tz;

    IF v_trigger_utc > now() THEN
      INSERT INTO public.notification_jobs (
        user_id, source_type, source_id, notification_type, title, body,
        scheduled_at, idempotency_key, action_url
      )
      VALUES (
        NEW.user_id,
        'task',
        NEW.id,
        'task_h' || v_day_i,
        CASE WHEN v_day_i = 1 THEN 'H-1 Deadline: ' ELSE 'H-' || v_day_i || ' Deadline: ' END || NEW.title,
        'Sisa ' || v_day_i || ' hari menuju batas pengumpulan pukul ' || to_char(v_deadline_local, 'HH24:MI') || '.',
        v_trigger_utc,
        'task_' || NEW.id || '_h' || v_day_i || '_' || NEW.deadline::text,
        '/tasks'
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;

  -- Pengingat darurat sesuai task_second_reminder_minutes (default 60 menit)
  IF v_second_min > 0 AND (NEW.deadline - (v_second_min || ' minutes')::INTERVAL) > now() THEN
    INSERT INTO public.notification_jobs (
      user_id, source_type, source_id, notification_type, title, body,
      scheduled_at, idempotency_key, action_url
    )
    VALUES (
      NEW.user_id,
      'task',
      NEW.id,
      CASE WHEN v_second_min <= 60 THEN 'task_1hr' ELSE 'task_soon' END,
      'Deadline ' || v_second_min || ' Menit Lagi: ' || NEW.title,
      'Batas akhir pengumpulan pukul ' || to_char(v_deadline_local, 'HH24:MI') || '. Segera kumpulkan tugas Anda!',
      NEW.deadline - (v_second_min || ' minutes')::INTERVAL,
      'task_' || NEW.id || '_pre_' || v_second_min || '_' || NEW.deadline::text,
      '/tasks'
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  -- Pengingat tepat saat tenggat
  IF COALESCE(v_prefs.task_deadline_reminder, true) AND NEW.deadline > now() THEN
    INSERT INTO public.notification_jobs (
      user_id, source_type, source_id, notification_type, title, body,
      scheduled_at, idempotency_key, action_url
    )
    VALUES (
      NEW.user_id,
      'task',
      NEW.id,
      'task_deadline',
      'Tenggat Berakhir: ' || NEW.title,
      'Waktu pengumpulan tugas sudah mencapai batas deadline!',
      NEW.deadline,
      'task_' || NEW.id || '_deadline_' || NEW.deadline::text,
      '/tasks'
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS task_notification_trigger ON public.tasks;
CREATE TRIGGER task_notification_trigger
  AFTER INSERT OR UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.create_task_notification_jobs();

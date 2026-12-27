import { useState, useEffect, useMemo } from 'react';
import { Bell, Clock, CalendarClock } from 'lucide-react';
import { Task, Course } from '../../types/database';
import Input from '../ui/Input';
import Select from '../ui/Select';
import DateTimePicker from '../ui/DateTimePicker';
import Textarea from '../ui/Textarea';
import Button from '../ui/Button';
import Toggle from '../ui/Toggle';
import { format, addDays } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { getCountdownTriggerHour } from '../../lib/reminderEvaluator';

interface TaskFormProps {
  initialTask?: Task | null;
  courses: Course[];
  onSubmit: (data: Omit<Task, 'id' | 'user_id' | 'created_at' | 'updated_at'>) => Promise<void>;
  onCancel: () => void;
  loading?: boolean;
}

/** Konversi ISO string ke format lokal YYYY-MM-DDTHH:mm agar jam WIB tidak bergeser */
function toLocalDateTimeInput(isoStr?: string | null): string {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr.substring(0, 16);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${mins}`;
}

export const TaskForm = ({
  initialTask,
  courses,
  onSubmit,
  onCancel,
  loading,
}: TaskFormProps) => {
  const [title, setTitle] = useState(initialTask?.title || '');
  const [description, setDescription] = useState(initialTask?.description || '');
  const [courseId, setCourseId] = useState(initialTask?.course_id || '');
  const [deadline, setDeadline] = useState(toLocalDateTimeInput(initialTask?.deadline));
  const [priority, setPriority] = useState<Task['priority']>(initialTask?.priority || 'normal');
  const [status, setStatus] = useState<Task['status']>(initialTask?.status || 'todo');
  const [notes, setNotes] = useState(initialTask?.notes || '');

  // Pengaturan Pengingat Khusus Tugas Ini
  const [reminderDays, setReminderDays] = useState<string>(
    initialTask?.reminder_days_before !== undefined && initialTask?.reminder_days_before !== null
      ? String(initialTask.reminder_days_before)
      : '3'
  );
  const [dailyCountdown, setDailyCountdown] = useState<boolean>(
    initialTask?.reminder_daily_countdown ?? true
  );
  const [oneHourBefore, setOneHourBefore] = useState<boolean>(
    initialTask?.reminder_one_hour_before ?? true
  );

  useEffect(() => {
    if (initialTask) {
      setTitle(initialTask.title);
      setDescription(initialTask.description || '');
      setCourseId(initialTask.course_id || '');
      setDeadline(toLocalDateTimeInput(initialTask.deadline));
      setPriority(initialTask.priority);
      setStatus(initialTask.status);
      setNotes(initialTask.notes || '');
      setReminderDays(
        initialTask.reminder_days_before !== undefined && initialTask.reminder_days_before !== null
          ? String(initialTask.reminder_days_before)
          : '3'
      );
      setDailyCountdown(initialTask.reminder_daily_countdown ?? true);
      setOneHourBefore(initialTask.reminder_one_hour_before ?? true);
    }
  }, [initialTask]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const parsedDays = reminderDays === 'global' ? null : parseInt(reminderDays, 10);

    await onSubmit({
      title: title.trim(),
      description: description.trim(),
      course_id: courseId || null,
      semester_id: initialTask?.semester_id || null,
      deadline: deadline ? new Date(deadline).toISOString() : null,
      priority,
      status,
      notes: notes.trim(),
      reminder_days_before: parsedDays,
      reminder_daily_countdown: dailyCountdown,
      reminder_one_hour_before: oneHourBefore,
    });
  };

  // Pratinjau jadwal notifikasi otomatis yang akan muncul di HP
  const reminderPreview = useMemo(() => {
    if (!deadline || reminderDays === '0') return [];
    const deadlineDate = new Date(deadline);
    if (isNaN(deadlineDate.getTime())) return [];

    const days = reminderDays === 'global' ? 3 : parseInt(reminderDays, 10);
    const { hour: trigHour, minute: trigMin } = getCountdownTriggerHour(deadlineDate.getHours());
    const trigTimeStr = `${String(trigHour).padStart(2, '0')}:${String(trigMin).padStart(2, '0')}`;
    const dueTimeStr = format(deadlineDate, 'HH:mm');
    const items: string[] = [];

    if (days > 0) {
      if (dailyCountdown) {
        for (let i = days; i >= 1; i--) {
          const triggerDay = addDays(deadlineDate, -i);
          items.push(
            `H-${i}: ${format(triggerDay, 'd MMM', { locale: idLocale })} mulai pukul ${trigTimeStr} (deadline ${dueTimeStr})`
          );
        }
      } else {
        const triggerDay = addDays(deadlineDate, -days);
        items.push(
          `H-${days}: ${format(triggerDay, 'd MMM', { locale: idLocale })} mulai pukul ${trigTimeStr} (deadline ${dueTimeStr})`
        );
      }
    }

    items.push(
      `Hari H: ${format(deadlineDate, 'd MMM', { locale: idLocale })} pagi / 6 jam sebelum tenggat (${dueTimeStr})`
    );

    if (oneHourBefore) {
      const oneHourDate = new Date(deadlineDate.getTime() - 60 * 60 * 1000);
      items.push(
        `Peringatan 1 Jam: ${format(oneHourDate, 'd MMM', { locale: idLocale })} pukul ${format(oneHourDate, 'HH:mm')}`
      );
    }

    return items;
  }, [deadline, reminderDays, dailyCountdown, oneHourBefore]);

  const courseOptions = courses.map((c) => ({
    value: c.id,
    label: c.name,
    sublabel: c.lecturer ? `Dosen: ${c.lecturer}` : c.code || undefined,
  }));

  const priorityOptions = [
    { value: 'low', label: 'Rendah (Santai)', badge: 'Santai' },
    { value: 'normal', label: 'Normal (Standar)', badge: 'Standar' },
    { value: 'high', label: 'Tinggi (Penting & Mendesak)', badge: 'Prioritas' },
  ];

  const statusOptions = [
    { value: 'todo', label: 'Belum Dikerjakan', badge: 'To-Do' },
    { value: 'in_progress', label: 'Sedang Dikerjakan', badge: 'Proses' },
    { value: 'done', label: 'Selesai', badge: 'Done' },
  ];

  const reminderDaysOptions = [
    { value: '1', label: '1 Hari Sebelum Deadline (H-1)' },
    { value: '2', label: '2 Hari Sebelum Deadline (H-2)' },
    { value: '3', label: '3 Hari Sebelum Deadline (H-3 • Rekomendasi)' },
    { value: '5', label: '5 Hari Sebelum Deadline (H-5)' },
    { value: '7', label: '7 Hari Sebelum Deadline (H-7)' },
    { value: 'global', label: 'Ikuti Pengaturan Global' },
    { value: '0', label: 'Nonaktifkan Pengingat Tugas Ini' },
  ];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Input
        label="Judul Tugas"
        placeholder="Contoh: Makalah Analisis Algoritma"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Select
          label="Mata Kuliah Terkait"
          placeholder="Pilih Mata Kuliah (Opsional)"
          options={courseOptions}
          value={courseId}
          onChange={(e) => setCourseId(e.target.value)}
        />

        <DateTimePicker
          label="Tanggal & Jam Deadline"
          placeholder="Pilih tanggal & jam deadline..."
          value={deadline}
          onChange={setDeadline}
        />
      </div>

      {/* Pengaturan Pengingat & Hitung Mundur */}
      <div className="p-3.5 rounded-2xl bg-[#F4F7F4] dark:bg-[#192219] border border-[#DCE5DC] dark:border-[#2C3A2C] space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#7C9A76]" />
          <span className="text-xs font-heading font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
            Pengaturan Pengingat Notifikasi HP
          </span>
        </div>

        <Select
          label="Mulai Peringatan Sebelum Deadline"
          options={reminderDaysOptions}
          value={reminderDays}
          onChange={(e) => setReminderDays(e.target.value)}
        />

        {reminderDays !== '0' && (
          <div className="space-y-2.5 pt-1">
            <Toggle
              label="Peringatan Harian Hitung Mundur"
              description="Kirim notifikasi setiap hari (H-3, H-2, H-1...) mulai pagi hari (08:00) agar tidak menunggu pukul 23:59"
              enabled={dailyCountdown}
              onChange={setDailyCountdown}
            />

            <Toggle
              label="Peringatan Akhir 1 Jam Sebelum Tenggat (Hari H)"
              description="Kirim pengingat darurat 1 jam sebelum batas waktu pengumpulan berakhir"
              enabled={oneHourBefore}
              onChange={setOneHourBefore}
            />
          </div>
        )}

        {reminderPreview.length > 0 && (
          <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#141B14] border border-gray-200/70 dark:border-gray-800 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4D6449] dark:text-[#A8C5A0]">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Jadwal Notifikasi Otomatis di Perangkat:</span>
            </div>
            <ul className="space-y-1 text-[11px] text-gray-600 dark:text-gray-300">
              {reminderPreview.map((item, idx) => (
                <li key={idx} className="flex items-center gap-1.5">
                  <Clock className="w-3 h-3 text-[#7C9A76] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Select
          label="Prioritas Tugas"
          options={priorityOptions}
          value={priority}
          onChange={(e) => setPriority(e.target.value as Task['priority'])}
        />

        <Select
          label="Status Pengerjaan"
          options={statusOptions}
          value={status}
          onChange={(e) => setStatus(e.target.value as Task['status'])}
        />
      </div>

      <Textarea
        label="Deskripsi Tugas"
        placeholder="Instruksi pengerjaan, format pengumpulan, link referensi..."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
      />

      <Textarea
        label="Catatan Pribadi (Personal Notes)"
        placeholder="Catatan progres, pembagian peran, atau hal penting yang perlu diingat..."
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
      />

      <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100 dark:border-gray-800">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Batal
        </Button>
        <Button type="submit" loading={loading} disabled={!title.trim()}>
          {initialTask ? 'Simpan Perubahan' : 'Buat Tugas'}
        </Button>
      </div>
    </form>
  );
};

export default TaskForm;

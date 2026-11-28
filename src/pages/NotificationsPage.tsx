import { useState } from 'react';
import useNotifications from '../hooks/useNotifications';
import NotificationCenter from '../components/notifications/NotificationCenter';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import PageGuide from '../components/ui/PageGuide';
import Button from '../components/ui/Button';
import { Bell, CheckCircle2 } from 'lucide-react';
import { triggerTestNotification } from '../lib/reminderEngine';
import { useAuth } from '../contexts/AuthContext';

export const NotificationsPage = () => {
  const { user, isDemo } = useAuth();
  const {
    logs,
    loading,
    markAsRead,
    markAllAsRead,
    deleteLog,
    clearAllLogs,
    refresh,
  } = useNotifications();

  const [testLoading, setTestLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const handleTestNotification = async () => {
    setTestLoading(true);
    try {
      const res = await triggerTestNotification({
        userId: user?.id,
        isDemo,
      });
      setToast(res.message);
      await refresh();
      setTimeout(() => setToast(null), 4000);
    } finally {
      setTestLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-heading font-bold text-gray-900 dark:text-gray-100">
            Pusat Notifikasi
          </h1>
          <p className="text-xs sm:text-sm text-[#627F5C] dark:text-[#93AC91] mt-0.5">
            Semua pengingat tugas, perkuliahan, dan agenda rotasi kelompokmu
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={handleTestNotification}
          loading={testLoading}
          icon={<Bell className="w-4 h-4 text-[#7C9A76]" />}
          className="self-start sm:self-auto text-xs"
        >
          Kirim Notifikasi Tes ke HP
        </Button>
      </div>

      {toast && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Panduan Halaman Notifikasi */}
      <PageGuide
        id="notifications"
        title="Panduan Pusat Notifikasi & Pengingat"
        description="Pantau seluruh riwayat peringatan dini agar Anda selalu siap sebelum perkuliahan dimulai atau batas tugas berakhir."
        steps={[
          {
            title: 'Pengingat Jadwal Kuliah',
            description: 'Menerima pemberitahuan sebelum kelas dimulai lengkap dengan nama dosen dan ruangan kuliah.',
          },
          {
            title: 'Peringatan Deadline Tugas',
            description: 'Mendapatkan peringatan H-1 (24 jam) dan H-2 jam sebelum batas waktu pengumpulan tugas berakhir.',
          },
          {
            title: 'Push Notification Browser',
            description: 'Aktifkan izin notifikasi pada perangkat Anda agar pengingat tetap berbunyi saat browser di latar belakang.',
          },
          {
            title: 'Kelola Riwayat Pesan',
            description: 'Klik "Tandai Semua Dibaca" atau hapus pesan notifikasi yang sudah selesai Anda tindak lanjuti.',
          },
        ]}
        tip="Anda dapat menyesuaikan preferensi waktu pengingat pada tab Pengaturan Notifikasi di dalam pusat notifikasi ini."
      />

      {loading ? (
        <LoadingSpinner text="Memuat notifikasi..." />
      ) : (
        <NotificationCenter
          logs={logs}
          onMarkAsRead={markAsRead}
          onMarkAllAsRead={markAllAsRead}
          onDelete={deleteLog}
          onClearAll={clearAllLogs}
        />
      )}
    </div>
  );
};

export default NotificationsPage;


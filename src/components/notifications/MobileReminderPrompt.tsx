/**
 * SI-Acad MobileReminderPrompt Component
 * Mengajak pengguna mengaktifkan pengingat HP secara ramah saat membuka aplikasi
 */

import { useState, useEffect } from 'react';
import { Bell, X, CheckCircle2, AlertTriangle, Sparkles } from 'lucide-react';
import Button from '../ui/Button';
import { triggerTestNotification } from '../../lib/reminderEngine';
import { useAuth } from '../../contexts/AuthContext';

export const MobileReminderPrompt = () => {
  const { user, isDemo } = useAuth();
  const [isVisible, setIsVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [permissionState, setPermissionState] = useState<NotificationPermission>('default');

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return;
    }

    const perm = Notification.permission;
    setPermissionState(perm);

    // Jika sudah diizinkan, tidak perlu tampilkan banner
    if (perm === 'granted') {
      return;
    }

    // Cek apakah pengguna pernah menutup banner dalam 3 hari terakhir
    const dismissedAt = localStorage.getItem('siacad_dismiss_reminder_prompt');
    if (dismissedAt) {
      const diffDays = (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24);
      if (diffDays < 3) {
        return;
      }
    }

    // Tampilkan prompt dengan delay 2 detik agar tidak mengejutkan
    const timer = setTimeout(() => {
      setIsVisible(true);
    }, 2000);

    return () => clearTimeout(timer);
  }, []);

  const handleDismiss = () => {
    setIsVisible(false);
    localStorage.setItem('siacad_dismiss_reminder_prompt', Date.now().toString());
  };

  const handleActivate = async () => {
    setLoading(true);
    try {
      const res = await triggerTestNotification({
        userId: user?.id,
        isDemo,
      });

      if (res.success) {
        setSuccess(true);
        setPermissionState('granted');
        setTimeout(() => {
          setIsVisible(false);
        }, 3000);
      } else {
        setPermissionState(Notification.permission);
      }
    } finally {
      setLoading(false);
    }
  };

  if (!isVisible) return null;

  return (
    <div className="mb-5 p-4 rounded-3xl bg-gradient-to-r from-[#EBF3E8] via-[#E2EEE0] to-[#D5E5D1] dark:from-[#1E291E] dark:via-[#192319] dark:to-[#141C14] border border-[#B2C5B0] dark:border-[#3E503A] shadow-sm relative animate-in fade-in slide-in-from-top-2 duration-300">
      <button
        type="button"
        onClick={handleDismiss}
        className="absolute top-3 right-3 p-1 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
        title="Tutup pengingat"
      >
        <X className="w-4 h-4" />
      </button>

      <div className="flex items-start gap-3.5 pr-6">
        <div className="w-10 h-10 rounded-2xl bg-[#7C9A76] text-white flex items-center justify-center shadow-md shadow-[#7C9A76]/25 shrink-0 mt-0.5">
          <Bell className="w-5 h-5 animate-pulse" />
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <h4 className="text-sm font-heading font-bold text-gray-900 dark:text-gray-100">
              Aktifkan Pengingat Kuliah & Deadline di HP
            </h4>
            <Sparkles className="w-3.5 h-3.5 text-[#7C9A76]" />
          </div>

          <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
            Dapatkan pemberitahuan otomatis di layar HP saat jam kuliah akan dimulai dan sebelum batas pengumpulan tugas berakhir.
          </p>

          {success ? (
            <div className="pt-2 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Notifikasi HP berhasil aktif! Cek bilah notifikasi HP Anda.</span>
            </div>
          ) : permissionState === 'denied' ? (
            <div className="pt-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Izin notifikasi saat ini diblokir di browser HP. Klik ikon Gembok 🔒 di atas browser untuk mengubahnya menjadi <strong>Izinkan</strong>.
              </span>
            </div>
          ) : (
            <div className="pt-2 flex items-center gap-2">
              <Button
                size="sm"
                onClick={handleActivate}
                loading={loading}
                icon={<Bell className="w-3.5 h-3.5" />}
              >
                Aktifkan Sekarang
              </Button>
              <button
                type="button"
                onClick={handleDismiss}
                className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 font-medium transition-colors cursor-pointer"
              >
                Nanti Saja
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default MobileReminderPrompt;

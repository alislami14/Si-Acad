import { useState, useEffect } from 'react';
import { User, Bell, Palette, Save, CheckCircle2, Camera, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import useNotifications from '../hooks/useNotifications';
import NotificationSettings from '../components/notifications/NotificationSettings';
import ThemeSettings from '../components/theme/ThemeSettings';
import Tabs from '../components/ui/Tabs';
import Card from '../components/ui/Card';
import Input from '../components/ui/Input';
import Button from '../components/ui/Button';
import Avatar from '../components/ui/Avatar';
import AvatarEditorModal from '../components/profile/AvatarEditorModal';
import PageGuide from '../components/ui/PageGuide';
import { Logo } from '../components/ui/Logo';

export const SettingsPage = () => {
  const { profile, updateProfile } = useAuth();
  const { preferences, updatePreferences } = useNotifications();

  const [activeTab, setActiveTab] = useState<'theme' | 'notifications' | 'profile'>('theme');

  // Profile form state
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [university, setUniversity] = useState(profile?.university || '-');
  const [major, setMajor] = useState(profile?.major || '-');
  const [studentId, setStudentId] = useState(profile?.student_id || '-');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);

  // Sinkronkan state saat profile terload
  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setUniversity(profile.university || '-');
      setMajor(profile.major || '-');
      setStudentId(profile.student_id || '-');
    }
  }, [profile]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({
        full_name: fullName.trim() || '-',
        university: university.trim() || '-',
        major: major.trim() || '-',
        student_id: studentId.trim() || '-',
      });
      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 2500);
    } finally {
      setSavingProfile(false);
    }
  };

  const tabs = [
    { id: 'theme', label: 'Tema & Mode Tampilan', icon: <Palette className="w-4 h-4" /> },
    { id: 'notifications', label: 'Notifikasi & Pengingat', icon: <Bell className="w-4 h-4" /> },
    { id: 'profile', label: 'Profil Mahasiswa', icon: <User className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl sm:text-3xl font-heading font-bold text-gray-900 dark:text-gray-100">
          Pengaturan Aplikasi
        </h1>
        <p className="text-xs sm:text-sm text-[#627F5C] dark:text-[#93AC91] mt-0.5">
          Atur tema tampilan, preferensi pengingat notifikasi, dan profil akademik
        </p>
      </div>

      {/* Panduan Halaman Pengaturan */}
      <PageGuide
        id="settings"
        title="Panduan Pengaturan & Preferensi"
        description="Sesuaikan tema tampilan favorit, kelola data profil mahasiswa, dan konfigurasikan sistem notifikasi sesuai kebutuhan Anda."
        steps={[
          {
            title: 'Prioritas 2 Mode Tampilan',
            description: 'Pilih tepat 2 mode tema (Sage Light, Sage Dark, atau Pink Flamingo) yang akan menjadi tombol cepat di bar atas semua halaman.',
          },
          {
            title: 'Pengaturan Notifikasi',
            description: 'Atur jeda menit pengingat sebelum kelas dimulai atau batas deadline tugas agar Anda menerima alarm yang pas.',
          },
          {
            title: 'Profil Mahasiswa',
            description: 'Perbarui nama lengkap, NIM, universitas, dan program studi yang tersimpan di profil database Supabase.',
          },
          {
            title: 'Keamanan Akun',
            description: 'Data dan preferensi Anda tersimpan aman dengan proteksi Row Level Security (RLS) pada server cloud.',
          },
        ]}
        tip="Pilihan 2 tema prioritas Anda akan otomatis tersimpan dan tetap aktif saat Anda keluar dan masuk kembali."
      />

      <Tabs tabs={tabs} activeTab={activeTab} onChange={(t) => setActiveTab(t as typeof activeTab)} />

      {activeTab === 'theme' && <ThemeSettings />}

      {activeTab === 'notifications' && (
        <NotificationSettings
          preferences={preferences}
          onUpdatePreferences={updatePreferences}
        />
      )}

      {activeTab === 'profile' && (
        <Card padding="lg">
          {profileSuccess && (
            <div className="mb-4 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Profil & foto berhasil diperbarui.</span>
            </div>
          )}

          {/* Avatar Profile Section */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 mb-5 border-b border-gray-100 dark:border-gray-800">
            <div className="relative self-start">
              <Avatar src={profile?.avatar_url} name={profile?.full_name || fullName} size="xl" />
              <button
                type="button"
                onClick={() => setIsAvatarModalOpen(true)}
                title="Ubah Foto Profil"
                className="absolute -bottom-1 -right-1 p-1.5 rounded-full bg-[#7C9A76] text-white shadow-md hover:bg-[#627F5C] transition-colors cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5 flex-1">
              <h3 className="text-sm font-heading font-bold text-gray-900 dark:text-gray-100">
                Foto Profil (Avatar)
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Unggah foto Anda sendiri dan atur posisi tangkapan, zoom, serta rotasinya sebelum dijadikan foto profil.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIsAvatarModalOpen(true)}
                  icon={<Camera className="w-3.5 h-3.5" />}
                >
                  {profile?.avatar_url ? 'Ganti / Atur Foto' : 'Unggah Foto Profil'}
                </Button>
                {profile?.avatar_url && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await updateProfile({ avatar_url: '' });
                      setProfileSuccess(true);
                      setTimeout(() => setProfileSuccess(false), 2500);
                    }}
                    icon={<Trash2 className="w-3.5 h-3.5 text-rose-500" />}
                    className="text-rose-600 hover:text-rose-700"
                  >
                    Hapus Foto
                  </Button>
                )}
              </div>
            </div>
          </div>

          <AvatarEditorModal
            isOpen={isAvatarModalOpen}
            onClose={() => setIsAvatarModalOpen(false)}
            initialImageSrc={profile?.avatar_url}
            onSave={async (dataUrl) => {
              await updateProfile({ avatar_url: dataUrl });
              setProfileSuccess(true);
              setTimeout(() => setProfileSuccess(false), 2500);
            }}
          />

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <Input
              label="Nama Lengkap"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Nomor Induk Mahasiswa (NIM)"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                placeholder="Contoh: 2110511001"
              />
              <Input
                label="Program Studi / Jurusan"
                value={major}
                onChange={(e) => setMajor(e.target.value)}
                placeholder="Contoh: Teknik Informatika"
              />
            </div>

            <Input
              label="Perguruan Tinggi / Universitas"
              value={university}
              onChange={(e) => setUniversity(e.target.value)}
              placeholder="Contoh: Universitas Pembangunan Nasional"
            />

            <div className="flex justify-end pt-3 border-t border-gray-100 dark:border-gray-800">
              <Button type="submit" loading={savingProfile} icon={<Save className="w-4 h-4" />}>
                Simpan Profil
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Footer Branding — AN ALISLAMI PROJECT */}
      <div className="pt-6 pb-2">
        <div className="p-6 rounded-2xl bg-white/70 dark:bg-[#161D16]/70 border border-gray-200/80 dark:border-gray-800/80 backdrop-blur-xs text-center space-y-4 shadow-2xs">
          {/* Top: Logo, Name & Version Badge */}
          <div className="flex items-center justify-center gap-3">
            <Logo variant="icon" size="md" className="w-9 h-9" />
            <div className="flex items-center gap-2.5">
              <span className="font-heading font-bold text-xl sm:text-2xl text-gray-900 dark:text-gray-100 tracking-tight">
                SI-Acad
              </span>
              <span className="px-2.5 py-0.5 text-xs font-mono font-semibold rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                v1.2
              </span>
            </div>
          </div>
          <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">
            Sistem Informasi Akademik &amp; Perencana Perkuliahan Terintegrasi Mahasiswa
          </p>

          {/* Dotted Divider */}
          <div className="border-t border-dashed border-gray-200 dark:border-gray-800/80 pt-4 space-y-1.5">
            <p className="text-[11px] sm:text-xs font-medium tracking-wider uppercase text-gray-500 dark:text-gray-400">
              VERSI PRODUKSI STABIL V1.2 &bull; &copy; 2026 SI-ACAD
            </p>
            <p className="font-display text-xs sm:text-sm tracking-[0.25em] font-bold text-emerald-600 dark:text-emerald-400 uppercase pt-0.5">
              AN ALISLAMI PROJECT
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;


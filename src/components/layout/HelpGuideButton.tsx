import { useState, useRef, useEffect } from 'react';
import { HelpCircle, X, BookOpen, Info } from 'lucide-react';
import { usePageGuide } from '../../contexts/PageGuideContext';

export const HelpGuideButton = () => {
  const { guide } = usePageGuide();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Tutup dropdown saat klik di luar
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEsc);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  // Jika halaman tidak memiliki panduan khusus, tampilkan panduan umum Si-Acad
  const currentTitle = guide?.title || 'Panduan Si-Acad';
  const currentDesc = guide?.description || 'Panduan penggunaan fitur dan navigasi aplikasi akademik Si-Acad.';
  const currentSteps = guide?.steps || [
    { title: 'Navigasi Menu', description: 'Gunakan menu di sidebar (desktop) atau bottom bar (mobile) untuk berpindah modul.' },
    { title: 'Jadwal & Tugas', description: 'Atur semester aktif di header untuk menyinkronkan jadwal kuliah dan deadline tugas Anda.' }
  ];
  const currentTip = guide?.tip;

  return (
    <div ref={containerRef} className="relative">
      {/* Tombol Icon ? Profesional */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Panduan penggunaan aplikasi"
        title="Panduan Penggunaan Halaman Ini"
        className={`p-2 rounded-xl transition-all duration-200 cursor-pointer flex items-center justify-center ${
          isOpen
            ? 'bg-[#EBF3E8] dark:bg-[#202B20] text-[#55754F] dark:text-[#A8CEA0] ring-2 ring-[#7C9A76]/40'
            : 'text-gray-500 hover:text-[#55754F] dark:text-gray-400 dark:hover:text-[#A8CEA0] hover:bg-gray-100 dark:hover:bg-gray-800'
        }`}
      >
        <HelpCircle className="w-5 h-5 transition-transform duration-200 hover:scale-105" />
      </button>

      {/* Popover Dropdown Elegan di Kanan Atas */}
      {isOpen && (
        <div
          role="dialog"
          aria-label={currentTitle}
          className="absolute right-0 top-full mt-2 w-[calc(100vw-2rem)] sm:w-[380px] md:w-[420px] max-h-[82vh] flex flex-col bg-white dark:bg-[#1A221A] border border-gray-200/90 dark:border-gray-800 rounded-2xl shadow-xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200"
        >
          {/* Header Popover */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-800/80 bg-gray-50/70 dark:bg-[#161D16]/70">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-lg bg-[#EBF3E8] dark:bg-[#253625] text-[#55754F] dark:text-[#A8CEA0] flex items-center justify-center shrink-0">
                <BookOpen className="w-3.5 h-3.5" />
              </div>
              <h3 className="text-xs sm:text-sm font-heading font-bold text-gray-900 dark:text-gray-100 truncate">
                {currentTitle}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Tutup petunjuk"
              className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Isi Panduan (Scrollable) */}
          <div className="p-4 overflow-y-auto space-y-3.5 text-left text-xs sm:text-sm">
            <p className="text-gray-600 dark:text-gray-300 leading-relaxed text-xs">
              {currentDesc}
            </p>

            {/* Steps / Fitur */}
            {currentSteps.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-[11px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                  Petunjuk &amp; Cara Pakai:
                </p>
                <div className="space-y-2">
                  {currentSteps.map((step, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-xl bg-gray-50/80 dark:bg-[#151C15] border border-gray-100 dark:border-gray-800/60 flex items-start gap-2.5"
                    >
                      <span className="w-5 h-5 rounded-md bg-[#7C9A76] text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h4 className="text-xs font-heading font-bold text-gray-900 dark:text-gray-100">
                          {step.title}
                        </h4>
                        <p className="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                          {step.description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tip Opsional */}
            {currentTip && (
              <div className="p-2.5 rounded-xl bg-[#EBF3E8]/70 dark:bg-[#1E281E]/70 border border-[#B2C5B0]/40 dark:border-[#7C9A76]/20 flex items-start gap-2 text-[11px] text-[#2C4927] dark:text-[#A8CEA0]">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#7C9A76]" />
                <div className="min-w-0 flex-1 leading-relaxed">
                  <span className="font-bold">Tips: </span>
                  <span>{currentTip}</span>
                </div>
              </div>
            )}
          </div>

          {/* Footer Popover */}
          <div className="px-4 py-2 bg-gray-50/50 dark:bg-[#161D16]/50 border-t border-gray-100 dark:border-gray-800/60 flex justify-between items-center text-[11px] text-gray-400">
            <span>Petunjuk Fitur Halaman</span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="text-[#55754F] dark:text-[#A8CEA0] hover:underline cursor-pointer font-medium"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default HelpGuideButton;

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, AlertTriangle, Clock, X, ArrowRight } from 'lucide-react';
import type { EvaluatedReminder } from '../../lib/reminderEvaluator';

interface ToastItem extends EvaluatedReminder {
  toastId: string;
}

export const ReminderToastBanner = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((toastId: string) => {
    setItems((prev) => prev.filter((item) => item.toastId !== toastId));
  }, []);

  useEffect(() => {
    const handleReminder = (event: Event) => {
      const detail = (event as CustomEvent<EvaluatedReminder>).detail;
      if (!detail || !detail.title) return;

      const toastId = `${detail.id}-${Date.now()}`;
      setItems((prev) => {
        if (prev.some((x) => x.id === detail.id)) return prev;
        return [{ ...detail, toastId }, ...prev].slice(0, 3);
      });

      // Notifikasi normal/warning hilang otomatis setelah 12 detik; urgent tetap sampai ditutup
      if (detail.urgency !== 'urgent') {
        setTimeout(() => {
          dismiss(toastId);
        }, 12000);
      }
    };

    window.addEventListener('siacad:reminder-triggered', handleReminder);
    return () => {
      window.removeEventListener('siacad:reminder-triggered', handleReminder);
    };
  }, [dismiss]);

  if (items.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-50 flex flex-col gap-2.5 pointer-events-none"
      role="status"
      aria-live="polite"
    >
      {items.map((item) => {
        const isUrgent = item.urgency === 'urgent';
        const isWarning = item.urgency === 'warning';

        const containerClass = isUrgent
          ? 'bg-rose-50 dark:bg-rose-950/95 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100'
          : isWarning
            ? 'bg-amber-50 dark:bg-amber-950/95 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
            : 'bg-white dark:bg-[#1C241C] border-[#B2C5B0] dark:border-[#3E503A] text-gray-900 dark:text-gray-100';

        const iconWrapClass = isUrgent
          ? 'bg-rose-500 text-white'
          : isWarning
            ? 'bg-amber-500 text-white'
            : 'bg-[#7C9A76] text-white';

        return (
          <div
            key={item.toastId}
            className={`pointer-events-auto rounded-2xl border shadow-lg p-3.5 flex items-start gap-3 backdrop-blur-sm animate-in fade-in slide-in-from-top-2 duration-200 ${containerClass}`}
          >
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrapClass}`}>
              {isUrgent ? (
                <AlertTriangle className="w-4 h-4" />
              ) : isWarning ? (
                <Clock className="w-4 h-4" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <p className="text-xs font-heading font-bold leading-snug">{item.title}</p>
              <p className="text-[11px] opacity-85 mt-0.5 leading-relaxed">{item.body}</p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    dismiss(item.toastId);
                    navigate(item.actionUrl || '/tasks');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-black/10 dark:bg-white/10 hover:bg-black/15 dark:hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <span>Buka</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(item.toastId)}
                  className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => dismiss(item.toastId)}
              aria-label="Tutup notifikasi"
              className="p-1 rounded-lg opacity-65 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export default ReminderToastBanner;

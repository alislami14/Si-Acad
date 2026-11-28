import { useState, useRef, useEffect } from 'react';
import {
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
  Upload,
  Move,
  Check,
  RefreshCw,
} from 'lucide-react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';

interface AvatarEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (dataUrl: string) => Promise<void>;
  initialImageSrc?: string | null;
}

const PREVIEW_SIZE = 240;
const OUTPUT_SIZE = 256;

export const AvatarEditorModal = ({
  isOpen,
  onClose,
  onSave,
  initialImageSrc,
}: AvatarEditorModalProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [imageSrc, setImageSrc] = useState<string | null>(initialImageSrc || null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0); // degrees
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number }>({
    x: 0,
    y: 0,
    origX: 0,
    origY: 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setImageSrc(initialImageSrc || null);
      setZoom(1);
      setRotation(0);
      setOffset({ x: 0, y: 0 });
      setError(null);
    }
  }, [isOpen, initialImageSrc]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('Harap pilih file gambar (JPG, PNG, atau WebP).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError('Ukuran gambar maksimal 10 MB.');
      return;
    }

    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
        setZoom(1);
        setRotation(0);
        setOffset({ x: 0, y: 0 });
      }
    };
    reader.readAsDataURL(file);
    // Reset input value so same file can be re-selected
    e.target.value = '';
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    imgRef.current = img;
    setNaturalSize({
      w: img.naturalWidth || 1,
      h: img.naturalHeight || 1,
    });
  };

  // Base scale so the shorter side fills the circular frame at zoom = 1
  const baseScale = Math.max(
    PREVIEW_SIZE / Math.max(1, naturalSize.w),
    PREVIEW_SIZE / Math.max(1, naturalSize.h)
  );

  // Pointer drag handlers (works smoothly on both mouse and touch screens)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imageSrc) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset({
      x: dragStartRef.current.origX + dx,
      y: dragStartRef.current.origY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setIsDragging(false);
  };

  const handleRotateStep = (delta: number) => {
    setRotation((prev) => {
      const next = prev + delta;
      // Keep within -360..360 nicely
      if (next > 180) return next - 360;
      if (next <= -180) return next + 360;
      return next;
    });
  };

  const handleResetTransform = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  const handleSave = async () => {
    if (!imageSrc || !imgRef.current) {
      setError('Pilih foto terlebih dahulu.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas tidak didukung.');

      const ratio = OUTPUT_SIZE / PREVIEW_SIZE;
      const effectiveScale = baseScale * zoom * ratio;

      ctx.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

      // Clip to circle
      ctx.save();
      ctx.beginPath();
      ctx.arc(OUTPUT_SIZE / 2, OUTPUT_SIZE / 2, OUTPUT_SIZE / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      // Apply exact same transform as preview
      ctx.translate(OUTPUT_SIZE / 2 + offset.x * ratio, OUTPUT_SIZE / 2 + offset.y * ratio);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(effectiveScale, effectiveScale);

      const img = imgRef.current;
      ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2, naturalSize.w, naturalSize.h);
      ctx.restore();

      // Export compressed WebP (fallback JPEG if browser doesn't encode WebP)
      let dataUrl = canvas.toDataURL('image/webp', 0.85);
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      }

      await onSave(dataUrl);
      onClose();
    } catch (err) {
      console.error('Gagal memproses avatar:', err);
      setError('Gagal memproses gambar. Coba pilih file gambar lain.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Atur Foto Profil (Avatar)" size="md">
      <div className="space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Interactive Circular Crop & Pan Viewport */}
        <div className="flex flex-col items-center gap-3">
          {imageSrc ? (
            <>
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
                className={`relative rounded-2xl overflow-hidden bg-gray-900 select-none touch-none border border-gray-700 ${
                  isDragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                {/* Transformed Image */}
                <img
                  src={imageSrc}
                  alt="Preview Avatar"
                  onLoad={handleImageLoad}
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: `${naturalSize.w}px`,
                    height: `${naturalSize.h}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${
                      baseScale * zoom
                    })`,
                    transformOrigin: 'center center',
                  }}
                />

                {/* Circular Mask Vignette Overlay */}
                <div
                  className="pointer-events-none absolute inset-0 rounded-full"
                  style={{
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                    border: '2px solid rgba(255, 255, 255, 0.8)',
                  }}
                />
              </div>

              <p className="text-[11px] text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                <Move className="w-3.5 h-3.5 text-[#7C9A76]" />
                <span>Geser foto di dalam lingkaran untuk mengatur posisi tangkapan</span>
              </p>
            </>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
              className="rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-[#7C9A76] dark:hover:border-[#7C9A76] bg-gray-50 dark:bg-[#161E16] flex flex-col items-center justify-center gap-2 text-gray-500 dark:text-gray-400 transition-colors cursor-pointer"
            >
              <Upload className="w-8 h-8 text-[#7C9A76]" />
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                Pilih Foto dari Perangkat
              </span>
              <span className="text-[10px] text-gray-400">JPG, PNG, atau WebP (maks. 10 MB)</span>
            </button>
          )}
        </div>

        {/* Controls: Zoom, Rotate, & Change File */}
        {imageSrc && (
          <div className="p-3.5 rounded-2xl bg-gray-50 dark:bg-[#161E16] border border-gray-200/80 dark:border-gray-800 space-y-3">
            {/* Zoom Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                <span className="flex items-center gap-1.5">
                  <ZoomIn className="w-3.5 h-3.5 text-[#7C9A76]" /> Perbesar / Zoom
                </span>
                <span className="font-mono text-[#7C9A76]">{zoom.toFixed(2)}x</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, +(z - 0.15).toFixed(2)))}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#1E271E] border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-[#7C9A76] cursor-pointer"
                  title="Perkecil"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min="1"
                  max="3"
                  step="0.05"
                  value={zoom}
                  onChange={(e) => setZoom(parseFloat(e.target.value))}
                  className="flex-1 accent-[#7C9A76] cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#1E271E] border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-[#7C9A76] cursor-pointer"
                  title="Perbesar"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Rotation Controls */}
            <div className="space-y-1.5 pt-1 border-t border-gray-200/70 dark:border-gray-800">
              <div className="flex items-center justify-between text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                <span className="flex items-center gap-1.5">
                  <RotateCw className="w-3.5 h-3.5 text-[#7C9A76]" /> Rotasi Gambar
                </span>
                <span className="font-mono text-[#7C9A76]">{rotation}°</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRotateStep(-90)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1E271E] border border-gray-200 dark:border-gray-700 text-[11px] font-medium text-gray-700 dark:text-gray-200 hover:border-[#7C9A76] cursor-pointer"
                  title="Putar Kiri 90°"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> -90°
                </button>

                <input
                  type="range"
                  min="-180"
                  max="180"
                  step="1"
                  value={rotation}
                  onChange={(e) => setRotation(parseInt(e.target.value, 10))}
                  className="flex-1 accent-[#7C9A76] cursor-pointer"
                />

                <button
                  type="button"
                  onClick={() => handleRotateStep(90)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1E271E] border border-gray-200 dark:border-gray-700 text-[11px] font-medium text-gray-700 dark:text-gray-200 hover:border-[#7C9A76] cursor-pointer"
                  title="Putar Kanan 90°"
                >
                  +90° <RotateCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Replace / Reset Row */}
            <div className="flex items-center justify-between pt-2 border-t border-gray-200/70 dark:border-gray-800">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7C9A76] hover:underline cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Ganti Foto Lain</span>
              </button>

              <button
                type="button"
                onClick={handleResetTransform}
                className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reset Posisi</span>
              </button>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
          <Button type="button" variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            onClick={handleSave}
            loading={saving}
            disabled={!imageSrc}
            icon={<Check className="w-4 h-4" />}
          >
            Simpan Foto Profil
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default AvatarEditorModal;

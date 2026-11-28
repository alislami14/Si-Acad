import { useState } from 'react';

interface AvatarProps {
  src?: string | null;
  name?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-14 w-14 text-lg',
  xl: 'h-20 w-20 text-2xl',
};

export const Avatar = ({ src, name, size = 'md', className = '' }: AvatarProps) => {
  const [imgError, setImgError] = useState(false);

  const initial = name?.trim() ? name.trim()[0].toUpperCase() : 'M';
  const showImage = Boolean(src && src.trim().length > 0 && !imgError);

  return (
    <div
      className={`rounded-full overflow-hidden shrink-0 flex items-center justify-center font-bold select-none bg-[#E6EDE5] dark:bg-[#243024] text-[#4D6449] dark:text-[#A8C5A0] border border-[#7C9A76]/25 ${SIZE_CLASSES[size]} ${className}`}
    >
      {showImage ? (
        <img
          src={src!}
          alt={name || 'Avatar'}
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
};

export default Avatar;

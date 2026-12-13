import React, { useState } from 'react';

interface AvatarProps {
  name: string;
  initials: string;
  avatarUrl?: string;
  accentTone?: string;
  isOnline?: boolean;
  hasUnseenMoment?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

const SIZE_CLASSES = {
  xs: 'w-8 h-8 text-[11px]',
  sm: 'w-10 h-10 text-xs',
  md: 'w-12 h-12 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  initials,
  avatarUrl,
  accentTone = 'bg-[#17354A] text-[#7BE3DC]',
  isOnline = false,
  hasUnseenMoment = false,
  size = 'md',
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="relative inline-flex shrink-0">
      <div
        className={`rounded-full p-[2px] ${
          hasUnseenMoment ? 'shush-brand-gradient' : ''
        }`}
      >
        <div
          className={`relative rounded-full overflow-hidden flex items-center justify-center font-display font-semibold select-none ${SIZE_CLASSES[size]} ${accentTone} ${
            hasUnseenMoment ? 'ring-2 ring-[var(--shush-bg)]' : ''
          }`}
        >
          {avatarUrl && !imgError ? (
            <img
              src={avatarUrl}
              alt={name}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span>{initials}</span>
          )}
        </div>
      </div>
      {isOnline && (
        <span
          aria-label="Active"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[var(--shush-secondary)] border-2 border-[var(--shush-bg)]"
        />
      )}
    </div>
  );
};

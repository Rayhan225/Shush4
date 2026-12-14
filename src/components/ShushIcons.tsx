import React from 'react';

export interface ShushIconProps {
  className?: string;
  active?: boolean;
}

// Bespoke Shush UI Icon Suite — rounded organic squircle geometry echoing the Shush speech-keyhole icon

export const ShushChatsIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5', active = false }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M5 10.6C5 6.95 8.13 4 12 4C15.87 4 19 6.95 19 10.6C19 14.25 15.87 17.2 12 17.2C10.95 17.2 9.95 16.98 9.05 16.6L6.1 18.75C5.65 19.08 5.05 18.7 5.15 18.15L5.65 15.3C5.23 14 5 12.35 5 10.6Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.2 : 0}
      stroke="currentColor"
      strokeWidth={active ? 2.15 : 1.85}
      strokeLinejoin="round"
    />
    <circle cx="12" cy="9.4" r="1.25" fill="currentColor" />
    <path d="M10.1 13H13.9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const ShushCallsIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5', active = false }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M6.4 4.8C7.1 4.2 8.2 4.3 8.7 5.1L10.3 7.6C10.7 8.3 10.5 9.2 9.9 9.7L8.9 10.5C9.7 12.3 11.7 14.3 13.5 15.1L14.3 14.1C14.8 13.5 15.7 13.3 16.4 13.7L18.9 15.3C19.7 15.8 19.8 16.9 19.2 17.6L18.1 18.8C17.2 19.8 15.8 20.1 14.5 19.6C9.6 17.8 6.2 14.4 4.4 9.5C3.9 8.2 4.2 6.8 5.2 5.9L6.4 4.8Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.2 : 0}
      stroke="currentColor"
      strokeWidth={active ? 2.1 : 1.85}
      strokeLinejoin="round"
    />
    <path
      d="M14.5 5.2C16.7 5.8 18.2 7.3 18.8 9.5"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

export const ShushMomentsIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5', active = false }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect
      x="3.5"
      y="5.5"
      width="17"
      height="13.5"
      rx="4.2"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.2 : 0}
      stroke="currentColor"
      strokeWidth={active ? 2.1 : 1.85}
    />
    <path d="M8.5 5.5L9.7 3.8H14.3L15.5 5.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="12" cy="12.3" r="3.1" stroke="currentColor" strokeWidth={active ? 2.1 : 1.85} />
    <circle cx="17.1" cy="8.7" r="0.9" fill="currentColor" />
  </svg>
);

export const ShushSettingsIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5', active = false }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 4.2L18.5 7.9V15.5L12 19.2L5.5 15.5V7.9L12 4.2Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.2 : 0}
      stroke="currentColor"
      strokeWidth={active ? 2.1 : 1.85}
      strokeLinejoin="round"
    />
    <circle cx="12" cy="11.7" r="2.7" stroke="currentColor" strokeWidth={active ? 2.1 : 1.85} />
  </svg>
);

export const ShushLockIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect x="5" y="10.5" width="14" height="9.8" rx="3.2" stroke="currentColor" strokeWidth="1.9" />
    <path d="M8.2 10.5V7.8C8.2 5.7 9.9 4 12 4C14.1 4 15.8 5.7 15.8 7.8V10.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    <circle cx="12" cy="14.6" r="1.25" fill="currentColor" />
    <path d="M12 15.8V17.4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const ShushSendIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M4.6 5.4L19.8 11.4C20.4 11.65 20.4 12.35 19.8 12.6L4.6 18.6C4 18.85 3.45 18.25 3.7 17.65L5.8 12.6L12.6 12L5.8 11.4L3.7 6.35C3.45 5.75 4 5.15 4.6 5.4Z"
      fill="currentColor"
    />
  </svg>
);

export const ShushMicIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect x="8.7" y="3.8" width="6.6" height="10.6" rx="3.3" stroke="currentColor" strokeWidth="1.9" />
    <path d="M5.8 11.2C5.8 14.6 8.58 17.4 12 17.4C15.42 17.4 18.2 14.6 18.2 11.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    <path d="M12 17.4V20.5M9.2 20.5H14.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const ShushVideoIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect x="3.5" y="6.5" width="12.5" height="11" rx="3" stroke="currentColor" strokeWidth="1.9" />
    <path d="M16 10.2L20 7.7C20.45 7.42 21 7.74 21 8.27V15.73C21 16.26 20.45 16.58 20 16.3L16 13.8" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
  </svg>
);

export const ShushUserAddIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="9.5" cy="8.2" r="3.4" stroke="currentColor" strokeWidth="1.9" />
    <path d="M3.8 19C4.4 15.8 6.7 14.2 9.5 14.2C12.3 14.2 14.6 15.8 15.2 19" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    <path d="M18.2 8.2V13.8M15.4 11H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const ShushSearchIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="10.8" cy="10.8" r="6.2" stroke="currentColor" strokeWidth="1.9" />
    <path d="M15.6 15.6L19.8 19.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const ShushFaceIdIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M4 8V6.2C4 4.98 4.98 4 6.2 4H8M16 4H17.8C19.02 4 20 4.98 20 6.2V8M20 16V17.8C20 19.02 19.02 20 17.8 20H16M8 20H6.2C4.98 20 4 19.02 4 17.8V16" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    <circle cx="9.2" cy="10.2" r="1" fill="currentColor" />
    <circle cx="14.8" cy="10.2" r="1" fill="currentColor" />
    <path d="M12 9.6V12.8H11.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M9.3 15.2C10.1 16.1 11 16.5 12 16.5C13 16.5 13.9 16.1 14.7 15.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const ShushFingerprintIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M6.5 9.2C7.4 6.6 9.5 5 12 5C14.5 5 16.6 6.6 17.5 9.2" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    <path d="M5.2 13.5C5.2 9.7 8.2 7.8 12 7.8C15.8 7.8 18.8 9.7 18.8 13.5C18.8 15.4 18.2 17.1 17.2 18.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    <path d="M8.5 19.3C7.9 17.7 7.8 15.8 7.8 13.6C7.8 11.4 9.7 10.4 12 10.4C14.3 10.4 16.2 11.4 16.2 13.6C16.2 15.5 15.7 17.5 14.6 19.3" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
    <path d="M12 13.2C12 15.5 11.8 17.6 11.2 19.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
  </svg>
);

export const ShushAcousticIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M4 12V12.01M8 8.5V15.5M12 5.5V18.5M16 8.5V15.5M20 12V12.01" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
  </svg>
);

export const ShushBatteryLeafIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect x="3.5" y="7" width="15.5" height="10" rx="2.6" stroke="currentColor" strokeWidth="1.9" />
    <path d="M20.5 10.2V13.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    <path d="M11.6 9.3L9.4 12.2H11.5L10.8 14.7L13.1 11.8H11L11.6 9.3Z" fill="currentColor" />
  </svg>
);

export const ShushShareIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M12 4.5V14.5M12 4.5L8.2 8.2M12 4.5L15.8 8.2" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5.5 13.5V17.2C5.5 18.4 6.5 19.4 7.7 19.4H16.3C17.5 19.4 18.5 18.4 18.5 17.2V13.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const ShushPaletteIcon: React.FC<ShushIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M12 3.8C7.4 3.8 3.8 7.3 3.8 11.7C3.8 16.1 7.4 19.8 11.6 19.8H13C14.3 19.8 15.1 18.7 14.7 17.5C14.4 16.6 15.1 15.7 16 15.7H17.3C19.1 15.7 20.4 14.2 20.2 12.3C19.8 7.5 16.3 3.8 12 3.8Z" stroke="currentColor" strokeWidth="1.85" />
    <circle cx="8.3" cy="10.4" r="1.15" fill="currentColor" />
    <circle cx="11.5" cy="7.9" r="1.15" fill="currentColor" />
    <circle cx="15.4" cy="9.4" r="1.15" fill="currentColor" />
  </svg>
);

export const ShushPhoneIcon = ShushCallsIcon;
export const ShushVoiceIcon = ShushMicIcon;


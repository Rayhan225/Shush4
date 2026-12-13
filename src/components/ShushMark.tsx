import React, { useId } from 'react';

// App drawer / launcher icon asset (used exclusively for Android home-screen / manifest launcher icon)
export const SHUSH_LAUNCHER_ICON_URL =
  '/assets/aistudio/1796811451610_jpg-Photoroom-Picsart-AiImageEnhancer_1__ee5e8d0f.png';

interface ShushMarkProps {
  className?: string;
  monochrome?: boolean;
}

// Bespoke vector Shush UI emblem built purely with crisp geometric lines & theme-harmonized gradients
export const ShushMark: React.FC<ShushMarkProps> = ({
  className = 'w-8 h-8',
  monochrome = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `shush-bg-${uid}`;
  const strokeId = `shush-stroke-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={`select-none shrink-0 ${className}`}
      aria-label="Shush"
      role="img"
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--shush-mark-bg-from, #0E7C7B)" />
          <stop offset="52%" stopColor="var(--shush-mark-bg-mid, #122B4A)" />
          <stop offset="100%" stopColor="var(--shush-mark-bg-to, #1F1946)" />
        </linearGradient>
        <linearGradient id={strokeId} x1="14" y1="16" x2="52" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--shush-grad-from, #FF4E62)" />
          <stop offset="52%" stopColor="var(--shush-accent, #FF6B3D)" />
          <stop offset="100%" stopColor="var(--shush-grad-to, #FF9500)" />
        </linearGradient>
      </defs>

      {!monochrome && (
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="16"
          fill={`url(#${bgId})`}
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="1.2"
        />
      )}

      {/* Hand-crafted rounded speech contour line */}
      <path
        d="M15 30.2C15 21.6 22.3 15 32 15C41.7 15 49 21.6 49 30.2C49 38.8 41.7 45.4 32 45.4C29.5 45.4 27.1 44.9 25 44.1L17.4 49.6C16.2 50.4 14.7 49.4 15 48L16.3 41.2C15.5 38 15 34.2 15 30.2Z"
        stroke={monochrome ? 'currentColor' : `url(#${strokeId})`}
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp geometric keyhole + quiet bar */}
      <circle
        cx="32"
        cy="27.2"
        r="2.9"
        fill={monochrome ? 'currentColor' : 'var(--shush-mark-inner, #FFFFFF)'}
      />
      <path
        d="M30.8 29.2L30.2 32.8H33.8L33.2 29.2Z"
        fill={monochrome ? 'currentColor' : 'var(--shush-mark-inner, #FFFFFF)'}
      />
      <path
        d="M27.2 37.2H36.8"
        stroke={monochrome ? 'currentColor' : 'var(--shush-mark-inner, #FFFFFF)'}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
};

import React, { useState } from 'react';
import type { ChatFontSize, ChatWallpaperId, DisappearingTimerSec } from '../types/shush';

export interface RichToken {
  type: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'spoiler' | 'link';
  value: string;
  href?: string;
}

const TOKEN_REGEX =
  /(https?:\/\/[^\s<>()]+|www\.[^\s<>()]+|\|\|[^|]+?\|\||`[^`]+?`|\*\*[^*]+?\*\*|~~[^~]+?~~|\*[^*\n]+?\*)/g;

export function parseRichText(input: string): RichToken[] {
  if (!input) return [];
  const tokens: RichToken[] = [];
  let lastIndex = 0;

  TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('www.')) {
      // Strip trailing punctuation like . , ! ? ) from URLs
      const cleaned = raw.replace(/[.,!?;:)\]]+$/, '');
      const trailing = raw.slice(cleaned.length);
      const href = cleaned.startsWith('www.') ? `https://${cleaned}` : cleaned;
      tokens.push({ type: 'link', value: cleaned, href });
      if (trailing) tokens.push({ type: 'text', value: trailing });
    } else if (raw.startsWith('||') && raw.endsWith('||') && raw.length > 4) {
      tokens.push({ type: 'spoiler', value: raw.slice(2, -2) });
    } else if (raw.startsWith('`') && raw.endsWith('`') && raw.length > 2) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**') && raw.length > 4) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('~~') && raw.endsWith('~~') && raw.length > 4) {
      tokens.push({ type: 'strike', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*') && raw.length > 2) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return tokens;
}

export function extractLinksFromText(input: string): string[] {
  if (!input) return [];
  return parseRichText(input)
    .filter((t) => t.type === 'link' && t.href)
    .map((t) => t.href!);
}

export function getUrlHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Deletes the last visual grapheme cluster (handles ZWJ emojis like 👨‍👩‍👧‍👦, flags, skin tones).
 */
export function deleteLastGrapheme(text: string): string {
  if (!text) return '';
  try {
    const IntlAny = Intl as unknown as {
      Segmenter?: new (
        locales?: string,
        opts?: { granularity: 'grapheme' }
      ) => { segment: (s: string) => Iterable<{ segment: string }> };
    };
    if (IntlAny.Segmenter) {
      const seg = new IntlAny.Segmenter('en', { granularity: 'grapheme' });
      const parts = Array.from(seg.segment(text), (s) => s.segment);
      parts.pop();
      return parts.join('');
    }
  } catch {
    // Fallback below
  }
  const arr = Array.from(text);
  arr.pop();
  return arr.join('');
}

const SpoilerSpan: React.FC<{ value: string; isMine: boolean }> = ({ value, isMine }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((v) => !v);
      }}
      title={revealed ? 'Tap to hide spoiler' : 'Tap to reveal spoiler'}
      className={`inline px-1.5 py-0.5 rounded-md transition-all align-baseline text-left ${
        revealed
          ? isMine
            ? 'bg-black/15 text-current'
            : 'bg-white/10 text-current'
          : isMine
            ? 'bg-black/35 text-transparent select-none blur-[5px]'
            : 'bg-white/25 text-transparent select-none blur-[5px]'
      }`}
    >
      {value}
    </button>
  );
};

interface RichMessageTextProps {
  text: string;
  isMine: boolean;
  onLinkPress?: (url: string) => void;
  className?: string;
}

export const RichMessageText: React.FC<RichMessageTextProps> = ({
  text,
  isMine,
  onLinkPress,
  className = '',
}) => {
  const tokens = parseRichText(text);
  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {tokens.map((tok, i) => {
        if (tok.type === 'bold') {
          return (
            <strong key={i} className="font-bold">
              {tok.value}
            </strong>
          );
        }
        if (tok.type === 'italic') {
          return (
            <em key={i} className="italic">
              {tok.value}
            </em>
          );
        }
        if (tok.type === 'strike') {
          return (
            <del key={i} className="line-through opacity-80">
              {tok.value}
            </del>
          );
        }
        if (tok.type === 'code') {
          return (
            <code
              key={i}
              className={`font-mono text-[0.9em] px-1.5 py-0.5 rounded-md ${
                isMine ? 'bg-black/20' : 'bg-white/10'
              }`}
            >
              {tok.value}
            </code>
          );
        }
        if (tok.type === 'spoiler') {
          return <SpoilerSpan key={i} value={tok.value} isMine={isMine} />;
        }
        if (tok.type === 'link' && tok.href) {
          return (
            <button
              key={i}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLinkPress?.(tok.href!);
              }}
              className={`underline underline-offset-2 decoration-1 font-medium text-left break-all ${
                isMine ? 'text-current opacity-95' : 'text-[var(--shush-accent)]'
              }`}
            >
              {tok.value}
            </button>
          );
        }
        return <React.Fragment key={i}>{tok.value}</React.Fragment>;
      })}
    </span>
  );
};

export function formatDaySeparator(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) {
    return d.toLocaleDateString([], { weekday: 'long' });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function isDifferentCalendarDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() !== db.getFullYear() ||
    da.getMonth() !== db.getMonth() ||
    da.getDate() !== db.getDate()
  );
}

export function formatDisappearingLabel(sec?: DisappearingTimerSec): string {
  if (!sec) return 'Off';
  if (sec === 300) return '5 min';
  if (sec === 3600) return '1 hour';
  if (sec === 86400) return '24 hours';
  if (sec === 604800) return '7 days';
  return `${sec}s`;
}

export function getChatFontClass(size?: ChatFontSize): string {
  if (size === 'sm') return 'text-[13.5px] leading-[1.42]';
  if (size === 'lg') return 'text-[16.5px] leading-[1.5]';
  return 'text-[14.5px] leading-[1.45]';
}

export const CHAT_WALLPAPERS: {
  id: ChatWallpaperId;
  label: string;
  previewBg: string;
}[] = [
  { id: 'none', label: 'Default', previewBg: 'var(--shush-bg)' },
  {
    id: 'dusk-grid',
    label: 'Subtle Grid',
    previewBg:
      'radial-gradient(circle at 20% 20%, rgba(45,212,191,0.12), transparent 55%), linear-gradient(180deg, #091321 0%, #060B14 100%)',
  },
  {
    id: 'aurora-mesh',
    label: 'Aurora Glow',
    previewBg:
      'radial-gradient(circle at 15% 15%, rgba(56,189,248,0.18), transparent 45%), radial-gradient(circle at 85% 80%, rgba(168,85,247,0.16), transparent 50%), #070E18',
  },
  {
    id: 'midnight-topo',
    label: 'Midnight Slate',
    previewBg:
      'radial-gradient(circle at 50% 0%, rgba(148,163,184,0.14), transparent 60%), linear-gradient(160deg, #0D1420 0%, #05080F 100%)',
  },
  {
    id: 'warm-ember',
    label: 'Warm Dusk',
    previewBg:
      'radial-gradient(circle at 80% 15%, rgba(251,146,60,0.16), transparent 48%), radial-gradient(circle at 10% 85%, rgba(244,63,94,0.13), transparent 52%), #110B10',
  },
  {
    id: 'botanical-dots',
    label: 'Deep Forest',
    previewBg:
      'radial-gradient(circle at 30% 20%, rgba(52,211,153,0.15), transparent 50%), linear-gradient(180deg, #071614 0%, #040B0A 100%)',
  },
];

export function getWallpaperCss(
  wallpaper?: ChatWallpaperId,
  customUrl?: string
): React.CSSProperties | undefined {
  if (!wallpaper || wallpaper === 'none') return undefined;
  if (wallpaper === 'custom' && customUrl) {
    return {
      backgroundImage: `linear-gradient(rgba(5, 10, 18, 0.56), rgba(5, 10, 18, 0.56)), url(${customUrl})`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  const found = CHAT_WALLPAPERS.find((w) => w.id === wallpaper);
  if (!found) return undefined;
  if (wallpaper === 'dusk-grid') {
    return {
      backgroundImage: `radial-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), ${found.previewBg}`,
      backgroundSize: '22px 22px, 100% 100%',
    };
  }
  return { background: found.previewBg };
}

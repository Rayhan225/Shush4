import type { AppSettings, Contact, ThemeId } from '../types/shush';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'shush-dusk',
  lockOnLeave: false,
  leaveLockDelaySeconds: 30,
  fingerprintEnabled: true,
  biometricPreference: 'auto',
  privacyScreenOnSwitch: true,
  showActiveStatus: true,
  showLastSeen: true,
  readReceipts: true,
  typingIndicators: true,
  momentSeenReceipts: true,
  batterySaverMode: 'auto',
  bandwidthSaverMode: 'auto',
  mediaDownloadPreference: 'ask',
  autoDownloadHd: false,
  dataSaverCalls: false,
  hapticsEnabled: true,
  pingSoundEnabled: true,
};

const VALID_THEMES = new Set<ThemeId>([
  'shush-dusk',
  'pure-black',
  'pure-crimson',
  'pure-cobalt',
  'pure-emerald',
  'pure-violet',
  'pure-amber',
  'shush-daylight',
  'ocean-teal',
  'twilight-indigo',
]);

export function normalizeSettings(partial?: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(partial || {}) };
  const rawTheme = String(merged.theme || 'shush-dusk');
  if (rawTheme === 'dark') merged.theme = 'shush-dusk';
  else if (rawTheme === 'light') merged.theme = 'shush-daylight';
  else if (rawTheme === 'oled-obsidian') merged.theme = 'pure-black';
  else if (!VALID_THEMES.has(rawTheme as ThemeId)) merged.theme = 'shush-dusk';
  return merged;
}

export function getContactDisplayName(contact?: Pick<Contact, 'displayName' | 'nickname'> | null): string {
  if (!contact) return 'Contact';
  const nick = contact.nickname?.trim();
  return nick && nick.length > 0 ? nick : contact.displayName;
}

export const AVATAR_TONES = [
  'bg-[#17354A] text-[#7BE3DC]',
  'bg-[#2C1E38] text-[#FF9E8A]',
  'bg-[#133238] text-[#6EE7DE]',
  'bg-[#35231D] text-[#FFB870]',
  'bg-[#1D2542] text-[#A5B4FC]',
] as const;

export function pickToneForString(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

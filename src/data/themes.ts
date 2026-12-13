import type { ThemeId } from '../types/shush';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  subtitle: string;
  category: 'signature' | 'pure';
  isDark: boolean;
  themeColor: string;
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
  swatchSecondary: string;
}

export const SHUSH_THEMES: ThemeOption[] = [
  {
    id: 'shush-dusk',
    name: 'Shush Dusk',
    subtitle: 'Signature ocean & coral',
    category: 'signature',
    isDark: true,
    themeColor: '#09121E',
    swatchBg: '#09121E',
    swatchSurface: '#14263C',
    swatchAccent: '#FF6B3D',
    swatchSecondary: '#14B8A6',
  },
  {
    id: 'pure-black',
    name: 'Pure Black',
    subtitle: 'True #000 AMOLED saver',
    category: 'pure',
    isDark: true,
    themeColor: '#000000',
    swatchBg: '#000000',
    swatchSurface: '#0B0B0C',
    swatchAccent: '#FFFFFF',
    swatchSecondary: '#A1A1AA',
  },
  {
    id: 'pure-crimson',
    name: 'Pure Crimson',
    subtitle: 'Bold pure red',
    category: 'pure',
    isDark: true,
    themeColor: '#090304',
    swatchBg: '#090304',
    swatchSurface: '#17080A',
    swatchAccent: '#EF4444',
    swatchSecondary: '#FB7185',
  },
  {
    id: 'pure-cobalt',
    name: 'Pure Cobalt',
    subtitle: 'Crisp electric blue',
    category: 'pure',
    isDark: true,
    themeColor: '#030816',
    swatchBg: '#030816',
    swatchSurface: '#0A1633',
    swatchAccent: '#3B82F6',
    swatchSecondary: '#60A5FA',
  },
  {
    id: 'pure-emerald',
    name: 'Pure Emerald',
    subtitle: 'Clean vivid green',
    category: 'pure',
    isDark: true,
    themeColor: '#020F0A',
    swatchBg: '#020F0A',
    swatchSurface: '#072218',
    swatchAccent: '#10B981',
    swatchSecondary: '#34D399',
  },
  {
    id: 'pure-violet',
    name: 'Pure Violet',
    subtitle: 'Deep solid violet',
    category: 'pure',
    isDark: true,
    themeColor: '#0A0514',
    swatchBg: '#0A0514',
    swatchSurface: '#180E2E',
    swatchAccent: '#8B5CF6',
    swatchSecondary: '#C084FC',
  },
  {
    id: 'pure-amber',
    name: 'Pure Amber',
    subtitle: 'Warm solid gold',
    category: 'pure',
    isDark: true,
    themeColor: '#100A02',
    swatchBg: '#100A02',
    swatchSurface: '#211505',
    swatchAccent: '#F59E0B',
    swatchSecondary: '#FBBF24',
  },
  {
    id: 'shush-daylight',
    name: 'Daylight',
    subtitle: 'Crisp coastal light',
    category: 'signature',
    isDark: false,
    themeColor: '#F5F8FC',
    swatchBg: '#F5F8FC',
    swatchSurface: '#FFFFFF',
    swatchAccent: '#E85432',
    swatchSecondary: '#0D9488',
  },
  {
    id: 'ocean-teal',
    name: 'Ocean Teal',
    subtitle: 'Deep sea glass',
    category: 'signature',
    isDark: true,
    themeColor: '#061619',
    swatchBg: '#061619',
    swatchSurface: '#122E34',
    swatchAccent: '#1DD1C1',
    swatchSecondary: '#38BDF8',
  },
  {
    id: 'twilight-indigo',
    name: 'Twilight',
    subtitle: 'Indigo & rose coral',
    category: 'signature',
    isDark: true,
    themeColor: '#0E0D22',
    swatchBg: '#0E0D22',
    swatchSurface: '#1F1C40',
    swatchAccent: '#FF5A6E',
    swatchSecondary: '#38BDF8',
  },
];

export function resolveThemeOption(id?: string): ThemeOption {
  if (id === 'dark') return SHUSH_THEMES[0];
  if (id === 'light') return SHUSH_THEMES.find((t) => t.id === 'shush-daylight') || SHUSH_THEMES[0];
  if (id === 'oled-obsidian') return SHUSH_THEMES.find((t) => t.id === 'pure-black') || SHUSH_THEMES[0];
  return SHUSH_THEMES.find((t) => t.id === id) || SHUSH_THEMES[0];
}

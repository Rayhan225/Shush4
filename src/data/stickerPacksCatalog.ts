import type { StickerPack } from '../types/shush';

function svgToDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg.trim());
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

function makeBadgeSticker(
  id: string,
  label: string,
  emoji: string,
  caption: string,
  bg: string,
  border: string,
  textColor: string
) {
  return {
    id,
    label,
    dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
      <rect x="16" y="16" width="168" height="168" rx="44" fill="${bg}" stroke="${border}" stroke-width="8"/>
      <text x="100" y="108" text-anchor="middle" font-size="76">${emoji}</text>
      <rect x="30" y="138" width="140" height="34" rx="17" fill="${border}"/>
      <text x="100" y="161" text-anchor="middle" fill="${textColor}" font-family="sans-serif" font-weight="800" font-size="18">${caption}</text>
    </svg>`),
  };
}

export interface StickerPackSummary {
  id: string;
  name: string;
  author: string;
  category: string;
  count: number;
  previewDataUrl: string;
  sizeKb: number;
  animated?: boolean;
  searchQuery?: string;
}

export interface OnlineAnimatedPackDef {
  id: string;
  name: string;
  author: string;
  category: string;
  searchQuery: string;
  previewEmoji: string;
  previewBg: string;
  previewAccent: string;
}

export const WHATSAPP_ONLINE_ANIMATED_PACKS: OnlineAnimatedPackDef[] = [
  {
    id: 'wa-bubu-dudu',
    name: 'Bubu & Dudu',
    author: 'Trending Pack',
    category: 'Cute',
    searchQuery: 'bubu dudu',
    previewEmoji: '🐻',
    previewBg: '#231915',
    previewAccent: '#F59E0B',
  },
  {
    id: 'wa-peach-goma',
    name: 'Peach & Goma',
    author: 'Trending Pack',
    category: 'Cute',
    searchQuery: 'peach goma cat',
    previewEmoji: '🍑',
    previewBg: '#2B1620',
    previewAccent: '#FB7185',
  },
  {
    id: 'wa-milk-mocha',
    name: 'Milk & Mocha',
    author: 'Trending Pack',
    category: 'Love',
    searchQuery: 'milk mocha bear',
    previewEmoji: '🧸',
    previewBg: '#211A14',
    previewAccent: '#FBBF24',
  },
  {
    id: 'wa-cute-cats',
    name: 'Cute Cats & Kittens',
    author: 'Trending Pack',
    category: 'Animals',
    searchQuery: 'cute cat meme',
    previewEmoji: '🐱',
    previewBg: '#192231',
    previewAccent: '#38BDF8',
  },
  {
    id: 'wa-love-hearts',
    name: 'Love & Romance',
    author: 'Trending Pack',
    category: 'Love',
    searchQuery: 'love heart kiss hug',
    previewEmoji: '❤️',
    previewBg: '#2E111B',
    previewAccent: '#F43F5E',
  },
  {
    id: 'wa-funny-memes',
    name: 'Reactions & Memes',
    author: 'Trending Pack',
    category: 'Funny',
    searchQuery: 'funny reaction meme laugh',
    previewEmoji: '😂',
    previewBg: '#1E1B2E',
    previewAccent: '#A855F7',
  },
  {
    id: 'wa-cuppy-vibes',
    name: 'Cuppy Coffee',
    author: 'WhatsApp Classics',
    category: 'Daily',
    searchQuery: 'coffee cup cute happy',
    previewEmoji: '☕',
    previewBg: '#24180F',
    previewAccent: '#EA580C',
  },
  {
    id: 'wa-salty-moods',
    name: 'Salty & Dramatic',
    author: 'WhatsApp Classics',
    category: 'Funny',
    searchQuery: 'sarcastic eye roll angry cute',
    previewEmoji: '🙄',
    previewBg: '#181B24',
    previewAccent: '#60A5FA',
  },
  {
    id: 'wa-shiba-doge',
    name: 'Shiba & Pups',
    author: 'WhatsApp Classics',
    category: 'Animals',
    searchQuery: 'shiba inu dog cute',
    previewEmoji: '🐕',
    previewBg: '#261C12',
    previewAccent: '#F59E0B',
  },
  {
    id: 'wa-anime-chibi',
    name: 'Anime & Chibi',
    author: 'Trending Pack',
    category: 'Anime',
    searchQuery: 'anime chibi cute reaction',
    previewEmoji: '✨',
    previewBg: '#1B1430',
    previewAccent: '#C084FC',
  },
  {
    id: 'wa-greetings',
    name: 'Good Morning & Night',
    author: 'Daily Pack',
    category: 'Daily',
    searchQuery: 'good morning good night hello',
    previewEmoji: '☀️',
    previewBg: '#152536',
    previewAccent: '#FBBF24',
  },
  {
    id: 'wa-celebration',
    name: 'Birthday & Congrats',
    author: 'Daily Pack',
    category: 'Party',
    searchQuery: 'happy birthday congrats party',
    previewEmoji: '🎉',
    previewBg: '#142621',
    previewAccent: '#10B981',
  },
];

const PACK_DEFINITIONS: (StickerPack & { category: string })[] = [
  {
    id: 'shush-dusk-vibes',
    name: 'Shush Dusk',
    author: 'Shush Studio',
    category: 'Classics',
    stickers: [
      {
        id: 'sd-shush',
        label: 'Shush!',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF5E6A"/><stop offset="100%" stop-color="#FFA52B"/></linearGradient></defs>
          <rect x="16" y="20" width="168" height="136" rx="54" fill="#11283B" stroke="url(#g1)" stroke-width="12"/>
          <path d="M58 152 L48 182 L88 156" fill="#11283B" stroke="url(#g1)" stroke-width="10" stroke-linejoin="round"/>
          <circle cx="78" cy="76" r="9" fill="#F4F7FA"/><circle cx="122" cy="76" r="9" fill="#F4F7FA"/>
          <rect x="86" y="106" width="28" height="10" rx="5" fill="#FF7B54"/>
          <text x="100" y="194" text-anchor="middle" fill="#FFA52B" font-family="sans-serif" font-weight="800" font-size="18">SHUSH</text>
        </svg>`),
      },
      {
        id: 'sd-ping',
        label: 'Ping!',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <circle cx="100" cy="100" r="82" fill="none" stroke="#1E9696" stroke-width="5" stroke-dasharray="10 8"/>
          <circle cx="100" cy="100" r="56" fill="#11283B" stroke="#FF7B54" stroke-width="8"/>
          <path d="M106 64 L78 106 L98 106 L92 138 L124 94 L104 94 Z" fill="#FFA52B"/>
        </svg>`),
      },
      {
        id: 'sd-omw',
        label: 'On my way',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <rect x="16" y="42" width="168" height="116" rx="34" fill="#10293A" stroke="#1E9696" stroke-width="8"/>
          <path d="M44 102 H142 M122 80 L146 102 L122 124" fill="none" stroke="#FFA52B" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
          <text x="100" y="144" text-anchor="middle" fill="#E8F4F8" font-family="sans-serif" font-weight="800" font-size="22">OMW!</text>
        </svg>`),
      },
      {
        id: 'sd-heart',
        label: 'Sending love',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <defs><linearGradient id="gh" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF5E6A"/><stop offset="100%" stop-color="#FFA52B"/></linearGradient></defs>
          <path d="M100 166 C56 134 26 104 26 70 C26 44 46 28 70 28 C85 28 95 36 100 46 C105 36 115 28 130 28 C154 28 174 44 174 70 C174 104 144 134 100 166 Z" fill="url(#gh)"/>
          <circle cx="72" cy="64" r="10" fill="rgba(255,255,255,0.4)"/>
        </svg>`),
      },
      {
        id: 'sd-lock',
        label: 'Safe with me',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M64 88 V66 C64 44 80 30 100 30 C120 30 136 44 136 66 V88" fill="none" stroke="#1E9696" stroke-width="14" stroke-linecap="round"/>
          <rect x="44" y="84" width="112" height="86" rx="24" fill="#132D42" stroke="#FFA52B" stroke-width="9"/>
          <circle cx="100" cy="120" r="11" fill="#F4F7FA"/>
          <path d="M95 128 L105 128 L108 148 L92 148 Z" fill="#F4F7FA"/>
        </svg>`),
      },
      {
        id: 'sd-goodnight',
        label: 'Goodnight',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <circle cx="100" cy="100" r="82" fill="#0E2034" stroke="#6366F1" stroke-width="7"/>
          <path d="M114 48 A46 46 0 1 0 150 124 A36 36 0 1 1 114 48 Z" fill="#FFA52B"/>
          <circle cx="136" cy="62" r="5" fill="#F4F7FA"/><circle cx="152" cy="84" r="3.5" fill="#F4F7FA"/>
          <text x="100" y="164" text-anchor="middle" fill="#A5B4FC" font-family="sans-serif" font-weight="800" font-size="18">Zzz...</text>
        </svg>`),
      },
    ],
  },
  {
    id: 'minimal-cat',
    name: 'Minimal Cat',
    author: 'Shush Studio',
    category: 'Animals',
    stickers: [
      {
        id: 'mc-hi',
        label: 'Meow hi',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M44 82 L56 32 L88 64 H112 L144 32 L156 82 C164 102 162 154 100 158 C38 154 36 102 44 82 Z" fill="#1F2937" stroke="#F59E0B" stroke-width="8" stroke-linejoin="round"/>
          <circle cx="78" cy="104" r="7" fill="#F9FAFB"/><circle cx="122" cy="104" r="7" fill="#F9FAFB"/>
          <path d="M92 120 Q100 128 108 120" fill="none" stroke="#F59E0B" stroke-width="6" stroke-linecap="round"/>
          <text x="100" y="188" text-anchor="middle" fill="#F59E0B" font-family="sans-serif" font-weight="800" font-size="20">HI!</text>
        </svg>`),
      },
      {
        id: 'mc-sleepy',
        label: 'Nap time',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M44 92 L58 44 L88 72 H112 L142 44 L156 92 C164 114 160 162 100 164 C40 162 36 114 44 92 Z" fill="#1E293B" stroke="#38BDF8" stroke-width="8"/>
          <path d="M68 112 Q78 120 88 112 M112 112 Q122 120 132 112" fill="none" stroke="#E2E8F0" stroke-width="6" stroke-linecap="round"/>
          <text x="148" y="48" fill="#38BDF8" font-family="sans-serif" font-weight="800" font-size="22">zZ</text>
        </svg>`),
      },
      {
        id: 'mc-love',
        label: 'Purr',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M44 86 L56 36 L88 68 H112 L144 36 L156 86 C164 108 160 158 100 162 C40 158 36 108 44 86 Z" fill="#2A1624" stroke="#FB7185" stroke-width="8"/>
          <text x="76" y="114" text-anchor="middle" font-size="24">❤️</text>
          <text x="124" y="114" text-anchor="middle" font-size="24">❤️</text>
          <path d="M90 132 Q100 142 110 132" fill="none" stroke="#FB7185" stroke-width="6" stroke-linecap="round"/>
        </svg>`),
      },
      {
        id: 'mc-nope',
        label: 'Nope',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M44 82 L56 34 L88 64 H112 L144 34 L156 82 C164 104 160 152 100 156 C40 152 36 104 44 82 Z" fill="#18181B" stroke="#EF4444" stroke-width="8"/>
          <path d="M68 100 H88 M112 100 H132" stroke="#F4F4F5" stroke-width="7" stroke-linecap="round"/>
          <path d="M88 128 H112" stroke="#EF4444" stroke-width="6" stroke-linecap="round"/>
          <text x="100" y="188" text-anchor="middle" fill="#EF4444" font-family="sans-serif" font-weight="800" font-size="20">NOPE</text>
        </svg>`),
      },
      makeBadgeSticker('mc-snack', 'Snack?', '🐟', 'SNACKS?', '#1B2430', '#38BDF8', '#09121E'),
      makeBadgeSticker('mc-happy', 'Yay!', '😻', 'YAY!', '#281725', '#FB7185', '#FFFFFF'),
    ],
  },
  {
    id: 'coffee-and-code',
    name: 'Coffee & Code',
    author: 'Shush Studio',
    category: 'Daily',
    stickers: [
      {
        id: 'cc-coffee',
        label: 'Fuel up',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <path d="M74 44 Q80 28 74 18 M100 44 Q106 28 100 18 M126 44 Q132 28 126 18" fill="none" stroke="#F59E0B" stroke-width="6" stroke-linecap="round"/>
          <rect x="46" y="60" width="96" height="96" rx="22" fill="#291D14" stroke="#F59E0B" stroke-width="9"/>
          <path d="M142 78 H160 C172 78 172 126 160 126 H142" fill="none" stroke="#F59E0B" stroke-width="9"/>
          <text x="94" y="118" text-anchor="middle" fill="#FDE68A" font-family="monospace" font-weight="800" font-size="22">{ }</text>
        </svg>`),
      },
      {
        id: 'cc-ship',
        label: 'Shipped!',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <rect x="22" y="42" width="156" height="116" rx="28" fill="#0B2A1E" stroke="#10B981" stroke-width="9"/>
          <path d="M64 102 L90 128 L140 74" fill="none" stroke="#34D399" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
          <text x="100" y="186" text-anchor="middle" fill="#34D399" font-family="sans-serif" font-weight="800" font-size="19">SHIPPED</text>
        </svg>`),
      },
      {
        id: 'cc-focus',
        label: 'Deep focus',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <circle cx="100" cy="100" r="76" fill="#17122B" stroke="#A855F7" stroke-width="9"/>
          <path d="M60 112 V94 C60 66 140 66 140 94 V112" fill="none" stroke="#E9D5FF" stroke-width="10" stroke-linecap="round"/>
          <rect x="46" y="100" width="22" height="36" rx="10" fill="#A855F7"/>
          <rect x="132" y="100" width="22" height="36" rx="10" fill="#A855F7"/>
        </svg>`),
      },
      {
        id: 'cc-brb',
        label: 'BRB',
        dataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <rect x="20" y="52" width="160" height="96" rx="28" fill="#0F1C36" stroke="#3B82F6" stroke-width="9"/>
          <text x="100" y="114" text-anchor="middle" fill="#93C5FD" font-family="sans-serif" font-weight="900" font-size="42">BRB</text>
        </svg>`),
      },
      makeBadgeSticker('cc-lgtm', 'LGTM', '🚀', 'LGTM!', '#0B2320', '#14B8A6', '#041412'),
      makeBadgeSticker('cc-bug', 'Fixing it', '🐛', 'ON IT', '#2A1815', '#FB7185', '#FFFFFF'),
    ],
  },
  {
    id: 'daily-reactions',
    name: 'Quick Reactions',
    author: 'Shush Studio',
    category: 'Funny',
    stickers: [
      makeBadgeSticker('dr-lol', 'LOL', '🤣', 'LMAO', '#2A1F0B', '#F59E0B', '#140C02'),
      makeBadgeSticker('dr-ok', 'Got it', '👌', 'GOT IT', '#0B2620', '#10B981', '#02120D'),
      makeBadgeSticker('dr-fire', 'Fire', '🔥', 'SO GOOD', '#2D140E', '#FF6B3D', '#FFFFFF'),
      makeBadgeSticker('dr-shock', 'No way', '🤯', 'NO WAY', '#1F1430', '#A855F7', '#FFFFFF'),
      makeBadgeSticker('dr-cry', 'Crying', '😭', 'HELP', '#101F38', '#38BDF8', '#061221'),
      makeBadgeSticker('dr-sus', 'Sus', '🤨', 'HMM...', '#1F242D', '#94A3B8', '#0B111A'),
    ],
  },
  {
    id: 'warm-hearts',
    name: 'Warm & Cozy',
    author: 'Shush Studio',
    category: 'Love',
    stickers: [
      makeBadgeSticker('wh-hug', 'Big hug', '🫂', 'HUGS', '#2B1422', '#F43F5E', '#FFFFFF'),
      makeBadgeSticker('wh-miss', 'Miss you', '🥹', 'MISS U', '#291729', '#EC4899', '#FFFFFF'),
      makeBadgeSticker('wh-kiss', 'Muah', '😘', 'MUAH', '#30131C', '#FB7185', '#FFFFFF'),
      makeBadgeSticker('wh-proud', 'Proud of you', '🌟', 'PROUD!', '#2A210D', '#FBBF24', '#161002'),
      makeBadgeSticker('wh-thanks', 'Thank you', '🙏', 'THANKS', '#0D2626', '#2DD4BF', '#031515'),
      makeBadgeSticker('wh-cheers', 'Cheers', '🥂', 'CHEERS', '#221C0D', '#F59E0B', '#140E02'),
    ],
  },
];

export function listStickerPackSummaries(): StickerPackSummary[] {
  const staticSummaries: StickerPackSummary[] = PACK_DEFINITIONS.map((pack) => {
    const approxBytes = JSON.stringify(pack).length;
    return {
      id: pack.id,
      name: pack.name,
      author: pack.author,
      category: pack.category,
      count: pack.stickers.length,
      previewDataUrl: pack.stickers[0]?.dataUrl || '',
      sizeKb: Math.max(4, Math.round(approxBytes / 1024)),
      animated: false,
    };
  });

  const onlineSummaries: StickerPackSummary[] = WHATSAPP_ONLINE_ANIMATED_PACKS.map((p) => ({
    id: p.id,
    name: p.name,
    author: p.author,
    category: p.category,
    count: 16,
    previewDataUrl: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect x="6" y="6" width="108" height="108" rx="28" fill="${p.previewBg}" stroke="${p.previewAccent}" stroke-width="5"/>
      <text x="60" y="76" text-anchor="middle" font-size="52">${p.previewEmoji}</text>
    </svg>`),
    sizeKb: 12,
    animated: true,
    searchQuery: p.searchQuery,
  }));

  return [...onlineSummaries, ...staticSummaries];
}

export function getStickerPackById(id: string): StickerPack | null {
  return PACK_DEFINITIONS.find((p) => p.id === id) || null;
}

export function getOnlineAnimatedPackDef(id: string): OnlineAnimatedPackDef | null {
  return WHATSAPP_ONLINE_ANIMATED_PACKS.find((p) => p.id === id) || null;
}

import { apiUrl, getShushAndroidBridge, isNativeCapacitorRuntime } from '../config/relayEndpoint';

export interface LanguageOption {
  code: string;
  label: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', nativeName: 'English' },
  { code: 'bn', label: 'Bengali', nativeName: 'বাংলা' },
  { code: 'es', label: 'Spanish', nativeName: 'Español' },
  { code: 'hi', label: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'ar', label: 'Arabic', nativeName: 'العربية' },
  { code: 'fr', label: 'French', nativeName: 'Français' },
  { code: 'de', label: 'German', nativeName: 'Deutsch' },
  { code: 'pt', label: 'Portuguese', nativeName: 'Português' },
  { code: 'ur', label: 'Urdu', nativeName: 'اردو' },
  { code: 'ja', label: 'Japanese', nativeName: '日本語' },
  { code: 'ko', label: 'Korean', nativeName: '한국어' },
  { code: 'zh-CN', label: 'Chinese', nativeName: '中文' },
  { code: 'ru', label: 'Russian', nativeName: 'Русский' },
  { code: 'tr', label: 'Turkish', nativeName: 'Türkçe' },
  { code: 'id', label: 'Indonesian', nativeName: 'Bahasa' },
  { code: 'it', label: 'Italian', nativeName: 'Italiano' },
  { code: 'nl', label: 'Dutch', nativeName: 'Nederlands' },
  { code: 'vi', label: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code: 'th', label: 'Thai', nativeName: 'ไทย' },
  { code: 'pl', label: 'Polish', nativeName: 'Polski' },
];

export function getLanguageLabel(code?: string): string {
  if (!code) return 'Auto';
  const normalized = code.toLowerCase().split('-')[0];
  const exact = SUPPORTED_LANGUAGES.find(
    (l) => l.code.toLowerCase() === code.toLowerCase() || l.code.toLowerCase() === normalized
  );
  return exact ? exact.label : code.toUpperCase();
}

export function getDefaultPreferredLanguage(): string {
  try {
    const nav = (navigator.language || 'en').trim();
    const base = nav.split('-')[0].toLowerCase();
    const matched = SUPPORTED_LANGUAGES.find(
      (l) => l.code.toLowerCase() === nav.toLowerCase() || l.code.toLowerCase() === base
    );
    return matched ? matched.code : 'en';
  } catch {
    return 'en';
  }
}

export interface TranslationResult {
  translatedText: string;
  detectedLanguage: string;
  targetLanguage: string;
}

const translationCache = new Map<string, TranslationResult>();

function fetchNativeAndroidTranslate(
  text: string,
  targetLang: string,
  sourceLang: string
): Promise<TranslationResult | null> {
  const bridge = getShushAndroidBridge();
  if (!bridge?.translateText) return Promise.resolve(null);

  return new Promise((resolve) => {
    const requestId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let settled = false;
    const finish = (res: TranslationResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('shush:translate-result', onResult as EventListener);
      resolve(res);
    };

    const onResult = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        requestId?: string;
        ok?: boolean;
        translatedText?: string;
        detectedLanguage?: string;
      }>).detail;
      if (!detail || detail.requestId !== requestId) return;
      if (detail.ok && detail.translatedText) {
        finish({
          translatedText: detail.translatedText,
          detectedLanguage: detail.detectedLanguage || sourceLang || 'auto',
          targetLanguage: targetLang,
        });
      } else {
        finish(null);
      }
    };

    const timer = setTimeout(() => finish(null), 6500);
    window.addEventListener('shush:translate-result', onResult as EventListener);
    try {
      bridge.translateText?.(requestId, text, targetLang, sourceLang);
    } catch {
      finish(null);
    }
  });
}

async function fetchMyMemoryDirect(
  text: string,
  targetLang: string,
  sourceLang: string
): Promise<TranslationResult | null> {
  try {
    const src = !sourceLang || sourceLang === 'auto' ? 'autodetect' : sourceLang;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text.slice(0, 500)
    )}&langpair=${encodeURIComponent(`${src}|${targetLang}`)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string; detectedLanguage?: string };
    };
    const translated = data.responseData?.translatedText?.trim();
    if (!translated || data.responseStatus === 403) return null;
    return {
      translatedText: translated,
      detectedLanguage: data.responseData?.detectedLanguage || (src === 'autodetect' ? 'auto' : src),
      targetLanguage: targetLang,
    };
  } catch {
    return null;
  }
}

/**
 * Translates text with automatic source language detection into `targetLang`.
 * Works 100% standalone inside Android APKs (native Android bridge -> direct CORS fallback)
 * AND on Web (/api/translate -> direct CORS fallback).
 */
export async function translateText(
  text: string,
  targetLang: string,
  sourceLang = 'auto'
): Promise<TranslationResult | null> {
  const clean = text.trim();
  if (!clean) return null;

  const cacheKey = `${sourceLang}|${targetLang}|${clean}`;
  const cached = translationCache.get(cacheKey);
  if (cached) return cached;

  let result: TranslationResult | null = null;

  // 1. Native Android APK bridge (Google Translate on device IP with instant MyMemory fallback)
  result = await fetchNativeAndroidTranslate(clean, targetLang, sourceLang);

  // 2. Same-origin server proxy when running on Web
  if (!result && !isNativeCapacitorRuntime()) {
    try {
      const res = await fetch(apiUrl('/api/translate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, targetLang, sourceLang }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          translatedText?: string;
          detectedLanguage?: string;
        };
        if (data.ok && data.translatedText) {
          result = {
            translatedText: data.translatedText,
            detectedLanguage: data.detectedLanguage || 'auto',
            targetLanguage: targetLang,
          };
        }
      }
    } catch {
      // Fall through to direct CORS MyMemory
    }
  }

  // 3. Direct CORS fallback (works everywhere with zero backend!)
  if (!result) {
    result = await fetchMyMemoryDirect(clean, targetLang, sourceLang);
  }

  if (result) {
    if (translationCache.size > 250) {
      const firstKey = translationCache.keys().next().value;
      if (firstKey) translationCache.delete(firstKey);
    }
    translationCache.set(cacheKey, result);
  }

  return result;
}

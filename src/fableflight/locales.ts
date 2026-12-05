/**
 * Fableflight Multi-Language Localization Engine (`fr.lng` / `eng.lng`)
 * Parses the official Fableflight `.lng` files served from `/fableflight/locales/`.
 */

export type LocaleLang = 'fr' | 'en';

export type LocaleDict = Record<string, string>;

const dicts: Record<LocaleLang, LocaleDict> = {
  fr: {},
  en: {},
};

let loadPromise: Promise<void> | null = null;

export function parseLngText(raw: string): LocaleDict {
  const out: LocaleDict = {};
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/\\n/g, '\n');
    out[k] = v;
  }
  return out;
}

export function loadLocales(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const [frRes, enRes] = await Promise.all([
          fetch('/fableflight/locales/fr.lng'),
          fetch('/fableflight/locales/eng.lng'),
        ]);
        if (frRes.ok) dicts.fr = parseLngText(await frRes.text());
        if (enRes.ok) dicts.en = parseLngText(await enRes.text());
      } catch {
        // Fallback strings stay active cleanly
      }
    })();
  }
  return loadPromise;
}

export function tr(
  lang: LocaleLang,
  key: string,
  fallback: string,
  vars?: Record<string, string | number>
): string {
  let raw = dicts[lang]?.[key] || dicts.en?.[key] || fallback;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      raw = raw.replaceAll(`{${k}}`, String(v));
    }
  }
  return raw;
}

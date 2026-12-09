/**
 * Translations, gettext style: the Uzbek (Latin) text is the key. A missing translation shows
 * the Uzbek text, never a raw key. Uzbek Cyrillic is produced from the key by transliteration.
 *
 *   t("Navbatni saqlash")
 *   t("{n} tashrif", { n: 3 })        // ru/en entries may be plural forms: [one, few, many] / [one, other]
 */
import { useSyncExternalStore } from 'react';
import { toCyrillic } from './translit';
import en from './locales/en';
import ru from './locales/ru';

export type Lang = 'uz' | 'uz-Cyrl' | 'ru' | 'en';
export type Entry = string | readonly string[];
export type Dict = Record<string, Entry>;

export const LANGS: { code: Lang; label: string }[] = [
  { code: 'uz', label: "O'zbekcha" },
  { code: 'uz-Cyrl', label: 'Ўзбекча' },
  { code: 'ru', label: 'Русский' },
  { code: 'en', label: 'English' },
];

const DICTS: Partial<Record<Lang, Dict>> = { ru, en };
const KEY = 'navbat.lang';

const isLang = (v: unknown): v is Lang => LANGS.some((l) => l.code === v);

/** Saved choice, else the phone's language, else Uzbek. */
function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* ignore */
  }
  const nav = (typeof navigator !== 'undefined' ? navigator.languages?.[0] ?? navigator.language : '') ?? '';
  const n = nav.toLowerCase();
  if (n.startsWith('uz-cyrl')) return 'uz-Cyrl';
  if (n.startsWith('ru')) return 'ru';
  if (n.startsWith('en')) return 'en';
  return 'uz';
}

let lang: Lang = initial();
const listeners = new Set<() => void>();

export const getLang = () => lang;
export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
  document.documentElement.lang = next;
  listeners.forEach((fn) => fn());
}
export function onLangChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
if (typeof document !== 'undefined') document.documentElement.lang = lang;

const rules = new Map<string, Intl.PluralRules>();
function pick(forms: readonly string[], n: number): string {
  if (forms.length === 1) return forms[0];
  const loc = lang === 'ru' ? 'ru' : 'en';
  let pr = rules.get(loc);
  if (!pr) rules.set(loc, (pr = new Intl.PluralRules(loc)));
  const cat = pr.select(n);
  if (loc === 'ru') return forms[cat === 'one' ? 0 : cat === 'few' ? 1 : 2] ?? forms[forms.length - 1];
  return forms[cat === 'one' ? 0 : 1] ?? forms[forms.length - 1];
}

function fill(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/**
 * A translation that depends on context, e.g. a short label for a tight chip: tc('qisqa', 'Bugun').
 * Looks up "context|key" and falls back to the plain key, so Uzbek needs no entry.
 */
export function tc(context: string, key: string, params?: Record<string, string | number>): string {
  if (lang === 'ru' || lang === 'en') {
    const entry = DICTS[lang]?.[`${context}|${key}`];
    if (typeof entry === 'string') return fill(entry, params);
  }
  return t(key, params);
}

/** Marks a string as a translation key without translating it (read later through t()). */
export const tk = <S extends string>(key: S): S => key;

export function t(key: string, params?: Record<string, string | number>): string {
  if (lang === 'uz') return fill(key, params);
  if (lang === 'uz-Cyrl') return fill(toCyrillic(key), params);
  const entry = DICTS[lang]?.[key];
  if (entry === undefined) return fill(key, params);
  const template = typeof entry === 'string' ? entry : pick(entry, Number(params?.n ?? 0));
  return fill(template, params);
}

/** Messages the API builds from a template; matched so their numbers survive translation. */
const ERROR_PATTERNS: [RegExp, string, string[]][] = [
  [/^Yangi kodni (\d+) soniyadan keyin so'rang$/, tk("Yangi kodni {n} soniyadan keyin so'rang"), ['n']],
  [/^Bir vaqtda (\d+) tadan ortiq faol navbat bo'lmaydi\.$/, tk("Bir vaqtda {n} tadan ortiq faol navbat bo'lmaydi."), ['n']],
  [/^Bir vaqtda (\d+) tadan ortiq kutish ro'yxatida turib bo'lmaydi$/, tk("Bir vaqtda {n} tadan ortiq kutish ro'yxatida turib bo'lmaydi"), ['n']],
  [/^Navbat (\d+) kundan keyingi sanaga olinmaydi$/, tk('Navbat {n} kundan keyingi sanaga olinmaydi'), ['n']],
  [/^Oraliq (\d+) kundan oshmasin$/, tk('Oraliq {n} kundan oshmasin'), ['n']],
  [/^Hafta kuni (\d+) takrorlangan$/, tk('Hafta kuni {n} takrorlangan'), ['n']],
  [/^(\w+) holatidan (\w+) holatiga o'tib bo'lmaydi$/, tk("{from} holatidan {to} holatiga o'tib bo'lmaydi"), ['from', 'to']],
];

/**
 * Error text from the API (always Uzbek Latin) in the current language. Unknown text, such as a
 * raw validation message, is shown as it came rather than transliterated into nonsense.
 */
export function trError(message: string): string {
  if (lang === 'uz') return message;
  const one = (part: string): string | null => {
    if (ru[part] !== undefined) return t(part);
    for (const [re, key, names] of ERROR_PATTERNS) {
      const m = part.match(re);
      if (m) return t(key, Object.fromEntries(names.map((n, i) => [n, m[i + 1]])));
    }
    return null;
  };
  return one(message) ?? message.split(/(?<=\.) (?=[A-Z])/).map((p) => one(p) ?? p).join(' ');
}

/** Sent with API requests so the server knows which language to use for messages it sends later. */
export const acceptLanguage = () => lang;

/** Re-renders the caller when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getLang,
    getLang,
  );
}

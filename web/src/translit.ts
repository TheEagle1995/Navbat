/**
 * Uzbek Latin → Uzbek Cyrillic, following the official correspondence:
 * o' → ў, g' → ғ, sh → ш, ch → ч, yo → ё, yu → ю, ya → я, ye → е, word-initial e → э,
 * the tutuq belgisi (') → ъ, q → қ, h → ҳ, x → х, y → й. Brand names and {placeholders}
 * are left as they are.
 */
const KEEP = new Set(['Telegram', 'Payme', 'Click', 'Pro', 'Eskiz', 'Fade', 'Walk-in']);
/** Loanwords whose Cyrillic spelling does not follow the letters. */
const WORDS: Record<string, string> = { online: 'онлайн', onlayn: 'онлайн' };
const APOS = /['‘’ʻʼ`]/;

const SINGLE: Record<string, string> = {
  a: 'а', b: 'б', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'ҳ', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м', n: 'н',
  o: 'о', p: 'п', q: 'қ', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', x: 'х', y: 'й', z: 'з', c: 'с', w: 'в',
};
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

function caseLike(src: string, out: string): string {
  if (src.length > 1 && src === src.toUpperCase() && /[A-Z]/.test(src)) return out.toUpperCase();
  if (src[0] && src[0] !== src[0].toLowerCase()) return out[0].toUpperCase() + out.slice(1);
  return out;
}

function word(w: string): string {
  if (KEEP.has(w)) return w;
  // Acronyms (SMS, API) stay Latin.
  if (w.length > 1 && w === w.toUpperCase()) return w;
  const lw = w.toLowerCase();
  if (WORDS[lw]) return caseLike(w, WORDS[lw]);
  // A brand with an Uzbek suffix: Telegram'ga → Telegram'га
  const m = w.match(/^([A-Za-z]+)(['‘’ʻʼ`])(.+)$/);
  if (m && KEEP.has(m[1])) return m[1] + "'" + word(m[3]);
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    const lc = c.toLowerCase();
    const n1 = (w[i + 1] ?? '').toLowerCase();
    const prev = (w[i - 1] ?? '').toLowerCase();
    if (!/[a-z]/i.test(c)) {
      // tutuq belgisi between letters: ma'lumot → маълумот
      if (APOS.test(c) && /[a-z]/i.test(w[i - 1] ?? '') && /[a-z]/i.test(w[i + 1] ?? '')) out += 'ъ';
      else out += c;
      continue;
    }
    // o' g'
    if ((lc === 'o' || lc === 'g') && APOS.test(w[i + 1] ?? '')) {
      out += caseLike(c, lc === 'o' ? 'ў' : 'ғ');
      i++;
      continue;
    }
    if (lc === 's' && n1 === 'h') { out += caseLike(w.slice(i, i + 2), 'ш'); i++; continue; }
    if (lc === 'c' && n1 === 'h') { out += caseLike(w.slice(i, i + 2), 'ч'); i++; continue; }
    if (lc === 'y' && ['o', 'u', 'a', 'e'].includes(n1) && !APOS.test(w[i + 2] ?? '')) {
      out += caseLike(w.slice(i, i + 2), { o: 'ё', u: 'ю', a: 'я', e: 'е' }[n1]!);
      i++;
      continue;
    }
    if (lc === 'e' && (i === 0 || VOWELS.has(prev))) { out += caseLike(c, 'э'); continue; }
    out += caseLike(c, SINGLE[lc] ?? c);
  }
  return out;
}

export function toCyrillic(text: string): string {
  // Split on placeholders first so {name} and the like survive untouched.
  // Placeholders ({name}) and code-like tokens (AUTH_DEV=true, URLs) are left untouched.
  return text
    .split(/(\{[^}]+\}|Navbat Pro|\S*[_=/@]\S*)/)
    .map((part, i) => (i % 2 ? part : part.replace(/[A-Za-z]+(?:-[A-Za-z]+)*(?:['‘’ʻʼ`][A-Za-z]+)*/g, word)))
    .join('');
}

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { renderMessage, waitlistMessage, barberNotice } from '../notifications/messages';
import { normLocale, SERVER_KEYS, tr } from './i18n';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

describe('server i18n', () => {
  it('has ru and en text for every key the code uses', () => {
    const src = files(join(__dirname, '..')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const used = new Set<string>();
    for (const m of src.matchAll(/\btr\(\s*\w+,\s*(['"])((?:\\.|(?!\1).)*)\1/g)) used.add(m[2].replace(/\\(.)/g, '$1'));
    for (const k of used) {
      expect({ key: k, ru: tr('ru', k) !== k || k === tr('en', k) }).toEqual({ key: k, ru: true });
      expect({ key: k, en: tr('en', k) !== k }).toEqual({ key: k, en: true });
    }
    expect(used.size).toBeGreaterThan(15);
    // Keys picked by a ternary or a constant are not caught above; they must be in the table too.
    for (const k of ["Raqamni yuborish", "Navbat ilovasi", "Yangi navbat", "Navbat bekor qilindi.", "Raqamingiz tasdiqlandi."]) expect(SERVER_KEYS).toContain(k);
    expect(SERVER_KEYS.some((k) => k.startsWith("Assalomu alaykum!"))).toBe(true);
    for (const k of SERVER_KEYS) expect(tr('en', k)).not.toBe(k);
  });

  it('reads Accept-Language and Telegram codes', () => {
    expect(normLocale('ru-RU,ru;q=0.9')).toBe('ru');
    expect(normLocale('uz-Cyrl')).toBe('uz-Cyrl');
    expect(normLocale('en')).toBe('en');
    expect(normLocale('de')).toBe('uz');
    expect(normLocale(undefined)).toBe('uz');
  });

  it('writes reminders in each language', () => {
    const c = { startsAt: new Date('2026-12-10T07:30:00Z'), barberName: 'Jasur', serviceName: 'Soch olish' };
    expect(renderMessage('CONFIRMATION', c)).toBe('Navbat tasdiqlandi.\nJasur\n10-dekabr, soat 12:30\nXizmat: Soch olish');
    expect(renderMessage('CONFIRMATION', c, 'ru')).toBe('Запись подтверждена.\nJasur\n10 декабря, в 12:30\nУслуга: Soch olish');
    expect(renderMessage('REMINDER_2H', c, 'en')).toBe('Reminder: your appointment is in 2 hours.\nJasur\nDec 10, at 12:30');
    expect(renderMessage('CANCELLATION', c, 'uz-Cyrl')).toBe('Навбат бекор қилинди.\nJasur\n10-декабр, соат 12:30');
    expect(waitlistMessage({ barberName: 'J', serviceName: 'S', dateKey: '2026-12-10', startMin: 600 }, 'en')).toContain('Dec 10, from 10:00');
    expect(barberNotice('new', 'Ali', c.startsAt, 'S', 'ru')).toBe('Новая запись: Ali\n10 декабря, в 12:30\nУслуга: S');
  });
});

describe('Latin → Cyrillic', () => {
  it('follows the official letter correspondence', async () => {
    const { toCyrillic } = await import('./translit');
    const cases: [string, string][] = [
      ["Qo'ng'iroq qilish", 'Қўнғироқ қилиш'],
      ["Yo'q", 'Йўқ'],
      ["Ma'lumotlar", 'Маълумотлар'],
      ['Eslatma', 'Эслатма'],
      ['Shanba, choy', 'Шанба, чой'],
      ["Telegram'ga keladi", "Telegram'га келади"],
      ['{name}ni baholang', '{name}ни баҳоланг'],
      ['SMS kod', 'SMS код'],
      ['Online', 'Онлайн'],
      ['AUTH_DEV_ENABLED=true', 'AUTH_DEV_ENABLED=true'],
    ];
    for (const [lat, cyr] of cases) expect(toCyrillic(lat)).toBe(cyr);
  });
});

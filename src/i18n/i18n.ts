/**
 * Server-side text (bot replies, reminders, SMS) in the user's language. Same scheme as the app:
 * the Uzbek Latin text is the key, Uzbek Cyrillic is transliterated, ru/en come from the table.
 * API error messages stay Uzbek; the app translates those itself.
 */
import { toCyrillic } from './translit';

export type Locale = 'uz' | 'uz-Cyrl' | 'ru' | 'en';
export const LOCALES: readonly Locale[] = ['uz', 'uz-Cyrl', 'ru', 'en'];

/** "ru-RU,ru;q=0.9" → ru; anything unknown → uz. Works for Accept-Language and Telegram language_code. */
export function normLocale(v: string | null | undefined): Locale {
  const s = (v ?? '').split(',')[0].trim().toLowerCase();
  if (s.startsWith('uz-cyrl')) return 'uz-Cyrl';
  if (s.startsWith('ru')) return 'ru';
  if (s.startsWith('en')) return 'en';
  return 'uz';
}

type Table = Record<string, string>;

const ru: Table = {
  'Navbat tasdiqlandi.': 'Запись подтверждена.',
  'Eslatma: 24 soatdan keyin navbatingiz bor.': 'Напоминание: ваша запись через 24 часа.',
  'Eslatma: 2 soatdan keyin navbatingiz bor.': 'Напоминание: ваша запись через 2 часа.',
  'Navbat bekor qilindi.': 'Запись отменена.',
  "Navbat ko'chirildi. Yangi vaqt:": 'Запись перенесена. Новое время:',
  'Xizmat: {name}': 'Услуга: {name}',
  '{day}-{month}, soat {time}': '{day} {month}, в {time}',
  "Kutgan vaqtingiz bo'shadi.": 'Освободилось время, которое вы ждали.',
  '{day}-{month}, soat {time} dan': '{day} {month}, с {time}',
  'Birinchi yozilgan mijoz oladi.': 'Время получит тот, кто запишется первым.',
  'Navbat olish': 'Записаться',
  'Yangi navbat': 'Новая запись',
  'Navbat bekor qilindi': 'Запись отменена',
  "Navbat ko'chirildi": 'Запись перенесена',
  'Navbat: kirish kodi {code}. Hech kimga aytmang.': 'Navbat: код входа {code}. Никому не сообщайте.',
  'Ilovani yuklab olish:': 'Скачать приложение:',
  "Bu havola eskirgan yoki ishlatilgan. Ilovada \"Telegram'ni ulash\" ni qayta bosing.":
    'Ссылка устарела или уже использована. Нажмите «Подключить Telegram» в приложении ещё раз.',
  'Telegram ulandi{name}. Navbat eslatmalari endi shu yerga keladi. Ilovaga qaytishingiz mumkin.':
    'Telegram подключён{name}. Напоминания о записях теперь будут приходить сюда. Можете вернуться в приложение.',
  "Iltimos, faqat o'zingizning raqamingizni yuboring.": 'Пожалуйста, отправьте только свой номер.',
  "Hozircha faqat O'zbekiston raqamlari qo'llab-quvvatlanadi (+998).": 'Пока поддерживаются только номера Узбекистана (+998).',
  'Ilovani ochish': 'Открыть приложение',
  "Bugungi jadval · {n} navbat": "План на сегодня · записей: {n}",
  "Bugun hali navbat yo'q": "На сегодня записей пока нет",
  "… va yana {n} ta": "… и ещё {n}",
  "Bo'sh: {times}": "Свободно: {times}",
  "Assalomu alaykum! Bu Navbat ilovasining boti: navbat eslatmalari va xabarlar shu yerga keladi.\n\nUlash uchun ilovada Profil (sartaroshlar uchun Sozlamalar) bo'limida \"Telegram'ni ulash\" ni bosing. Yoki pastdagi tugma bilan raqamingizni yuboring: ilovadagi hisobingiz shu raqam bo'yicha ulanadi.": "Здравствуйте! Это бот приложения Navbat: сюда приходят напоминания о записях и сообщения.\n\nЧтобы подключить, нажмите «Подключить Telegram» в разделе Профиль (у барберов — Настройки). Или отправьте свой номер кнопкой ниже: аккаунт в приложении подключится по этому номеру.",
  "Raqamni yuborish": "Отправить номер",
  "Navbat ilovasi": "Приложение Navbat",
  "Bu Telegram hisobi boshqa raqamdagi Navbat hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing.": "Этот аккаунт Telegram уже привязан к аккаунту Navbat с другим номером. Если нужна помощь, напишите в поддержку.",
  "Bu Telegram hisobida boshqa sartarosh profili bor. Birlashtirish uchun qo'llab-quvvatlashga yozing.": "У этого аккаунта Telegram уже есть другой профиль барбера. Чтобы объединить их, напишите в поддержку.",
  "Bu raqam boshqa Telegram hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing.": "Этот номер привязан к другому аккаунту Telegram. Если нужна помощь, напишите в поддержку.",
  "Bu raqamda boshqa sartarosh profili bor. Ikkita profilni birlashtirish uchun qo'llab-quvvatlashga yozing.": "На этом номере уже есть другой профиль барбера. Чтобы объединить профили, напишите в поддержку.",
  "Raqamingiz tasdiqlandi.": "Ваш номер подтверждён.",
  "Ilovadagi hisobingiz bilan birlashtirildi.": "Объединено с вашим аккаунтом в приложении.",
  "{n} ta sartaroshdagi tarixingiz hisobingizga ulandi.": "История у барберов ({n}) привязана к вашему аккаунту.",
  "Endi navbat olishingiz mumkin.": "Теперь можно записываться.",
  "Bu kirish uchun kodlar ko'p so'raldi. Ilovada \"Telegram orqali kirish\" ni qayta bosing.": "Для этого входа запрошено слишком много кодов. Нажмите «Войти через Telegram» в приложении ещё раз.",
  "Bu kirish havolasi eskirgan yoki ishlatilgan. Ilovada \"Telegram orqali kirish\" ni qayta bosing.": "Эта ссылка для входа устарела или уже использована. Нажмите «Войти через Telegram» в приложении ещё раз.",
  "Navbat ilovasiga kirish kodi: {code}": "Код для входа в Navbat: {code}",
  "Kodni faqat ilovaga kiriting va hech kimga bermang. Navbat xodimlari uni hech qachon so'ramaydi. Agar kirishni siz boshlamagan bo'lsangiz, bu xabarni e'tiborsiz qoldiring.": "Вводите код только в приложении и никому его не сообщайте. Сотрудники Navbat никогда его не спрашивают. Если вход начали не вы, просто проигнорируйте это сообщение.",
  "Shu Telegram'ni Navbat hisobiga ulaysizmi: {who}? Agar bu sizning hisobingiz bo'lmasa, ulamang.": "Подключить этот Telegram к аккаунту Navbat: {who}? Если это не ваш аккаунт, не подключайте.",
  "Ulash": "Подключить",
};
const en: Table = {
  'Navbat tasdiqlandi.': 'Booking confirmed.',
  'Eslatma: 24 soatdan keyin navbatingiz bor.': 'Reminder: your appointment is in 24 hours.',
  'Eslatma: 2 soatdan keyin navbatingiz bor.': 'Reminder: your appointment is in 2 hours.',
  'Navbat bekor qilindi.': 'Booking cancelled.',
  "Navbat ko'chirildi. Yangi vaqt:": 'Booking moved. New time:',
  'Xizmat: {name}': 'Service: {name}',
  '{day}-{month}, soat {time}': '{month} {day}, at {time}',
  "Kutgan vaqtingiz bo'shadi.": 'A time you were waiting for is free.',
  '{day}-{month}, soat {time} dan': '{month} {day}, from {time}',
  'Birinchi yozilgan mijoz oladi.': 'The first client to book gets it.',
  'Navbat olish': 'Book',
  'Yangi navbat': 'New booking',
  'Navbat bekor qilindi': 'Booking cancelled',
  "Navbat ko'chirildi": 'Booking moved',
  'Navbat: kirish kodi {code}. Hech kimga aytmang.': 'Navbat: your sign-in code is {code}. Do not share it.',
  'Ilovani yuklab olish:': 'Get the app:',
  "Bu havola eskirgan yoki ishlatilgan. Ilovada \"Telegram'ni ulash\" ni qayta bosing.":
    'This link has expired or was already used. Tap "Connect Telegram" in the app again.',
  'Telegram ulandi{name}. Navbat eslatmalari endi shu yerga keladi. Ilovaga qaytishingiz mumkin.':
    'Telegram connected{name}. Booking reminders will now arrive here. You can go back to the app.',
  "Iltimos, faqat o'zingizning raqamingizni yuboring.": 'Please send only your own number.',
  "Hozircha faqat O'zbekiston raqamlari qo'llab-quvvatlanadi (+998).": 'Only Uzbekistan numbers (+998) are supported for now.',
  'Ilovani ochish': 'Open the app',
  "Bugungi jadval · {n} navbat": "Today's plan · {n} bookings",
  "Bugun hali navbat yo'q": "No bookings today yet",
  "… va yana {n} ta": "… and {n} more",
  "Bo'sh: {times}": "Free: {times}",
  "Assalomu alaykum! Bu Navbat ilovasining boti: navbat eslatmalari va xabarlar shu yerga keladi.\n\nUlash uchun ilovada Profil (sartaroshlar uchun Sozlamalar) bo'limida \"Telegram'ni ulash\" ni bosing. Yoki pastdagi tugma bilan raqamingizni yuboring: ilovadagi hisobingiz shu raqam bo'yicha ulanadi.": "Hello! This is the Navbat app bot: booking reminders and messages arrive here.\n\nTo connect, tap \"Connect Telegram\" in Profile (Settings for barbers). Or send your number with the button below: your app account will be linked by that number.",
  "Raqamni yuborish": "Send my number",
  "Navbat ilovasi": "Navbat app",
  "Bu Telegram hisobi boshqa raqamdagi Navbat hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing.": "This Telegram account is already linked to a Navbat account with a different number. Contact support if you need help.",
  "Bu Telegram hisobida boshqa sartarosh profili bor. Birlashtirish uchun qo'llab-quvvatlashga yozing.": "This Telegram account already has another barber profile. Contact support to merge them.",
  "Bu raqam boshqa Telegram hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing.": "This number is linked to another Telegram account. Contact support if you need help.",
  "Bu raqamda boshqa sartarosh profili bor. Ikkita profilni birlashtirish uchun qo'llab-quvvatlashga yozing.": "This number already has another barber profile. Contact support to merge the two profiles.",
  "Raqamingiz tasdiqlandi.": "Your number is confirmed.",
  "Ilovadagi hisobingiz bilan birlashtirildi.": "Merged with your app account.",
  "{n} ta sartaroshdagi tarixingiz hisobingizga ulandi.": "Your history with {n} barber(s) is now linked to your account.",
  "Endi navbat olishingiz mumkin.": "You can book now.",
  "Bu kirish uchun kodlar ko'p so'raldi. Ilovada \"Telegram orqali kirish\" ni qayta bosing.": "Too many codes were requested for this sign-in. Tap “Sign in with Telegram” in the app again.",
  "Bu kirish havolasi eskirgan yoki ishlatilgan. Ilovada \"Telegram orqali kirish\" ni qayta bosing.": "This sign-in link has expired or was already used. Tap “Sign in with Telegram” in the app again.",
  "Navbat ilovasiga kirish kodi: {code}": "Your Navbat sign-in code: {code}",
  "Kodni faqat ilovaga kiriting va hech kimga bermang. Navbat xodimlari uni hech qachon so'ramaydi. Agar kirishni siz boshlamagan bo'lsangiz, bu xabarni e'tiborsiz qoldiring.": "Enter it only in the app and never share it. Navbat staff will never ask for it. If you did not start this sign-in, ignore this message.",
  "Shu Telegram'ni Navbat hisobiga ulaysizmi: {who}? Agar bu sizning hisobingiz bo'lmasa, ulamang.": "Connect this Telegram to the Navbat account {who}? If it is not your account, do not connect it.",
  "Ulash": "Connect",
};

const MONTHS: Record<Locale, string[]> = {
  uz: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
  'uz-Cyrl': ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентабр', 'октабр', 'ноябр', 'декабр'],
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
export const monthName = (locale: Locale, m: number) => MONTHS[locale][m - 1];

const TABLES: Partial<Record<Locale, Table>> = { ru, en };
/** Every key with a ru and en entry; checked by the test. */
export const SERVER_KEYS = Object.keys(ru);

export function tr(locale: Locale, key: string, params: Record<string, string | number> = {}): string {
  const template = locale === 'uz-Cyrl' ? toCyrillic(key) : locale === 'uz' ? key : TABLES[locale]?.[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

/** Public legal pages: privacy policy, terms and account deletion (Google Play needs their URLs). */
export type LegalLang = 'uz' | 'ru' | 'en';
export const LEGAL_UPDATED = '2026-12-27';

export interface LegalCtx {
  owner: string;
  email: string;
  bot: string | null;
}

interface Section {
  h: string;
  p: string[];
}

const contact = (c: LegalCtx, lang: LegalLang) => {
  const tg = c.bot ? ` · Telegram: <a href="https://t.me/${c.bot}">@${c.bot}</a>` : '';
  const e = `<a href="mailto:${c.email}">${c.email}</a>`;
  return { uz: `Email: ${e}${tg}`, ru: `Эл. почта: ${e}${tg}`, en: `Email: ${e}${tg}` }[lang];
};

export function privacy(lang: LegalLang, c: LegalCtx): { title: string; sections: Section[] } {
  const del = '<a href="/delete-account?lang=' + lang + '">/delete-account</a>';
  if (lang === 'ru')
    return {
      title: 'Политика конфиденциальности Navbat',
      sections: [
        { h: 'Кто мы', p: [`Приложение Navbat (uz.navbat.barber) помогает клиентам записываться к барберам, а барберам — вести расписание и клиентов. Оператор данных: ${c.owner}.`] },
        { h: 'Какие данные мы собираем', p: ['Имя и номер телефона (для входа по SMS-коду или через Telegram); Telegram ID, если вы подключили бота.', 'Записи: барбер, услуга, время, статус, цена, заметки к записи.', 'Отзывы и оценки, которые вы оставляете.', 'Для барберов: профиль, услуги и цены, рабочие часы, фото работ, клиентская книга (имена, телефоны и заметки, которые вносит барбер), данные барбершопа и подписки.', 'Технические данные: тип устройства и браузера для сессии входа. Мы не собираем местоположение, контакты, рекламные идентификаторы и не используем аналитику или рекламу.'] },
        { h: 'Зачем', p: ['Чтобы проводить запись, присылать подтверждения и напоминания (Telegram или SMS), показывать рейтинг барберов и работу команды, принимать оплату подписки Pro и защищать сервис от злоупотреблений.'] },
        { h: 'Кому передаются данные', p: ['Барберу, к которому вы записались, — ваше имя, телефон и запись.', 'Telegram — сообщения бота; Eskiz.uz — SMS с кодом и напоминаниями; Google Play — оплата подписки (данные карты мы не получаем); Payme и Click — если вы платите через них. Мы не продаём данные.'] },
        { h: 'Хранение и защита', p: ['Данные передаются по HTTPS и хранятся на защищённом сервере. Сессии можно завершить на всех устройствах. Данные хранятся, пока существует аккаунт. Платёжные записи барбершопа хранятся для бухгалтерии, пока существует барбершоп. Чтобы бесплатный пробный период нельзя было получать повторно, после удаления аккаунта остаётся только необратимый ключевой хеш номера телефона, без самого номера.'] },
        { h: 'Удаление аккаунта', p: [`В приложении: Профиль → «Удалить аккаунт». Без приложения: ${del}. Удаляются аккаунт, профиль барбера и его расписание, ваши отзывы, сессии и связь с Telegram; будущие записи отменяются. В клиентской книге барбера остаются только записи, которые он вёл сам, без связи с вашим аккаунтом.`] },
        { h: 'Дети', p: ['Сервис не предназначен для детей младше 13 лет.'] },
        { h: 'Контакты', p: [contact(c, lang), `Изменения политики публикуются на этой странице. Обновлено: ${LEGAL_UPDATED}.`] },
      ],
    };
  if (lang === 'en')
    return {
      title: 'Navbat privacy policy',
      sections: [
        { h: 'Who we are', p: [`Navbat (uz.navbat.barber) lets clients book barbers and lets barbers run their schedule and client list. Data controller: ${c.owner}.`] },
        { h: 'What we collect', p: ['Name and phone number (to sign in with an SMS code or through Telegram); your Telegram ID if you connect the bot.', 'Bookings: barber, service, time, status, price and booking notes.', 'Reviews and ratings you leave.', 'For barbers: profile, services and prices, working hours, portfolio photos, the client book (names, phone numbers and notes the barber enters), barbershop and subscription data.', 'Technical data: device and browser type for the sign-in session. We do not collect location, contacts or advertising IDs, and we use no analytics or ads.'] },
        { h: 'Why', p: ['To make bookings, send confirmations and reminders (Telegram or SMS), show barber ratings and team work, take Pro subscription payments, and protect the service from abuse.'] },
        { h: 'Who receives data', p: ['The barber you book with gets your name, phone and booking.', 'Telegram delivers bot messages; Eskiz.uz sends SMS codes and reminders; Google Play handles subscription payments (we never see card details); Payme and Click if you pay through them. We do not sell data.'] },
        { h: 'Storage and security', p: ['Data travels over HTTPS and is stored on a secured server. You can sign out of all devices. Data is kept while the account exists. A barbershop’s payment records are kept for accounting while the barbershop exists. So that the free trial cannot be taken again, a deleted account leaves behind only a keyed one-way hash of its phone number, never the number itself.'] },
        { h: 'Deleting your account', p: [`In the app: Profile → “Delete account”. Without the app: ${del}. This deletes the account, the barber profile and its schedule, your reviews, sessions and Telegram link, and cancels future bookings. A barber’s client book keeps only the entries the barber wrote, unlinked from your account.`] },
        { h: 'Children', p: ['The service is not meant for children under 13.'] },
        { h: 'Contact', p: [contact(c, lang), `Changes are published on this page. Last updated: ${LEGAL_UPDATED}.`] },
      ],
    };
  return {
    title: 'Navbat maxfiylik siyosati',
    sections: [
      { h: 'Biz kimmiz', p: [`Navbat ilovasi (uz.navbat.barber) mijozlarga sartaroshga navbat olishda, sartaroshlarga esa jadval va mijozlarini yuritishda yordam beradi. Ma'lumotlar egasi: ${c.owner}.`] },
      { h: "Qanday ma'lumot yig'amiz", p: ["Ism va telefon raqam (SMS kod yoki Telegram orqali kirish uchun); botni ulasangiz — Telegram ID.", 'Navbatlar: sartarosh, xizmat, vaqt, holat, narx va izoh.', 'Siz qoldirgan sharh va baholar.', "Sartaroshlar uchun: profil, xizmatlar va narxlar, ish vaqti, ish rasmlari, mijozlar daftari (sartarosh o'zi yozgan ism, telefon va izohlar), sartaroshxona va obuna ma'lumotlari.", "Texnik ma'lumot: kirish seansi uchun qurilma va brauzer turi. Joylashuv, kontaktlar va reklama identifikatorlarini yig'maymiz, analitika va reklama ishlatmaymiz."] },
      { h: 'Nima uchun', p: ['Navbat olish, tasdiq va eslatmalar yuborish (Telegram yoki SMS), sartarosh reytingi va jamoa ishini ko‘rsatish, Pro obuna to‘lovini qabul qilish va xizmatni suiiste’moldan himoya qilish uchun.'] },
      { h: "Ma'lumot kimga beriladi", p: ['Siz yozilgan sartaroshga — ismingiz, telefoningiz va navbatingiz.', "Telegram — bot xabarlari; Eskiz.uz — SMS kod va eslatmalar; Google Play — obuna to'lovi (karta ma'lumotini biz ko'rmaymiz); Payme va Click — ular orqali to'lasangiz. Ma'lumot sotilmaydi."] },
      { h: 'Saqlash va himoya', p: ["Ma'lumotlar HTTPS orqali uzatiladi va himoyalangan serverda saqlanadi. Barcha qurilmalardagi seanslarni yopish mumkin. Ma'lumot hisob mavjud ekan saqlanadi. Sartaroshxona to'lov yozuvlari hisob-kitob uchun sartaroshxona mavjud ekan saqlanadi. Bepul sinov muddatini qayta olib bo'lmasligi uchun hisob o'chirilgach telefon raqamining o'zi emas, faqat uning qaytarib bo'lmaydigan kalitli xeshi qoladi."] },
      { h: "Hisobni o'chirish", p: [`Ilovada: Profil → «Hisobni o'chirish». Ilovasiz: ${del}. Hisob, sartarosh profili va jadvali, sharhlaringiz, seanslar va Telegram bog'lanishi o'chiriladi, kelgusi navbatlar bekor qilinadi. Sartaroshning mijozlar daftarida faqat u o'zi yozgan yozuvlar, hisobingizga bog'lanmagan holda qoladi.`] },
      { h: 'Bolalar', p: ["Xizmat 13 yoshdan kichik bolalar uchun mo'ljallanmagan."] },
      { h: 'Aloqa', p: [contact(c, lang), `O'zgarishlar shu sahifada e'lon qilinadi. Yangilangan sana: ${LEGAL_UPDATED}.`] },
    ],
  };
}

export function terms(lang: LegalLang, c: LegalCtx): { title: string; sections: Section[] } {
  if (lang === 'ru')
    return {
      title: 'Условия использования Navbat',
      sections: [
        { h: 'Сервис', p: [`Navbat — площадка для записи к барберам. Услуги оказывает сам барбер; ${c.owner} отвечает за работу приложения, а не за стрижку.`] },
        { h: 'Аккаунт', p: ['Указывайте свой настоящий номер. Не передавайте код входа другим. Мы можем заблокировать аккаунт за спам, ложные записи или оскорбительные отзывы.'] },
        { h: 'Записи', p: ['Отменяйте или переносите запись заранее. Барбер может отметить неявку.'] },
        { h: 'Подписка Pro', p: ['Pro — подписка для команд барбершопа, оплачивается через Google Play (или Payme/Click вне Play). Подписка продлевается автоматически, пока вы её не отмените в Google Play → Платежи и подписки. Возвраты — по правилам Google Play.'] },
        { h: 'Ответственность', p: ['Сервис предоставляется «как есть». Мы стараемся, чтобы он работал без сбоев, но не отвечаем за упущенную выгоду от перерывов в работе.'] },
        { h: 'Контакты', p: [contact(c, lang), `Обновлено: ${LEGAL_UPDATED}.`] },
      ],
    };
  if (lang === 'en')
    return {
      title: 'Navbat terms of use',
      sections: [
        { h: 'The service', p: [`Navbat is a booking platform for barbers. The barber provides the haircut; ${c.owner} is responsible for the app, not the service itself.`] },
        { h: 'Your account', p: ['Use your own phone number and never share your sign-in code. We may block accounts for spam, fake bookings or abusive reviews.'] },
        { h: 'Bookings', p: ['Cancel or move a booking in good time. A barber may mark a missed visit as a no-show.'] },
        { h: 'Pro subscription', p: ['Pro is a subscription for barbershop teams, paid through Google Play (or Payme/Click outside Play). It renews automatically until you cancel it in Google Play → Payments & subscriptions. Refunds follow Google Play’s rules.'] },
        { h: 'Liability', p: ['The service is provided as is. We work to keep it running, but are not liable for lost profit caused by outages.'] },
        { h: 'Contact', p: [contact(c, lang), `Last updated: ${LEGAL_UPDATED}.`] },
      ],
    };
  return {
    title: 'Navbat foydalanish shartlari',
    sections: [
      { h: 'Xizmat', p: [`Navbat — sartaroshga navbat olish platformasi. Xizmatni sartaroshning o'zi ko'rsatadi; ${c.owner} soch olish uchun emas, ilova ishlashi uchun javob beradi.`] },
      { h: 'Hisob', p: ["O'z raqamingizni kiriting, kirish kodini hech kimga bermang. Spam, soxta navbat yoki haqoratli sharh uchun hisob bloklanishi mumkin."] },
      { h: 'Navbatlar', p: ["Navbatni oldindan bekor qiling yoki ko'chiring. Sartarosh kelmagan mijozni belgilashi mumkin."] },
      { h: 'Pro obuna', p: ["Pro — sartaroshxona jamoalari uchun obuna, Google Play orqali (Play'dan tashqarida Payme/Click orqali) to'lanadi. Google Play → To'lovlar va obunalar bo'limida bekor qilmaguningizcha avtomatik yangilanadi. Pulni qaytarish Google Play qoidalari bo'yicha."] },
      { h: "Mas'uliyat", p: ["Xizmat «boricha» taqdim etiladi. Uzluksiz ishlashi uchun harakat qilamiz, lekin uzilishlar sababli boy berilgan foyda uchun javob bermaymiz."] },
      { h: 'Aloqa', p: [contact(c, lang), `Yangilangan sana: ${LEGAL_UPDATED}.`] },
    ],
  };
}

export const DELETE_TEXT = {
  uz: { title: "Navbat hisobini o'chirish", intro: "Hisobingizga ulangan telefon raqamni kiriting, SMS kod bilan tasdiqlang va hisob butunlay o'chiriladi. Nima o'chishi va nima qolishi <a href=\"/privacy?lang=uz\">maxfiylik siyosatida</a> yozilgan. Faqat Telegram orqali kirgan bo'lsangiz, ilova ichida Profil → «Hisobni o'chirish» ni bosing yoki bizga yozing.", phone: 'Telefon raqam', send: 'Kod yuborish', code: 'SMS kod', confirm: "Hisobni butunlay o'chirish", done: "Hisob o'chirildi.", sure: "Hisob qayta tiklanmaydi. O'chirilsinmi?", fail: 'Xatolik. Qayta urinib ko‘ring.', sent: 'Kod yuborildi.' },
  ru: { title: 'Удаление аккаунта Navbat', intro: 'Введите номер телефона, привязанный к аккаунту, подтвердите SMS-кодом — и аккаунт будет удалён навсегда. Что удаляется и что остаётся, описано в <a href="/privacy?lang=ru">политике конфиденциальности</a>. Если вы входили только через Telegram, удалите аккаунт в приложении: Профиль → «Удалить аккаунт», или напишите нам.', phone: 'Номер телефона', send: 'Отправить код', code: 'SMS-код', confirm: 'Удалить аккаунт навсегда', done: 'Аккаунт удалён.', sure: 'Аккаунт нельзя восстановить. Удалить?', fail: 'Ошибка. Попробуйте ещё раз.', sent: 'Код отправлен.' },
  en: { title: 'Delete your Navbat account', intro: 'Enter the phone number on your account, confirm with the SMS code, and the account is deleted for good. What is deleted and what stays is in the <a href="/privacy?lang=en">privacy policy</a>. If you only signed in with Telegram, delete it in the app: Profile → “Delete account”, or write to us.', phone: 'Phone number', send: 'Send code', code: 'SMS code', confirm: 'Delete account for good', done: 'Your account has been deleted.', sure: 'The account cannot be restored. Delete it?', fail: 'Something went wrong. Try again.', sent: 'Code sent.' },
} as const;

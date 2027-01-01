# Navbat API

Booking backend for barbers and their clients: online booking, manual entry (phone call, chat, walk-in),
daily plan, customer cards and Telegram/SMS reminders. Prototype UI: `index.html` (open it in a browser).
Full product spec: `SPEC.md`.

## Stack
NestJS 10 (modular monolith), Prisma 6, PostgreSQL 16, Redis + BullMQ, Telegram Mini App auth.

## Run locally

```bash
cp .env.example .env            # fill TELEGRAM_BOT_TOKEN, set a real JWT_SECRET
npm ci
docker compose -f docker-compose.dev.yml up -d

# Tables from prisma/migrations (committed), then the overlap constraint
npx prisma migrate deploy
npm run db:overlap              # idempotent; safe to re-run
npm run db:seed                 # demo barbers + client

npm run start:dev               # API   -> http://localhost:3000  (Swagger: /docs)
npm run build && npm run worker # reminders/notifications worker (separate process)
```

Production (Caddy HTTPS → api, worker, Postgres, Redis; only ports 80/443 open): fill `DOMAIN`,
`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` and the rest in `.env`, then `docker compose up -d --build`.
Local development: `docker compose -f docker-compose.dev.yml up -d` (Postgres/Redis on 127.0.0.1 only),
`NODE_ENV=development` and `AUTH_DEV_ENABLED=true` in `.env`, then `npm run start:dev`.

Schema changes: edit `schema.prisma`, then `npx prisma migrate dev --name <what>` and commit the new
folder in `prisma/migrations`. CI fails when the schema is ahead of the migrations and publishes the
missing SQL to the `ci-generated` branch. A database made earlier with `db push` is baselined once:
`npx prisma db push && npx prisma migrate resolve --applied 20261210000000_init`.

Dev login without Telegram (`AUTH_DEV_ENABLED=true`, refused in production):
`POST /api/v1/auth/dev {"phone":"+998901112233","name":"Jasur"}` returns a JWT.

## How the important parts work

**No double booking.** `prisma/sql/booking_no_overlap.sql` adds a Postgres `EXCLUDE USING gist`
constraint on `(barberId, tstzrange(startsAt, endsAt))` for non-cancelled bookings. Application checks
only produce friendly errors; the database is the final guard, so concurrent requests are safe
(verified: 20 parallel inserts for one slot, exactly one succeeds). Violations become `409 SLOT_TAKEN`.

**Slots.** `src/availability/slots.ts` is pure and unit-tested. Working hours minus time off and bookings
gives free ranges; start times sit on the barber's step grid (default 15 min) and need
`duration + buffer` of free time. Everything is computed in Asia/Tashkent (UTC+5, no DST) and stored as UTC.

**Phone verification and claiming.** A phone number counts as verified only when the user shares their own
Telegram contact with the bot (`/telegram/webhook`). Verification links every unclaimed `Customer` row with
that number, so a customer a barber entered by hand keeps their history once they join. Online booking
requires a verified phone (`403 PHONE_REQUIRED`).

**Reminders.** Creating a booking enqueues a confirmation and 24h/2h reminders (BullMQ delayed jobs,
`jobId` = notification row id, retries with exponential backoff). Channel: Telegram if the customer has it,
else SMS (Eskiz) when the barber allows it. Cancel/reschedule removes pending jobs. The worker re-checks the
booking before sending, so a stale reminder is skipped, not sent.

## API (prefix `/api/v1`, Bearer JWT unless public)

| | |
|---|---|
| `POST /auth/telegram` | Mini App initData to JWT (public) |
| `GET /barbers`, `GET /barbers/:id`, `GET /barbers/:id/slots?date&serviceId` | public catalogue and free slots |
| `POST /bookings`, `GET /bookings/me`, `POST /bookings/:id/reschedule`, `POST /bookings/:id/cancel` | client |
| `POST /barbers/register` | become a barber (returns a fresh token) |
| `GET /me/barber/bookings?date=` | daily plan with summary |
| `POST /me/barber/bookings` | manual entry (`source`: MANUAL or WALK_IN) |
| `POST /me/barber/walk-in` | put the client in the nearest free gap |
| `PATCH /bookings/:id/status` | CONFIRMED to IN_PROGRESS to COMPLETED, NO_SHOW, CANCELLED |
| `PUT /me/barber/working-hours`, `POST/DELETE /me/barber/time-off`, `/me/barber/services` | settings |
| `GET/PATCH /me/barber/customers` | customer cards (style, notes) |

## Tests
`npm test` (slot algorithm, initData verification), `npm run typecheck`.

## Not built yet (see SPEC roadmap)
Reviews and ratings endpoints, portfolio uploads, shop owner role (multi-barber reports), payments,
the Telegram Mini App frontend. Changing working hours does not yet warn about existing bookings that
fall outside the new hours.

## Telegram Mini App (web/)

React 18 + Vite + TanStack Query frontend, talks to the API above.

```bash
cd web
cp .env.example .env        # VITE_API_URL, VITE_BOT_USERNAME, VITE_DEV_LOGIN
npm install
npm run dev                 # http://localhost:5173, /api/v1 proxied to :3000
npm run build               # dist/ — host over HTTPS and set it as the bot's Mini App URL
```

Telegram tashqarisida sinash uchun: web `.env` da `VITE_DEV_LOGIN=true`, API `.env` da `AUTH_DEV_ENABLED=true`
(faqat development!). Sartarosh rejimida: kunlik reja, "Hozir keldi", qo'lda navbat (qo'ng'iroq/yozdi/keldi),
mijoz kartalari, ish vaqti, tanaffus, xizmatlar. Mijoz rejimida: sartarosh tanlash, bo'sh vaqt, navbatlarim.

## Kutish ro'yxati (waitlist)

Mijoz to'la kunga `POST /api/v1/waitlist` bilan yoziladi (vaqt oralig'i: istalgan, ertalab, kunduzi, kechqurun).
Navbat bekor qilinsa, ko'chirilsa, "kelmadi" belgilansa, band vaqt o'chirilsa yoki ish vaqti o'zgarsa API
`waitlist-check` vazifasini navbatga qo'yadi (bir kun uchun bitta, 5 soniya kechikish bilan). Worker shu kunning bo'sh
vaqtlarini hisoblab, oralig'iga mos keladigan har bir mijozga Telegramda "Navbat olish" tugmali xabar yuboradi
(`MINI_APP_URL?barber=&date=&service=`). Birinchi yozilgan oladi, poygani `booking_no_overlap` hal qiladi.
Bir mijozga bitta yozuv bo'yicha 30 daqiqada bir martadan ko'p xabar bormaydi; mijoz o'sha kunga yozilsa yozuv yopiladi.


## Sartaroshxona (jamoa) rejimi

Egasi alohida rol emas: `Shop.ownerId` bo'lgan sartarosh egasi hisoblanadi, shuning uchun token qayta chiqarilmaydi.
`/api/v1/me/shop`: `GET` (yo'q bo'lsa `null`), `POST` yaratish, `PATCH`, `POST invite` (kodni almashtirish),
`POST join {code}`, `POST leave`, `DELETE barbers/:id`, `GET day?date=` (har bir usta: navbatlar, tushum, qolgan bo'sh vaqt),
`GET stats?from=&to=` (≤ 92 kun; tushum faqat COMPLETED dan, kelmaganlar ulushi, online ulushi, yangi mijozlar).
Taklif havolasi: `MINI_APP_URL?join=KOD`. Usta chiqarilsa yoki o'zi chiqsa, mijozlari va navbatlari o'zida qoladi.


## Android ilova (APK)

`web/` Capacitor bilan Android ilovaga o'raladi (`web/android`, appId `uz.navbat.barber`, Java namespace `uz.navbat.app`, ikonka va ochilish ekrani vektor).

- **GitHub Actions (eng oson):** repo'ni GitHub'ga yuklang → Actions → "Android APK" → Run workflow.
  `demo` serversiz, namunaviy ma'lumotlar bilan ishlaydi; `api` uchun repo Variables'da `API_URL=https://.../api/v1` qo'ying.
  Tayyor `app-debug.apk` Artifacts bo'limidan yuklab olinadi.
- **O'z kompyuteringizda** (Android Studio / Android SDK, JDK 21 kerak):
  ```bash
  cd web && npm ci && npm run apk:demo
  # natija: web/android/app/build/outputs/apk/debug/app-debug.apk
  ```

Demo rejim (`VITE_DEMO=true`, `.env.demo`): kirish ekrani haqiqiysi bilan bir xil, SMS kod har doim `123456`, tayyor raqamlar ekranda ko'rsatiladi,
hamma API chaqiruvlari ilova ichidagi `src/demo.ts` ga boradi, holat telefonda saqlanadi, "Demo ma'lumotlarni qayta tiklash" bilan boshidan boshlanadi.

## Kirish (auth)

Navbat alohida ilova (Android APK / brauzer); Telegram bot faqat eslatmalar kanali.

- **Birinchi ishga tushirish:** "Ro'yxatdan o'tish" (ism, telefon, mijoz yoki sartarosh, ixtiyoriy sartaroshxona) yoki "Kirish" (telefon).
  Ikkalasi ham SMS kod bilan (`/auth/otp/send {phone, purpose}`, `/auth/otp/verify {phone, code, name?}`; 6 xonali, 5 daqiqa,
  5 urinish, daqiqada 1 / soatda 5 ta SMS). Ro'yxatdan o'tmagan raqam bilan "Kirish" yoki band raqam bilan ro'yxatdan o'tish
  SMS yuborilmasdan rad etiladi (`NOT_REGISTERED` / `ALREADY_REGISTERED`), ilova to'g'ri tugmani taklif qiladi.
- **Telefon eslab qoladi:** refresh token Android'da Capacitor Preferences (SharedPreferences) da saqlanadi, brauzerda localStorage'da.
  Ilova keyingi ochilishlarda to'g'ri ichkariga kiradi. Chiqqandan keyin oxirgi hisob eslab qolinadi: "Qaytganingiz bilan" ekrani bir bosishda kod yuboradi.
- **Sessiya:** access JWT (`ACCESS_TOKEN_TTL`, default 1h) + aylanadigan refresh token (`REFRESH_TTL_DAYS`, default 60, bazada faqat SHA-256),
  telefonda saqlanadi. Eski refresh token qayta ishlatilsa, hamma sessiyalar bekor qilinadi. `POST /auth/refresh`, `/auth/logout`, `/auth/logout-all`.
- **Telegram'ni ulash:** ilovada Profil (sartaroshda Sozlamalar) → "Telegram'ni ulash" → `POST /me/telegram-link` →
  `t.me/<bot>?start=link_<id>` (bir martalik, 15 daqiqa). Bot shu Telegram'ni hisobga bog'laydi, eslatmalar Telegram'ga keladi.
  Botga raqamini yuborgan odam ham shu raqamdagi ilova hisobiga ulanadi. Uzish: `DELETE /me/telegram`.
- **Bot webhook** `TELEGRAM_WEBHOOK_SECRET` siz ishlamaydi (production'da majburiy). O'rnatish:
  ```bash
  curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
    -d url=https://API_DOMAIN/api/v1/telegram/webhook -d secret_token=$TELEGRAM_WEBHOOK_SECRET
  ```
- Telegram Mini App sifatida ochilsa (ixtiyoriy), `initData` bilan kirish hamon ishlaydi.

## Pro obuna (jamoa)

Yakka sartarosh hamma narsadan bepul foydalanadi. Jamoa funksiyalari (ustalarni taklif qilish, umumiy kunlik holat,
statistika, ustaning kalendariga navbat qo'shish) sartaroshxonaning Pro obunasini talab qiladi, aks holda `402 PRO_REQUIRED`.
Obuna tugasa ham ustalar o'z rejasi va mijozlari bilan ishlayveradi.

- Yangi sartaroshxona `PRO_TRIAL_DAYS` (14) kunlik sinov oladi; bir egaga bitta sinov.
- Narx: `PRO_PRICE_PER_SEAT_UZS` × max(ustalar, `PRO_MIN_SEATS`) × oy; 6 oyga −10%, 12 oyga −20%. Muddat joriy obuna yoki sinov tugagan kundan qo'shiladi.
- **Payme:** `PAYME_MERCHANT_ID`, `PAYME_KEY`, `PAYME_RETURN_URL`. Kabinetda endpoint: `https://API_DOMAIN/api/v1/payments/payme`,
  hisob maydoni `payment_id`. Merchant API metodlari to'liq (Check/Create/Perform/Cancel/CheckTransaction, GetStatement; 12 soat timeout;
  bajarilgandan keyin bekor qilinsa oylar qaytarib olinadi).
- **Naqd / o'tkazma:** ADMIN `POST /api/v1/admin/shops/:id/subscription {months, amountUzs}`.


### Click

`CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY`. Click kabinetida (merchant.click.uz) servis manzillari:
Prepare `https://API_DOMAIN/api/v1/payments/click/prepare`, Complete `https://API_DOMAIN/api/v1/payments/click/complete`.
Buyurtma `merchant_trans_id` (= `transaction_param`) sifatida yuboriladi, so'rovlar `sign_string` (MD5) bilan tekshiriladi.
Ikkala provayder ulangan bo'lsa, ilova to'lov usulini tanlatadi. Qaytish manzili: `PAYMENT_RETURN_URL`.

### Android ilova va CORS

APK API'ga `https://localhost` manbasidan murojaat qiladi: `CORS_ORIGINS` ga uni va Mini App domenini qo'shing
(masalan `CORS_ORIGINS=https://localhost,https://app.navbat.uz`). Haqiqiy server bilan APK: repo Variables'da `API_URL`, keyin Actions → `api` rejim.

## Tillar (i18n)

Ilova to'rt tilda: o'zbekcha (lotin), ўзбекча (кирилл), русский, English.

- **Kalit — o'zbekcha matnning o'zi** (gettext uslubi): `t("Navbatni saqlash")`. Tarjima topilmasa o'zbekcha matn chiqadi, hech qachon xom kalit emas.
- **Kirill avtomatik**: `translit.ts` rasmiy moslik bo'yicha (o' → ў, g' → ғ, sh → ш, ye/yo/yu/ya, so'z boshidagi e → э, tutuq belgisi → ъ). Brendlar (Telegram, Payme, Click, Pro) va qisqartmalar (SMS) lotinda qoladi.
- **Rus va ingliz**: `web/src/locales/ru.ts`, `en.ts`. Ko'plik shakllari massiv: ru `[one, few, many]`, en `[one, other]`, `Intl.PluralRules` tanlaydi. Tor joylar uchun kontekstli variant: `tc('qisqa', 'Bugun')` → «Сег.».
- **Til tanlash**: birinchi ekranda va Profil/Sozlamalarda. Standart — telefon tili. Tanlov telefonda saqlanadi; o'zgarganda ekranlar qayta chiziladi, ochiq bo'lim joyida qoladi.
- **Server**: ilova `PATCH /me { locale }` yuboradi; Telegram eslatmalari, SMS (kirish kodi ham — `Accept-Language` bo'yicha) va bot javoblari foydalanuvchi tilida (`src/i18n`). API xato matnlari o'zbekcha qaytadi, ilova ularni o'zi tarjima qiladi (dinamik xatolar `ERROR_PATTERNS` orqali).
- **Tekshiruv**: `npm run i18n:check` (build'ning bir qismi) har bir `t()`/`tk()` kaliti, demo va API xato xabarlari uchun ru/en tarjima borligini va `{placeholder}`lar mosligini tekshiradi; yetishmasa build to'xtaydi. Server tomonida `src/i18n/i18n.spec.ts`.

Yangi matn qo'shish: kodda `t("...")` yozing, `ru.ts` va `en.ts` ga qator qo'shing; `npm run i18n:check` qolganini ko'rsatadi.

## Yangi dizayn: kun daftari, hafta, mijoz odati, kunlik xulosa

Dizayn tizimi `web/src/styles.css`: iliq qog'oz fon, oq kartalar, **yashil** — hozir bo'layotgan ish, **amber** — bo'sh vaqt (bugun hali topish mumkin bo'lgan pul). Shrift Manrope (kirill bilan). Yorug' / tungi / telefondagidek mavzu (`web/src/theme.ts`), Android status bar ham moslashadi (`@capacitor/status-bar`).

- **Bugun** — vaqt bo'yicha ro'yxat: bajarilganlar xira, stuldagi mijoz yashil "HOZIR" kartasi (progress bilan), keyingi mijoz 15 daqiqa qolganda katta karta, bo'sh oynalar amber ("Qo'shish" va kimni taklif qilish), tanaffuslar chiziqli. Bitta "+ Navbat" tugmasi.
- **Navbat qo'shish** — "Qanday murojaat qildi?" (qo'ng'iroq / yozdi / o'zi keldi; o'zi keldi = "Hozir"), bo'sh oyna boshlari amber, xizmat, ixtiyoriy mijoz (+998 prefiks), qaytishi kerak bo'lgan mijozlar bir bosishda.
- **Hafta** — `GET /me/barber/week?from=` (`src/barbers/week.ts`): 7 kun bandlik chizig'i, jami navbat / bo'sh oyna, eng bo'sh kun haqida maslahat.
- **Mijoz odati** — `src/customers/habit.ts`: 3+ tashrifdan median oraliq, sevimli xizmat, keyingi kelish sanasi. Mijoz kartasida ko'rinadi; `GET /me/barber/customers/due` — vaqti kelgan va hali yozilmagan doimiy mijozlar ("Qaytishi kerak"), qo'ng'iroq / SMS / navbat bir bosishda.
- **Kunlik Telegram xulosa** — `src/notifications/digest.ts`: sartarosh tanlagan vaqtda (07:00–09:00) bugungi jadval va bo'sh oynalar uning tilida. Worker har 5 daqiqada `barber-digest` ishini bajaradi, har kuni bir marta (atomik claim). `GET /me/barber/digest` — namuna, `POST /me/barber/digest/test` — hozir yuborish. Yangi navbat / bekor qilish xabarlarini o'chirish mumkin.


## Google Play'ga chiqarish

Play build (`VITE_STORE=play`) Pro'ni faqat Google Play Billing orqali sotadi (Play qoidasi), Payme/Click
yashiriladi. Tariflar jamoa hajmi bo'yicha: `navbat_pro_3`, `navbat_pro_6`, `navbat_pro_12`, har birida
`monthly` va `yearly` base plan. Server xaridni Google'dan tekshiradi (`POST /api/v1/me/shop/subscription/google`),
xaridni sartaroshxonaga `obfuscatedAccountId` bilan bog'laydi va RTDN orqali yangilanishlarni oladi
(`POST /api/v1/payments/google/rtdn?token=GOOGLE_RTDN_TOKEN`). Muhit: `GOOGLE_PLAY_SERVICE_ACCOUNT`,
`GOOGLE_RTDN_TOKEN`, `SUPPORT_EMAIL`, `LEGAL_OWNER`.

Ommaviy sahifalar (prefiks yo'q): `/privacy`, `/terms`, `/delete-account` (`?lang=uz|ru|en`).
Hisobni o'chirish: ilovada Profil → «Hisobni o'chirish» (`DELETE /api/v1/me`).

Imzolangan `.aab`: Actions → "Android release (Google Play)" → Run (yoki `v1.0.0` teg). Kerakli sozlamalar:
`vars.API_URL` (https), secrets `NAVBAT_KEYSTORE_BASE64`, `NAVBAT_KEYSTORE_PASSWORD`, `NAVBAT_KEY_ALIAS`,
`NAVBAT_KEY_PASSWORD`. Natija `apk-builds` branchida: `navbat-release.aab`, `navbat-release.apk`.

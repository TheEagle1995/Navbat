# Navbat — sartaroshlar va mijozlar uchun navbat tizimi (ishchi nom)

## 1. Maqsad
Sartarosh va mijoz o'rtasidagi aloqani soddalashtirish: navbat olish, eslatma, mijoz tarixi va sartaroshning kundalik rejasi bir joyda.

## 2. Foydalanuvchilar
- **Mijoz** — navbat oladi, sartaroshni tanlaydi, eslatma oladi, sharh qoldiradi. Ilovasiz ham tizimda bo'lishi mumkin (sartarosh qo'lda kiritgan bo'lsa).
- **Sartarosh** — kalendar, xizmatlar, ish vaqti, mijozlar bazasi, kunlik reja.
- **Sartaroshxona egasi** (v2) — bir nechta sartarosh, umumiy hisobot.

## 3. MVP funksiyalar
**Mijoz tomoni**
1. Sartarosh/sartaroshxona qidirish, profil (ish namunalari, narxlar, reyting)
2. Xizmat va bo'sh vaqtni tanlab navbat olish (2-3 tap)
3. Navbatni bekor qilish / ko'chirish
4. Avtomatik eslatma (24 soat va 2 soat oldin)
5. "Avvalgidek" — oxirgi xizmat bilan qayta yozilish

**Sartarosh tomoni**
1. Kunlik reja: vaqt chizig'i, bo'sh oraliqlar, keyingi mijoz
2. **Tez qo'shish**: ism + telefon + xizmat + vaqt (qo'ng'iroq / yozish / walk-in)
3. **Walk-in rejimi**: "hozir keldi" — eng yaqin bo'sh vaqtga qo'yadi
4. Ish vaqti, tanaffus, dam olish kunlari (TimeOff)
5. Mijoz kartasi: tashriflar soni, oxirgi tashrif, soch turi, izohlar
6. Holatlar: kutilmoqda → jarayonda → tugadi / kelmadi / bekor

## 4. Arxitektura
- **Backend:** NestJS (modular monolit), Prisma, PostgreSQL, Redis (BullMQ navbatlari)
- **Mijoz va sartarosh interfeysi:** Telegram Mini App (React) + Telegram bot (bildirishnomalar, tezkor buyruqlar). v2: React Native / Flutter.
- **Bildirishnomalar:** birinchi Telegram; Telegramsiz mijozlar uchun SMS (masalan, Eskiz) zaxira kanal sifatida
- **Deploy:** Docker Compose (api, postgres, redis, worker)

Modullar: `auth`, `users`, `shops`, `barbers`, `services`, `availability`, `bookings`, `customers`, `notifications`, `reviews`.

## 5. Asosiy oqimlar
**A. Online navbat:** mijoz → xizmat → `GET /barbers/:id/slots?date&serviceId` → `POST /bookings` (source=ONLINE) → tasdiqlash xabari → eslatma job'lari rejalashtiriladi.

**B. Qo'lda qo'shish:** sartarosh → tez qo'shish → `POST /barbers/me/bookings` (source=MANUAL yoki WALK_IN). Telefon bo'yicha `Customer` qidiriladi, topilmasa yaratiladi. Telegramga ulangan bo'lsa eslatma ketadi, aks holda sartarosh xohishiga qarab SMS.

**C. Mijozni faollashtirish:** qo'lda kiritilgan mijoz keyinroq botga kirib telefon raqamini tasdiqlasa, `Customer.userId` bog'lanadi va tarix saqlanib qoladi.

## 6. Bo'sh vaqt (slot) algoritmi
1. Kun uchun `WorkingHours` oraliqlarini ol (UTC emas, sartarosh vaqt zonasida — `Asia/Tashkent`).
2. `TimeOff` va band `Booking` (status CANCELLED/NO_SHOW dan tashqari) oraliqlarini ayir.
3. Qolgan oraliqlarni `slotStepMin` (default 15 daq) qadam bilan bo'l; xizmat `durationMin + bufferMin` sig'adigan boshlanish vaqtlarini qaytar.
4. O'tib ketgan vaqtlarni chiqarib tashla.

**Ikki marta band qilishdan himoya** ilova darajasida emas, bazada: Postgres `EXCLUDE USING gist` cheklovi (`prisma/sql/booking_no_overlap.sql`). Parallel so'rovlarda ham xavfsiz; xatoni `409 Conflict` ga aylantiramiz.

## 7. Bildirishnoma qoidalari
- Navbat yaratilganda: darhol tasdiqlash
- 24 soat va 2 soat oldin: eslatma
- Bekor/ko'chirishda: sartaroshga va mijozga xabar
- Job'lar `Notification` jadvalida saqlanadi (idempotent, qayta urinish bilan)
- Kutish ro'yxati: vaqt bo'shaganda oralig'i mos keladigan barcha kutayotgan mijozlarga Telegram xabar, birinchi yozilgan oladi; bitta yozuvga 30 daqiqada ko'pi bilan 1 xabar
- Sartarosh mijozning necha marta kelmaganini ko'radi (NO_SHOW hisobi)

## 8. Roadmap
- **v0.1 (2-3 hafta):** auth (Telegram), sartarosh profili, xizmatlar, ish vaqti, slotlar, navbat olish, qo'lda qo'shish, kunlik reja
- **v0.2:** eslatmalar, mijoz kartasi, "avvalgidek", reyting, kutish ro'yxati, kelmaganlar hisobi
- **v0.3:** sartaroshxona rejimi (taklif kodi, umumiy kunlik holat, ustalar statistikasi) ✔, portfolio (oldin/keyin)
- **v0.4:** Android ilova uchun kirish (Telegram havola + SMS kod), aylanadigan sessiyalar, Pro obuna (14 kun sinov, Payme) ✔
- **v1:** Click, mijoz oldindan to'lovi, loyalty (pechat karta g'oyasi bilan birlashtirish mumkin), mobil ilova

## 9. Ochiq savollar
1. Telegram Mini App yoki alohida mobil ilova bilan boshlaymizmi? (hozir: Telegram)
2. SMS xarajatini kim to'laydi — sartaroshmi yoki platforma?
3. Navbat avtomatik tasdiqlanadimi yoki sartarosh qo'lda tasdiqlaydimi? (hozir: avtomatik, CONFIRMED)
4. Daromad modeli: sartaroshga oylik obuna yoki bepul + premium?
5. Yakuniy nom (Navbat / Usta / Fade / Tarash ...)

/* Demo data for local development: node prisma/seed.js (after migrations). Idempotent. */
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const SERVICES = [
  ['Soch olish', 30, 60000],
  ['Soqol', 20, 40000],
  ['Soch va soqol', 50, 90000],
  ['Bolalar uchun', 30, 50000],
];

async function barber(phone, name, shopName, city) {
  const user = await prisma.user.upsert({
    where: { phone },
    update: { role: 'BARBER' },
    create: { phone, phoneVerifiedAt: new Date(), name, role: 'BARBER' },
  });
  const existing = await prisma.barber.findUnique({ where: { userId: user.id } });
  if (existing) return existing;
  const shop = await prisma.shop.create({ data: { name: shopName, city, ownerId: user.id } });
  const b = await prisma.barber.create({ data: { userId: user.id, shopId: shop.id, displayName: name } });
  await prisma.service.createMany({ data: SERVICES.map(([n, d, p]) => ({ barberId: b.id, name: n, durationMin: d, priceUzs: p })) });
  const rows = [];
  for (const weekday of [1, 2, 3, 4, 5, 6]) {
    rows.push({ barberId: b.id, weekday, startMin: 540, endMin: 780 }, { barberId: b.id, weekday, startMin: 840, endMin: 1200 });
  }
  await prisma.workingHours.createMany({ data: rows });
  return b;
}

async function main() {
  await barber('+998901112233', 'Jasur Karimov', 'Fade House', 'Toshkent');
  await barber('+998902223344', 'Bekzod Aliyev', 'Usta Barber', 'Toshkent');
  await prisma.user.upsert({
    where: { phone: '+998903334455' },
    update: {},
    create: { phone: '+998903334455', phoneVerifiedAt: new Date(), name: 'Aziz Rahimov' },
  });
  console.log('Seeded. Dev logins (AUTH_DEV_ENABLED=true): +998901112233 (barber), +998903334455 (client)');
}

main().finally(() => prisma.$disconnect());

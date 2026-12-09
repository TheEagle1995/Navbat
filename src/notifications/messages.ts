import { NotificationType } from '@prisma/client';
import { dateKeyOf, formatHm, TZ_OFFSET_MIN } from '../common/tz';
import { Locale, monthName, tr } from '../i18n/i18n';

export interface MessageContext {
  startsAt: Date;
  barberName: string;
  shop?: string | null;
  serviceName: string;
}

function when(locale: Locale, d: Date): string {
  const local = new Date(d.getTime() + TZ_OFFSET_MIN * 60_000);
  const [, m, day] = dateKeyOf(d).split('-').map(Number);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return tr(locale, '{day}-{month}, soat {time}', { day, month: monthName(locale, m), time: formatHm(minutes) });
}

const HEAD: Record<NotificationType, string> = {
  CONFIRMATION: 'Navbat tasdiqlandi.',
  REMINDER_24H: 'Eslatma: 24 soatdan keyin navbatingiz bor.',
  REMINDER_2H: 'Eslatma: 2 soatdan keyin navbatingiz bor.',
  CANCELLATION: 'Navbat bekor qilindi.',
  RESCHEDULED: "Navbat ko'chirildi. Yangi vaqt:",
};

export function renderMessage(type: NotificationType, c: MessageContext, locale: Locale = 'uz'): string {
  const place = c.shop ? `${c.barberName}, ${c.shop}` : c.barberName;
  const lines = [tr(locale, HEAD[type]), place, when(locale, c.startsAt)];
  if (type === 'CONFIRMATION') lines.push(tr(locale, 'Xizmat: {name}', { name: c.serviceName }));
  return lines.join('\n');
}

export function waitlistMessage(
  m: { barberName: string; serviceName: string; dateKey: string; startMin: number },
  locale: Locale = 'uz',
): string {
  const [, mo, day] = m.dateKey.split('-').map(Number);
  return [
    tr(locale, "Kutgan vaqtingiz bo'shadi."),
    m.barberName,
    tr(locale, '{day}-{month}, soat {time} dan', { day, month: monthName(locale, mo), time: formatHm(m.startMin) }),
    tr(locale, 'Xizmat: {name}', { name: m.serviceName }),
    tr(locale, 'Birinchi yozilgan mijoz oladi.'),
  ].join('\n');
}

export function barberNotice(
  kind: 'new' | 'cancelled' | 'rescheduled',
  customer: string,
  startsAt: Date,
  service: string,
  locale: Locale = 'uz',
): string {
  const head = { new: 'Yangi navbat', cancelled: 'Navbat bekor qilindi', rescheduled: "Navbat ko'chirildi" }[kind];
  return `${tr(locale, head)}: ${customer}\n${when(locale, startsAt)}\n${tr(locale, 'Xizmat: {name}', { name: service })}`;
}

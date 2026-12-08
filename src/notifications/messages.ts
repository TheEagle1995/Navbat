import { NotificationType } from '@prisma/client';
import { dateKeyOf, formatHm, TZ_OFFSET_MIN } from '../common/tz';

export interface MessageContext {
  startsAt: Date;
  barberName: string;
  shop?: string | null;
  serviceName: string;
}

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

function when(d: Date): string {
  const local = new Date(d.getTime() + TZ_OFFSET_MIN * 60_000);
  const [, m, day] = dateKeyOf(d).split('-').map(Number);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return `${day}-${MONTHS[m - 1]}, soat ${formatHm(minutes)}`;
}

export function renderMessage(type: NotificationType, c: MessageContext): string {
  const place = c.shop ? `${c.barberName}, ${c.shop}` : c.barberName;
  switch (type) {
    case 'CONFIRMATION':
      return `Navbat tasdiqlandi.\n${place}\n${when(c.startsAt)}\nXizmat: ${c.serviceName}`;
    case 'REMINDER_24H':
      return `Eslatma: 24 soatdan keyin navbatingiz bor.\n${place}\n${when(c.startsAt)}`;
    case 'REMINDER_2H':
      return `Eslatma: 2 soatdan keyin navbatingiz bor.\n${place}\n${when(c.startsAt)}`;
    case 'CANCELLATION':
      return `Navbat bekor qilindi.\n${place}\n${when(c.startsAt)}`;
    case 'RESCHEDULED':
      return `Navbat ko'chirildi. Yangi vaqt:\n${place}\n${when(c.startsAt)}`;
  }
}

export function waitlistMessage(m: { barberName: string; serviceName: string; dateKey: string; startMin: number }): string {
  const [, mo, day] = m.dateKey.split('-').map(Number);
  return `Kutgan vaqtingiz bo'shadi.\n${m.barberName}\n${day}-${MONTHS[mo - 1]}, soat ${formatHm(m.startMin)} dan\nXizmat: ${m.serviceName}\nBirinchi yozilgan mijoz oladi.`;
}

export function barberNotice(kind: 'new' | 'cancelled' | 'rescheduled', customer: string, startsAt: Date, service: string): string {
  const head = { new: 'Yangi navbat', cancelled: 'Navbat bekor qilindi', rescheduled: "Navbat ko'chirildi" }[kind];
  return `${head}: ${customer}\n${when(startsAt)}\nXizmat: ${service}`;
}

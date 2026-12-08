import { HttpException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { proState } from './plans';

/** 402 with a stable code the app turns into the "Pro kerak" screen. */
export class ProRequiredException extends HttpException {
  constructor(message = "Bu jamoa funksiyasi. Sartaroshxonaning Pro obunasini faollashtiring.") {
    super({ code: 'PRO_REQUIRED', message }, HttpStatus.PAYMENT_REQUIRED);
  }
}

export async function isShopPro(prisma: PrismaService, shopId: string, now = new Date()): Promise<boolean> {
  const sub = await prisma.subscription.findUnique({ where: { shopId } });
  const s = proState(sub, now).status;
  return s === 'ACTIVE' || s === 'TRIALING';
}

export async function assertShopPro(prisma: PrismaService, shopId: string, message?: string): Promise<void> {
  if (!(await isShopPro(prisma, shopId))) throw new ProRequiredException(message);
}

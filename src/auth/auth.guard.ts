import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuthUser {
  id: string;
  role: Role;
}

/**
 * Verifies the access token, then reads the account itself: a deleted account's token stops
 * working at once, and the role comes from the database, so taking a role away (ADMIN, or a
 * barber deleting the profile) applies to tokens issued before.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser }>();
    const header = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Token kerak');
    let sub: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; role: Role }>(header.slice(7), { algorithms: ['HS256'] });
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException('Token yaroqsiz yoki muddati tugagan');
    }
    const user = typeof sub === 'string' && /^[0-9a-f-]{36}$/i.test(sub) ? await this.prisma.user.findUnique({ where: { id: sub }, select: { id: true, role: true } }) : null;
    if (!user) throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Hisob topilmadi. Qayta kiring.' });
    req.user = { id: user.id, role: user.role };
    return true;
  }
}

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!roles?.length) return true;
    const { user } = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!user || !roles.includes(user.role)) throw new ForbiddenException("Bu amal uchun ruxsat yo'q");
    return true;
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<{ user: AuthUser }>().user;
});

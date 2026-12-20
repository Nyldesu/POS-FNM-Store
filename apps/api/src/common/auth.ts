import {
  applyDecorators, CanActivate, createParamDecorator, ExecutionContext, ForbiddenException,
  Injectable, SetMetadata, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

export type Role = 'CASHIER' | 'MANAGER' | 'ADMIN';
export const ROLE_RANK: Record<Role, number> = { CASHIER: 1, MANAGER: 2, ADMIN: 3 };
export const atLeast = (role: Role, min: Role) => ROLE_RANK[role] >= ROLE_RANK[min];

export interface StaffAuth { kind: 'staff'; sub: string; role: Role; name: string; deviceId?: string }
export interface CustomerAuth { kind: 'customer'; sub: string }
export type AuthPayload = StaffAuth | CustomerAuth;

const KIND = 'auth:kind';
const MIN_ROLE = 'auth:minRole';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'NO_TOKEN', message: 'Sign in first' });
    let payload: AuthPayload;
    try {
      payload = this.jwt.verify(header.slice(7));
    } catch {
      throw new UnauthorizedException({ code: 'BAD_TOKEN', message: 'Session expired, sign in again' });
    }
    const kind = this.reflector.getAllAndOverride<string>(KIND, [ctx.getHandler(), ctx.getClass()]);
    if (kind && payload.kind !== kind) throw new ForbiddenException({ code: 'WRONG_ACCOUNT', message: 'Not available for this account type' });
    const min = this.reflector.getAllAndOverride<Role>(MIN_ROLE, [ctx.getHandler(), ctx.getClass()]);
    if (min && (payload.kind !== 'staff' || !atLeast(payload.role, min))) {
      throw new ForbiddenException({ code: 'ROLE', message: `Needs ${min.toLowerCase()} access` });
    }
    req.auth = payload;
    return true;
  }
}

/** Staff endpoint. Pass the lowest role allowed (default: any staff). */
export const Staff = (min: Role = 'CASHIER') =>
  applyDecorators(SetMetadata(KIND, 'staff'), SetMetadata(MIN_ROLE, min), UseGuards(AuthGuard));

/** Customer (member) endpoint. */
export const Customer = () => applyDecorators(SetMetadata(KIND, 'customer'), UseGuards(AuthGuard));

export const CurrentStaff = createParamDecorator((_: unknown, ctx: ExecutionContext): StaffAuth => ctx.switchToHttp().getRequest().auth);
export const CurrentCustomer = createParamDecorator((_: unknown, ctx: ExecutionContext): CustomerAuth => ctx.switchToHttp().getRequest().auth);

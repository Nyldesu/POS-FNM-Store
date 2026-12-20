import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Global, Headers, HttpCode, Module, Post,
  HttpException, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { authenticator } from 'otplib';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { atLeast, CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { hmac, randomDigits, safeEqual, sha256 } from '../common/crypto';
import { NotifyService } from '../common/notify.service';
import { normalisePhone } from '../common/util';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb } from '../db/db.module';
import { clockEntries, customerOtps, devices, members, users } from '../db/schema';
import { ApprovalService } from './approval.service';
import { StaffCredentialService } from './staff-credential.service';

const pinLogin = z.object({ staffCode: z.string().min(1), pin: z.string().min(4).max(8) });
const pwLogin = z.object({ email: z.string().email(), password: z.string().min(1), totp: z.string().optional() });
const totpCode = z.object({ code: z.string().length(6) });
const otpRequest = z.object({ phone: z.string().min(8) });
const otpVerify = z.object({ phone: z.string().min(8), code: z.string().length(6) });

const OTP_MINUTES = 5;
const OTP_MAX_ATTEMPTS = 5;
const OTP_PER_HOUR = 5;

@Controller('auth')
export class AuthController {
  constructor(
    @InjectDb() private db: Db,
    private jwt: JwtService,
    private creds: StaffCredentialService,
    private audit: AuditService,
    private notify: NotifyService,
  ) {}

  private staffToken(u: typeof users.$inferSelect, deviceId?: string) {
    const payload: StaffAuth = { kind: 'staff', sub: u.id, role: u.role, name: u.name, deviceId };
    return {
      token: this.jwt.sign(payload, { expiresIn: (process.env.STAFF_TOKEN_TTL ?? '12h') as any }),
      user: { id: u.id, name: u.name, role: u.role, staffCode: u.staffCode },
    };
  }

  // ----- Till: staff code + PIN, only from a registered device -----

  @Post('staff/pin')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async pin(@Body(new ZodPipe(pinLogin)) body: z.infer<typeof pinLogin>, @Headers('x-device-key') deviceKey?: string) {
    if (!deviceKey) throw new UnauthorizedException({ code: 'NO_DEVICE', message: 'This till is not registered' });
    const [device] = await this.db.select().from(devices).where(eq(devices.keyHash, sha256(deviceKey)));
    if (!device || !device.active) throw new UnauthorizedException({ code: 'NO_DEVICE', message: 'This till is not registered' });
    const user = await this.creds.verifyPin(body.staffCode, body.pin);
    await this.db.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, device.id));
    await this.audit.log({ userId: user.id, action: 'LOGIN_PIN', entity: 'device', entityId: device.id });
    return { ...this.staffToken(user, device.id), device: { id: device.id, name: device.name } };
  }

  // ----- Back office: email + password (+ authenticator code once set up) -----

  @Post('staff/login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body(new ZodPipe(pwLogin)) body: z.infer<typeof pwLogin>) {
    const user = await this.creds.verifyPassword(body.email, body.password);
    if (!atLeast(user.role, 'MANAGER')) throw new ForbiddenException({ code: 'ROLE', message: 'Cashiers sign in at the till with their PIN' });
    if (user.totpEnabled) {
      if (!body.totp) return { totpRequired: true };
      if (!authenticator.verify({ token: body.totp, secret: user.totpSecret! })) {
        throw new UnauthorizedException({ code: 'BAD_TOTP', message: 'Wrong authenticator code' });
      }
    }
    await this.audit.log({ userId: user.id, action: 'LOGIN_PASSWORD' });
    return { ...this.staffToken(user), totpEnabled: user.totpEnabled };
  }

  @Post('staff/totp/setup')
  @Staff('MANAGER')
  async totpSetup(@CurrentStaff() me: StaffAuth) {
    const [user] = await this.db.select().from(users).where(eq(users.id, me.sub));
    if (user.totpEnabled) throw new BadRequestException({ code: 'TOTP_ON', message: 'Two-factor sign-in is already on' });
    const secret = authenticator.generateSecret();
    await this.db.update(users).set({ totpSecret: secret }).where(eq(users.id, me.sub));
    return { secret, otpauthUrl: authenticator.keyuri(user.email ?? user.staffCode, 'POS Store', secret) };
  }

  @Post('staff/totp/enable')
  @HttpCode(200)
  @Staff('MANAGER')
  async totpEnable(@Body(new ZodPipe(totpCode)) body: z.infer<typeof totpCode>, @CurrentStaff() me: StaffAuth) {
    const [user] = await this.db.select().from(users).where(eq(users.id, me.sub));
    if (!user.totpSecret || !authenticator.verify({ token: body.code, secret: user.totpSecret })) {
      throw new BadRequestException({ code: 'BAD_TOTP', message: 'Wrong code, try again' });
    }
    await this.db.update(users).set({ totpEnabled: true }).where(eq(users.id, me.sub));
    await this.audit.log({ userId: me.sub, action: 'TOTP_ENABLED', entity: 'user', entityId: me.sub });
    return { ok: true };
  }

  @Get('staff/me')
  @Staff()
  async me(@CurrentStaff() me: StaffAuth) {
    const [u] = await this.db.select({ id: users.id, name: users.name, role: users.role, staffCode: users.staffCode, email: users.email, totpEnabled: users.totpEnabled })
      .from(users).where(eq(users.id, me.sub));
    const [clock] = await this.db.select().from(clockEntries).where(and(eq(clockEntries.userId, me.sub), isNull(clockEntries.clockOut)));
    return { ...u, clockedInAt: clock?.clockIn ?? null };
  }

  @Post('staff/clock')
  @HttpCode(200)
  @Staff()
  async clock(@CurrentStaff() me: StaffAuth) {
    const [open] = await this.db.select().from(clockEntries).where(and(eq(clockEntries.userId, me.sub), isNull(clockEntries.clockOut)));
    if (open) {
      await this.db.update(clockEntries).set({ clockOut: new Date() }).where(eq(clockEntries.id, open.id));
      return { clockedIn: false };
    }
    await this.db.insert(clockEntries).values({ userId: me.sub });
    return { clockedIn: true };
  }

  // ----- Customers: phone + one-time code -----

  @Post('customer/otp')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async otp(@Body(new ZodPipe(otpRequest)) body: z.infer<typeof otpRequest>) {
    const phone = this.phone(body.phone);
    const [member] = await this.db.select().from(members).where(and(eq(members.phone, phone), eq(members.active, true)));
    // Same answer either way, so the form can't be used to check who is a member.
    const answer = { sent: true, message: 'If this number belongs to a member, a code is on its way.' };
    if (!member) return answer;
    const recent = await this.db.select({ id: customerOtps.id }).from(customerOtps)
      .where(and(eq(customerOtps.phone, phone), gt(customerOtps.createdAt, new Date(Date.now() - 3_600_000))));
    if (recent.length >= OTP_PER_HOUR) throw new HttpException({ code: 'OTP_LIMIT', message: 'Too many codes requested. Try again in an hour.' }, 429);
    const code = randomDigits(6);
    await this.db.insert(customerOtps).values({ phone, codeHash: hmac(`${phone}:${code}`), expiresAt: new Date(Date.now() + OTP_MINUTES * 60_000) });
    await this.notify.sms(phone, `Your member sign-in code is ${code}. It expires in ${OTP_MINUTES} minutes.`);
    return answer;
  }

  @Post('customer/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verify(@Body(new ZodPipe(otpVerify)) body: z.infer<typeof otpVerify>) {
    const phone = this.phone(body.phone);
    const bad = new UnauthorizedException({ code: 'BAD_OTP', message: 'Wrong or expired code' });
    const rows = await this.db.select().from(customerOtps)
      .where(and(eq(customerOtps.phone, phone), isNull(customerOtps.usedAt), gt(customerOtps.expiresAt, new Date())));
    const otp = rows.sort((a, b) => +b.createdAt - +a.createdAt)[0];
    if (!otp || otp.attempts >= OTP_MAX_ATTEMPTS) throw bad;
    if (!safeEqual(otp.codeHash, hmac(`${phone}:${body.code}`))) {
      await this.db.update(customerOtps).set({ attempts: otp.attempts + 1 }).where(eq(customerOtps.id, otp.id));
      throw bad;
    }
    await this.db.update(customerOtps).set({ usedAt: new Date() }).where(eq(customerOtps.id, otp.id));
    const [member] = await this.db.select().from(members).where(and(eq(members.phone, phone), eq(members.active, true)));
    if (!member) throw bad;
    await this.audit.log({ actorKind: 'customer', action: 'CUSTOMER_LOGIN', entity: 'member', entityId: member.id });
    return {
      token: this.jwt.sign({ kind: 'customer', sub: member.id }, { expiresIn: (process.env.CUSTOMER_TOKEN_TTL ?? '30d') as any }),
      member: { id: member.id, name: member.name, memberNo: member.memberNo },
    };
  }

  private phone(raw: string) {
    try {
      return normalisePhone(raw);
    } catch (e) {
      throw new BadRequestException({ code: 'PHONE', message: (e as Error).message });
    }
  }
}

@Global()
@Module({
  controllers: [AuthController],
  providers: [StaffCredentialService, ApprovalService],
  exports: [StaffCredentialService, ApprovalService],
})
export class AuthModule {}

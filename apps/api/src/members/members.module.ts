import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Injectable, Module, Param,
  ParseUUIDPipe, Patch, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, desc, eq, ilike, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { atLeast, CurrentCustomer, CurrentStaff, Customer, CustomerAuth, Staff, StaffAuth } from '../common/auth';
import { hmac, randomDigits, safeEqual } from '../common/crypto';
import { NotifyService } from '../common/notify.service';
import { found, maskPhone, normalisePhone, storeDate } from '../common/util';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb, Tx } from '../db/db.module';
import { customerOtps, members, payments, pointsLedger, saleLines, sales } from '../db/schema';
import { PointsService } from './points.service';

type Member = typeof members.$inferSelect;

const phone = z.string().transform((s, ctx) => {
  try {
    return normalisePhone(s);
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: (e as Error).message });
    return z.NEVER;
  }
});
const birthday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const register = z.object({
  name: z.string().min(1).max(80),
  phone,
  email: z.string().email().optional().or(z.literal('').transform(() => undefined)),
  birthday: birthday.optional().or(z.literal('').transform(() => undefined)),
  marketingConsent: z.boolean().default(false),
});
const edit = z.object({
  name: z.string().min(1).max(80), phone, email: z.string().email().nullable(), birthday: birthday.nullable(),
  marketingConsent: z.boolean(), active: z.boolean(),
}).partial();
const adjust = z.object({ points: z.number().int().refine((n) => n !== 0), reason: z.string().min(3).max(200) });
const merge = z.object({ intoMemberId: z.string().uuid() });
const scan = z.object({ code: z.string().min(3) });
const otpCode = z.object({ code: z.string().length(6) });
const selfEdit = z.object({ name: z.string().min(1).max(80), email: z.string().email().nullable(), marketingConsent: z.boolean() }).partial();

@Injectable()
export class MembersService {
  constructor(@InjectDb() private db: Db, private points: PointsService, private jwt: JwtService) {}

  async get(id: string, tx: Tx = this.db): Promise<Member> {
    return found((await tx.select().from(members).where(eq(members.id, id)))[0], 'Member');
  }

  async newMemberNo(): Promise<string> {
    for (;;) {
      const no = `M${randomDigits(8)}`;
      const [hit] = await this.db.select({ id: members.id }).from(members).where(eq(members.memberNo, no));
      if (!hit) return no;
    }
  }

  /** Text in the member's QR code. Changes every day so a screenshot stops working. */
  qrCode(memberNo: string, day = storeDate()) {
    const d = day.replace(/-/g, '');
    return `MBR.${memberNo}.${d}.${hmac(`qr:${memberNo}:${d}`).slice(0, 12)}`;
  }

  /** Accepts today's or yesterday's code (for scans just after midnight). */
  verifyQr(code: string): string | null {
    const m = /^MBR\.(M\d{8})\.(\d{8})\.([a-f0-9]{12})$/.exec(code.trim());
    if (!m) return null;
    const today = storeDate();
    const yesterday = storeDate(new Date(Date.now() - 86_400_000));
    for (const day of [today, yesterday]) {
      const d = day.replace(/-/g, '');
      if (d === m[2] && safeEqual(m[3], hmac(`qr:${m[1]}:${d}`).slice(0, 12))) return m[1];
    }
    return null;
  }

  /** Short-lived proof that the member is present, needed to redeem points. */
  redeemToken(memberId: string) {
    return this.jwt.sign({ kind: 'redeem', memberId }, { expiresIn: '15m' });
  }

  checkRedeemToken(token: string | undefined, memberId: string) {
    try {
      const p = this.jwt.verify(token ?? '');
      if (p.kind === 'redeem' && p.memberId === memberId) return;
    } catch { /* fall through */ }
    throw new ForbiddenException({ code: 'REDEEM_VERIFY', message: "Scan the member's QR code or send them a code before using points" });
  }

  async summary(m: Member, me?: StaffAuth) {
    const balance = await this.points.balance(m.id);
    const expiring = await this.points.expiringBy(m.id, new Date(Date.now() + 30 * 86_400_000));
    const showFull = !me || atLeast(me.role, 'MANAGER');
    const birthdayMonth = !!m.birthday && Number(m.birthday.slice(5, 7)) === Number(storeDate().slice(5, 7));
    return {
      id: m.id, memberNo: m.memberNo, name: m.name,
      phone: showFull ? m.phone : maskPhone(m.phone),
      email: showFull ? m.email : undefined,
      birthday: showFull ? m.birthday : undefined,
      birthdayMonth,
      marketingConsent: m.marketingConsent, active: m.active, createdAt: m.createdAt,
      deletionRequestedAt: showFull ? m.deletionRequestedAt : undefined,
      balance, expiringIn30Days: expiring,
    };
  }
}

// ---------------- Staff side ----------------

@Controller('members')
export class MembersController {
  constructor(
    @InjectDb() private db: Db,
    private svc: MembersService,
    private points: PointsService,
    private audit: AuditService,
    private notify: NotifyService,
  ) {}

  /** Till search: phone, member number or name. */
  @Get('search')
  @Staff()
  async search(@Query('q') q: string, @CurrentStaff() me: StaffAuth) {
    const term = (q ?? '').trim();
    if (term.length < 2) return [];
    const conds = [eq(members.memberNo, term.toUpperCase()), ilike(members.name, `%${term}%`)];
    try {
      conds.push(eq(members.phone, normalisePhone(term)));
    } catch { /* not a phone number */ }
    if (/^\d{4}$/.test(term)) conds.push(ilike(members.phone, `%${term}`));
    const rows = await this.db.select().from(members).where(and(eq(members.active, true), or(...conds))).limit(20);
    return Promise.all(rows.map((m) => this.svc.summary(m, me)));
  }

  /** Back-office list. `?deletion=1` shows members who asked for deletion. */
  @Get()
  @Staff('MANAGER')
  async list(@Query('q') q?: string, @Query('deletion') deletion?: string, @Query('page') page = '1') {
    const conds = [];
    if (q) conds.push(or(ilike(members.name, `%${q}%`), ilike(members.phone, `%${q}%`), ilike(members.memberNo, `%${q}%`)));
    if (deletion === '1') conds.push(isNotNull(members.deletionRequestedAt));
    const p = Math.max(1, Number(page) || 1);
    const rows = await this.db.select({
      id: members.id, memberNo: members.memberNo, name: members.name, phone: members.phone, active: members.active,
      createdAt: members.createdAt, deletionRequestedAt: members.deletionRequestedAt, marketingConsent: members.marketingConsent,
      balance: sql<number>`(select coalesce(sum(points),0)::int from points_ledger pl where pl.member_id = "members"."id")`,
      totalSpendCents: sql<number>`(select coalesce(sum(total_cents),0)::int from sales s where s.member_id = "members"."id")`,
    }).from(members).where(conds.length ? and(...conds) : undefined).orderBy(desc(members.createdAt)).limit(50).offset((p - 1) * 50);
    return rows;
  }

  @Post()
  @Staff()
  async create(@Body(new ZodPipe(register)) b: z.infer<typeof register>, @CurrentStaff() me: StaffAuth) {
    const [dupe] = await this.db.select({ id: members.id }).from(members).where(eq(members.phone, b.phone));
    if (dupe) throw new ConflictException({ code: 'DUPLICATE', message: 'A member with this phone number already exists', memberId: dupe.id });
    const [m] = await this.db.insert(members).values({
      ...b, memberNo: await this.svc.newMemberNo(), consentAt: b.marketingConsent ? new Date() : null,
    }).returning();
    await this.audit.log({ userId: me.sub, action: 'MEMBER_REGISTERED', entity: 'member', entityId: m.id, details: { marketingConsent: b.marketingConsent } });
    return this.svc.summary(m, me);
  }

  /** QR scan at the till: finds the member and allows them to redeem. */
  @Post('scan')
  @HttpCode(200)
  @Staff()
  async scan(@Body(new ZodPipe(scan)) b: z.infer<typeof scan>, @CurrentStaff() me: StaffAuth) {
    const memberNo = this.svc.verifyQr(b.code);
    if (!memberNo) throw new BadRequestException({ code: 'BAD_QR', message: 'This member QR code is not valid (it changes daily)' });
    const [m] = await this.db.select().from(members).where(and(eq(members.memberNo, memberNo), eq(members.active, true)));
    found(m, 'Member');
    return { member: await this.svc.summary(m, me), redeemToken: this.svc.redeemToken(m.id) };
  }

  /** Alternative to the QR code: text a code to the member's phone. */
  @Post(':id/redeem-code')
  @HttpCode(200)
  @Staff()
  async sendRedeemCode(@Param('id', ParseUUIDPipe) id: string) {
    const m = await this.svc.get(id);
    if (!m.phone) throw new BadRequestException({ code: 'NO_PHONE', message: 'This member has no phone number' });
    const code = randomDigits(6);
    await this.db.insert(customerOtps).values({ phone: `redeem:${m.id}`, codeHash: hmac(`redeem:${m.id}:${code}`), expiresAt: new Date(Date.now() + 5 * 60_000) });
    await this.notify.sms(m.phone, `Your code to use member points is ${code}. Only share it with the cashier serving you.`);
    return { sent: true };
  }

  @Post(':id/redeem-verify')
  @HttpCode(200)
  @Staff()
  async verifyRedeemCode(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(otpCode)) b: z.infer<typeof otpCode>) {
    const rows = await this.db.select().from(customerOtps).where(eq(customerOtps.phone, `redeem:${id}`)).orderBy(desc(customerOtps.createdAt)).limit(1);
    const otp = rows[0];
    if (!otp || otp.usedAt || otp.expiresAt < new Date() || otp.attempts >= 5) throw new UnauthorizedException({ code: 'BAD_OTP', message: 'Wrong or expired code' });
    if (!safeEqual(otp.codeHash, hmac(`redeem:${id}:${b.code}`))) {
      await this.db.update(customerOtps).set({ attempts: otp.attempts + 1 }).where(eq(customerOtps.id, otp.id));
      throw new UnauthorizedException({ code: 'BAD_OTP', message: 'Wrong or expired code' });
    }
    await this.db.update(customerOtps).set({ usedAt: new Date() }).where(eq(customerOtps.id, otp.id));
    return { redeemToken: this.svc.redeemToken(id) };
  }

  @Get(':id')
  @Staff()
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentStaff() me: StaffAuth) {
    const m = await this.svc.get(id);
    const recent = await this.db.select({ id: sales.id, receiptNo: sales.receiptNo, totalCents: sales.totalCents, createdAt: sales.createdAt, status: sales.status })
      .from(sales).where(eq(sales.memberId, id)).orderBy(desc(sales.createdAt)).limit(atLeast(me.role, 'MANAGER') ? 100 : 5);
    const [spend] = await this.db.select({ total: sql<number>`coalesce(sum(${sales.totalCents}),0)::int`, visits: sql<number>`count(*)::int` }).from(sales).where(eq(sales.memberId, id));
    return { ...(await this.svc.summary(m, me)), totalSpendCents: Number(spend.total), visits: Number(spend.visits), recentSales: recent };
  }

  @Get(':id/ledger')
  @Staff('MANAGER')
  ledger(@Param('id', ParseUUIDPipe) id: string) {
    return this.points.history(id);
  }

  @Patch(':id')
  @Staff('MANAGER')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(edit)) b: z.infer<typeof edit>, @CurrentStaff() me: StaffAuth) {
    const before = await this.svc.get(id);
    const set: Partial<typeof members.$inferInsert> = { ...b };
    if (b.marketingConsent !== undefined && b.marketingConsent !== before.marketingConsent) set.consentAt = b.marketingConsent ? new Date() : null;
    const [m] = await this.db.update(members).set(set).where(eq(members.id, id)).returning();
    await this.audit.log({ userId: me.sub, action: 'MEMBER_UPDATED', entity: 'member', entityId: id, details: { fields: Object.keys(b) } });
    return this.svc.summary(m, me);
  }

  @Post(':id/adjust')
  @Staff('ADMIN')
  adjust(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(adjust)) b: z.infer<typeof adjust>, @CurrentStaff() me: StaffAuth) {
    return this.points.adjust(id, b.points, b.reason, me.sub);
  }

  /** Moves points and purchase history from a duplicate account into another, then deactivates the duplicate. */
  @Post(':id/merge')
  @Staff('ADMIN')
  async merge(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(merge)) b: z.infer<typeof merge>, @CurrentStaff() me: StaffAuth) {
    if (id === b.intoMemberId) throw new BadRequestException({ code: 'SAME', message: 'Pick a different member to merge into' });
    return this.db.transaction(async (tx) => {
      const from = await this.svc.get(id, tx);
      const into = await this.svc.get(b.intoMemberId, tx);
      if (!into.active) throw new BadRequestException({ code: 'INACTIVE', message: 'Merge into an active member' });
      await this.points.lock(tx, from.id);
      await this.points.lock(tx, into.id);
      await tx.update(pointsLedger).set({ memberId: into.id }).where(eq(pointsLedger.memberId, from.id));
      await tx.update(sales).set({ memberId: into.id }).where(eq(sales.memberId, from.id));
      await tx.update(members).set({ active: false, mergedIntoId: into.id, phone: null }).where(eq(members.id, from.id));
      await this.audit.log({ userId: me.sub, action: 'MEMBER_MERGED', entity: 'member', entityId: from.id, details: { into: into.id } }, tx);
      return { mergedInto: into.id, balance: await this.points.balance(into.id, tx) };
    });
  }

  /** Handles a deletion request under the Data Privacy Act: removes personal details, keeps sales totals for the accounts. */
  @Post(':id/anonymise')
  @Staff('ADMIN')
  async anonymise(@Param('id', ParseUUIDPipe) id: string, @CurrentStaff() me: StaffAuth) {
    await this.svc.get(id);
    await this.db.update(members).set({
      name: 'Deleted member', phone: null, email: null, birthday: null, marketingConsent: false, consentAt: null, active: false,
    }).where(eq(members.id, id));
    await this.audit.log({ userId: me.sub, action: 'MEMBER_ANONYMISED', entity: 'member', entityId: id });
    return { ok: true };
  }

  @Post('jobs/expire-points')
  @Staff('ADMIN')
  expire() {
    return this.points.runExpiry();
  }
}

// ---------------- Customer side ----------------

@Controller('me')
@Customer()
export class CustomerController {
  constructor(@InjectDb() private db: Db, private svc: MembersService, private points: PointsService, private audit: AuditService) {}

  @Get()
  async me(@CurrentCustomer() c: CustomerAuth) {
    const m = await this.svc.get(c.sub);
    if (!m.active) throw new UnauthorizedException({ code: 'INACTIVE', message: 'This membership is closed' });
    return { ...(await this.svc.summary(m)), qrCode: this.svc.qrCode(m.memberNo) };
  }

  @Get('points')
  ledger(@CurrentCustomer() c: CustomerAuth) {
    return this.points.history(c.sub, 500);
  }

  @Get('receipts')
  receipts(@CurrentCustomer() c: CustomerAuth) {
    return this.db.select({
      id: sales.id, receiptNo: sales.receiptNo, totalCents: sales.totalCents, createdAt: sales.createdAt,
      status: sales.status, pointsEarned: sales.pointsEarned, pointsRedeemed: sales.pointsRedeemed,
    }).from(sales).where(eq(sales.memberId, c.sub)).orderBy(desc(sales.createdAt)).limit(200);
  }

  @Get('receipts/:id')
  async receipt(@Param('id', ParseUUIDPipe) id: string, @CurrentCustomer() c: CustomerAuth) {
    const [sale] = await this.db.select().from(sales).where(and(eq(sales.id, id), eq(sales.memberId, c.sub)));
    found(sale, 'Receipt');
    const lines = await this.db.select().from(saleLines).where(eq(saleLines.saleId, id));
    const pays = await this.db.select({ method: payments.method, amountCents: payments.amountCents }).from(payments).where(eq(payments.saleId, id));
    return { ...sale, userId: undefined, approvedById: undefined, lines, payments: pays };
  }

  @Patch()
  async update(@Body(new ZodPipe(selfEdit)) b: z.infer<typeof selfEdit>, @CurrentCustomer() c: CustomerAuth) {
    const before = await this.svc.get(c.sub);
    const set: Partial<typeof members.$inferInsert> = { ...b };
    if (b.marketingConsent !== undefined && b.marketingConsent !== before.marketingConsent) set.consentAt = b.marketingConsent ? new Date() : null;
    const [m] = await this.db.update(members).set(set).where(eq(members.id, c.sub)).returning();
    await this.audit.log({ actorKind: 'customer', action: 'MEMBER_SELF_UPDATED', entity: 'member', entityId: c.sub, details: { fields: Object.keys(b) } });
    return this.svc.summary(m);
  }

  /** Data Privacy Act access request: everything held about this member. */
  @Get('export')
  async export(@CurrentCustomer() c: CustomerAuth) {
    const m = await this.svc.get(c.sub);
    await this.audit.log({ actorKind: 'customer', action: 'MEMBER_DATA_EXPORTED', entity: 'member', entityId: c.sub });
    return {
      exportedAt: new Date().toISOString(),
      profile: { memberNo: m.memberNo, name: m.name, phone: m.phone, email: m.email, birthday: m.birthday, marketingConsent: m.marketingConsent, consentAt: m.consentAt, joined: m.createdAt },
      points: await this.points.history(c.sub, 10_000),
      purchases: await this.receipts(c),
    };
  }

  @Post('delete-request')
  @HttpCode(200)
  async deleteRequest(@CurrentCustomer() c: CustomerAuth) {
    await this.db.update(members).set({ deletionRequestedAt: new Date() }).where(eq(members.id, c.sub));
    await this.audit.log({ actorKind: 'customer', action: 'MEMBER_DELETION_REQUESTED', entity: 'member', entityId: c.sub });
    return { ok: true, message: 'Request received. The store will remove your details and confirm with you.' };
  }
}

@Module({
  controllers: [MembersController, CustomerController],
  providers: [MembersService, PointsService],
  exports: [MembersService, PointsService],
})
export class MembersModule {}

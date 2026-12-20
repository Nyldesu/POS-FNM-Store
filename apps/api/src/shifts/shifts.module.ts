import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Module, Post, Query } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Approval, approvalSchema, ApprovalService } from '../auth/approval.service';
import { AuditService } from '../common/audit.service';
import { CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb, Tx } from '../db/db.module';
import { cashMovements, payments, refunds, sales, shifts, users } from '../db/schema';

const open = z.object({ openingFloatCents: z.number().int().min(0) });
const cash = z.object({
  type: z.enum(['CASH_IN', 'CASH_OUT', 'NO_SALE']),
  amountCents: z.number().int().min(0).default(0),
  reason: z.string().min(2).max(200),
  approval: approvalSchema,
});
const close = z.object({ countedCashCents: z.number().int().min(0), note: z.string().max(200).optional() });

/** A shift is one cash drawer session on one till. */
@Injectable()
export class ShiftsService {
  constructor(@InjectDb() private db: Db) {}

  async current(deviceId: string | undefined, tx: Tx = this.db) {
    if (!deviceId) return undefined;
    const [s] = await tx.select().from(shifts).where(and(eq(shifts.deviceId, deviceId), isNull(shifts.closedAt)));
    return s;
  }

  async requireOpen(me: StaffAuth, tx: Tx = this.db) {
    if (!me.deviceId) throw new BadRequestException({ code: 'NO_DEVICE', message: 'Sales can only be made from a registered till' });
    const s = await this.current(me.deviceId, tx);
    if (!s) throw new BadRequestException({ code: 'NO_SHIFT', message: 'Open a shift on this till first' });
    return s;
  }

  /** Cash that should be in the drawer: float + cash sales + cash in − cash out − cash refunds. */
  async summary(shiftId: string, tx: Tx = this.db) {
    const [s] = await tx.select().from(shifts).where(eq(shifts.id, shiftId));
    const byMethod = await tx.select({ method: payments.method, total: sql<number>`sum(${payments.amountCents})::int` })
      .from(payments).innerJoin(sales, eq(sales.id, payments.saleId)).where(eq(sales.shiftId, shiftId)).groupBy(payments.method);
    const refundsByMethod = await tx.select({ method: refunds.method, total: sql<number>`sum(${refunds.amountCents})::int` })
      .from(refunds).where(eq(refunds.shiftId, shiftId)).groupBy(refunds.method);
    const moves = await tx.select({ type: cashMovements.type, total: sql<number>`sum(${cashMovements.amountCents})::int`, n: sql<number>`count(*)::int` })
      .from(cashMovements).where(eq(cashMovements.shiftId, shiftId)).groupBy(cashMovements.type);
    const [counts] = await tx.select({ n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${sales.totalCents}),0)::int` }).from(sales).where(eq(sales.shiftId, shiftId));
    const get = (rows: { method?: string; type?: string; total: number }[], k: string) => Number(rows.find((r) => (r.method ?? r.type) === k)?.total ?? 0);
    const expectedCashCents = s.openingFloatCents + get(byMethod, 'CASH') + get(moves, 'CASH_IN') - get(moves, 'CASH_OUT') - get(refundsByMethod, 'CASH');
    return {
      shift: s,
      salesCount: Number(counts.n),
      salesTotalCents: Number(counts.total),
      paymentsByMethod: Object.fromEntries(byMethod.map((r) => [r.method, Number(r.total)])),
      refundsByMethod: Object.fromEntries(refundsByMethod.map((r) => [r.method, Number(r.total)])),
      cashInCents: get(moves, 'CASH_IN'),
      cashOutCents: get(moves, 'CASH_OUT'),
      noSaleOpens: Number(moves.find((m) => m.type === 'NO_SALE')?.n ?? 0),
      expectedCashCents,
    };
  }
}

@Controller('shifts')
export class ShiftsController {
  constructor(@InjectDb() private db: Db, private svc: ShiftsService, private approvals: ApprovalService, private audit: AuditService) {}

  @Get('current')
  @Staff()
  async current(@CurrentStaff() me: StaffAuth) {
    const s = await this.svc.current(me.deviceId);
    return s ? this.svc.summary(s.id) : null;
  }

  @Post('open')
  @Staff()
  async open(@Body(new ZodPipe(open)) b: z.infer<typeof open>, @CurrentStaff() me: StaffAuth) {
    if (!me.deviceId) throw new BadRequestException({ code: 'NO_DEVICE', message: 'Shifts are opened at a registered till' });
    if (await this.svc.current(me.deviceId)) throw new BadRequestException({ code: 'SHIFT_OPEN', message: 'A shift is already open on this till' });
    const [s] = await this.db.insert(shifts).values({ userId: me.sub, deviceId: me.deviceId, openingFloatCents: b.openingFloatCents }).returning();
    await this.audit.log({ userId: me.sub, action: 'SHIFT_OPENED', entity: 'shift', entityId: s.id, details: { float: b.openingFloatCents } });
    return this.svc.summary(s.id);
  }

  @Post('cash')
  @Staff()
  async cash(@Body(new ZodPipe(cash)) b: z.infer<typeof cash>, @CurrentStaff() me: StaffAuth) {
    const s = await this.svc.requireOpen(me);
    if (b.type !== 'NO_SALE' && b.amountCents <= 0) throw new BadRequestException({ code: 'VALIDATION', message: 'Enter an amount' });
    // Opening the drawer without a sale always needs a manager
    const approvedById = b.type === 'NO_SALE' ? await this.approvals.require(me, b.approval as Approval, 'Opening the drawer') : null;
    await this.db.insert(cashMovements).values({
      shiftId: s.id, type: b.type, amountCents: b.type === 'NO_SALE' ? 0 : b.amountCents, reason: b.reason, userId: me.sub, approvedById,
    });
    await this.audit.log({
      userId: approvedById ?? me.sub, action: b.type === 'NO_SALE' ? 'DRAWER_OPENED_NO_SALE' : b.type, entity: 'shift', entityId: s.id,
      details: { amountCents: b.amountCents, reason: b.reason, cashier: me.sub },
    });
    return this.svc.summary(s.id);
  }

  @Post('close')
  @HttpCode(200)
  @Staff()
  async close(@Body(new ZodPipe(close)) b: z.infer<typeof close>, @CurrentStaff() me: StaffAuth) {
    const s = await this.svc.requireOpen(me);
    const sum = await this.svc.summary(s.id);
    await this.db.update(shifts).set({ closedAt: new Date(), countedCashCents: b.countedCashCents, expectedCashCents: sum.expectedCashCents }).where(eq(shifts.id, s.id));
    const differenceCents = b.countedCashCents - sum.expectedCashCents;
    await this.audit.log({ userId: me.sub, action: 'SHIFT_CLOSED', entity: 'shift', entityId: s.id, details: { expected: sum.expectedCashCents, counted: b.countedCashCents, differenceCents, note: b.note } });
    return { ...sum, countedCashCents: b.countedCashCents, differenceCents };
  }

  /** Back office: recent shifts with cash differences. */
  @Get()
  @Staff('MANAGER')
  list(@Query('limit') limit = '50') {
    return this.db.select({
      id: shifts.id, openedAt: shifts.openedAt, closedAt: shifts.closedAt, openedBy: users.name,
      openingFloatCents: shifts.openingFloatCents, expectedCashCents: shifts.expectedCashCents, countedCashCents: shifts.countedCashCents,
      differenceCents: sql<number | null>`${shifts.countedCashCents} - ${shifts.expectedCashCents}`,
    }).from(shifts).innerJoin(users, eq(users.id, shifts.userId)).orderBy(desc(shifts.openedAt)).limit(Math.min(500, Number(limit) || 50));
  }
}

@Module({ controllers: [ShiftsController], providers: [ShiftsService], exports: [ShiftsService] })
export class ShiftsModule {}

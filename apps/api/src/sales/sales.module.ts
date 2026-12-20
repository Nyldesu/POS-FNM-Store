import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql, SQL } from 'drizzle-orm';
import { z } from 'zod';
import { Approval, approvalSchema, ApprovalService } from '../auth/approval.service';
import { AuditService } from '../common/audit.service';
import { atLeast, CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { NotifyService } from '../common/notify.service';
import { dayRange, found, maskPhone, normalisePhone, storeDate } from '../common/util';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb, Tx } from '../db/db.module';
import {
  members, parkedSales, payments, products, refundLines, refunds, saleLines, sales, stockMovements, users,
} from '../db/schema';
import { MembersModule, MembersService } from '../members/members.module';
import { PointsService } from '../members/points.service';
import { SettingsService } from '../settings/settings.module';
import { ShiftsModule, ShiftsService } from '../shifts/shifts.module';
import { priceSale, PricingResult } from './pricing';

/** Payment methods the till can take. */
const PAYMENT_METHODS = ['CASH', 'CARD', 'GCASH', 'MAYA', 'QRPH', 'OTHER'] as const;

const discount = z.object({ type: z.enum(['PERCENT', 'AMOUNT']), value: z.number().min(0) }).optional();
const cartSchema = z.object({
  lines: z.array(z.object({
    productId: z.string().uuid(),
    qty: z.number().int().min(1).max(10_000),
    discount,
    priceOverrideCents: z.number().int().min(0).optional(),
  })).min(1, 'The cart is empty').max(200),
  orderDiscount: discount,
  memberId: z.string().uuid().optional(),
  redeemPoints: z.number().int().min(0).optional(),
});
const checkoutSchema = cartSchema.extend({
  redeemToken: z.string().optional(),
  payments: z.array(z.object({
    method: z.enum(PAYMENT_METHODS),
    amountCents: z.number().int().min(0), // CASH: the amount handed over
    reference: z.string().max(80).optional(),
  })).min(1),
  approval: approvalSchema,
  parkedSaleId: z.string().uuid().optional(),
  note: z.string().max(200).optional(),
});
const refundSchema = z.object({
  lines: z.array(z.object({ saleLineId: z.string().uuid(), qty: z.number().int().min(1) })).min(1),
  method: z.enum(PAYMENT_METHODS),
  reason: z.string().min(2).max(200),
  approval: approvalSchema,
});
const parkSchema = z.object({ label: z.string().min(1).max(60), cart: z.record(z.unknown()) });
const sendSchema = z.object({ phone: z.string().optional() });

type Cart = z.infer<typeof cartSchema>;

@Injectable()
export class SalesService {
  constructor(
    @InjectDb() private db: Db,
    private settings: SettingsService,
    private points: PointsService,
    private membersSvc: MembersService,
  ) {}

  /** Prices a cart with current products, tax and loyalty rules. Used by quote and checkout. */
  async price(cart: Cart, tx: Tx = this.db) {
    const ids = [...new Set(cart.lines.map((l) => l.productId))];
    const rows = await tx.select().from(products).where(inArray(products.id, ids));
    const byId = new Map(rows.map((p) => [p.id, p]));
    const store = await this.settings.store(tx);
    const loyalty = await this.settings.loyalty(tx);
    const member = cart.memberId ? await this.membersSvc.get(cart.memberId, tx) : undefined;
    if (member && !member.active) throw new BadRequestException({ code: 'MEMBER_INACTIVE', message: 'This membership is closed' });
    const birthdayMonth = !!member?.birthday && Number(member.birthday.slice(5, 7)) === Number(storeDate().slice(5, 7));
    let overrides = 0;
    const lines = cart.lines.map((l) => {
      const p = byId.get(l.productId);
      if (!p || !p.active) throw new BadRequestException({ code: 'PRODUCT', message: 'A product in the cart is no longer sold' });
      const price = l.priceOverrideCents ?? p.priceCents;
      if (price !== p.priceCents) overrides++;
      return { productId: p.id, name: p.name, qty: l.qty, unitPriceCents: price, taxable: p.taxable, earnsPoints: p.earnsPoints, discount: l.discount, trackStock: p.trackStock };
    });
    const useLoyalty = loyalty.enabled && !!member;
    const result = priceSale({
      lines,
      orderDiscount: cart.orderDiscount,
      gstRateBps: store.gstRateBps,
      pricesIncludeGst: store.pricesIncludeGst,
      loyalty: useLoyalty ? { ...loyalty, multiplier: birthdayMonth ? loyalty.birthdayMultiplier : 1 } : undefined,
      redeemPoints: useLoyalty ? cart.redeemPoints : 0,
    });
    const balance = member ? await this.points.balance(member.id, tx) : 0;
    const approvalReasons: string[] = [];
    if (overrides) approvalReasons.push('Price override');
    if (result.maxDiscountPercent > store.discountApprovalPercent + 1e-9) approvalReasons.push(`Discount above ${store.discountApprovalPercent}%`);
    return { result, lines, store, loyalty, member, balance, birthdayMonth, approvalReasons };
  }
}

@Controller()
export class SalesController {
  constructor(
    @InjectDb() private db: Db,
    private svc: SalesService,
    private shifts: ShiftsService,
    private approvals: ApprovalService,
    private points: PointsService,
    private membersSvc: MembersService,
    private audit: AuditService,
    private notify: NotifyService,
    private settings: SettingsService,
  ) {}

  /** Live totals for the till while the cart changes. Nothing is saved. */
  @Post('sales/quote')
  @HttpCode(200)
  @Staff()
  async quote(@Body(new ZodPipe(cartSchema)) cart: Cart) {
    const { result, balance, loyalty, member, birthdayMonth, approvalReasons } = await this.svc.price(cart);
    const redeemProblem = this.redeemProblem(cart.redeemPoints, result, balance, loyalty.minRedeemPoints);
    return {
      ...result,
      lines: result.lines.map(({ discount: _d, ...l }) => l),
      member: member ? { id: member.id, name: member.name, balance, birthdayMonth } : null,
      approvalRequired: approvalReasons,
      redeemProblem,
    };
  }

  private redeemProblem(requested: number | undefined, r: PricingResult, balance: number, min: number) {
    if (!requested) return null;
    if (requested > balance) return `Only ${balance} points available`;
    if (requested < min) return `At least ${min} points needed to redeem`;
    if (r.pointsRedeemed < requested) return `Only ${r.pointsRedeemed} points can be used on this bill`;
    return null;
  }

  @Post('sales')
  @Staff()
  async checkout(@Body(new ZodPipe(checkoutSchema)) body: z.infer<typeof checkoutSchema>, @CurrentStaff() me: StaffAuth) {
    if (body.redeemPoints) {
      if (!body.memberId) throw new BadRequestException({ code: 'NO_MEMBER', message: 'Add a member to use points' });
      this.membersSvc.checkRedeemToken(body.redeemToken, body.memberId);
    }

    const saleId = await this.db.transaction(async (tx) => {
      const shift = await this.shifts.requireOpen(me, tx);
      if (body.memberId) await this.points.lock(tx, body.memberId);
      const { result: r, lines, member, balance, loyalty, approvalReasons } = await this.svc.price(body, tx);

      const problem = this.redeemProblem(body.redeemPoints, r, balance, loyalty.minRedeemPoints);
      if (problem) throw new BadRequestException({ code: 'POINTS', message: problem });

      let approvedById: string | null = null;
      if (approvalReasons.length) approvedById = await this.approvals.require(me, body.approval as Approval, approvalReasons.join(' and '));

      // Payments: card/QR amounts must not exceed the bill; cash covers the rest and gets change.
      const nonCash = body.payments.filter((p) => p.method !== 'CASH');
      const nonCashTotal = nonCash.reduce((a, p) => a + p.amountCents, 0);
      const cashGiven = body.payments.filter((p) => p.method === 'CASH').reduce((a, p) => a + p.amountCents, 0);
      if (nonCashTotal > r.totalCents) throw new BadRequestException({ code: 'PAYMENT', message: 'Card and QR payments are more than the bill' });
      const cashDue = r.totalCents - nonCashTotal;
      if (cashGiven < cashDue) throw new BadRequestException({ code: 'PAYMENT', message: `Still due: ${(cashDue - cashGiven) / 100}` });
      if (cashDue === 0 && cashGiven > 0) throw new BadRequestException({ code: 'PAYMENT', message: 'No cash is due on this bill' });

      const [{ n }] = (await tx.execute(sql`select nextval(pg_get_serial_sequence('sales', 'number'))::int as n`)).rows as { n: number }[];
      const receiptNo = `R${storeDate().replace(/-/g, '').slice(2)}-${String(n).padStart(6, '0')}`;
      const [sale] = await tx.insert(sales).values({
        number: n, receiptNo, userId: me.sub, approvedById, shiftId: shift.id, memberId: member?.id ?? null,
        subtotalCents: r.subtotalCents, discountCents: r.discountCents, pointsDiscountCents: r.pointsDiscountCents,
        taxCents: r.taxCents, totalCents: r.totalCents,
        pointsEarned: r.pointsEarned + r.pointsBonus, pointsRedeemed: r.pointsRedeemed, note: body.note,
      }).returning();

      await tx.insert(saleLines).values(r.lines.map((l) => ({
        saleId: sale.id, productId: l.productId, name: l.name, qty: l.qty, unitPriceCents: l.unitPriceCents,
        discountCents: l.lineDiscountCents + l.orderDiscountCents, pointsDiscountCents: l.pointsDiscountCents,
        lineTotalCents: l.lineTotalCents, taxCents: l.taxCents, earnableCents: l.earnableCents,
      })));

      const payRows: (typeof payments.$inferInsert)[] = nonCash.filter((p) => p.amountCents > 0).map((p) => ({ saleId: sale.id, method: p.method, amountCents: p.amountCents, reference: p.reference }));
      if (cashDue > 0) payRows.push({ saleId: sale.id, method: 'CASH', amountCents: cashDue, tenderedCents: cashGiven, changeCents: cashGiven - cashDue });
      if (payRows.length) await tx.insert(payments).values(payRows);

      const stockRows = r.lines.filter((_, i) => lines[i].trackStock).map((l) => ({ productId: l.productId, qty: -l.qty, reason: 'SALE' as const, saleId: sale.id, userId: me.sub }));
      if (stockRows.length) await tx.insert(stockMovements).values(stockRows);

      if (member) {
        await this.points.add(tx, { memberId: member.id, type: 'REDEEM', points: -r.pointsRedeemed, saleId: sale.id });
        await this.points.add(tx, { memberId: member.id, type: 'EARN', points: r.pointsEarned, saleId: sale.id });
        await this.points.add(tx, { memberId: member.id, type: 'BONUS', points: r.pointsBonus, saleId: sale.id, reason: 'Birthday month' });
      }

      if (body.parkedSaleId) await tx.delete(parkedSales).where(eq(parkedSales.id, body.parkedSaleId));
      if (approvedById && approvedById !== me.sub) {
        await this.audit.log({ userId: approvedById, action: 'SALE_APPROVED', entity: 'sale', entityId: sale.id, details: { reasons: approvalReasons, cashier: me.sub } }, tx);
      } else if (approvalReasons.length) {
        await this.audit.log({ userId: me.sub, action: 'SALE_DISCOUNT_OR_OVERRIDE', entity: 'sale', entityId: sale.id, details: { reasons: approvalReasons } }, tx);
      }
      return sale.id;
    });
    return this.receipt(saleId, me);
  }

  /** Today's sales on this till's shift for cashiers; any date for managers. */
  @Get('sales')
  @Staff()
  async list(@CurrentStaff() me: StaffAuth, @Query('date') date?: string, @Query('q') q?: string) {
    const conds: SQL[] = [];
    if (q) conds.push(eq(sales.receiptNo, q.trim().toUpperCase()));
    else if (atLeast(me.role, 'MANAGER')) {
      const [from, to] = dayRange(date ?? storeDate());
      conds.push(sql`${sales.createdAt} >= ${from.toISOString()} and ${sales.createdAt} < ${to.toISOString()}`);
    } else {
      const shift = await this.shifts.current(me.deviceId);
      if (!shift) return [];
      conds.push(eq(sales.shiftId, shift.id));
    }
    return this.db.select({
      id: sales.id, receiptNo: sales.receiptNo, createdAt: sales.createdAt, totalCents: sales.totalCents, status: sales.status,
      cashier: users.name, member: members.name, pointsEarned: sales.pointsEarned,
    }).from(sales).innerJoin(users, eq(users.id, sales.userId)).leftJoin(members, eq(members.id, sales.memberId))
      .where(and(...conds)).orderBy(desc(sales.createdAt)).limit(300);
  }

  @Get('sales/:id')
  @Staff()
  receiptRoute(@Param('id', ParseUUIDPipe) id: string, @CurrentStaff() me: StaffAuth) {
    return this.receipt(id, me);
  }

  async receipt(id: string, me: StaffAuth) {
    const [sale] = await this.db.select().from(sales).where(eq(sales.id, id));
    found(sale, 'Sale');
    const [lines, pays, refs, [cashier], store] = await Promise.all([
      this.db.select().from(saleLines).where(eq(saleLines.saleId, id)),
      this.db.select().from(payments).where(eq(payments.saleId, id)),
      this.db.select().from(refunds).where(eq(refunds.saleId, id)),
      this.db.select({ name: users.name }).from(users).where(eq(users.id, sale.userId)),
      this.settings.store(),
    ]);
    let member = null;
    if (sale.memberId) {
      const m = await this.membersSvc.get(sale.memberId);
      member = { id: m.id, name: m.name, memberNo: m.memberNo, phone: atLeast(me.role, 'MANAGER') ? m.phone : maskPhone(m.phone), balance: await this.points.balance(m.id) };
    }
    return { ...sale, cashier: cashier?.name, lines, payments: pays, refunds: refs, member, store };
  }

  @Post('sales/:id/refunds')
  @Staff()
  async refund(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(refundSchema)) b: z.infer<typeof refundSchema>, @CurrentStaff() me: StaffAuth) {
    const approvedById = await this.approvals.require(me, b.approval as Approval, 'A refund');
    await this.db.transaction(async (tx) => {
      const [sale] = await tx.select().from(sales).where(eq(sales.id, id)).for('update');
      found(sale, 'Sale');
      const shift = await this.shifts.current(me.deviceId, tx);
      if (b.method === 'CASH' && !shift) throw new BadRequestException({ code: 'NO_SHIFT', message: 'Cash refunds need an open shift on this till' });
      const lines = await tx.select().from(saleLines).where(eq(saleLines.saleId, id));
      const prior = await tx.select({
        saleLineId: refundLines.saleLineId,
        amount: sql<number>`sum(${refundLines.amountCents})::int`,
        tax: sql<number>`sum(${refundLines.taxCents})::int`,
      }).from(refundLines).innerJoin(refunds, eq(refunds.id, refundLines.refundId)).where(eq(refunds.saleId, id)).groupBy(refundLines.saleLineId);
      const priorBy = new Map(prior.map((p) => [p.saleLineId, p]));

      let amount = 0, earnable = 0, pointsCents = 0;
      const rows: { saleLineId: string; qty: number; amountCents: number; taxCents: number }[] = [];
      const lineProducts: { productId: string; qty: number }[] = [];
      for (const req of b.lines) {
        const line = lines.find((l) => l.id === req.saleLineId);
        if (!line) throw new BadRequestException({ code: 'LINE', message: 'That item is not on this receipt' });
        const remaining = line.qty - line.refundedQty;
        if (req.qty > remaining) throw new BadRequestException({ code: 'QTY', message: `Only ${remaining} × ${line.name} left to refund` });
        const p = priorBy.get(line.id);
        const last = req.qty === remaining; // last units take the exact remainder, so totals always match
        const amt = last ? line.lineTotalCents - Number(p?.amount ?? 0) : Math.round((line.lineTotalCents * req.qty) / line.qty);
        const tax = last ? line.taxCents - Number(p?.tax ?? 0) : Math.round((line.taxCents * req.qty) / line.qty);
        rows.push({ saleLineId: line.id, qty: req.qty, amountCents: amt, taxCents: tax });
        amount += amt;
        earnable += Math.round((line.earnableCents * req.qty) / line.qty);
        pointsCents += Math.round((line.pointsDiscountCents * req.qty) / line.qty);
        await tx.update(saleLines).set({ refundedQty: line.refundedQty + req.qty }).where(eq(saleLines.id, line.id));
        line.refundedQty += req.qty;
        lineProducts.push({ productId: line.productId, qty: req.qty });
      }
      const fully = lines.every((l) => l.refundedQty >= l.qty);

      // Points: take back what this part earned, give back what was spent on it
      let reversed = 0, restored = 0;
      if (sale.memberId) {
        await this.points.lock(tx, sale.memberId);
        const [prev] = await tx.select({ rev: sql<number>`coalesce(sum(${refunds.pointsReversed}),0)::int`, res: sql<number>`coalesce(sum(${refunds.pointsRestored}),0)::int` })
          .from(refunds).where(eq(refunds.saleId, id));
        const totalEarnable = lines.reduce((a, l) => a + l.earnableCents, 0);
        reversed = fully ? sale.pointsEarned - Number(prev.rev) : totalEarnable ? Math.round((sale.pointsEarned * earnable) / totalEarnable) : 0;
        restored = fully ? sale.pointsRedeemed - Number(prev.res) : sale.pointsDiscountCents ? Math.round((sale.pointsRedeemed * pointsCents) / sale.pointsDiscountCents) : 0;
      }

      const [refund] = await tx.insert(refunds).values({
        saleId: id, userId: me.sub, approvedById, shiftId: shift?.id, reason: b.reason, method: b.method,
        amountCents: amount, pointsReversed: reversed, pointsRestored: restored,
      }).returning();
      await tx.insert(refundLines).values(rows.map((r) => ({ ...r, refundId: refund.id })));

      if (sale.memberId) {
        await this.points.add(tx, { memberId: sale.memberId, type: 'REFUND_REVERSE', points: -reversed, saleId: id, refundId: refund.id });
        await this.points.add(tx, { memberId: sale.memberId, type: 'REFUND_RESTORE', points: restored, saleId: id, refundId: refund.id });
      }
      const tracked = await tx.select({ id: products.id }).from(products).where(and(inArray(products.id, lineProducts.map((l) => l.productId)), eq(products.trackStock, true)));
      const trackedIds = new Set(tracked.map((t) => t.id));
      const stockRows = lineProducts.filter((l) => trackedIds.has(l.productId)).map((l) => ({ productId: l.productId, qty: l.qty, reason: 'REFUND' as const, saleId: id, userId: me.sub }));
      if (stockRows.length) await tx.insert(stockMovements).values(stockRows);
      await tx.update(sales).set({ status: fully ? 'REFUNDED' : 'PARTIALLY_REFUNDED' }).where(eq(sales.id, id));
      await this.audit.log({
        userId: approvedById, action: 'REFUND', entity: 'sale', entityId: id,
        details: { refundId: refund.id, amountCents: amount, method: b.method, reason: b.reason, cashier: me.sub, pointsReversed: reversed, pointsRestored: restored },
      }, tx);
    });
    return this.receipt(id, me);
  }

  /** E-receipt by SMS / WhatsApp. */
  @Post('sales/:id/send')
  @HttpCode(200)
  @Staff()
  async send(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(sendSchema)) b: z.infer<typeof sendSchema>, @CurrentStaff() me: StaffAuth) {
    const r = await this.receipt(id, me);
    let to: string | null = null;
    try {
      to = b.phone ? normalisePhone(b.phone) : null;
    } catch (e) {
      throw new BadRequestException({ code: 'PHONE', message: (e as Error).message });
    }
    if (!to && r.memberId) to = (await this.membersSvc.get(r.memberId)).phone;
    if (!to) throw new BadRequestException({ code: 'PHONE', message: 'Enter a phone number' });
    const items = r.lines.map((l) => `${l.qty} x ${l.name} ${(l.lineTotalCents / 100).toFixed(2)}`).join('\n');
    const pts = r.member ? `\nPoints earned: ${r.pointsEarned}. Balance: ${r.member.balance}` : '';
    await this.notify.sms(to, `${r.store.storeName}\nReceipt ${r.receiptNo}\n${items}\nTotal ₱${(r.totalCents / 100).toFixed(2)}${r.taxCents ? ` (incl. tax ${(r.taxCents / 100).toFixed(2)})` : ''}${pts}`);
    await this.audit.log({ userId: me.sub, action: 'ERECEIPT_SENT', entity: 'sale', entityId: id });
    return { sent: true, to: maskPhone(to) };
  }

  // ----- Parked sales -----

  @Get('parked')
  @Staff()
  parked() {
    return this.db.select().from(parkedSales).orderBy(desc(parkedSales.createdAt));
  }

  @Post('parked')
  @Staff()
  async park(@Body(new ZodPipe(parkSchema)) b: z.infer<typeof parkSchema>, @CurrentStaff() me: StaffAuth) {
    return (await this.db.insert(parkedSales).values({ label: b.label, cart: b.cart, userId: me.sub }).returning())[0];
  }

  @Delete('parked/:id')
  @Staff()
  async unpark(@Param('id', ParseUUIDPipe) id: string) {
    await this.db.delete(parkedSales).where(eq(parkedSales.id, id));
    return { ok: true };
  }
}

@Module({ imports: [MembersModule, ShiftsModule], controllers: [SalesController], providers: [SalesService] })
export class SalesModule {}


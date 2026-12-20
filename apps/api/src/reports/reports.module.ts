import { BadRequestException, Controller, Get, Header, Module, Query } from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { Staff } from '../common/auth';
import { dayRange, storeDate } from '../common/util';
import { Db, InjectDb } from '../db/db.module';
import {
  auditLog, categories, members, payments, pointsLedger, products, refundLines, refunds, saleLines, sales, users,
} from '../db/schema';
import { SettingsService } from '../settings/settings.module';

const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Turns ?from=&to= (store-local dates, inclusive) into a time range. Defaults to today. */
function range(from?: string, to?: string): [Date, Date] {
  const f = isDate(from) ? from! : storeDate();
  const t = isDate(to) ? to! : f;
  if (t < f) throw new BadRequestException({ code: 'RANGE', message: '"To" is before "from"' });
  return [dayRange(f)[0], dayRange(t)[1]];
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Quote, and neutralise spreadsheet formulas
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

@Controller('reports')
@Staff('MANAGER')
export class ReportsController {
  constructor(@InjectDb() private db: Db, private settings: SettingsService) {}

  /** End-of-day (Z) report. */
  @Get('z')
  async z(@Query('date') date?: string) {
    const [from, to] = range(date, date);
    const inSales = and(gte(sales.createdAt, from), lt(sales.createdAt, to));
    const inRefunds = and(gte(refunds.createdAt, from), lt(refunds.createdAt, to));
    const [s] = await this.db.select({
      count: sql<number>`count(*)::int`,
      gross: sql<number>`coalesce(sum(${sales.subtotalCents}),0)::int`,
      discounts: sql<number>`coalesce(sum(${sales.discountCents}),0)::int`,
      pointsDiscounts: sql<number>`coalesce(sum(${sales.pointsDiscountCents}),0)::int`,
      tax: sql<number>`coalesce(sum(${sales.taxCents}),0)::int`,
      total: sql<number>`coalesce(sum(${sales.totalCents}),0)::int`,
      memberSales: sql<number>`count(${sales.memberId})::int`,
    }).from(sales).where(inSales);
    const [r] = await this.db.select({
      count: sql<number>`count(distinct ${refunds.id})::int`,
      total: sql<number>`coalesce(sum(${refundLines.amountCents}),0)::int`,
      tax: sql<number>`coalesce(sum(${refundLines.taxCents}),0)::int`,
    }).from(refunds).innerJoin(refundLines, eq(refundLines.refundId, refunds.id)).where(inRefunds);
    const pay = await this.db.select({ method: payments.method, total: sql<number>`sum(${payments.amountCents})::int` })
      .from(payments).innerJoin(sales, eq(sales.id, payments.saleId)).where(inSales).groupBy(payments.method);
    const refPay = await this.db.select({ method: refunds.method, total: sql<number>`sum(${refunds.amountCents})::int` })
      .from(refunds).where(inRefunds).groupBy(refunds.method);
    const methods = ['CASH', 'CARD', 'GCASH', 'MAYA', 'QRPH', 'PAYNOW', 'NETS_QR', 'OTHER'].map((m) => {
      const inn = Number(pay.find((p) => p.method === m)?.total ?? 0);
      const out = Number(refPay.find((p) => p.method === m)?.total ?? 0);
      return { method: m, salesCents: inn, refundsCents: out, netCents: inn - out };
    }).filter((m) => m.salesCents || m.refundsCents);
    const n = Number(s.count);
    return {
      date: date ?? storeDate(),
      store: await this.settings.store(),
      transactions: n,
      grossSalesCents: Number(s.gross),
      discountsCents: Number(s.discounts),
      pointsRedeemedCents: Number(s.pointsDiscounts),
      refundsCount: Number(r.count),
      refundsCents: Number(r.total),
      netSalesCents: Number(s.total) - Number(r.total),
      gstCollectedCents: Number(s.tax) - Number(r.tax),
      averageBasketCents: n ? Math.round(Number(s.total) / n) : 0,
      memberTransactions: Number(s.memberSales),
      byPaymentMethod: methods,
    };
  }

  @Get('products')
  async products(@Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = range(from, to);
    const where = and(gte(sales.createdAt, f), lt(sales.createdAt, t));
    const top = await this.db.select({
      productId: saleLines.productId, name: saleLines.name,
      qty: sql<number>`sum(${saleLines.qty} - ${saleLines.refundedQty})::int`,
      revenueCents: sql<number>`sum(${saleLines.lineTotalCents} - ${saleLines.taxCents})::int`,
      costCents: sql<number>`sum((${saleLines.qty} - ${saleLines.refundedQty}) * ${products.costCents})::int`,
    }).from(saleLines).innerJoin(sales, eq(sales.id, saleLines.saleId)).innerJoin(products, eq(products.id, saleLines.productId))
      .where(where).groupBy(saleLines.productId, saleLines.name).orderBy(desc(sql`2`)).limit(500);
    const byCategory = await this.db.select({
      category: sql<string>`coalesce(${categories.name}, 'Uncategorised')`,
      qty: sql<number>`sum(${saleLines.qty} - ${saleLines.refundedQty})::int`,
      revenueCents: sql<number>`sum(${saleLines.lineTotalCents} - ${saleLines.taxCents})::int`,
    }).from(saleLines).innerJoin(sales, eq(sales.id, saleLines.saleId)).innerJoin(products, eq(products.id, saleLines.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId)).where(where).groupBy(sql`1`).orderBy(desc(sql`3`));
    const sorted = top.map((p) => ({ ...p, qty: Number(p.qty), revenueCents: Number(p.revenueCents), costCents: Number(p.costCents) }))
      .sort((a, b) => b.qty - a.qty);
    return { products: sorted, byCategory: byCategory.map((c) => ({ ...c, qty: Number(c.qty), revenueCents: Number(c.revenueCents) })) };
  }

  @Get('staff')
  async staff(@Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = range(from, to);
    const rows = await this.db.select({
      userId: users.id, name: users.name,
      transactions: sql<number>`count(*)::int`,
      totalCents: sql<number>`sum(${sales.totalCents})::int`,
      discountsCents: sql<number>`sum(${sales.discountCents})::int`,
      memberSales: sql<number>`count(${sales.memberId})::int`,
    }).from(sales).innerJoin(users, eq(users.id, sales.userId)).where(and(gte(sales.createdAt, f), lt(sales.createdAt, t)))
      .groupBy(users.id, users.name).orderBy(desc(sql`4`));
    return rows.map((r) => ({ ...r, transactions: Number(r.transactions), totalCents: Number(r.totalCents), discountsCents: Number(r.discountsCents), memberSales: Number(r.memberSales) }));
  }

  @Get('members')
  async members(@Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = range(from, to);
    const inSales = and(gte(sales.createdAt, f), lt(sales.createdAt, t));
    const [counts] = await this.db.select({
      total: sql<number>`count(*) filter (where ${members.active})::int`,
      newInPeriod: sql<number>`count(*) filter (where ${members.createdAt} >= ${f.toISOString()} and ${members.createdAt} < ${t.toISOString()})::int`,
      consented: sql<number>`count(*) filter (where ${members.marketingConsent} and ${members.active})::int`,
      deletionRequests: sql<number>`count(*) filter (where ${members.deletionRequestedAt} is not null and ${members.active})::int`,
    }).from(members);
    const [active] = await this.db.select({ n: sql<number>`count(distinct ${sales.memberId})::int` }).from(sales).where(inSales);
    const basket = await this.db.select({
      isMember: sql<boolean>`${sales.memberId} is not null`,
      transactions: sql<number>`count(*)::int`,
      avgCents: sql<number>`coalesce(round(avg(${sales.totalCents})),0)::int`,
      totalCents: sql<number>`coalesce(sum(${sales.totalCents}),0)::int`,
    }).from(sales).where(inSales).groupBy(sql`1`);
    const top = await this.db.select({
      id: members.id, name: members.name, memberNo: members.memberNo,
      spendCents: sql<number>`sum(${sales.totalCents})::int`, visits: sql<number>`count(*)::int`,
    }).from(sales).innerJoin(members, eq(members.id, sales.memberId)).where(inSales).groupBy(members.id).orderBy(desc(sql`4`)).limit(20);
    const ledgerInPeriod = await this.db.select({ type: pointsLedger.type, points: sql<number>`sum(${pointsLedger.points})::int` })
      .from(pointsLedger).where(and(gte(pointsLedger.createdAt, f), lt(pointsLedger.createdAt, t))).groupBy(pointsLedger.type);
    const [outstanding] = await this.db.select({ points: sql<number>`coalesce(sum(${pointsLedger.points}),0)::int` }).from(pointsLedger);
    const loyalty = await this.settings.loyalty();
    const pts = Number(outstanding.points);
    const visitors = Number(active.n);
    const memberBasket = basket.find((b) => b.isMember);
    return {
      totalMembers: Number(counts.total),
      newMembers: Number(counts.newInPeriod),
      activeMembers: visitors,
      marketingConsented: Number(counts.consented),
      pendingDeletionRequests: Number(counts.deletionRequests),
      memberVsGuest: basket.map((b) => ({ type: b.isMember ? 'Member' : 'Guest', transactions: Number(b.transactions), averageBasketCents: Number(b.avgCents), totalCents: Number(b.totalCents) })),
      visitsPerActiveMember: visitors && memberBasket ? Number(memberBasket.transactions) / visitors : 0,
      topMembers: top.map((m) => ({ ...m, spendCents: Number(m.spendCents), visits: Number(m.visits) })),
      pointsInPeriod: Object.fromEntries(ledgerInPeriod.map((l) => [l.type, Number(l.points)])),
      outstandingPoints: pts,
      // What all unused points would cost if every one were redeemed: an accounting liability
      outstandingValueCents: Math.floor((pts * 100) / loyalty.pointsPerDollarOff),
    };
  }

  /** Sales export for the accountant. */
  @Get('sales.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = range(from, to);
    const rows = await this.db.select({
      receiptNo: sales.receiptNo, createdAt: sales.createdAt, status: sales.status, cashier: users.name, memberNo: members.memberNo,
      subtotal: sales.subtotalCents, discount: sales.discountCents, points: sales.pointsDiscountCents, gst: sales.taxCents, total: sales.totalCents,
      methods: sql<string>`(select string_agg(p.method::text || ' ' || (p.amount_cents / 100.0)::text, '; ') from payments p where p.sale_id = "sales"."id")`,
      refunded: sql<number>`(select coalesce(sum(r.amount_cents),0)::int from refunds r where r.sale_id = "sales"."id")`,
    }).from(sales).innerJoin(users, eq(users.id, sales.userId)).leftJoin(members, eq(members.id, sales.memberId))
      .where(and(gte(sales.createdAt, f), lt(sales.createdAt, t))).orderBy(sales.createdAt);
    const d = (c: number) => (c / 100).toFixed(2);
    const head = ['Receipt', 'Date (UTC)', 'Status', 'Cashier', 'Member', 'Subtotal', 'Discount', 'Points used', 'Tax', 'Total paid', 'Refunded', 'Payments'];
    const body = rows.map((r) => [r.receiptNo, r.createdAt.toISOString(), r.status, r.cashier, r.memberNo, d(r.subtotal), d(r.discount), d(r.points), d(r.gst), d(r.total), d(Number(r.refunded)), r.methods]);
    return [head, ...body].map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
  }
}

@Controller('audit')
@Staff('ADMIN')
export class AuditController {
  constructor(@InjectDb() private db: Db) {}

  @Get()
  list(@Query('action') action?: string, @Query('limit') limit = '200') {
    return this.db.select({
      id: auditLog.id, createdAt: auditLog.createdAt, action: auditLog.action, actorKind: auditLog.actorKind,
      user: users.name, entity: auditLog.entity, entityId: auditLog.entityId, details: auditLog.details,
    }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
      .where(action ? eq(auditLog.action, action) : undefined).orderBy(desc(auditLog.createdAt)).limit(Math.min(1000, Number(limit) || 200));
  }
}

@Module({ controllers: [ReportsController, AuditController] })
export class ReportsModule {}

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, desc, eq, gt, lte, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { NotifyService } from '../common/notify.service';
import { Db, InjectDb, Tx } from '../db/db.module';
import { members, pointsLedger } from '../db/schema';
import { SettingsService } from '../settings/settings.module';

type PointsType = (typeof pointsLedger.$inferInsert)['type'];

/**
 * Points are a ledger: every earn, redeem, adjustment and expiry is a row, and the balance is their sum.
 * Debits use up the oldest credits first (first in, first out), which is what makes expiry work.
 */
@Injectable()
export class PointsService {
  private log = new Logger('Points');

  constructor(
    @InjectDb() private db: Db,
    private settings: SettingsService,
    private audit: AuditService,
    private notify: NotifyService,
  ) {}

  /** Serialises points changes for one member inside a transaction. */
  async lock(tx: Tx, memberId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'points:' + memberId}))`);
  }

  async balance(memberId: string, tx: Tx = this.db): Promise<number> {
    const [r] = await tx.select({ b: sql<number>`coalesce(sum(${pointsLedger.points}), 0)::int` }).from(pointsLedger).where(eq(pointsLedger.memberId, memberId));
    return Number(r.b);
  }

  async expiryDate(tx: Tx = this.db): Promise<Date | null> {
    const { expiryMonths } = await this.settings.loyalty(tx);
    if (!expiryMonths) return null;
    const d = new Date();
    d.setMonth(d.getMonth() + expiryMonths);
    return d;
  }

  async add(tx: Tx, e: { memberId: string; type: PointsType; points: number; saleId?: string; refundId?: string; reason?: string; userId?: string }) {
    if (!e.points) return;
    const expiresAt = e.points > 0 ? await this.expiryDate(tx) : null;
    await tx.insert(pointsLedger).values({ ...e, expiresAt });
  }

  /** Manual adjustment by an admin. Cannot take the balance below zero. */
  async adjust(memberId: string, points: number, reason: string, userId: string) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, memberId);
      const bal = await this.balance(memberId, tx);
      if (bal + points < 0) throw new BadRequestException({ code: 'POINTS', message: `Balance is only ${bal} points` });
      await this.add(tx, { memberId, type: 'ADJUST', points, reason, userId });
      await this.audit.log({ userId, action: 'POINTS_ADJUSTED', entity: 'member', entityId: memberId, details: { points, reason, before: bal } }, tx);
      return { balance: bal + points };
    });
  }

  /** Points that would expire by `at` and have not been used yet (FIFO). */
  async expiringBy(memberId: string, at: Date, tx: Tx = this.db): Promise<number> {
    const [r] = await tx.select({
      expiring: sql<number>`coalesce(sum(case when ${pointsLedger.points} > 0 and ${pointsLedger.expiresAt} <= ${at.toISOString()} then ${pointsLedger.points} else 0 end), 0)::int`,
      debits: sql<number>`coalesce(sum(case when ${pointsLedger.points} < 0 then -${pointsLedger.points} else 0 end), 0)::int`,
    }).from(pointsLedger).where(eq(pointsLedger.memberId, memberId));
    return Math.max(0, Number(r.expiring) - Number(r.debits));
  }

  async history(memberId: string, limit = 200) {
    return this.db.select().from(pointsLedger).where(eq(pointsLedger.memberId, memberId)).orderBy(desc(pointsLedger.createdAt)).limit(limit);
  }

  /** Daily at 02:00: expire old points. Also callable from the admin dashboard. */
  @Cron('0 2 * * *', { timeZone: 'Asia/Singapore' })
  async runExpiry(): Promise<{ members: number; points: number }> {
    const now = new Date();
    const candidates = await this.db.selectDistinct({ memberId: pointsLedger.memberId }).from(pointsLedger)
      .where(and(gt(pointsLedger.points, 0), lte(pointsLedger.expiresAt, now)));
    let total = 0;
    let count = 0;
    for (const { memberId } of candidates) {
      await this.db.transaction(async (tx) => {
        await this.lock(tx, memberId);
        const due = await this.expiringBy(memberId, now, tx);
        if (due > 0) {
          await tx.insert(pointsLedger).values({ memberId, type: 'EXPIRE', points: -due, reason: 'Points expired' });
          total += due;
          count++;
        }
      });
    }
    if (count) await this.audit.log({ actorKind: 'system', action: 'POINTS_EXPIRED', details: { members: count, points: total } });
    this.log.log(`Expired ${total} points for ${count} members`);
    return { members: count, points: total };
  }

  /** Daily at 10:00: remind members whose points expire soon (once per day per member). */
  @Cron('0 10 * * *', { timeZone: 'Asia/Singapore' })
  async sendReminders(): Promise<number> {
    const { reminderDaysBefore, enabled } = await this.settings.loyalty();
    if (!enabled || !reminderDaysBefore) return 0;
    const at = new Date(Date.now() + reminderDaysBefore * 86_400_000);
    const dayStart = new Date(at.getTime() - 86_400_000);
    // Members with credits whose expiry falls on the reminder day
    const rows = await this.db.selectDistinct({ id: members.id, phone: members.phone, consent: members.marketingConsent })
      .from(pointsLedger).innerJoin(members, eq(members.id, pointsLedger.memberId))
      .where(and(gt(pointsLedger.points, 0), gt(pointsLedger.expiresAt, dayStart), lte(pointsLedger.expiresAt, at), eq(members.active, true)));
    let sent = 0;
    for (const m of rows) {
      const pts = await this.expiringBy(m.id, at);
      if (!pts || !m.phone) continue;
      // An expiry notice is a service message about their account, not marketing.
      await this.notify.sms(m.phone, `Reminder: ${pts} of your member points expire within ${reminderDaysBefore} days. Use them on your next visit!`).catch(() => undefined);
      sent++;
    }
    return sent;
  }
}

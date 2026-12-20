import { Body, Controller, Get, Global, Injectable, Module, Put } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb, Tx } from '../db/db.module';
import { loyaltySettings, storeSettings } from '../db/schema';

export type StoreSettings = typeof storeSettings.$inferSelect;
export type LoyaltySettings = typeof loyaltySettings.$inferSelect;

@Injectable()
export class SettingsService {
  constructor(@InjectDb() private db: Db) {}

  async store(tx: Tx = this.db): Promise<StoreSettings> {
    const [row] = await tx.select().from(storeSettings).where(eq(storeSettings.id, 1));
    if (row) return row;
    const [created] = await tx.insert(storeSettings).values({ id: 1 }).onConflictDoNothing().returning();
    return created ?? (await this.store(tx));
  }

  async loyalty(tx: Tx = this.db): Promise<LoyaltySettings> {
    const [row] = await tx.select().from(loyaltySettings).where(eq(loyaltySettings.id, 1));
    if (row) return row;
    const [created] = await tx.insert(loyaltySettings).values({ id: 1 }).onConflictDoNothing().returning();
    return created ?? (await this.loyalty(tx));
  }

  async updateStore(patch: Partial<StoreSettings>) {
    await this.store();
    const [row] = await this.db.update(storeSettings).set(patch).where(eq(storeSettings.id, 1)).returning();
    return row;
  }

  async updateLoyalty(patch: Partial<LoyaltySettings>) {
    await this.loyalty();
    const [row] = await this.db.update(loyaltySettings).set(patch).where(eq(loyaltySettings.id, 1)).returning();
    return row;
  }
}

const storeSchema = z.object({
  storeName: z.string().min(1).max(120),
  address: z.string().max(300),
  phone: z.string().max(40),
  gstRegNo: z.string().max(40),
  gstRateBps: z.number().int().min(0).max(5000),
  pricesIncludeGst: z.boolean(),
  receiptFooter: z.string().max(300),
  discountApprovalPercent: z.number().int().min(0).max(100),
  idleLockSeconds: z.number().int().min(15).max(3600),
}).partial();

const loyaltySchema = z.object({
  enabled: z.boolean(),
  spendPerPointCents: z.number().int().min(1).max(10_000_000), // spend this much (cents) for 1 point
  pointsPerDollarOff: z.number().int().min(1).max(100000),
  minRedeemPoints: z.number().int().min(0),
  maxRedeemPercent: z.number().int().min(0).max(100),
  expiryMonths: z.number().int().min(0).max(120), // 0 = points never expire
  birthdayMultiplier: z.number().int().min(1).max(10),
  reminderDaysBefore: z.number().int().min(0).max(365),
}).partial();

@Controller('settings')
export class SettingsController {
  constructor(private settings: SettingsService, private audit: AuditService) {}

  /** Any signed-in staff: the till needs store details, tax and loyalty rules. */
  @Get()
  @Staff()
  async get() {
    return { store: await this.settings.store(), loyalty: await this.settings.loyalty() };
  }

  @Put('store')
  @Staff('ADMIN')
  async putStore(@Body(new ZodPipe(storeSchema)) body: z.infer<typeof storeSchema>, @CurrentStaff() me: StaffAuth) {
    const row = await this.settings.updateStore(body);
    await this.audit.log({ userId: me.sub, action: 'SETTINGS_STORE_UPDATED', entity: 'store_settings', details: body });
    return row;
  }

  @Put('loyalty')
  @Staff('ADMIN')
  async putLoyalty(@Body(new ZodPipe(loyaltySchema)) body: z.infer<typeof loyaltySchema>, @CurrentStaff() me: StaffAuth) {
    const row = await this.settings.updateLoyalty(body);
    await this.audit.log({ userId: me.sub, action: 'SETTINGS_LOYALTY_UPDATED', entity: 'loyalty_settings', details: body });
    return row;
  }
}

@Global()
@Module({ providers: [SettingsService], controllers: [SettingsController], exports: [SettingsService] })
export class SettingsModule {}

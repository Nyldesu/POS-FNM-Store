import { BadRequestException, Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { hashSecret, randomKey, sha256 } from '../common/crypto';
import { found } from '../common/util';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb } from '../db/db.module';
import { clockEntries, devices, users } from '../db/schema';

const pin = z.string().regex(/^\d{4,6}$/, 'PIN must be 4–6 digits');
const userCreate = z.object({
  name: z.string().min(1).max(80),
  staffCode: z.string().regex(/^[A-Za-z0-9]{2,12}$/, 'Staff code: 2–12 letters or digits'),
  role: z.enum(['CASHIER', 'MANAGER', 'ADMIN']),
  pin,
  email: z.string().email().optional(),
  password: z.string().min(10, 'Password needs at least 10 characters').optional(),
});
const userPatch = z.object({
  name: z.string().min(1).max(80),
  role: z.enum(['CASHIER', 'MANAGER', 'ADMIN']),
  active: z.boolean(),
  pin,
  email: z.string().email().nullable(),
  password: z.string().min(10, 'Password needs at least 10 characters'),
  unlock: z.boolean(),
  resetTotp: z.boolean(),
}).partial();
const deviceCreate = z.object({ name: z.string().min(1).max(60) });
const devicePatch = z.object({ active: z.boolean(), name: z.string().min(1).max(60) }).partial();

const publicUser = {
  id: users.id, name: users.name, staffCode: users.staffCode, email: users.email, role: users.role,
  active: users.active, totpEnabled: users.totpEnabled, lockedUntil: users.lockedUntil, createdAt: users.createdAt,
};

@Controller('staff')
@Staff('ADMIN')
export class StaffController {
  constructor(@InjectDb() private db: Db, private audit: AuditService) {}

  @Get()
  list() {
    return this.db.select(publicUser).from(users).orderBy(users.name);
  }

  @Post()
  async create(@Body(new ZodPipe(userCreate)) b: z.infer<typeof userCreate>, @CurrentStaff() me: StaffAuth) {
    if (b.role !== 'CASHIER' && (!b.email || !b.password)) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Managers and admins need an email and password for the back office' });
    }
    const [u] = await this.db.insert(users).values({
      name: b.name, staffCode: b.staffCode.toUpperCase(), role: b.role, email: b.email?.toLowerCase(),
      pinHash: await hashSecret(b.pin), passwordHash: b.password ? await hashSecret(b.password) : null,
    }).returning(publicUser);
    await this.audit.log({ userId: me.sub, action: 'STAFF_CREATED', entity: 'user', entityId: u.id, details: { role: b.role, name: b.name } });
    return u;
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(userPatch)) b: z.infer<typeof userPatch>, @CurrentStaff() me: StaffAuth) {
    found((await this.db.select({ id: users.id }).from(users).where(eq(users.id, id)))[0], 'Staff member');
    if (id === me.sub && (b.active === false || (b.role && b.role !== 'ADMIN'))) {
      throw new BadRequestException({ code: 'SELF', message: "You can't deactivate or demote your own account" });
    }
    const set: Partial<typeof users.$inferInsert> = {};
    if (b.name) set.name = b.name;
    if (b.role) set.role = b.role;
    if (b.active !== undefined) set.active = b.active; // deactivate, never delete: keeps sales history linked
    if (b.email !== undefined) set.email = b.email?.toLowerCase() ?? null;
    if (b.pin) set.pinHash = await hashSecret(b.pin);
    if (b.password) set.passwordHash = await hashSecret(b.password);
    if (b.unlock) Object.assign(set, { failedAttempts: 0, lockedUntil: null });
    if (b.resetTotp) Object.assign(set, { totpEnabled: false, totpSecret: null });
    const [u] = await this.db.update(users).set(set).where(eq(users.id, id)).returning(publicUser);
    const changed = Object.keys(b).filter((k) => !['pin', 'password'].includes(k));
    await this.audit.log({
      userId: me.sub, action: b.role ? 'STAFF_ROLE_CHANGED' : 'STAFF_UPDATED', entity: 'user', entityId: id,
      details: { changed, role: b.role, active: b.active, pinReset: !!b.pin, passwordReset: !!b.password },
    });
    return u;
  }

  @Get(':id/clock')
  clock(@Param('id', ParseUUIDPipe) id: string) {
    return this.db.select().from(clockEntries).where(eq(clockEntries.userId, id)).orderBy(desc(clockEntries.clockIn)).limit(100);
  }
}

@Controller('devices')
@Staff('ADMIN')
export class DevicesController {
  constructor(@InjectDb() private db: Db, private audit: AuditService) {}

  @Get()
  list() {
    return this.db.select({ id: devices.id, name: devices.name, active: devices.active, lastSeenAt: devices.lastSeenAt, createdAt: devices.createdAt })
      .from(devices).orderBy(devices.name);
  }

  /** Registers a till. The key is shown once: type it into the till's setup screen. */
  @Post()
  async create(@Body(new ZodPipe(deviceCreate)) b: z.infer<typeof deviceCreate>, @CurrentStaff() me: StaffAuth) {
    const key = randomKey();
    const [d] = await this.db.insert(devices).values({ name: b.name, keyHash: sha256(key) }).returning({ id: devices.id, name: devices.name });
    await this.audit.log({ userId: me.sub, action: 'DEVICE_REGISTERED', entity: 'device', entityId: d.id, details: { name: b.name } });
    return { ...d, deviceKey: key };
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(devicePatch)) b: z.infer<typeof devicePatch>, @CurrentStaff() me: StaffAuth) {
    const [d] = await this.db.update(devices).set(b).where(eq(devices.id, id)).returning({ id: devices.id, name: devices.name, active: devices.active });
    found(d, 'Device');
    await this.audit.log({ userId: me.sub, action: 'DEVICE_UPDATED', entity: 'device', entityId: id, details: b });
    return d;
  }
}

@Module({ controllers: [StaffController, DevicesController] })
export class StaffModule {}

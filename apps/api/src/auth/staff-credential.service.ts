import { Injectable, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { checkSecret } from '../common/crypto';
import { Db, InjectDb } from '../db/db.module';
import { users } from '../db/schema';

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

type User = typeof users.$inferSelect;

/** Checks staff PINs and passwords, and locks accounts after repeated failures. */
@Injectable()
export class StaffCredentialService {
  constructor(@InjectDb() private db: Db) {}

  async verifyPin(staffCode: string, pin: string): Promise<User> {
    const [user] = await this.db.select().from(users).where(eq(users.staffCode, staffCode.trim()));
    return this.check(user, (u) => checkSecret(pin, u.pinHash), 'Wrong staff code or PIN');
  }

  async verifyPassword(email: string, password: string): Promise<User> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
    return this.check(user, (u) => checkSecret(password, u.passwordHash), 'Wrong email or password');
  }

  private async check(user: User | undefined, test: (u: User) => Promise<boolean>, msg: string): Promise<User> {
    if (!user || !user.active) throw new UnauthorizedException({ code: 'BAD_CREDENTIALS', message: msg });
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException({ code: 'LOCKED', message: 'Account locked after too many attempts. Try again later or ask an admin.' });
    }
    if (!(await test(user))) {
      const failed = user.failedAttempts + 1;
      await this.db.update(users).set({
        failedAttempts: failed >= MAX_ATTEMPTS ? 0 : failed,
        lockedUntil: failed >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      }).where(eq(users.id, user.id));
      throw new UnauthorizedException({ code: 'BAD_CREDENTIALS', message: msg });
    }
    if (user.failedAttempts || user.lockedUntil) {
      await this.db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id));
    }
    return user;
  }
}

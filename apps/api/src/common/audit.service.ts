import { Global, Injectable, Module } from '@nestjs/common';
import { Db, InjectDb, Tx } from '../db/db.module';
import { auditLog } from '../db/schema';

export interface AuditEntry {
  userId?: string | null;
  actorKind?: 'staff' | 'customer' | 'system';
  action: string;
  entity?: string;
  entityId?: string;
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(@InjectDb() private db: Db) {}

  /** Pass `tx` to write inside the same transaction as the action. */
  async log(entry: AuditEntry, tx: Tx = this.db) {
    await tx.insert(auditLog).values({
      userId: entry.userId ?? null,
      actorKind: entry.actorKind ?? 'staff',
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      details: entry.details ?? null,
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}

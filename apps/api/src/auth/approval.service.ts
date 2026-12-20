import { ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { atLeast, StaffAuth } from '../common/auth';
import { StaffCredentialService } from './staff-credential.service';

/** A manager or admin typing their code and PIN on the cashier's screen. */
export const approvalSchema = z.object({ staffCode: z.string().min(1), pin: z.string().min(4).max(8) }).optional();
export type Approval = z.infer<typeof approvalSchema>;

@Injectable()
export class ApprovalService {
  constructor(private creds: StaffCredentialService) {}

  /**
   * Returns the id of the person who approves the action.
   * Managers and admins approve their own actions; cashiers need someone else's code and PIN.
   */
  async require(me: StaffAuth, approval: Approval, what: string): Promise<string> {
    if (atLeast(me.role, 'MANAGER')) return me.sub;
    if (!approval) {
      throw new ForbiddenException({ code: 'APPROVAL_REQUIRED', message: `${what} needs a manager's approval` });
    }
    const approver = await this.creds.verifyPin(approval.staffCode, approval.pin);
    if (!atLeast(approver.role, 'MANAGER')) {
      throw new ForbiddenException({ code: 'APPROVAL_REQUIRED', message: 'That person cannot approve this' });
    }
    return approver.id;
  }
}

import { Body, Controller, Param, Patch } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { AccountsService, PLATFORM_ROLES } from '../accounts/accounts.service.js';

const patchBody = z
  .object({
    role: z.enum(PLATFORM_ROLES, 'invalid_role').optional(),
    blocked: z.boolean('invalid_blocked').optional(),
    /** Why, for the platform journal. */
    note: z.string().trim().max(500, 'note_too_long').optional(),
  })
  .refine((b) => b.role !== undefined || b.blocked !== undefined, 'nothing_to_change');

/** People of the platform in the admin console: platform role and block (BACKEND_TASKS №74). */
@Roles('admin')
@Controller('api/v1/admin/people')
export class AdminPeopleController {
  constructor(private readonly accounts: AccountsService) {}

  /** `{ role?, blocked?, note? }`; never the admin's own account or the last admin; journaled. */
  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: patchBody }) body: z.infer<typeof patchBody>) {
    return this.accounts.adminUpdatePerson(user.id, id, body);
  }
}

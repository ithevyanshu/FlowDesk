import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

/** Fixed in code: no access rule opens employee records, and being an admin doesn't either. */
@Policy()
export class HrPolicy {
  constructor(private readonly access: AccessService) {}

  /** The directory, and what else each person may see of a record (EmployeesService). */
  use(user: User | null) {
    return this.access.usesHr(user);
  }

  /** Every record. */
  manage(user: User | null) {
    return this.access.isHr(user);
  }
}

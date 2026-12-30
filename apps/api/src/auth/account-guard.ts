import { applyDecorators, ForbiddenException, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { User } from '../users/user.js';

const DURING_SETUP = 'flowdesk:during-setup';

/** Works before someone has chosen their own password, or set up a second step their workspace asks for. */
export const DuringSetup = () => applyDecorators(SetMetadata(DURING_SETUP, true));

/**
 * Until an account is its owner's (their own password, and a second step where the workspace asks
 * for one), it opens nothing but the way to get there. Public routes have nobody signed in here.
 */
@Injectable()
export class AccountGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    const user = context.switchToHttp().getRequest<{ user?: User }>().user;
    if (!user || Reflect.getMetadata(DURING_SETUP, context.getHandler())) return true;
    if (user.passwordChangeRequired) throw new ForbiddenException({ statusCode: 403, message: 'Choose your own password first', errorCode: 'password_change_required' });
    if (user.twoStepRequired) throw new ForbiddenException({ statusCode: 403, message: 'Set up two-step sign-in first: your workspace asks for it', errorCode: 'two_step_required' });
    return true;
  }
}

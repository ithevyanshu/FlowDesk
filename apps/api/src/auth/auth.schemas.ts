import { z } from 'zod';

export const password = z.string().min(12).max(128);

export const signInSchema = z.object({
  email: z.email(),
  password: z.string().max(1024),
});
export type SignInDto = z.infer<typeof signInSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().max(1024),
    newPassword: password,
  })
  .refine((b) => b.newPassword !== b.currentPassword, { message: 'Choose a password different from the current one', path: ['newPassword'] });
/** Asked again before a change to how someone signs in. */
export const ownPasswordSchema = z.object({ password: z.string().max(1024) }).strict();
export const twoStepCodeSchema = z.object({ code: z.string().trim().transform((c) => c.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'The code is 6 digits')) }).strict();
/** A code from the app, or one of the recovery codes kept for when the phone is gone. */
export const secondStepSchema = z.object({ code: z.string().trim().min(6).max(40) }).strict();
export const forgotPasswordSchema = z.object({ email: z.email() }).strict();
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password }).strict();
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

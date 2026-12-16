import { z } from 'zod';

export const password = z.string().min(12).max(128);

export const signUpSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(200),
  password,
});
export type SignUpDto = z.infer<typeof signUpSchema>;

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
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

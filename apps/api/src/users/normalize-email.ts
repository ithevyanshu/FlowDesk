// As @nestjs/authentication passes addresses to handlers: an accent typed as two code points matches the stored one.
export const normalizeEmail = (email: string) => email.trim().normalize('NFC').toLowerCase();

import { z } from 'zod';

/** Setting names: short, lower-case words with dots or dashes, like `dashboards` or `layout.main`. */
export const settingKeySchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'Use up to 64 lower-case letters, digits, dots, dashes or underscores');

/** The largest value one setting may hold, as JSON text. */
export const MAX_SETTING_BYTES = 100_000;

/** All of one person's settings together: far more than the web app ever saves. */
export const MAX_SETTINGS = 200;
export const MAX_ALL_BYTES = 2_000_000;

export const putSettingSchema = z.object({
  value: z.json().refine((v) => JSON.stringify(v).length <= MAX_SETTING_BYTES, `A setting can hold at most ${MAX_SETTING_BYTES / 1000} KB`),
});
export type PutSettingDto = z.infer<typeof putSettingSchema>;

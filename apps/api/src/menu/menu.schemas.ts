import { z } from 'zod';
import { MENU_ROLES } from '../database/schema.js';

/** A page of FlowDesk (/kb) or a website. Nothing else: a javascript: address would run as whoever clicks it. */
export const isMenuAddress = (value: string) => {
  if (/[\s\\\p{Cc}]/u.test(value)) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  if (!/^https?:\/\//i.test(value)) return false;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
};

export const menuTopicSchema = z
  .object({
    label: z.string().trim().min(1, 'Give the topic a name').max(60),
    address: z.string().trim().min(1).max(500).refine(isMenuAddress, 'Use a FlowDesk page, such as /kb, or a web address that starts with https://'),
  })
  .strict();

const fields = {
  name: z.string().trim().min(2).max(40),
  /** Empty: everyone who has the menu. */
  roles: z.array(z.enum(MENU_ROLES)).max(MENU_ROLES.length),
  topics: z
    .array(menuTopicSchema)
    .min(1, 'Add at least one topic')
    .max(30)
    .refine((topics) => new Set(topics.map((t) => t.address)).size === topics.length, 'Two topics have the same address'),
};
export const menuSectionSchema = z.object({ ...fields, roles: fields.roles.default([]) }).strict();
export type MenuSectionDto = z.infer<typeof menuSectionSchema>;
export const updateMenuSectionSchema = z.object(fields).partial().strict();
export type UpdateMenuSectionDto = z.infer<typeof updateMenuSectionSchema>;
export const menuOrderSchema = z.object({ ids: z.array(z.uuid()).max(100) }).strict();

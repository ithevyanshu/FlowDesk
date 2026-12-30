import { z } from 'zod';
import { ORG_KINDS, TWO_STEP_RULES } from '../database/schema.js';
import { password } from '../auth/auth.schemas.js';

/** An IANA zone the server knows, e.g. Asia/Kolkata. */
const timeZone = z.string().refine((zone) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');

const orgName = z.string().trim().min(2).max(120);

export const signUpSchema = z.object({
  organisation: z.object({ name: orgName, kind: z.enum(ORG_KINDS) }),
  admin: z.object({ name: z.string().trim().min(1).max(200), email: z.email() }),
  /** Working hours for P3 and P4 targets count in this zone; the browser's own by default. */
  timeZone: timeZone.default('UTC'),
});
/** From the link in the email. The password is chosen here, by whoever has the inbox, never by whoever filled in the form. */
export const confirmSignUpSchema = z.object({ token: z.string().min(20).max(200), password }).strict();
export type ConfirmSignUpDto = z.infer<typeof confirmSignUpSchema>;
export type SignUpDto = z.infer<typeof signUpSchema>;

export const updateOrganisationSchema = z
  .object({
    name: orgName.optional(),
    kind: z.enum(ORG_KINDS).optional(),
    /** Beside the logo in the header; empty or null goes back to the workspace name. */
    brandName: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .transform((v) => v || null)
      .optional(),
    /** "FlowDesk × Acme", or Acme's brand alone. */
    showFlowdesk: z.boolean().optional(),
    /** Tickets can't be resolved until time is logged on them. */
    requireTime: z.boolean().optional(),
    /** Companies, contacts and deals, for whoever the access rules let in. */
    crmEnabled: z.boolean().optional(),
    /** Employee records, for HR people, each employee and their managers. */
    hrEnabled: z.boolean().optional(),
    /** Who can't work here without a second step at sign-in. */
    twoStep: z.enum(TWO_STEP_RULES).optional(),
    /** The first person with the HR role: they give it to others. Only while nobody has it. */
    firstHrUserId: z.uuid().optional(),
    /** What deals are valued in, e.g. INR. */
    currency: z
      .string()
      .refine((code) => Intl.supportedValuesOf('currency').includes(code), 'Not a currency code, such as INR')
      .optional(),
  })
  .strict();
export type UpdateOrganisationDto = z.infer<typeof updateOrganisationSchema>;

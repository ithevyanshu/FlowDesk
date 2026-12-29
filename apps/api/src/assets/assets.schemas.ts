import { z } from 'zod';
import { formFieldsSchema } from '../catalog/catalog.schemas.js';
import { companyRefSchema } from '../crm/crm.schemas.js';
import { ASSET_RELATIONS, ASSET_STATUSES } from '../database/schema.js';

/** Tags go in addresses: letters, digits, dots, dashes and underscores. "new" is the form's address. */
export const ASSET_TAG = /^(?!new$)[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/i;
export const ASSET_RECORD = /^(INC|REQ|PRB|CHG)\d{7,}$/i;

const details = {
  tag: z.string().trim().regex(ASSET_TAG, 'An asset tag is letters, digits, dots, dashes and underscores, up to 60'),
  name: z.string().trim().min(2).max(200),
  classId: z.uuid(),
  status: z.enum(ASSET_STATUSES),
  serial: z.string().trim().max(200),
  location: z.string().trim().max(200),
  description: z.string().trim().max(20_000),
  ownerId: z.uuid().nullable(),
  supportGroupId: z.uuid().nullable(),
  /** The customer it belongs to or is there for. */
  company: companyRefSchema.nullable(),
  /** Its class's fields, by key. An edit gives only the ones that change. */
  attributes: z.record(z.string().max(60), z.unknown()),
  custom: z.record(z.string().max(60), z.unknown()),
};

/** Without a tag it gets the next AST number. */
export const createAssetSchema = z.object(details).partial().extend({ name: details.name, classId: details.classId }).strict();
export type CreateAssetDto = z.infer<typeof createAssetSchema>;
export const updateAssetSchema = z.object(details).partial().strict();
export type UpdateAssetDto = z.infer<typeof updateAssetSchema>;

const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).optional());

export const listAssetsSchema = z.object({
  status: list(z.enum(ASSET_STATUSES)),
  class: z.uuid().optional(),
  group: z.union([z.literal('mine'), z.uuid()]).optional(),
  owner: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  company: companyRefSchema.optional(),
  q: z.string().trim().max(200).optional(),
  filter: z.string().max(4000).optional(),
  sort: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/)
    .optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListAssetsQuery = z.infer<typeof listAssetsSchema>;

/** By id or tag. */
export const assetRefSchema = z.union([z.uuid(), z.string().regex(ASSET_TAG)]);
export const assetRecordSchema = z.string().regex(ASSET_RECORD);
export const assetLinkSchema = z.object({ record: assetRecordSchema }).strict();
/** "this asset `type` `asset`", or the other way round when `reverse`. */
export const relationSchema = z.object({ type: z.enum(ASSET_RELATIONS), asset: assetRefSchema, reverse: z.boolean().default(false) }).strict();
export type RelationDto = z.infer<typeof relationSchema>;

export const assetClassSchema = z.object({ name: z.string().trim().min(2).max(80), fields: formFieldsSchema.default([]), active: z.boolean().default(true) }).strict();
export type AssetClassDto = z.infer<typeof assetClassSchema>;

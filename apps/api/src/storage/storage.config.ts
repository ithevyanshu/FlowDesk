import { LocalDisk, type StorageModuleOptions } from '@nestjs/storage';

/**
 * Where uploaded files live. Locally they sit in a folder (STORAGE_ROOT, default
 * ./storage). For a deployment with more than one instance, swap this for an
 * S3Disk (AWS S3, R2, MinIO): no other code changes.
 */
export function createStorageOptions(): StorageModuleOptions {
  const root = process.env.STORAGE_ROOT ?? 'storage';
  return {
    default: 'attachments',
    disks: {
      // Private: no public or signed URLs. Files are only served through the
      // API, after the ticket's access rules are checked.
      attachments: new LocalDisk({ root: `${root}/attachments` }),
    },
  };
}

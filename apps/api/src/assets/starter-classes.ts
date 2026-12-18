import type { CatalogField } from '../database/schema.js';

const text = (key: string, label: string): CatalogField => ({ key, label, type: 'text' });
const date = (key: string, label: string): CatalogField => ({ key, label, type: 'date' });

/** The classes a new workspace starts with; admins rename them, change their fields and add more. */
export const STARTER_CLASSES: { name: string; fields: CatalogField[] }[] = [
  { name: 'Laptop', fields: [text('model', 'Model'), text('operating_system', 'Operating system'), date('warranty_ends', 'Warranty ends')] },
  { name: 'Server', fields: [text('host_name', 'Host name'), text('ip_address', 'IP address'), text('operating_system', 'Operating system')] },
  { name: 'Application', fields: [text('version', 'Version'), text('vendor', 'Vendor')] },
  { name: 'Network device', fields: [text('model', 'Model'), text('ip_address', 'IP address')] },
  { name: 'Service', fields: [] },
  { name: 'Other', fields: [] },
];

/** Public pages anyone can open, signed in or not. */
const PUBLIC_DOCS = ['/self-hosting', '/help', '/terms', '/privacy'] as const

export const isPublicDoc = (path: string) => (PUBLIC_DOCS as readonly string[]).includes(path)

/** The parts of the legal pages whoever runs this server fills in. A value still in [brackets] shows marked. */
export const OPERATOR = {
  name: 'FlowDesk',
  address: '[Registered address]',
  country: 'India',
  email: '[contact email]',
  /** When the terms last changed, and the privacy notice. */
  updated: '17 December 2026',
  privacyUpdated: '30 December 2026',
  host: 'Amazon Web Services (AWS)',
  region: '[AWS region]',
  emailProvider: '[email provider]',
}

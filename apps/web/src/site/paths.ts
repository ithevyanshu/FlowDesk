/** Public pages anyone can open, signed in or not. The homepage and sign-in/up are for signed-out visitors. */
export const PUBLIC_DOCS = ['/self-hosting', '/help', '/terms', '/privacy'] as const
export const SIGNED_OUT = ['/', '/sign-in', '/sign-up', ...PUBLIC_DOCS] as const

export const isPublicDoc = (path: string) => (PUBLIC_DOCS as readonly string[]).includes(path)

/** The parts of the legal pages whoever runs this server fills in. A value still in [brackets] shows marked. */
export const OPERATOR = {
  name: 'FlowDesk',
  address: '[Registered address]',
  country: 'India',
  email: '[contact email]',
  updated: '17 December 2026',
  host: 'Amazon Web Services (AWS)',
  region: '[AWS region]',
  emailProvider: '[email provider]',
}

/** Public pages anyone can open, signed in or not. The homepage and sign-in/up are for signed-out visitors. */
export const PUBLIC_DOCS = ['/self-hosting', '/help', '/terms', '/privacy'] as const
export const SIGNED_OUT = ['/', '/sign-in', '/sign-up', ...PUBLIC_DOCS] as const

export const isPublicDoc = (path: string) => (PUBLIC_DOCS as readonly string[]).includes(path)

/** The parts of the legal pages whoever runs this server fills in, shown marked until they do. */
export const OPERATOR = {
  name: '[Operator name]',
  address: '[Registered address]',
  country: '[Country]',
  email: '[contact email]',
  updated: '[date]',
}

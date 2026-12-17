/** The web app's address, for links in tool results and emails. */
export const appUrl = () => (process.env.APP_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:5173').replace(/\/$/, '');

/** Where a ticket or an article opens: the portal works for everyone, desk access or not. */
export const ticketLink = (number: string) => `${appUrl()}/portal/tickets/${number}`;
export const articleLink = (slug: string) => `${appUrl()}/portal/kb/${slug}`;

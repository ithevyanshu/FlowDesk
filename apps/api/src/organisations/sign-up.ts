/** Whether this server takes new workspaces, by sign-up or from a clone file. The operator closes it: SIGNUP=closed. */
export const signUpOpen = () => process.env.SIGNUP !== 'closed';
export const SIGN_UP_CLOSED = 'This server doesn’t take new workspaces. Ask whoever runs it.';

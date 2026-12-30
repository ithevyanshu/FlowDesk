// Calls to addresses an admin typed in. Shared by pulling from another FlowDesk and by webhooks.
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { isPrivateAddress } from '../inbound-mail/mailbox.client.js';

/** Why an address can't be called, in words for the admin. */
export class OutboundRefused extends Error {}

export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

/**
 * The addresses behind a host, once they're allowed: any workspace's admin chooses the host, so on a
 * shared install it must not reach into the operator's own network. Throws OutboundRefused.
 */
export async function allowedAddresses(url: URL, { privateHosts, setting, about }: { privateHosts: boolean; setting: string; about: string }) {
  const host = hostOf(url);
  const family = isIP(host);
  const found = family
    ? [{ address: host, family }]
    : await lookup(host, { all: true }).catch(() => {
        throw new OutboundRefused(`The server “${host}” can’t be found.`);
      });
  const local = found.filter((a) => isPrivateAddress(a.address)).length;
  if (local && !privateHosts) throw new OutboundRefused(`That server is on a private network, which this FlowDesk doesn’t ${about} unless its operator sets ${setting}=on.`);
  if (url.protocol === 'http:' && local < found.length) throw new OutboundRefused('Use an https:// address: without encryption what’s sent would cross the internet readable.');
  return found;
}

/** For a request: only the addresses that were checked, so the name can't point somewhere else a moment later. */
export const pinnedTo =
  (addresses: { address: string; family: number }[]): LookupFunction =>
  (_host, options, done) =>
    options.all ? done(null, addresses) : done(null, addresses[0].address, addresses[0].family);

/** What went wrong with a call, in words. */
export function callProblem(error: unknown, { host, hostname }: URL) {
  // Several addresses tried: the first one's error speaks for them.
  const e = ((error as AggregateError).errors?.[0] ?? error) as { code?: string; name?: string; message?: string };
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.code === 'ETIMEDOUT') return `${host} didn’t answer in time.`;
  if (e.code === 'ECONNREFUSED') return `Nothing answers on ${host}.`;
  if (/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO/i.test(e.code ?? '')) return `The server’s certificate isn’t valid for ${hostname}.`;
  if (/SSL|TLS|EPROTO/i.test(e.code ?? '')) return `${host} doesn’t use https on that port.`;
  return `Couldn’t reach ${host}.`;
}

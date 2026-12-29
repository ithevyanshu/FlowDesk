import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import type { MailSecurity } from '../database/schema.js';

export interface MailboxSettings {
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  password: string;
  folder: string;
}

export interface MailboxMessage {
  uid: number;
  receivedAt: Date;
  /** Null when the message is over MAX_EMAIL_SIZE: it isn't downloaded. */
  source: Buffer | null;
}

/** An open folder. UIDs only grow, until the server changes `uidValidity`. */
export interface OpenMailbox {
  uidValidity: string;
  uidNext: number;
  /** Messages after `uid`, oldest first, at most `limit`. */
  after(uid: number, limit: number): AsyncIterable<MailboxMessage>;
  seen(uid: number): Promise<void>;
}

/** What went wrong, in words for the admin page. */
export class MailboxError extends Error {}

/** Five 10 MiB files in base64 are about 70 MB; more can't become a ticket. */
export const MAX_EMAIL_SIZE = 70 * 1024 * 1024;

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addAddress('::', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');
// IPv4 addresses a gateway reaches through IPv6.
PRIVATE.addSubnet('64:ff9b::', 96, 'ipv6');

/** An address of this machine or its network. IPv4 written as IPv6 (::ffff:10.0.0.1) counts as the IPv4. */
export function isPrivateAddress(address: string) {
  const ip = address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  return isIP(ip) === 6 ? PRIVATE.check(ip, 'ipv6') || ip.startsWith('::ffff:') : PRIVATE.check(ip, 'ipv4');
}

/**
 * Any workspace's admin chooses the server, so on a shared install it must not reach into the
 * operator's own network. MAILBOX_PRIVATE_HOSTS=on allows that, for a mail server on the LAN.
 */
const privateHostsAllowed = () => process.env.MAILBOX_PRIVATE_HOSTS === 'on';

/** Reads a mailbox over IMAP. */
@Injectable()
export class MailboxClient {
  /** Opens the folder, runs `work`, and always signs out. */
  async open<T>(settings: MailboxSettings, work: (mailbox: OpenMailbox) => Promise<T>): Promise<T> {
    const client = await this.connect(settings);
    try {
      let box;
      try {
        box = await client.mailboxOpen(settings.folder);
      } catch (e) {
        throw (e as { responseStatus?: string }).responseStatus === 'NO' || (e as { mailboxMissing?: boolean }).mailboxMissing
          ? new MailboxError(`There is no folder “${settings.folder}” in the mailbox.`)
          : e;
      }
      return await work({
        uidValidity: String(box.uidValidity),
        uidNext: box.uidNext,
        async *after(uid, limit) {
          const found = (await client.search({ uid: `${uid + 1}:*` }, { uid: true })) || [];
          // "n:*" always matches the newest message, even when it is older than n.
          const uids = found.filter((u) => u > uid).sort((a, b) => a - b).slice(0, limit);
          for (const u of uids) {
            const head = await client.fetchOne(String(u), { size: true, internalDate: true }, { uid: true });
            if (!head) continue;
            const full = (head.size ?? 0) > MAX_EMAIL_SIZE ? null : await client.fetchOne(String(u), { source: true }, { uid: true });
            if (full === false) continue;
            yield { uid: u, receivedAt: new Date(head.internalDate ?? Date.now()), source: full?.source ?? null };
          }
        },
        async seen(uid) {
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        },
      });
    } finally {
      await client.logout().catch(() => client.close());
    }
  }

  /** Signs in at the first address that answers: a name often has an IPv6 one this server can't reach. */
  private async connect(settings: MailboxSettings) {
    const addresses = await this.resolve(settings);
    for (const [i, address] of addresses.entries()) {
      const client = new ImapFlow({
        // The address that was checked, so the name can't point somewhere else a moment later.
        host: address,
        ...(isIP(settings.host) ? {} : { servername: settings.host }),
        port: settings.port,
        secure: settings.security === 'tls',
        ...(settings.security !== 'tls' && { doSTARTTLS: settings.security === 'starttls' }),
        auth: { user: settings.username, pass: settings.password },
        logger: false,
        disableAutoIdle: true,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 60_000,
      });
      // The pending command fails with the same error; unheard, this one would end the process.
      client.on('error', () => undefined);
      try {
        await client.connect();
        return client;
      } catch (e) {
        client.close();
        const unreachable = /^(ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|ETIMEDOUT|CONNECT_TIMEOUT)$/.test((e as { code?: string }).code ?? '');
        if (!unreachable || i === addresses.length - 1) throw new MailboxError(connectProblem(e, settings));
      }
    }
    throw new MailboxError(`The server “${settings.host}” can’t be found.`);
  }

  private async resolve({ host, security }: MailboxSettings) {
    const found = await lookup(host, { all: true }).catch(() => {
      throw new MailboxError(`The server “${host}” can’t be found.`);
    });
    const local = found.filter((a) => isPrivateAddress(a.address)).length;
    if (local && !privateHostsAllowed()) throw new MailboxError('That server is on a private network, which this FlowDesk doesn’t connect to.');
    if (security === 'none' && local < found.length) throw new MailboxError('Choose TLS or STARTTLS: without encryption the password would cross the internet readable.');
    return found.slice(0, 4).map((a) => a.address);
  }
}

function connectProblem(error: unknown, { host, port }: MailboxSettings) {
  const e = error as { authenticationFailed?: boolean; code?: string; message?: string };
  if (e.authenticationFailed) return 'The server refused the user name or password.';
  if (e.code === 'ECONNREFUSED') return `Nothing answers on ${host}, port ${port}.`;
  if (/timeout/i.test(`${e.code} ${e.message}`)) return `${host} didn’t answer in time.`;
  if (/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO/i.test(e.code ?? '')) return `The server’s certificate isn’t valid for ${host}.`;
  if (/SSL|TLS|wrong version/i.test(`${e.code} ${e.message}`)) return 'The encrypted connection failed: check the port and the encryption setting.';
  return `Couldn’t connect to ${host}, port ${port}.`;
}

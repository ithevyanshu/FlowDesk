import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { BadRequestException, Injectable } from '@nestjs/common';
import { allowedAddresses, callProblem, hostOf, OutboundRefused, pinnedTo } from './outbound.js';

/** Every answer of the pull endpoints carries it, so another server's page is never taken for one. */
export const PULL_HEADER = 'x-flowdesk-pull';

export interface PullRequest {
  url: string;
  key: string;
  /** Under /api/pull. */
  path: string;
  method?: 'GET' | 'POST';
  maxBytes: number;
  /** How long it may take in all. */
  timeoutMs: number;
}

/**
 * Any workspace's admin chooses the address, so on a shared install it must not reach into the
 * operator's own network. PULL_PRIVATE_HOSTS=on allows that, for two FlowDesks on one LAN.
 */
const privateHostsAllowed = () => process.env.PULL_PRIVATE_HOSTS === 'on';

const failed = (message: string) => new BadRequestException(message);

/** Asks another FlowDesk for something with a pull key. */
@Injectable()
export class PullClient {
  async fetch({ url, key, path, method = 'GET', maxBytes, timeoutMs }: PullRequest): Promise<Buffer> {
    const target = new URL(`/api/pull${path}`, url);
    const host = hostOf(target);
    const addresses = await allowedAddresses(target, { privateHosts: privateHostsAllowed(), setting: 'PULL_PRIVATE_HOSTS', about: 'pull from' }).catch((e: unknown) => {
      throw e instanceof OutboundRefused ? failed(e.message) : e;
    });
    let answer: { status: number; body: Buffer };
    try {
      answer = await new Promise((resolve, reject) => {
        const signal = AbortSignal.timeout(timeoutMs);
        // Redirects aren't followed: they could lead to an address nobody checked.
        const req = (target.protocol === 'https:' ? https : http)(
          { hostname: host, port: target.port || undefined, path: target.pathname, method, agent: false, lookup: pinnedTo(addresses), signal, headers: { Authorization: `Bearer ${key}`, Accept: '*/*' } },
          (res: IncomingMessage) => {
            res.on('error', reject);
            if (!res.headers[PULL_HEADER]) {
              req.destroy();
              return reject(failed(`${target.host} doesn’t answer as a FlowDesk that others can pull from. Check the address, and that it’s up to date.`));
            }
            const chunks: Buffer[] = [];
            let size = 0;
            const status = res.statusCode ?? 0;
            const limit = status === 200 ? maxBytes : 10_000;
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > limit) {
                reject(failed(`What ${target.host} sent is too big to pull.`));
                req.destroy();
              } else chunks.push(chunk);
            });
            res.on('end', () => (res.complete ? resolve({ status, body: Buffer.concat(chunks) }) : reject(failed(`${target.host} stopped before sending everything. Try again.`))));
          },
        );
        req.on('error', reject);
        req.end();
      });
    } catch (e) {
      throw e instanceof BadRequestException ? e : failed(callProblem(e, target));
    }
    if (answer.status === 200) return answer.body;
    throw failed(`${target.host} answered: ${messageOf(answer.body) ?? `error ${answer.status}`}`);
  }

  async json(request: PullRequest): Promise<unknown> {
    const body = await this.fetch(request);
    try {
      return JSON.parse(body.toString('utf8')) as unknown;
    } catch {
      throw failed('The other FlowDesk’s answer can’t be read. Check that both are up to date.');
    }
  }
}

function messageOf(body: Buffer) {
  try {
    const { message } = JSON.parse(body.toString('utf8')) as { message?: unknown };
    return typeof message === 'string' ? message.slice(0, 300) : null;
  } catch {
    return null;
  }
}

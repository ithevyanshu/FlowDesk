import { createHmac } from 'node:crypto';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { Injectable } from '@nestjs/common';
import { allowedAddresses, callProblem, hostOf, OutboundRefused, pinnedTo } from '../connections/outbound.js';

const TIMEOUT_MS = 10_000;

export type Outcome = { ok: true } | { ok: false; error: string; /** Worth sending again: the receiver was down or busy, rather than refusing it. */ again: boolean };

/** `t=<seconds>,v1=<hex>`: HMAC-SHA256 of "<seconds>.<body>". The time lets a receiver refuse an old message played back. */
export const signature = (secret: string, body: string, at = Math.floor(Date.now() / 1000)) => `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`;

/** Posts one message. Redirects aren't followed, and nothing of the answer but its status is read. */
@Injectable()
export class WebhookClient {
  async send({ url, secret, body, headers }: { url: string; secret: string; body: string; headers: Record<string, string> }): Promise<Outcome> {
    const target = new URL(url);
    try {
      const addresses = await allowedAddresses(target, { privateHosts: process.env.WEBHOOK_PRIVATE_HOSTS === 'on', setting: 'WEBHOOK_PRIVATE_HOSTS', about: 'send webhooks to' });
      const status = await new Promise<number>((resolve, reject) => {
        const req = (target.protocol === 'https:' ? https : http)(
          {
            hostname: hostOf(target),
            port: target.port || undefined,
            path: `${target.pathname}${target.search}`,
            method: 'POST',
            agent: false,
            lookup: pinnedTo(addresses),
            signal: AbortSignal.timeout(TIMEOUT_MS),
            headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'FlowDesk-Webhook/1', ...headers, 'x-flowdesk-signature': signature(secret, body) },
          },
          (res) => {
            resolve(res.statusCode ?? 0);
            res.destroy();
          },
        );
        req.on('error', reject);
        req.end(body);
      });
      if (status >= 200 && status < 300) return { ok: true };
      const busy = status === 408 || status === 429 || status >= 500;
      const moved = status >= 300 && status < 400 ? ', a redirect. Give the address it leads to' : '';
      return { ok: false, again: busy, error: `${target.host} answered ${status}${moved}` };
    } catch (e) {
      if (e instanceof OutboundRefused) return { ok: false, again: true, error: e.message };
      return { ok: false, again: true, error: callProblem(e, target) };
    }
  }
}

import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { Injectable } from '@nestjs/common';
import { allowedAddresses, callProblem, hostOf, OutboundRefused, pinnedTo } from '../connections/outbound.js';
import type { Outgoing } from './build.js';

const TIMEOUT_MS = 15_000;
/** More than this of an answer isn't read. */
export const MOST_BYTES = 512 * 1024;

export interface Answer {
  status: number;
  statusText: string;
  headers: { name: string; value: string }[];
  /** Null when it isn't text. */
  body: string | null;
  /** There was more than is read. */
  cut: boolean;
  ms: number;
}
export type Outcome = { ok: true; answer: Answer } | { ok: false; error: string; ms: number };

const TEXT = /^(text\/|application\/([\w.+-]*\+)?(json|xml|x-ndjson|javascript|x-www-form-urlencoded|problem)\b)/i;

/** Makes one call. Redirects aren't followed: they could lead to an address nobody checked. */
@Injectable()
export class RestClient {
  async send({ url, method, headers, body }: Outgoing): Promise<Outcome> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    try {
      const addresses = await allowedAddresses(url, { privateHosts: process.env.REST_PRIVATE_HOSTS === 'on', setting: 'REST_PRIVATE_HOSTS', about: 'send REST requests to' });
      const answer = await new Promise<Omit<Answer, 'ms'>>((resolve, reject) => {
        const req = (url.protocol === 'https:' ? https : http)(
          { hostname: hostOf(url), port: url.port || undefined, path: `${url.pathname}${url.search}`, method, agent: false, lookup: pinnedTo(addresses), signal: AbortSignal.timeout(TIMEOUT_MS), headers },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            const done = (cut: boolean) => {
              const type = String(res.headers['content-type'] ?? '');
              const text = !res.headers['content-encoding'] && (!type || TEXT.test(type));
              const all = Buffer.concat(chunks).subarray(0, MOST_BYTES);
              resolve({
                status: res.statusCode ?? 0,
                statusText: (res.statusMessage ?? '').slice(0, 200),
                // Cookies are a way in to the other system.
                headers: Object.entries(res.headers)
                  .filter(([name]) => name !== 'set-cookie')
                  .map(([name, value]) => ({ name, value: String(value).slice(0, 2000) })),
                body: text || !size ? all.toString('utf8') : null,
                cut,
              });
            };
            res.on('error', reject);
            res.on('data', (chunk: Buffer) => {
              if (size > MOST_BYTES) return;
              chunks.push(chunk);
              size += chunk.length;
              if (size > MOST_BYTES) {
                done(true);
                req.destroy();
              }
            });
            res.on('end', () => done(false));
          },
        );
        req.on('error', reject);
        req.end(body ?? undefined);
      });
      return { ok: true, answer: { ...answer, ms: ms() } };
    } catch (e) {
      return { ok: false, error: e instanceof OutboundRefused ? e.message : callProblem(e, url), ms: ms() };
    }
  }
}

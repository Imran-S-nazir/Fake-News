import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';

/**
 * Fetches a user-supplied URL without letting it reach the server's own network (SSRF protection).
 *
 * - Only http/https.
 * - Every address the host name resolves to must be public: loopback, private (10/8, 172.16/12, 192.168/16),
 *   link-local (incl. the 169.254.169.254 cloud metadata service), CGNAT, multicast, reserved and the IPv6
 *   equivalents are refused.
 * - The check runs inside the socket's DNS lookup, so the address that is checked is the one connected to
 *   (a host name that resolves to a public IP for the check and a private one for the request is not possible).
 * - Redirects are followed by hand (max 5) and each hop is checked again.
 * - One overall time limit and a size limit on the (decompressed) body.
 */

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

// Separate lists: a single BlockList also matches IPv4 addresses against IPv6 rules (::ffff:0:0/96 would block all IPv4).
const blocked4 = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [net4, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const) {
  blocked4.addSubnet(net4, prefix, 'ipv4');
}
for (const [net6, prefix] of [
  ['::', 96], // unspecified, loopback (::1), IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped in hex form (the dotted form is checked as IPv4 above)
  ['64:ff9b::', 96], // NAT64, can embed private IPv4
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, can embed private IPv4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked6.addSubnet(net6, prefix, 'ipv6');
}

/** True when the address must not be fetched (not a public unicast address). */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(ip);
  if (family === 4) return blocked4.check(ip, 'ipv4');
  if (family === 6) {
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return blocked4.check(mapped[1], 'ipv4');
    return blocked6.check(ip, 'ipv6');
  }
  return true; // not an IP at all
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Largest body accepted, after decompression. */
  maxBytes?: number;
  maxRedirects?: number;
  /** Return as soon as the final status code is known, without reading the body (body is empty). */
  statusOnly?: boolean;
  /** Test hook only: decides which resolved addresses may be connected to. Default: public addresses only. */
  allowAddress?: (address: string) => boolean;
}

export interface SafeFetchResponse {
  ok: boolean;
  status: number;
  /** Final URL after redirects. */
  url: string;
  contentType: string;
  body: Buffer;
}

export class ResponseTooLargeError extends Error {
  constructor(limit: number) {
    super(`Response is larger than ${limit} bytes`);
    this.name = 'ResponseTooLargeError';
  }
}

function checkedLookup(allow: (a: string) => boolean): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, callback: (...args: any[]) => void) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = addresses as dns.LookupAddress[];
      if (!list.length) return callback(new BlockedUrlError(`${hostname} did not resolve`));
      // Refuse the host if ANY address is internal, so a mixed record cannot be used to reach the network.
      const bad = list.find((a) => !allow(a.address));
      if (bad) return callback(new BlockedUrlError(`${hostname} resolves to a private or reserved address`));
      if (options.all) callback(null, list);
      else callback(null, list[0].address, list[0].family);
    });
  }) as LookupFunction;
}

/** Parses and validates a URL before any connection is made. Throws BlockedUrlError. */
export function assertFetchableUrl(raw: string, allow: (a: string) => boolean = (a) => !isBlockedAddress(a)): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BlockedUrlError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedUrlError('Only http and https URLs can be fetched');
  if (url.username || url.password) throw new BlockedUrlError('URLs with credentials are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new BlockedUrlError('URL has no host');
  if (/^localhost$|\.localhost$/i.test(host)) throw new BlockedUrlError('Local addresses cannot be fetched');
  // IP literals skip DNS lookup inside the socket, so they are checked here. (The URL parser has already
  // normalised forms like http://2130706433/ or http://0x7f.1/ to 127.0.0.1.)
  if (net.isIP(host) && !allow(host)) throw new BlockedUrlError('Private or reserved addresses cannot be fetched');
  return url;
}

function requestOnce(
  url: URL,
  opts: Required<Pick<SafeFetchOptions, 'maxBytes'>> & SafeFetchOptions,
  allow: (a: string) => boolean,
  signal: AbortSignal
): Promise<{ status: number; location?: string; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        headers: { 'Accept-Encoding': 'gzip, deflate, br', ...opts.headers },
        lookup: checkedLookup(allow),
        signal,
        agent: false, // no connection reuse across hosts/checks
      },
      (res) => {
        const status = res.statusCode || 0;
        const contentType = String(res.headers['content-type'] || '');
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, contentType, body: Buffer.alloc(0) });
        }
        if (opts.statusOnly) {
          res.destroy();
          return resolve({ status, contentType, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers['content-length'] || 0);
        if (declared > opts.maxBytes) {
          res.destroy();
          return reject(new ResponseTooLargeError(opts.maxBytes));
        }
        const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());

        const chunks: Buffer[] = [];
        let total = 0;
        stream.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > opts.maxBytes) {
            res.destroy();
            (stream as any).destroy?.();
            reject(new ResponseTooLargeError(opts.maxBytes));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => resolve({ status, contentType, body: Buffer.concat(chunks) }));
        stream.on('error', reject);
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const allow = options.allowAddress || ((a: string) => !isBlockedAddress(a));
  const opts = { maxBytes: 25 * 1024 * 1024, maxRedirects: 5, timeoutMs: 15000, ...options };
  const signal = AbortSignal.timeout(opts.timeoutMs);

  let url = assertFetchableUrl(rawUrl, allow);
  for (let hop = 0; ; hop++) {
    const res = await requestOnce(url, opts, allow, signal);
    if (res.location === undefined) {
      return { ok: res.status >= 200 && res.status < 300, status: res.status, url: url.toString(), contentType: res.contentType, body: res.body };
    }
    if (hop >= opts.maxRedirects) throw new BlockedUrlError('Too many redirects');
    url = assertFetchableUrl(new URL(res.location, url).toString(), allow);
  }
}

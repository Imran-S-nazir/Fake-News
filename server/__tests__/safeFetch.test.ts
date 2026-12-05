import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { safeFetch, isBlockedAddress, BlockedUrlError, ResponseTooLargeError } from '../safeFetch';
import { loadMedia } from '../mediaUtils';

describe('isBlockedAddress', () => {
  test('blocks loopback, private, link-local/metadata, CGNAT, multicast and reserved ranges', () => {
    for (const ip of [
      '127.0.0.1', '127.8.9.10', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255', '198.18.0.1',
      '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
      '::ffff:169.254.169.254', '64:ff9b::a00:1', '2002:7f00:1::', '[::1]', 'not-an-ip',
    ]) {
      assert.equal(isBlockedAddress(ip), true, ip);
    }
  });

  test('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '142.250.183.14', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      assert.equal(isBlockedAddress(ip), false, ip);
    }
  });
});

describe('safeFetch refuses internal targets before connecting', () => {
  const blockedUrls = [
    'http://127.0.0.1/',
    'http://localhost:3001/api/health',
    'http://api.localhost/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://2130706433/', // 127.0.0.1 as a decimal number
    'http://0x7f.0.0.1/', // hex
    'http://0177.0.0.1/', // octal
    'http://127.1/', // short form
    'http://10.0.0.5:8080/admin',
    'http://192.168.1.1/',
    'file:///C:/Windows/win.ini',
    'ftp://example.com/x',
    'http://user:pass@example.com/',
    'not a url',
  ];
  for (const url of blockedUrls) {
    test(url, async () => {
      await assert.rejects(safeFetch(url), BlockedUrlError);
    });
  }

  test('a host name that resolves to loopback is refused (DNS checked at connect time)', async () => {
    // localtest.me style names are not guaranteed offline, so use the OS resolver's own "localhost" under a different
    // spelling that skips the literal check: a trailing dot.
    await assert.rejects(safeFetch('http://localhost./'), BlockedUrlError);
  });

  test('loadMedia returns null for internal URLs', async () => {
    assert.equal(await loadMedia('http://127.0.0.1:1/x.png'), null);
    assert.equal(await loadMedia('http://169.254.169.254/latest/meta-data/'), null);
  });
});

describe('safeFetch behaviour (local test server, loopback allowed only through the test hook)', () => {
  let server: http.Server;
  let port: number;
  const onlyLoopback1 = (a: string) => a === '127.0.0.1';
  let internalHits = 0;

  before(async () => {
    server = http.createServer((req, res) => {
      const u = req.url || '/';
      if (u === '/ok') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end('<html>hello</html>');
      }
      if (u === '/gzip') {
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
        return res.end(zlib.gzipSync('compressed body'));
      }
      if (u === '/big') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(Buffer.alloc(5000));
      }
      if (u === '/bomb') {
        // Small on the wire, large once decompressed
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
        return res.end(zlib.gzipSync(Buffer.alloc(1_000_000)));
      }
      if (u === '/redirect-ok') {
        res.writeHead(302, { Location: '/ok' });
        return res.end();
      }
      if (u === '/redirect-internal') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      if (u === '/redirect-other-loopback') {
        res.writeHead(302, { Location: `http://127.0.0.2:${port}/secret` });
        return res.end();
      }
      if (u === '/secret') {
        internalHits++;
        res.writeHead(200);
        return res.end('secret');
      }
      if (u === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  after(() => server.close());

  const at = (p: string) => `http://127.0.0.1:${port}${p}`;

  test('without the test hook even this local server is refused', async () => {
    await assert.rejects(safeFetch(at('/ok')), BlockedUrlError);
  });

  test('fetches a normal response', async () => {
    const res = await safeFetch(at('/ok'), { allowAddress: onlyLoopback1 });
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.match(res.contentType, /html/);
    assert.equal(res.body.toString(), '<html>hello</html>');
  });

  test('decompresses gzip', async () => {
    const res = await safeFetch(at('/gzip'), { allowAddress: onlyLoopback1 });
    assert.equal(res.body.toString(), 'compressed body');
  });

  test('follows allowed redirects and reports the final URL', async () => {
    const res = await safeFetch(at('/redirect-ok'), { allowAddress: onlyLoopback1 });
    assert.equal(res.body.toString(), '<html>hello</html>');
    assert.equal(res.url, at('/ok'));
  });

  test('a redirect to the cloud metadata address is refused', async () => {
    await assert.rejects(safeFetch(at('/redirect-internal'), { allowAddress: onlyLoopback1 }), BlockedUrlError);
  });

  test('a redirect to a disallowed address is refused before connecting', async () => {
    await assert.rejects(safeFetch(at('/redirect-other-loopback'), { allowAddress: onlyLoopback1 }), BlockedUrlError);
    assert.equal(internalHits, 0);
  });

  test('redirect loops stop', async () => {
    await assert.rejects(safeFetch(at('/loop'), { allowAddress: onlyLoopback1 }), /Too many redirects/);
  });

  test('size limit applies to the raw and the decompressed body', async () => {
    await assert.rejects(safeFetch(at('/big'), { allowAddress: onlyLoopback1, maxBytes: 1000 }), ResponseTooLargeError);
    await assert.rejects(safeFetch(at('/bomb'), { allowAddress: onlyLoopback1, maxBytes: 10_000 }), ResponseTooLargeError);
  });

  test('non-2xx responses are returned with ok=false', async () => {
    const res = await safeFetch(at('/missing'), { allowAddress: onlyLoopback1 });
    assert.equal(res.ok, false);
    assert.equal(res.status, 404);
  });
});
